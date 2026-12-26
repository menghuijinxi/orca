import { describe, expect, it, vi } from 'vitest'
import {
  SELF_HOSTED_DIRECT_DATA_CHANNEL_LABEL,
  SelfHostedDirectPeerSession,
  type SelfHostedDataChannel,
  type SelfHostedDirectSignal,
  type SelfHostedPeerConnection
} from './direct-peer-session'

function fakeChannel(): SelfHostedDataChannel {
  return {
    label: SELF_HOSTED_DIRECT_DATA_CHANNEL_LABEL,
    readyState: 'connecting',
    bufferedAmount: 0,
    onopen: null,
    onmessage: null,
    onclose: null,
    onerror: null,
    send: vi.fn(),
    close: vi.fn()
  }
}

function fakePeer(): SelfHostedPeerConnection {
  const channel = fakeChannel()
  return {
    onicecandidate: null,
    ondatachannel: null,
    onconnectionstatechange: null,
    connectionState: 'new',
    localDescription: { type: 'answer', sdp: 'answer-sdp' },
    createDataChannel: vi.fn(() => channel),
    createOffer: vi.fn(async () => ({ type: 'offer', sdp: 'offer-sdp' })),
    createAnswer: vi.fn(async () => ({ type: 'answer', sdp: 'answer-sdp' })),
    setLocalDescription: vi.fn(async () => {}),
    setRemoteDescription: vi.fn(async () => {}),
    addIceCandidate: vi.fn(async () => {}),
    close: vi.fn()
  }
}

describe('self-hosted direct peer session', () => {
  it('buffers candidates until the remote description arrives', async () => {
    const peer = fakePeer()
    const sendSignal = vi.fn<(signal: SelfHostedDirectSignal) => void>()
    const session = new SelfHostedDirectPeerSession({
      peer,
      sessionId: 'session-1234567890',
      role: 'answerer',
      sendSignal,
      onChannel: vi.fn(),
      onFailure: vi.fn()
    })

    await session.handleSignal({
      type: 'ice-candidate',
      sessionId: 'session-1234567890',
      candidate: 'candidate:1',
      sdpMid: '0'
    })

    expect(peer.addIceCandidate).not.toHaveBeenCalled()
    await session.handleSignal({
      type: 'offer',
      sessionId: 'session-1234567890',
      sdp: 'offer-sdp'
    })

    expect(peer.addIceCandidate).toHaveBeenCalledWith({
      candidate: 'candidate:1',
      sdpMid: '0'
    })
    expect(sendSignal).toHaveBeenCalledWith({
      type: 'answer',
      sessionId: 'session-1234567890',
      sdp: 'answer-sdp'
    })
  })

  it('refuses mismatched sessions and closes without a relay fallback', async () => {
    const peer = fakePeer()
    const onFailure = vi.fn()
    const session = new SelfHostedDirectPeerSession({
      peer,
      sessionId: 'session-1234567890',
      role: 'offerer',
      sendSignal: vi.fn(),
      onChannel: vi.fn(),
      onFailure
    })

    await session.handleSignal({
      type: 'offer',
      sessionId: 'session-0987654321',
      sdp: 'unexpected'
    })

    expect(peer.close).toHaveBeenCalledOnce()
    expect(onFailure).toHaveBeenCalledWith('signal_failed')
  })
})
