import { sha256 } from '@noble/hashes/sha256'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils'
import { requestAccount, serverOrigin, SELF_HOSTED_RELAY_DEFAULT_HTTP_URL } from './account-api'
import { deriveSelfHostedRelayHostId } from './host-id'

export type DirectHost = { hostId: string; deviceName: string; publicKeyB64: string }
export type DirectGuest = { proof: string; deviceName: string }
export type DirectLogin = {
  deviceName: string
  websocketUrl: string
  loginCode: string
  userId?: number
}
export type GuestAccess = {
  deviceName: string
  hostDeviceName: string
  hostPublicKeyB64: string
  websocketUrl: string
  hostId: string
  proof: string
  pairingToken: string
}
export type DirectAccess = GuestAccess | DirectLogin

function readHost(value: unknown): DirectHost {
  const host = value as DirectHost
  let validKey = false
  if (host && typeof host.publicKeyB64 === 'string') {
    try {
      const decoded = atob(host.publicKeyB64)
      validKey = decoded.length === 32 && btoa(decoded) === host.publicKeyB64
    } catch {
      validKey = false
    }
  }
  if (
    !host ||
    !validKey ||
    host.hostId !== deriveSelfHostedRelayHostId(host.publicKeyB64) ||
    typeof host.deviceName !== 'string' ||
    !host.deviceName
  ) {
    throw new Error('主机身份验证失败')
  }
  return { hostId: host.hostId, deviceName: host.deviceName, publicKeyB64: host.publicKeyB64 }
}

export function loginProof(account: DirectLogin) {
  return { loginCode: account.loginCode, deviceName: account.deviceName }
}

export async function listDirectDevices(server: string, account: DirectLogin, hostId?: string) {
  const result = await requestAccount(server, 'relay/devices', { ...loginProof(account), hostId })
  if (!Array.isArray(result.hosts) || !Array.isArray(result.guests)) {
    throw new Error('请升级自建服务端后再连接')
  }
  const guests: DirectGuest[] = result.guests.map((guest) => {
    if (!guest || !/^[0-9a-f]{64}$/.test(guest.proof) || typeof guest.deviceName !== 'string') {
      throw new Error('无效的访客记录')
    }
    return { proof: guest.proof, deviceName: guest.deviceName }
  })
  return { hosts: result.hosts.map(readHost), guests }
}

export function inviteProof(code: string): string {
  if (!/^[0-9a-f]{24}$/.test(code)) {
    throw new Error('请使用电脑上生成的 24 位 Orca P2P 配对码')
  }
  return bytesToHex(sha256(utf8ToBytes(`orca-signal-v1:${code}`)))
}

export function parseDirectInvite(
  input: string,
  defaultServer = SELF_HOSTED_RELAY_DEFAULT_HTTP_URL
) {
  const text = input.trim()
  if (text.length > 2048) {
    throw new Error('无效的 Orca P2P 配对码')
  }
  let server = defaultServer
  let hostId: string | null = null
  let code = text
  if (text.startsWith('orca-p2p://pair?')) {
    const params = new URLSearchParams(text.slice('orca-p2p://pair?'.length))
    server = params.get('server') ?? ''
    hostId = params.get('host')
    code = params.get('code') ?? ''
    if (!hostId || !/^orca-[0-9a-f]{64}$/.test(hostId)) {
      throw new Error('二维码中缺少主机标识')
    }
  }
  code = code.replace(/[\s-]/g, '').toLowerCase()
  inviteProof(code)
  return { server: serverOrigin(server, 'http'), hostId, code }
}

export function encodeDirectInvite(server: string, hostId: string, code: string): string {
  return `orca-p2p://pair?server=${encodeURIComponent(serverOrigin(server, 'http'))}&host=${hostId}&code=${code}`
}

export async function redeemDirectInvite(
  input: string,
  deviceName: string,
  defaultServer = SELF_HOSTED_RELAY_DEFAULT_HTTP_URL
) {
  const { server, hostId, code } = parseDirectInvite(input, defaultServer)
  const proof = inviteProof(code)
  const result = await requestAccount(server, 'relay/guests/redeem', { proof, deviceName })
  const host = readHost(result.host)
  if (
    (hostId && host.hostId !== hostId) ||
    typeof result.pairingToken !== 'string' ||
    !/^[0-9a-f]{64}$/i.test(result.pairingToken) ||
    typeof result.websocketUrl !== 'string'
  ) {
    throw new Error('配对信息与目标服务器或电脑不一致')
  }
  const access: GuestAccess = {
    deviceName,
    hostDeviceName: host.deviceName,
    hostPublicKeyB64: host.publicKeyB64,
    proof,
    pairingToken: result.pairingToken,
    hostId: host.hostId,
    websocketUrl: serverOrigin(result.websocketUrl, 'ws')
  }
  if (new URL(access.websocketUrl).hostname !== new URL(server).hostname) {
    throw new Error('配对信息与目标服务器不一致')
  }
  return { host, access, code }
}

export function directEndpoint(access: DirectAccess): string {
  const origin = serverOrigin(access.websocketUrl, 'ws')
  if ('pairingToken' in access) {
    return `${origin}/p2p/guest/${access.proof}`
  }
  if (!Number.isSafeInteger(access.userId) || !access.userId || access.userId < 1) {
    throw new Error('请重新登录自建账号')
  }
  return `${origin}/p2p/owner/${access.userId}`
}

export function resolveDirectAccess(
  endpoint: string,
  publicKey: string,
  account: DirectLogin | null,
  guests: GuestAccess[]
): DirectAccess | null {
  const hostId = deriveSelfHostedRelayHostId(publicKey)
  const guest = guests.find(
    (entry) => entry.hostId === hostId && directEndpoint(entry) === endpoint
  )
  if (guest) {
    return guest
  }
  return account?.userId && directEndpoint(account) === endpoint ? account : null
}

export function parseGuestAccess(raw: string): GuestAccess[] {
  const entries: GuestAccess[] = JSON.parse(raw)
  if (
    !Array.isArray(entries) ||
    !entries.every(
      (entry) =>
        entry &&
        typeof entry.deviceName === 'string' &&
        entry.deviceName.length > 0 &&
        typeof entry.hostDeviceName === 'string' &&
        entry.hostDeviceName.length > 0 &&
        typeof entry.hostPublicKeyB64 === 'string' &&
        deriveSelfHostedRelayHostId(entry.hostPublicKeyB64) === entry.hostId &&
        /^orca-[0-9a-f]{64}$/.test(entry.hostId) &&
        /^[0-9a-f]{64}$/.test(entry.proof) &&
        /^[0-9a-f]{64}$/i.test(entry.pairingToken) &&
        serverOrigin(entry.websocketUrl, 'ws') === entry.websocketUrl
    )
  ) {
    throw new Error('无法读取已配对电脑凭据')
  }
  return entries
}
