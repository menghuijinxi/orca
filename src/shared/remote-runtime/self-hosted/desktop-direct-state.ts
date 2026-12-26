import type { DirectAccountStatus } from './desktop-contract'
import { serverOrigin } from './account-api'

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

export function trustedSignalOrigin(url: string): string {
  return serverOrigin(url, 'ws')
}

export const desktopDirect = {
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
