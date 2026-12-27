import WebSocket from 'ws'
import { RTCPeerConnection } from 'node-datachannel/polyfill'
import {
  SelfHostedDirectPeerSession,
  SELF_HOSTED_DESKTOP_STUN_URL,
  type SelfHostedDirectSignal,
  type SelfHostedPeerConnection
} from '../../../../shared/remote-runtime/self-hosted/direct-peer-session'
import { SelfHostedDataChannelTransport } from './self-hosted-datachannel-transport'
import type { SelfHostedRelayHostOptions } from './self-hosted-relay-host-config'
import { extractSelfHostedSignal, isSelfHostedRelayHello } from './self-hosted-relay-signal'
import { answerDirectEnrollment } from '../../../../shared/remote-runtime/self-hosted/direct-enrollment'
import { desktopDirect } from '../../../../shared/remote-runtime/self-hosted/desktop-direct-state'

export class SelfHostedRelayHost {
  private readonly transport = new SelfHostedDataChannelTransport()
  private readonly grants = new WeakMap<WebSocket, string>()
  private readonly sessions = new Map<string, SelfHostedDirectPeerSession>()
  private readonly pendingSignals = new Map<string, SelfHostedDirectSignal[]>()
  private readonly detachTransport: () => void
  private signal: WebSocket | null = null
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private keepaliveTimer: ReturnType<typeof setInterval> | null = null
  private reconnectAttempt = 0
  private stopped = false

  constructor(private readonly options: SelfHostedRelayHostOptions) {
    this.detachTransport = options.wiring.attachTransport(this.transport, (socket) => ({
      transport: 'direct',
      directGrant: this.grants.get(socket),
      offComputer: true,
      selfHostedDirect: true
    }))
  }

  start(): void {
    if (this.stopped || this.signal || this.reconnectTimer) {
      return
    }
    this.connectSignal()
  }

  stop(): void {
    if (this.stopped) {
      return
    }
    this.stopped = true
    this.clearTimers()
    this.closeSessions()
    this.signal?.close()
    this.signal = null
    this.detachTransport()
    this.options.onState?.('closed')
  }

  markSecureReady(ws: WebSocket): void {
    this.transport.markSecureReady(ws)
  }

  private connectSignal(): void {
    this.options.onState?.('connecting')
    const signalUrl = new URL(
      `/v1/signal/host/${encodeURIComponent(this.options.hostId)}`,
      this.options.websocketUrl
    )
    const signal = new WebSocket(signalUrl.toString(), {
      maxPayload: 96 * 1024,
      handshakeTimeout: 12_000
    })
    this.signal = signal
    signal.on('open', () => {
      if (this.signal !== signal || this.stopped) {
        signal.close()
        return
      }
      signal.send(
        JSON.stringify({
          type: 'host-auth',
          hostId: this.options.hostId,
          publicKeyB64: this.options.e2eeKeypair.publicKeyB64,
          loginCode: this.options.loginCode,
          deviceName: this.options.deviceName
        })
      )
    })
    signal.on('message', (data) => this.handleSignalMessage(signal, data))
    signal.on('error', (error) => {
      if (this.signal === signal) {
        this.options.onState?.('failed', error.message)
        signal.close()
      }
    })
    signal.on('close', () => {
      if (this.signal !== signal) {
        return
      }
      this.signal = null
      this.clearKeepalive()
      this.closeSessions()
      if (!this.stopped) {
        this.options.onState?.('failed', 'signal_closed')
        this.scheduleReconnect()
      }
    })
  }

  private handleSignalMessage(signalSocket: WebSocket, data: WebSocket.RawData): void {
    if (this.signal !== signalSocket || this.stopped) {
      return
    }
    let payload: unknown
    try {
      payload = JSON.parse(data.toString())
    } catch {
      this.options.onState?.('failed', 'invalid_signal')
      return
    }
    if (isSelfHostedRelayHello(payload)) {
      if (!payload.ok || payload.transport !== 'direct-only' || payload.serverDataRelay !== false) {
        this.options.onState?.('failed', payload.code ?? 'relay_auth_failed')
        signalSocket.close()
        return
      }
      this.reconnectAttempt = 0
      this.startKeepalive(signalSocket)
      this.options.onState?.('connected')
      return
    }
    const signal = extractSelfHostedSignal(payload)
    if (!signal) {
      this.options.onState?.('failed', 'invalid_signal')
      return
    }
    if (signal.type === 'keepalive' || signal.type === 'direct-ready') {
      return
    }
    const session = this.sessions.get(signal.sessionId)
    if (signal.type === 'direct-close') {
      this.pendingSignals.delete(signal.sessionId)
      this.sessions.delete(signal.sessionId)
      session?.close(false)
      return
    }
    if (session) {
      void session.handleSignal(signal)
      return
    }
    if (signal.type !== 'offer') {
      if (signal.type === 'ice-candidate' || signal.type === 'ice-complete') {
        const pending = this.pendingSignals.get(signal.sessionId) ?? []
        if (pending.length >= 128 || (!pending.length && this.pendingSignals.size >= 16)) {
          this.options.onState?.('failed', 'signal_buffer_overflow')
          return
        }
        pending.push(signal)
        this.pendingSignals.set(signal.sessionId, pending)
        return
      }
      this.options.onState?.('failed', 'unexpected_signal')
      return
    }
    const envelope = payload as Record<string, unknown>
    const grant = typeof envelope.grant === 'string' ? envelope.grant : ''
    const name = typeof envelope.fromDevice === 'string' ? envelope.fromDevice : ''
    this.acceptOffer(signal, grant, name)
  }

