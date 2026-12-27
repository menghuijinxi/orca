import type { SelfHostedDirectSignal } from '../../../../shared/remote-runtime/self-hosted/direct-peer-session'

export function isSelfHostedRelayHello(value: unknown): value is {
  type: 'relay-hello'
  ok: boolean
  transport?: string
  serverDataRelay?: boolean
  code?: string
} {
  return !!value && typeof value === 'object' && 'type' in value && value.type === 'relay-hello'
}

export function extractSelfHostedSignal(value: unknown): SelfHostedDirectSignal | null {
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
    typeof value.message.sessionId !== 'string'
  ) {
    return null
  }
  const message = value.message as Record<string, unknown>
  const sessionId = message.sessionId
  if (typeof sessionId !== 'string' || typeof message.type !== 'string') {
    return null
  }
  if ((message.type === 'offer' || message.type === 'answer') && typeof message.sdp === 'string') {
    return { type: message.type, sessionId, sdp: message.sdp }
  }
  if (
    message.type === 'ice-candidate' &&
    typeof message.candidate === 'string' &&
    typeof message.sdpMid === 'string'
  ) {
    return {
      type: message.type,
      sessionId,
      candidate: message.candidate,
      sdpMid: message.sdpMid
    }
  }
  if (
    message.type === 'ice-complete' ||
    message.type === 'direct-ready' ||
    message.type === 'direct-close'
  ) {
    return { type: message.type, sessionId }
  }
  return null
}
