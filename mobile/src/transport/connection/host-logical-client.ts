import { AppState, Platform } from 'react-native'
import { setKeptBotsRevoked } from '../../bots/hosts/kept-server-bot-listings'
import { processDeviceStore } from '../../device-store/device-store'
import { connect } from '../rpc/direct-rpc-connect'
import type { RpcClient } from '../rpc/rpc-client-contract'
import { createStableLogicalRpcClient } from './stable-logical-rpc-client'
import type { ConnectionLogSink } from '../../diagnostics/connection/connection-log-types'
import type { HostProfile } from '../../host-catalog/host-profile'
import { directPathForEndpoint } from '../relay/mobile-direct-endpoint-probe'
import { startMobileEndpointLifecycle } from './mobile-endpoint-lifecycle'
import { watchHostRevocation } from './host-revocation-watch'
import {
  setHostPairingRefused,
  setHostReachesOffLan,
  setHostUsesRelay
} from '../../host-descriptors/direct-pairing-installations'
import { clearPersistedHostInstallation } from '../../host-descriptors/host-descriptor-persistence'
import { isTailscaleEndpoint } from '../../../../src/shared/remote-runtime/remote-runtime-tailscale-hint'
import { createUndialableDirectClient, skipsDirectEndpoint } from './undialable-direct-endpoint'
import { readvertiseOnPageChange } from './mobile-runtime-capability-negotiation'
import { watchHostDeviceKeyMigration } from '../../pairing/mobile-host-device-key-migration'
import { prepareMobileDeviceKeyAuthSession } from '../encryption/mobile-device-key-auth-session'
import { directSocketFactory } from '../p2p/self-hosted-direct-socket'
import { readSelfHostedRelayAccount } from '../p2p/self-hosted-relay-account'
import { resolveDirectAccess } from '../../../../src/shared/remote-runtime/self-hosted/direct-access'

export function openHostLogicalClient(
  host: HostProfile,
  onLog: ConnectionLogSink,
  options?: { previouslyConnected?: boolean }
): RpcClient {
  const relayAccount = Platform.OS === 'web' ? null : readSelfHostedRelayAccount()
  const selfHostedAccount = relayAccount?.state === 'ready' ? relayAccount.account : null
  let selfHostedEndpoint = false
  try {
    const parsedEndpoint = new URL(host.endpoint)
    selfHostedEndpoint = Platform.OS !== 'web' && parsedEndpoint.pathname.startsWith('/p2p/')
  } catch {
    selfHostedEndpoint = false
  }
  const directUnavailable =
    Platform.OS !== 'web' &&
    selfHostedEndpoint &&
    (!relayAccount ||
      relayAccount.state !== 'ready' ||
      !resolveDirectAccess(
        host.endpoint,
        host.publicKeyB64,
        relayAccount.account,
        relayAccount.guests
      ))
  // Keep app-visible RPC/subscription identity stable while replacing physical sockets.
  // Web runs no relay supervisor, so it must keep dialing whatever endpoint it has.
  const logical = createStableLogicalRpcClient(
    directUnavailable || (!selfHostedAccount && Platform.OS !== 'web' && skipsDirectEndpoint(host))
      ? createUndialableDirectClient()
      : connect(host.endpoint, host.deviceToken, host.publicKeyB64, {
          onLog,
          hostId: host.id,
          previouslyConnected: options?.previouslyConnected,
          ...(selfHostedEndpoint
            ? {
                createSocket: directSocketFactory(
                  resolveDirectAccess(
                    host.endpoint,
                    host.publicKeyB64,
                    selfHostedAccount,
                    relayAccount?.guests ?? []
                  )!,
                  host.publicKeyB64
                )
              }
            : {}),
          prepareDeviceKeyAuth:
            Platform.OS === 'web'
              ? undefined
              : (allowDeviceKey) =>
                  prepareMobileDeviceKeyAuthSession({
                    hostId: host.id,
                    allowDeviceKey,
                    deviceToken: host.deviceToken
                  })
        }),
    selfHostedEndpoint ? 'self-hosted-direct' : directPathForEndpoint(host.endpoint)
  )
  if (Platform.OS === 'web') {
    return logical
  }

  setHostReachesOffLan(
    host.id,
    selfHostedEndpoint || host.relay !== undefined || isTailscaleEndpoint(host.endpoint)
  )
  setHostUsesRelay(host.id, !selfHostedEndpoint && host.relay !== undefined)
  const endpointLifecycle =
    selfHostedEndpoint || directUnavailable
      ? null
      : startMobileEndpointLifecycle(logical, host, onLog)
  let wasBackgrounded = AppState.currentState === 'background'
  endpointLifecycle?.setForeground(AppState.currentState === 'active', false)
  const appStateSubscription = endpointLifecycle
    ? AppState.addEventListener('change', (state) => {
        if (state === 'background') {
          wasBackgrounded = true
        }
        const active = state === 'active'
        const fromBackground = active && wasBackgrounded
        if (active) {
          wasBackgrounded = false
        }
        endpointLifecycle.setForeground(active, fromBackground)
      })
    : null
  // A definite revocation: cached screens go at once and stay gone until the desktop accepts this
  // phone again; drafts stay until the host is removed.
  const stopPageCapabilities = readvertiseOnPageChange(host.id, logical)
  const stopDeviceKeyMigration = watchHostDeviceKeyMigration(host.id, logical)
  const stopRevocationWipe = watchHostRevocation(logical, (revoked) => {
    const store = processDeviceStore()
    store.fenceHostCache(host.id, revoked)
    setKeptBotsRevoked(host.id, revoked)
    setHostPairingRefused(host.id, revoked)
    if (revoked) {
      void clearPersistedHostInstallation(host.id)
      void store.wipeHost(host.id, ['cache']).catch(() => undefined)
    }
  })
  const closeLogical = logical.close
  logical.close = () => {
    stopRevocationWipe()
    stopDeviceKeyMigration()
    stopPageCapabilities()
    appStateSubscription?.remove()
    endpointLifecycle?.stop()
    closeLogical()
  }
  logical.setHeld = (held) => endpointLifecycle?.setHeld?.(held)
  logical.notifyDemand = () => endpointLifecycle?.demand?.()
  const notifyLogicalForeground = logical.notifyForeground
  logical.notifyForeground = (reason = 'focus') => {
    // Foreground nudges probe/replace; re-entering setForeground would suspend healthy relays.
    endpointLifecycle?.nudge(reason)
    notifyLogicalForeground(reason)
  }
  return logical
}
