import type { MobileSocketWiring } from './mobile-socket-wiring'
import type { DeviceRegistry } from '../server/pairing/device-registry'
import type { E2EEKeypair } from '../server/pairing/e2ee-keypair'

export type SelfHostedRelayHostOptions = {
  websocketUrl: string
  loginCode: string
  hostId: string
  deviceName: string
  wiring: MobileSocketWiring
  userId?: number
  deviceRegistry: DeviceRegistry
  e2eeKeypair: E2EEKeypair
  onTraffic?: (sent: number, received: number) => void
  onPeerFailure?: (reason: string) => void
  onState?: (state: 'connecting' | 'connected' | 'failed' | 'closed', detail?: string) => void
}
