import {
  createMobileRelayPairingJournal,
  type MobileRelayPairingJournal
} from './mobile-relay-pairing-journal'
import type { PairingOffer } from '../../../src/shared/remote-runtime/pairing/mobile-relay-pairing-offer'

export async function createPreProfilePairingJournal(args: {
  offer: PairingOffer
  hostId: string
  hostName: string
  openedBy?: string
  now: number
  recover: () => Promise<void>
  save: (journal: MobileRelayPairingJournal) => Promise<void>
  onSaved: (id: string) => void
  assertActive: () => void
}): Promise<MobileRelayPairingJournal | null> {
  if (!args.offer.relay) {
    return null
  }
  await args.recover()
  args.assertActive()
  const journal = createMobileRelayPairingJournal({
    offer: { ...args.offer, relay: args.offer.relay },
    hostId: args.hostId,
    hostName: args.hostName,
    openedBy: args.openedBy,
    now: args.now
  })
  await args.save(journal)
  args.onSaved(journal.metadata.journalId)
  args.assertActive()
  return journal
}
