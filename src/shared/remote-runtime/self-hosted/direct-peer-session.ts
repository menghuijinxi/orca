import { DIRECT_LARGE_RECEIVE_PROTOCOL, frameDirectChannel } from './framed-data-channel'

export const SELF_HOSTED_DIRECT_DATA_CHANNEL_LABEL = 'orca-remote-v2'
export const SELF_HOSTED_DESKTOP_STUN_URL = 'stun:stun.cloudflare.com:3478'
export const SELF_HOSTED_ICE_SERVERS = [
  { urls: SELF_HOSTED_DESKTOP_STUN_URL },
  { urls: 'stun:stun.l.google.com:19302' }
]

export type SelfHostedDirectSignal =
  | { type: 'offer'; sessionId: string; sdp: string }
  | { type: 'answer'; sessionId: string; sdp: string }
  | { type: 'ice-candidate'; sessionId: string; candidate: string; sdpMid: string }
  | { type: 'ice-complete'; sessionId: string }
  | { type: 'direct-ready'; sessionId: string }
  | { type: 'direct-close'; sessionId: string }
  | { type: 'keepalive' }

export type SelfHostedPeerConnection = {
  onicecandidate:
    | ((event: { candidate: { candidate: string; sdpMid: string | null } | null }) => void)
    | null
  ondatachannel: ((event: { channel: SelfHostedDataChannel }) => void) | null
  onconnectionstatechange: (() => void) | null
  readonly connectionState: string
  readonly localDescription: { type: string; sdp: string } | null
  createDataChannel: (
    label: string,
    options?: { ordered?: boolean; protocol?: string }
  ) => SelfHostedDataChannel
  createOffer: () => Promise<{ type: string; sdp: string }>
  createAnswer: () => Promise<{ type: string; sdp: string }>
  setLocalDescription: (description: { type: string; sdp: string }) => Promise<void>
  setRemoteDescription: (description: { type: string; sdp: string }) => Promise<void>
  addIceCandidate: (candidate: { candidate: string; sdpMid: string }) => Promise<void>
  close: () => void
}

export type SelfHostedDataChannel = {
  readonly label: string
  readonly protocol?: string
  readonly readyState: string
  readonly bufferedAmount: number
  bufferedAmountLowThreshold?: number
  onbufferedamountlow?: (() => void) | null
  onopen: (() => void) | null
  onmessage: ((event: { data: unknown }) => void) | null
  onclose: (() => void) | null
  onerror: ((event: unknown) => void) | null
  send: (data: string | ArrayBuffer | ArrayBufferView) => void
  ping?: () => void
  onpong?: () => void
  close: () => void
}

export type SelfHostedDirectPeerSessionOptions = {
  peer: SelfHostedPeerConnection
  sessionId: string
  role: 'offerer' | 'answerer'
  sendSignal: (signal: SelfHostedDirectSignal) => void
  onChannel: (channel: SelfHostedDataChannel) => void
  onFailure: (reason: 'ice_failed' | 'ice_timeout' | 'datachannel_failed' | 'signal_failed') => void
  onTraffic?: (sent: number, received: number) => void
  timeoutMs?: number
}

export class SelfHostedDirectPeerSession {
  private readonly pendingCandidates: { candidate: string; sdpMid: string }[] = []
  private channel: SelfHostedDataChannel | null = null
  private remoteDescriptionSet = false
  private closed = false
  private readonly deadline: ReturnType<typeof setTimeout>

  constructor(private readonly options: SelfHostedDirectPeerSessionOptions) {
    this.deadline = setTimeout(() => this.fail('ice_timeout'), options.timeoutMs ?? 12_000)
    options.peer.onicecandidate = ({ candidate }) => {
      if (this.closed) {
        return
      }
      try {
        if (candidate) {
          if (candidate.sdpMid === null) {
            this.fail('signal_failed')
            return
          }
          options.sendSignal({
            type: 'ice-candidate',
            sessionId: options.sessionId,
            candidate: candidate.candidate.replace(/^a=/, ''),
            sdpMid: candidate.sdpMid
          })
        } else {
          options.sendSignal({ type: 'ice-complete', sessionId: options.sessionId })
        }
      } catch {
        this.fail('signal_failed')
      }
    }
    options.peer.onconnectionstatechange = () => {
      if (options.peer.connectionState === 'failed') {
        this.fail('ice_failed')
      }
    }
    options.peer.ondatachannel = ({ channel }) => this.acceptChannel(channel)
  }

