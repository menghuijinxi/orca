import type { DirectAccountStatus } from './desktop-contract'
import { serverOrigin } from './account-api'
import { inviteProof, type GuestAccess } from './direct-access'

export type DesktopDirectAccount = {
  websocketUrl: string
  loginCode: string
  deviceName: string
  server: string
  userId?: number
}

const loginCode = process.env.ORCA_SELF_HOSTED_RELAY_LOGIN_CODE?.trim()
const websocketUrl = process.env.ORCA_SELF_HOSTED_RELAY_WEBSOCKET_URL?.trim()
let account: DesktopDirectAccount | null =
  loginCode && websocketUrl
    ? {
        websocketUrl,
        loginCode,
        deviceName: process.env.ORCA_SELF_HOSTED_RELAY_DEVICE_NAME?.trim() || 'Orca Desktop',
        server: websocketUrl.replace(/^ws/, 'http')
      }
    : null
let required = Boolean(loginCode || websocketUrl)
const listeners = new Set<() => void>()
const sockets = new Set<{ terminate(): void }>()
const stats = { hostId: '', state: 'offline', sent: 0, received: 0, error: '' }
let invitation: { proof: string; expiresAt: number } | null = null

export function trustedSignalOrigin(url: string): string {
  return serverOrigin(url, 'ws')
}

export const desktopDirect = {
  guests: [] as GuestAccess[],
  invite(proof: string) {
    invitation = { proof, expiresAt: Date.now() + 300_000 }
  },
  revoke(proof: string) {
    if (invitation?.proof === proof) {
      invitation = null
    }
  },
  consumeInvite(grant: string, code: string) {
    if (
      !invitation ||
      invitation.expiresAt < Date.now() ||
      grant !== `guest:${invitation.proof}` ||
      invitation.proof !== inviteProof(code)
    ) {
      throw new Error('配对码无效或已被使用')
    }
    invitation = null
  },
  status(): DirectAccountStatus {
    return {
      ...stats,
      server: account?.server ?? '',
      device: account?.deviceName ?? '',
      userId: account?.userId
    }
  },
  account: () => account,
  required: () => required,
  set(next: DesktopDirectAccount | null) {
    invitation = null
    required = true
    account = next
    stats.error = ''
    for (const socket of Array.from(sockets)) {
      socket.terminate()
    }
    listeners.forEach((listener) => listener())
  },
  watch(listener: () => void) {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
  sockets,
  stats,
  count(sent: number, received: number) {
    stats.sent += sent
    stats.received += received
  }
}
