import { cleanCloudServiceOrigin } from '../../network/cloud-service-url'

export type MobilePairingRelaySettings = {
  /** Relay codes also offer a Wi‑Fi/Tailscale path, which opens the pairing listener to the network; false pairs over Relay only. */
  mobilePairingRelayLocalPath?: boolean
  /** Optional self-hosted Relay director origin. Empty restores the Orca-hosted default. */
  mobilePairingRelayDirectorUrl?: string | null
}

export function resolveMobilePairingRelayDirectorUrl(
  value: string | null | undefined,
  allowLoopbackHttp: boolean
): string | null {
  return cleanCloudServiceOrigin(value ?? undefined, allowLoopbackHttp)
}
