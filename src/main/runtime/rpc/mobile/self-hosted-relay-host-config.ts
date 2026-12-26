import type { MobileSocketWiring } from './mobile-socket-wiring'

export type SelfHostedRelayHostOptions = {
  websocketUrl: string
  loginCode: string
  hostId: string
  deviceName: string
  wiring: MobileSocketWiring
  onTraffic?: (sent: number, received: number) => void
  onPeerFailure?: (reason: string) => void
  onState?: (state: 'connecting' | 'connected' | 'failed' | 'closed', detail?: string) => void
}
