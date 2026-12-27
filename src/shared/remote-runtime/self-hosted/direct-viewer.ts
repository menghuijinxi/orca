import {
  SelfHostedDirectPeerSession,
  type SelfHostedDirectSignal,
  type SelfHostedPeerConnection
} from './direct-peer-session'
import { DataChannelWebSocket } from './datachannel-websocket'

export type SelfHostedDirectSocketOptions = {
  websocketUrl: string
  loginCode?: string
  pairingToken?: string
  hostId: string
  deviceName: string
  onFailure?: (reason: string) => void
  onTraffic?: (sent: number, received: number) => void
}

export function createDirectViewer(
  options: SelfHostedDirectSocketOptions,
  sessionId: string,
  peer: SelfHostedPeerConnection,
  openSignal: (url: string) => WebSocket
): DataChannelWebSocket {
  const signalUrl = new URL(
    `/v1/signal/client/${encodeURIComponent(options.hostId)}`,
    options.websocketUrl
  )
  const signal = openSignal(signalUrl.toString())
  let closed = false
  let keepaliveTimer: ReturnType<typeof setInterval> | null = null

  const dispose = (): void => {
    if (closed) {
      return
    }
    closed = true
    if (keepaliveTimer) {
      clearInterval(keepaliveTimer)
      keepaliveTimer = null
    }
    directSession.close(signal.readyState === 1)
    signal.close()
  }
  const dataSocket = new DataChannelWebSocket(dispose)
  const fail = (reason: string): void => {
    if (closed) {
      return
    }
    options.onFailure?.(reason)
    dataSocket.fail()
  }

  const directSession = new SelfHostedDirectPeerSession({
    peer,
    sessionId,
    onTraffic: options.onTraffic,
    role: 'offerer',
    sendSignal(message) {
      if (signal.readyState !== 1) {
        throw new Error('Self-hosted Relay signaling socket is closed')
      }
      signal.send(JSON.stringify(message))
    },
    onChannel(channel) {
      dataSocket.attach(channel)
    },
    onFailure: fail
  })
  dataSocket.markSecureReady = () => directSession.markSecureReady()

  signal.onopen = () => {
    if (closed) {
      signal.close()
      return
    }
    signal.send(
      JSON.stringify({
        type: 'client-auth',
        hostId: options.hostId,
        deviceName: options.deviceName,
        sessionId,
        ...(options.pairingToken
          ? { pairingToken: options.pairingToken }
          : { loginCode: options.loginCode })
      })
    )
  }
  signal.onmessage = (event) => {
    if (closed) {
      return
    }
    let payload: unknown
    try {
      payload = JSON.parse(String(event.data))
    } catch {
      fail('invalid_signal')
      return
    }
    if (isRelayHello(payload)) {
      if (
        keepaliveTimer ||
        !payload.ok ||
        payload.transport !== 'direct-only' ||
        payload.serverDataRelay !== false ||
        payload.sessionId !== sessionId
      ) {
        fail(payload.code ?? 'relay_auth_failed')
        return
      }
      keepaliveTimer = setInterval(() => {
        if (closed || signal.readyState !== 1) {
          return
        }
        try {
          signal.send(JSON.stringify({ type: 'keepalive' }))
        } catch {
          fail('signal_failed')
        }
      }, 25_000)
      void directSession.startOfferer()
      return
    }
    if (
      payload &&
      typeof payload === 'object' &&
      'type' in payload &&
      payload.type === 'relay-error'
    ) {
      fail('code' in payload && typeof payload.code === 'string' ? payload.code : 'invalid_signal')
      return
    }
    const message = signalMessage(payload, sessionId)
    if (!message || !keepaliveTimer) {
      fail('invalid_signal')
      return
    }
    if (message.type === 'direct-close') {
      fail('host_closed')
      return
    }
    void directSession.handleSignal(message)
  }
  signal.onerror = () => fail('signal_failed')
  signal.onclose = () => fail('signal_closed')
  return dataSocket
}

function isRelayHello(value: unknown): value is {
  type: 'relay-hello'
  ok: boolean
  transport?: string
  serverDataRelay?: boolean
  sessionId?: string
  code?: string
} {
  return !!value && typeof value === 'object' && 'type' in value && value.type === 'relay-hello'
}

function signalMessage(value: unknown, expectedSessionId: string): SelfHostedDirectSignal | null {
  if (
    !value ||
    typeof value !== 'object' ||
    !('type' in value) ||
    value.type !== 'signal' ||
    !('message' in value) ||
    !value.message ||
    typeof value.message !== 'object' ||
    !('type' in value.message) ||
    !('sessionId' in value.message) ||
    value.message.sessionId !== expectedSessionId
  ) {
    return null
  }
  const message = value.message
  if (
    (message.type === 'offer' || message.type === 'answer') &&
    'sdp' in message &&
    typeof message.sdp === 'string'
  ) {
    return { type: message.type, sessionId: expectedSessionId, sdp: message.sdp }
  }
  if (
    message.type === 'ice-candidate' &&
    'candidate' in message &&
    typeof message.candidate === 'string' &&
    'sdpMid' in message &&
    typeof message.sdpMid === 'string'
  ) {
    return {
      type: message.type,
      sessionId: expectedSessionId,
      candidate: message.candidate,
      sdpMid: message.sdpMid
    }
  }
  if (
    message.type === 'ice-complete' ||
    message.type === 'direct-ready' ||
    message.type === 'direct-close'
  ) {
    return { type: message.type, sessionId: expectedSessionId }
  }
  return null
}
