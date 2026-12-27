export type DirectAccountRequest =
  | { action: 'status' | 'logout' | 'create' | 'devices' }
  | {
      action: 'login' | 'register'
      server: string
      login: string
      password: string
      email: string
      phone: string
    }
  | { action: 'redeem'; code: string }
  | { action: 'revoke'; proof: string }
  | { action: 'connect'; hostId: string }

export type DirectAccountStatus = {
  server: string
  device: string
  userId?: number
  hostId: string
  state: string
  sent: number
  received: number
  error: string
  code?: string
  inviteUrl?: string
  hosts?: { hostId: string; deviceName: string; publicKeyB64: string }[]
  guests?: { proof: string; deviceName: string }[]
}
