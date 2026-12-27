import { Platform } from 'react-native'
import { connect, type ConnectOptions } from '../transport/rpc/direct-rpc-connect'
import { resolvePairingHostIdentity, savePairedHost } from '../host-catalog/host-store'
import type { PairingOffer } from '../../../src/shared/remote-runtime/pairing/mobile-relay-pairing-offer'
import { isPairingRelayRpcUnavailable } from './pairing-relay-rpc-unavailable'
import {
  relayCredentialProvision,
  relayPairingEndpointsRead
} from './mobile-relay-pairing-operations'
import type { MobileRelayPairingJournal } from './mobile-relay-pairing-journal'
import {
  clearMobileRelayPairingJournal,
  releaseMobileRelayPairingJournal,
  saveMobileRelayPairingJournal,
  updateMobileRelayPairingJournal
} from './mobile-relay-pairing-journal-store'
import { settleMobileRelayPairingRecovery } from './mobile-relay-pairing-recovery'
import { writeMobileRelayCredentialBundle } from '../host-credentials/mobile-relay-credential-bundle'
import {
  connectMobileRelayForPairing,
  type PairingCandidateClient
} from './mobile-relay-physical-client'
import { attributePairingLogPath } from '../diagnostics/connection/pairing-log-path'
import { resolvePairingInviteThroughDirector } from './mobile-relay-invite-director'
import { createRecoveringPairingRelayCandidate } from './pairing-relay-candidate'
import { createPairingRelayLogger } from '../diagnostics/connection/pairing-relay-log'
import { redactSocketEndpoint } from '../diagnostics/connection/socket-event-debug'
import { assertCommittedInstall } from './pairing-relay-host'
import { recordHostDescriptorFromStatus } from '../host-descriptors/host-descriptor-recorder'
import { exchangePairingTicket } from './pairing-ticket-exchange'
import { registerFreshMobileDeviceKey } from './mobile-device-key-registration'
import {
  assertPairingActive,
  commitDirectPairingResult,
  commitRelayPairingResult
} from './pre-profile-pairing-commit'
import { activateHostDeviceKey } from '../host-credentials/host-device-key-store'
import { assertMobilePairingOffer } from './mobile-pairing-offer-scope'
import * as pairing from './pairing-direct-candidate'
import { createPairingStageDeadline } from './pairing-stage-deadline'
import { createPreProfilePairingJournal } from './pre-profile-pairing-journal'

export type PreProfilePairingAttempt = {
  readonly result: Promise<{ hostId: string }>
  readonly timedOut: boolean
  dispose(): void
}

type Dependencies = {
  connectDirect: typeof connect
  connectRelay: typeof connectMobileRelayForPairing
  resolveInviteDirector: typeof resolvePairingInviteThroughDirector
  resolveHostIdentity: typeof resolvePairingHostIdentity
  savePairedHost: typeof savePairedHost
  saveJournal: typeof saveMobileRelayPairingJournal
  updateJournal: typeof updateMobileRelayPairingJournal
  clearJournal: typeof clearMobileRelayPairingJournal
  releaseJournal: typeof releaseMobileRelayPairingJournal
  recoverPendingJournal: () => Promise<void>
  writeCredentialBundle: typeof writeMobileRelayCredentialBundle
  recordDescriptorFromStatus: typeof recordHostDescriptorFromStatus
  exchangeTicket: typeof exchangePairingTicket
  registerDeviceKey: typeof registerFreshMobileDeviceKey
  activateDeviceKey: typeof activateHostDeviceKey
  now: () => number
  platform: string
}

const defaultDependencies: Dependencies = {
  connectDirect: connect,
  connectRelay: connectMobileRelayForPairing,
  resolveInviteDirector: resolvePairingInviteThroughDirector,
  resolveHostIdentity: resolvePairingHostIdentity,
  savePairedHost,
  saveJournal: saveMobileRelayPairingJournal,
  updateJournal: updateMobileRelayPairingJournal,
  clearJournal: clearMobileRelayPairingJournal,
  releaseJournal: releaseMobileRelayPairingJournal,
  recoverPendingJournal: () => settleMobileRelayPairingRecovery(PENDING_RECOVERY_WAIT_MS),
  writeCredentialBundle: writeMobileRelayCredentialBundle,
  recordDescriptorFromStatus: recordHostDescriptorFromStatus,
  exchangeTicket: exchangePairingTicket,
  registerDeviceKey: registerFreshMobileDeviceKey,
  activateDeviceKey: activateHostDeviceKey,
  now: Date.now,
  platform: Platform.OS
}

const PENDING_RECOVERY_WAIT_MS = 8_000

export function startPreProfilePairing(args: {
  offer: PairingOffer
  timeoutMs: number
  connectOptions?: ConnectOptions
  /** The phone's sign-in that opens this computer; left out when it is paired by code. */
  openedBy?: string
  dependencies?: Partial<Dependencies>
}): PreProfilePairingAttempt {
  const dependencies = { ...defaultDependencies, ...args.dependencies }
  const clients = new Set<PairingCandidateClient>()
  let disposed = false
  let timedOut = false
  const deadline = createPairingStageDeadline(args.timeoutMs, () => {
    timedOut = true
    dispose()
  })

  const dispose = (): void => {
    if (disposed) {
      return
    }
    disposed = true
    deadline.stop()
    for (const client of clients) {
      client.close()
    }
    clients.clear()
  }

  deadline.arm()

  let savedJournalId: string | null = null
  const result = runPairing(
    args.offer,
    args.connectOptions,
    dependencies,
    clients,
    () => disposed,
    deadline.arm,
    (journalId) => {
      savedJournalId = journalId
    },
    args.openedBy
  )
    .catch((error: unknown) => {
      if (timedOut) {
        throw new Error('mobile pairing timed out')
      }
      throw error
    })
    .finally(() => {
      if (savedJournalId) {
        dependencies.releaseJournal(savedJournalId)
      }
      deadline.stop()
      for (const client of clients) {
        client.close()
      }
      clients.clear()
    })

  return {
    result,
    get timedOut() {
      return timedOut
    },
    dispose
  }
}

