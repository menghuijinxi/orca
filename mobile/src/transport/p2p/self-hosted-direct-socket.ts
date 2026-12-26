import { bytesToHex } from '@noble/hashes/utils'
import { RTCPeerConnection } from 'react-native-webrtc'
import {
  SELF_HOSTED_ICE_SERVERS,
  type SelfHostedPeerConnection
} from '../../../../src/shared/remote-runtime/self-hosted/direct-peer-session'
import { createDirectViewer } from '../../../../src/shared/remote-runtime/self-hosted/direct-viewer'
import { deriveSelfHostedRelayHostId } from '../../../../src/shared/remote-runtime/self-hosted/host-id'
import { randomSecureBytes } from '../../platform/random-secure-bytes'
import {
  readSelfHostedRelayAccount,
  type SelfHostedRelayAccount
} from './self-hosted-relay-account'
import { directTraffic } from './traffic'

export function directSocketFactory(account: SelfHostedRelayAccount, publicKey: string) {
  const hostId = deriveSelfHostedRelayHostId(publicKey)
  return (): WebSocket => {
    if (readSelfHostedRelayAccount().account !== account) {
      throw new Error('自建账号已更改，请重新连接')
    }
    const peer = new RTCPeerConnection({
      iceServers: SELF_HOSTED_ICE_SERVERS.map(({ urls }) => ({ urls }))
    })
    return createDirectViewer(
      {
        ...account,
        hostId,
        onTraffic: directTraffic.count,
        onFailure: directTraffic.fail
      },
      bytesToHex(randomSecureBytes(24)),
      peer as unknown as SelfHostedPeerConnection,
      (url) => new WebSocket(url)
    ) as unknown as WebSocket
  }
}
