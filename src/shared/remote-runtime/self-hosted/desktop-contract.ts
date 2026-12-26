export type DirectAccountRequest =
  | { action: 'status' | 'logout' | 'create' }
  | {
      action: 'login' | 'register'
      server: string
      login: string
      password: string
      email: string
      phone: string
    }
  | { action: 'redeem'; code: string }
  | { action: 'revoke'; viewerUserId: number }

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
}