async function runPairing(
  offer: PairingOffer,
  connectOptions: ConnectOptions | undefined,
  dependencies: Dependencies,
  clients: Set<PairingCandidateClient>,
  isDisposed: () => boolean,
  onProgress: () => void,
  onJournalSaved: (journalId: string) => void,
  openedBy?: string
): Promise<{ hostId: string }> {
  assertMobilePairingOffer(offer)
  const now = dependencies.now()
  const { id: hostId, name: hostName } = await dependencies.resolveHostIdentity(
    offer.publicKeyB64,
    `host-${now}`,
    openedBy
  )
  const identity = { hostId, hostName, openedBy, now }
  const platform = dependencies.platform
  const options = await pairing.directPairingOptions(
    platform,
    offer.publicKeyB64,
    offer.deviceToken,
    connectOptions
  )
  assertPairingActive(isDisposed)
  let journal: MobileRelayPairingJournal | null =
    options.createSocket || platform === 'web'
      ? null
      : await createPreProfilePairingJournal({
          offer,
          ...identity,
          recover: dependencies.recoverPendingJournal,
          save: dependencies.saveJournal,
          onSaved: onJournalSaved,
          assertActive: () => assertPairingActive(isDisposed)
        })

  const direct = pairing.planDirectPairingCandidate({
    offer,
    relayOffer: journal !== null,
    connect: dependencies.connectDirect,
    options,
    track: (client) => clients.add(client)
  })
  const candidates = direct.candidates
  const log = createPairingRelayLogger(connectOptions?.onLog)
  if (journal) {
    log(
      'info',
      'Relay: pairing candidate started',
      redactSocketEndpoint(journal.metadata.relay.cellUrl)
    )
    const relayClient = createRecoveringPairingRelayCandidate({
      journal,
      connect: (relay, onLog) =>
        dependencies.connectRelay({
          relay,
          deviceToken: offer.deviceToken,
          desktopPublicKeyB64: offer.publicKeyB64,
          onLog
        }),
      resolveDirector: (relay) => dependencies.resolveInviteDirector({ relay }),
      persistMove: async (relay) => {
        journal = {
          ...journal!,
          metadata: {
            ...journal!.metadata,
            relay: {
              ...journal!.metadata.relay,
              cellUrl: relay.cellUrl,
              assignmentEpoch: relay.assignmentEpoch
            }
          }
        }
        await dependencies.updateJournal(journal.metadata.journalId, () => journal!.metadata)
      },
      now: dependencies.now,
      onLog: attributePairingLogPath('relay', connectOptions?.onLog)
    })
    clients.add(relayClient)
    candidates.push({ path: 'relay', client: relayClient })
  }
  const winner = await pairing.racePairingWithLastResort(candidates, direct.lastResort, isDisposed)
  log('success', 'Pairing path selected', `winner: ${winner.path}`)
  onProgress()
  assertPairingActive(isDisposed)

  if (!journal) {
    return commitDirectPairingResult({
      offer: platform === 'web' ? offer : { ...offer, relay: undefined },
      ...identity,
      client: winner.client,
      status: winner.status,
      log,
      isDisposed,
      dependencies
    })
  }

  journal = {
    ...journal,
    metadata: {
      ...journal.metadata,
      winner: winner.path,
      authorizationMode: winner.path === 'direct' ? 'authenticated-direct' : 'relay-basis'
    }
  }
  await dependencies.updateJournal(journal.metadata.journalId, () => journal!.metadata)
  const provision = await relayCredentialProvision.request(winner.client, {
    reqId: journal.metadata.installReqId,
    newResumeTokenHash: journal.metadata.pendingResumeTokenHash
  })
  onProgress()
  if (isPairingRelayRpcUnavailable(provision)) {
    if (winner.path !== 'direct') {
      throw new Error('relay pairing RPC unavailable after relay path authentication')
    }
    log('info', 'Relay: desktop will not serve relay pairing', provision.error.code)
    return commitDirectPairingResult({
      offer,
      ...identity,
      client: winner.client,
      status: winner.status,
      journalId: journal.metadata.journalId,
      log,
      isDisposed,
      dependencies
    })
  }
  const installed = relayCredentialProvision.interpret(provision)
  const endpointsReply = await relayPairingEndpointsRead.request(winner.client, {
    installReqId: journal.metadata.installReqId
  })
  onProgress()
  const endpoints = relayPairingEndpointsRead.interpret(endpointsReply)
  assertCommittedInstall(endpoints.installStatus, installed)
  if (!endpoints.relay) {
    throw new Error('desktop returned no relay endpoint after credential install')
  }
  assertPairingActive(isDisposed)
  return commitRelayPairingResult({
    offer,
    hostId,
    journal,
    installed,
    relay: endpoints.relay,
    client: winner.client,
    status: winner.status,
    log,
    isDisposed,
    dependencies
  })
}