  private acceptOffer(
    offer: Extract<SelfHostedDirectSignal, { type: 'offer' }>,
    grant: string,
    name: string
  ): void {
    if (this.sessions.has(offer.sessionId)) {
      this.sendSignal({ type: 'direct-close', sessionId: offer.sessionId })
      return
    }
    const peer = new RTCPeerConnection({
      iceServers: [{ urls: SELF_HOSTED_DESKTOP_STUN_URL }],
      iceTransportPolicy: 'all'
    })
    let session: SelfHostedDirectPeerSession
    session = new SelfHostedDirectPeerSession({
      peer: peer as unknown as SelfHostedPeerConnection,
      sessionId: offer.sessionId,
      onTraffic: this.options.onTraffic,
      role: 'answerer',
      sendSignal: (message) => this.sendSignal(message),
      onChannel: (channel) => {
        const directGrant = `${this.options.websocketUrl}/${grant}`
        const socket = this.transport.attach(
          channel,
          () => {
            if (this.sessions.get(offer.sessionId) === session) {
              this.sessions.delete(offer.sessionId)
            }
            session.close(false)
          },
          () => session.markSecureReady(),
          (request) =>
            answerDirectEnrollment(request, this.options.e2eeKeypair.secretKey, (scope, code) => {
              if (!name || this.stopped || this.sessions.get(offer.sessionId) !== session) {
                throw new Error('会话已关闭')
              }
              if (grant.startsWith('guest:')) {
                desktopDirect.consumeInvite(grant, code)
              } else if (!this.options.userId || grant !== `owner:${this.options.userId}` || code) {
                throw new Error('设备未授权')
              }
              return this.options.deviceRegistry.addDevice(name, scope, 'relay', [], {
                directGrant,
                offerTtlMs: 300_000
              })
            })
        )
        this.grants.set(socket, directGrant)
      },
      onFailure: (reason) => {
        if (this.sessions.get(offer.sessionId) === session) {
          this.sessions.delete(offer.sessionId)
        }
        this.pendingSignals.delete(offer.sessionId)
        this.options.onPeerFailure?.(reason)
      }
    })
    this.sessions.set(offer.sessionId, session)
    void session.handleSignal(offer)
    for (const signal of this.pendingSignals.get(offer.sessionId) ?? []) {
      void session.handleSignal(signal)
    }
    this.pendingSignals.delete(offer.sessionId)
  }

  private sendSignal(message: SelfHostedDirectSignal): void {
    if (!this.signal || this.signal.readyState !== WebSocket.OPEN) {
      throw new Error('Self-hosted Relay signaling socket is closed')
    }
    this.signal.send(JSON.stringify(message))
  }

  private startKeepalive(signal: WebSocket): void {
    this.clearKeepalive()
    this.keepaliveTimer = setInterval(() => {
      if (this.signal !== signal || signal.readyState !== WebSocket.OPEN) {
        return
      }
      try {
        signal.send(JSON.stringify({ type: 'keepalive' }))
      } catch {
        signal.close()
      }
    }, 25_000)
    this.keepaliveTimer.unref?.()
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.reconnectTimer) {
      return
    }
    const delayMs = Math.min(30_000, 1_000 * 2 ** Math.min(this.reconnectAttempt, 5))
    this.reconnectAttempt += 1
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      this.connectSignal()
    }, delayMs)
    this.reconnectTimer.unref?.()
  }

  private clearKeepalive(): void {
    if (this.keepaliveTimer) {
      clearInterval(this.keepaliveTimer)
      this.keepaliveTimer = null
    }
  }

  private clearTimers(): void {
    this.clearKeepalive()
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
  }

  private closeSessions(): void {
    for (const session of this.sessions.values()) {
      session.close(false)
    }
    this.sessions.clear()
    this.pendingSignals.clear()
    this.transport.closeAll()
  }
}