  async startOfferer(): Promise<void> {
    if (this.options.role !== 'offerer' || this.closed) {
      return
    }
    try {
      this.acceptChannel(
        this.options.peer.createDataChannel(SELF_HOSTED_DIRECT_DATA_CHANNEL_LABEL, {
          ordered: true,
          protocol: DIRECT_LARGE_RECEIVE_PROTOCOL
        })
      )
      const offer = await this.options.peer.createOffer()
      await this.options.peer.setLocalDescription(offer)
      const local = this.options.peer.localDescription
      if (!local || local.type !== 'offer') {
        this.fail('signal_failed')
        return
      }
      this.options.sendSignal({
        type: 'offer',
        sessionId: this.options.sessionId,
        sdp: local.sdp
      })
    } catch {
      this.fail('signal_failed')
    }
  }

  async handleSignal(signal: SelfHostedDirectSignal): Promise<void> {
    if (this.closed || signal.type === 'keepalive') {
      return
    }
    if (signal.sessionId !== this.options.sessionId) {
      this.fail('signal_failed')
      return
    }
    if (signal.type === 'direct-close') {
      this.close(false)
      return
    }
    if (signal.type === 'ice-complete' || signal.type === 'direct-ready') {
      return
    }
    if (signal.type === 'ice-candidate') {
      const candidate = { candidate: signal.candidate, sdpMid: signal.sdpMid }
      if (!this.remoteDescriptionSet) {
        this.pendingCandidates.push(candidate)
        return
      }
      try {
        await this.options.peer.addIceCandidate(candidate)
      } catch {
        this.fail('signal_failed')
      }
      return
    }
    if (
      (signal.type === 'offer' && this.options.role !== 'answerer') ||
      (signal.type === 'answer' && this.options.role !== 'offerer')
    ) {
      this.fail('signal_failed')
      return
    }
    try {
      if (signal.type !== 'offer' && signal.type !== 'answer') {
        this.fail('signal_failed')
        return
      }
      await this.options.peer.setRemoteDescription({
        type: signal.type,
        sdp: signal.sdp
      })
      this.remoteDescriptionSet = true
      for (const candidate of this.pendingCandidates.splice(0)) {
        await this.options.peer.addIceCandidate(candidate)
      }
      if (signal.type === 'offer') {
        const answer = await this.options.peer.createAnswer()
        await this.options.peer.setLocalDescription(answer)
        const local = this.options.peer.localDescription
        if (!local || local.type !== 'answer') {
          this.fail('signal_failed')
          return
        }
        this.options.sendSignal({
          type: 'answer',
          sessionId: this.options.sessionId,
          sdp: local.sdp
        })
      }
    } catch {
      this.fail('signal_failed')
    }
  }

  markSecureReady(): void {
    if (!this.closed && this.channel?.readyState === 'open') {
      this.options.sendSignal({ type: 'direct-ready', sessionId: this.options.sessionId })
    }
  }

  close(notifyPeer = true): void {
    if (this.closed) {
      return
    }
    this.closed = true
    clearTimeout(this.deadline)
    if (notifyPeer) {
      try {
        this.options.sendSignal({ type: 'direct-close', sessionId: this.options.sessionId })
      } catch {
        // Signaling may already be closed; the data channel is still torn down locally.
      }
    }
    this.channel?.close()
    this.options.peer.close()
  }

  private acceptChannel(channel: SelfHostedDataChannel): void {
    if (channel.label !== SELF_HOSTED_DIRECT_DATA_CHANNEL_LABEL || this.channel || this.closed) {
      channel.close()
      if (!this.closed) {
        this.fail('datachannel_failed')
      }
      return
    }
    this.channel = channel
    const opened = () => {
      if (this.closed || this.channel !== channel) {
        return
      }
      clearTimeout(this.deadline)
      channel.onopen = null
      this.channel = frameDirectChannel(
        channel,
        this.options.role === 'answerer',
        this.options.onTraffic
      )
      this.options.onChannel(this.channel)
    }
    channel.onopen = opened
    channel.onclose = () => {
      if (!this.closed) {
        this.fail('datachannel_failed')
      }
    }
    channel.onerror = () => this.fail('datachannel_failed')
    if (channel.readyState === 'open') {
      opened()
    }
  }

  private fail(reason: Parameters<SelfHostedDirectPeerSessionOptions['onFailure']>[0]): void {
    if (this.closed) {
      return
    }
    this.close(false)
    this.options.onFailure(reason)
  }
}
