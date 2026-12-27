import { bytesToHex } from '@noble/hashes/utils'
import { RTCPeerConnection } from 'react-native-webrtc'
import {
  SELF_HOSTED_ICE_SERVERS,
  type SelfHostedPeerConnection
} from '../../../../src/shared/remote-runtime/self-hosted/direct-peer-session'
import { createDirectViewer } from '../../../../src/shared/remote-runtime/self-hosted/direct-viewer'
import { deriveSelfHostedRelayHostId } from '../../../../src/shared/remote-runtime/self-hosted/host-id'
import { randomSecureBytes } from '../../platform/random-secure-bytes'
import type { DirectAccess } from '../../../../src/shared/remote-runtime/self-hosted/direct-access'
import { directTraffic } from './traffic'

export function directSocketFactory(access: DirectAccess, publicKey: string) {
  const hostId = deriveSelfHostedRelayHostId(publicKey)
  return (): WebSocket => {
    const peer = new RTCPeerConnection({
      iceServers: SELF_HOSTED_ICE_SERVERS.map(({ urls }) => ({ urls }))
    })
    return createDirectViewer(
      {
        deviceName: access.deviceName,
        websocketUrl: access.websocketUrl,
        hostId,
        ...('pairingToken' in access
          ? { pairingToken: access.pairingToken }
          : { loginCode: access.loginCode }),
        onTraffic: directTraffic.count,
        onFailure: directTraffic.fail
      },
      bytesToHex(randomSecureBytes(24)),
      peer as unknown as SelfHostedPeerConnection,
      (url) => new WebSocket(url)
    ) as unknown as WebSocket
  }
}
