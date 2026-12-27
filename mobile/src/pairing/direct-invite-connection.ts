import { enrollDirectDevice } from '../../../src/shared/remote-runtime/self-hosted/direct-enrollment'
import {
  inviteProof,
  parseDirectInvite,
  redeemDirectInvite,
  type DirectAccess,
  type DirectHost,
  type DirectLogin
} from '../../../src/shared/remote-runtime/self-hosted/direct-access'
import type { DataChannelWebSocket } from '../../../src/shared/remote-runtime/self-hosted/datachannel-websocket'
import { randomSecureBytes } from '../platform/random-secure-bytes'
import { directSocketFactory } from '../transport/p2p/self-hosted-direct-socket'
import {
  readSelfHostedRelayAccount,
  saveGuestAccess
} from '../transport/p2p/self-hosted-relay-account'

export async function connectDirectInvite(
  input: string | { host: DirectHost; account: DirectLogin },
  deviceName = readSelfHostedRelayAccount().account?.deviceName ?? 'Orca Mobile'
) {
  let host: DirectHost
  let access: DirectAccess
  let code = ''
  if (typeof input === 'string') {
    const parsed = parseDirectInvite(input)
    code = parsed.code
    const saved = readSelfHostedRelayAccount().guests.find(
      (entry) => entry.proof === inviteProof(code)
    )
    if (saved) {
      access = saved
      host = {
        hostId: saved.hostId,
        deviceName: saved.hostDeviceName,
        publicKeyB64: saved.hostPublicKeyB64
      }
    } else {
      const redeemed = await redeemDirectInvite(input, deviceName)
      host = redeemed.host
      access = redeemed.access
      await saveGuestAccess(redeemed.access)
    }
  } else {
    host = input.host
    access = input.account
  }
  const createSocket = directSocketFactory(access, host.publicKeyB64)
  const offer = await enrollDirectDevice(
    host,
    access,
    code,
    'mobile',
    randomSecureBytes,
    () => createSocket() as unknown as DataChannelWebSocket
  )
  return { offer, createSocket }
}
