import {
  loginDirectAccount,
  serverOrigin
} from '../../../../src/shared/remote-runtime/self-hosted/account-api'
import {
  readPairingKeychainItem,
  writePairingKeychainItem
} from '../../host-credentials/pairing-keychain'
import type { GuestAccess } from '../../../../src/shared/remote-runtime/self-hosted/direct-access'

const ACCOUNT_KEY = 'orca.self-hosted-relay.account.v1'

export type SelfHostedRelayAccount = {
  httpUrl: string
  websocketUrl: string
  loginCode: string
  deviceName: string
  userId?: number
}
const GUESTS_KEY = 'orca.self-hosted-relay.guests.v1'

type AccountLoadState = 'pending' | 'ready' | 'failed' | 'signed-out'

let account: SelfHostedRelayAccount | null = null
let guests: GuestAccess[] = []
let loadState: AccountLoadState = 'pending'
let loadPromise: Promise<void> | null = null
const watchers = new Set<() => void>()

export function watchSelfHostedRelayAccount(listener: () => void): () => void {
  watchers.add(listener)
  return () => {
    watchers.delete(listener)
  }
}

export function preloadSelfHostedRelayAccount(): Promise<void> {
  if (loadPromise) {
    return loadPromise
  }
  loadPromise = Promise.all([
    readPairingKeychainItem(ACCOUNT_KEY),
    readPairingKeychainItem(GUESTS_KEY)
  ])
    .then(([raw, rawGuests]) => {
      if (rawGuests) {
        guests = JSON.parse(rawGuests) as GuestAccess[]
      }
      account = raw ? parseAccount(raw) : null
      loadState = !raw || raw === 'signed-out' ? 'signed-out' : account ? 'ready' : 'failed'
    })
    .catch(() => {
      account = null
      loadState = 'failed'
    })
  return loadPromise
}

export function readSelfHostedRelayAccount(): {
  state: AccountLoadState
  account: SelfHostedRelayAccount | null
  guests: GuestAccess[]
} {
  return { state: loadState, account, guests }
}

export async function preventCloudPairingRecovery(): Promise<boolean> {
  await preloadSelfHostedRelayAccount()
  return account !== null || loadState !== 'ready'
}

export async function signInSelfHostedRelayAccount(input: {
  httpUrl: string
  loginName: string
  password: string
  deviceName: string
  register?: { username: string; email: string; phone: string }
}): Promise<SelfHostedRelayAccount> {
  await preloadSelfHostedRelayAccount()
  const nextAccount = await loginDirectAccount({ ...input, clientKind: 'mobile' })
  await writePairingKeychainItem(ACCOUNT_KEY, JSON.stringify(nextAccount))
  account = nextAccount
  loadState = 'ready'
  watchers.forEach((listener) => listener())
  return nextAccount
}

export async function clearSelfHostedRelayAccount(): Promise<void> {
  await preloadSelfHostedRelayAccount()
  await writePairingKeychainItem(ACCOUNT_KEY, 'signed-out')
  account = null
  loadState = 'signed-out'
  watchers.forEach((listener) => listener())
}

export async function saveGuestAccess(access: GuestAccess): Promise<void> {
  await preloadSelfHostedRelayAccount()
  guests = [...guests.filter((entry) => entry.hostId !== access.hostId), access]
  await writePairingKeychainItem(GUESTS_KEY, JSON.stringify(guests))
  watchers.forEach((listener) => listener())
}

export async function removeGuestAccess(hostId: string): Promise<void> {
  await preloadSelfHostedRelayAccount()
  guests = guests.filter((entry) => entry.hostId !== hostId)
  await writePairingKeychainItem(GUESTS_KEY, JSON.stringify(guests))
  watchers.forEach((listener) => listener())
}

function parseAccount(raw: string): SelfHostedRelayAccount | null {
  try {
    const value: unknown = JSON.parse(raw)
    if (
      !value ||
      typeof value !== 'object' ||
      !('httpUrl' in value) ||
      typeof value.httpUrl !== 'string' ||
      !('websocketUrl' in value) ||
      typeof value.websocketUrl !== 'string' ||
      !('loginCode' in value) ||
      typeof value.loginCode !== 'string' ||
      value.loginCode.length === 0 ||
      !('deviceName' in value) ||
      typeof value.deviceName !== 'string' ||
      value.deviceName.length === 0
    ) {
      return null
    }
    const httpUrl = serverOrigin(value.httpUrl, 'http')
    const websocketUrl = serverOrigin(value.websocketUrl, 'ws')
    if (new URL(httpUrl).hostname !== new URL(websocketUrl).hostname) {
      return null
    }
    return {
      httpUrl,
      websocketUrl,
      userId: 'userId' in value && typeof value.userId === 'number' ? value.userId : undefined,
      loginCode: value.loginCode,
      deviceName: value.deviceName
    }
  } catch {
    return null
  }
}
