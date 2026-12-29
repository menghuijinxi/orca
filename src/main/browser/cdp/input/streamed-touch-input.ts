import { randomUUID } from 'node:crypto'
import type { WebContents } from 'electron'
import type { BrowserTouchInput } from '../../../../shared/rpc-contract/browser/browser-extras-params'
import { BrowserError } from '../../browser-error'
import { sendGuestCdpCommand } from '../debugger/guest-cdp-command'
import { holdGuestTouchEmulation } from './guest-touch-emulation'

type Contact = { touchInputId: string; gestureId: number; fingers: Set<number> }
type TouchViewer = { guest: WebContents; active: () => boolean; lastGesture: number }
const viewers = new Map<string, TouchViewer>()
const contacts = new WeakMap<WebContents, Contact>()

function cancelContact(guest: WebContents, contact: Contact): void {
  if (contacts.get(guest) !== contact) {
    return
  }
  contacts.delete(guest)
  if (!guest.isDestroyed() && guest.debugger.isAttached()) {
    void sendGuestCdpCommand(guest, 'Input.dispatchTouchEvent', {
      type: 'touchCancel',
      touchPoints: []
    }).catch(() => {})
  }
}

export function registerStreamedTouchInput(
  guest: WebContents,
  done: Promise<void>,
  active: () => boolean
): string {
  const id = randomUUID()
  const release = holdGuestTouchEmulation(guest)
  viewers.set(id, { guest, active, lastGesture: 0 })
  const cancel = (): void => {
    const contact = contacts.get(guest)
    if (contact?.touchInputId === id) {
      cancelContact(guest, contact)
    }
  }
  guest.on('did-navigate', cancel)
  void done.then(() => {
    viewers.delete(id)
    guest.removeListener('did-navigate', cancel)
    cancel()
    release()
  })
  return id
}

export function assertTouchViewer(guest: WebContents, id: string): TouchViewer {
  const viewer = viewers.get(id)
  if (viewer?.guest !== guest || !viewer.active()) {
    throw new BrowserError('browser_error', 'Browser touch stream ended.')
  }
  return viewer
}

/** CDP has one set of active fingers per page. Never let a late release finish another gesture. */
export async function dispatchStreamedTouch(guest: WebContents, input: BrowserTouchInput) {
  const { type, points, gestureId, touchInputId } = input
  const viewer = assertTouchViewer(guest, touchInputId)
  let contact = contacts.get(guest)
  if (contact?.touchInputId !== touchInputId || contact.gestureId !== gestureId) {
    if (type !== 'touchStart' || gestureId <= viewer.lastGesture || points.length !== 1) {
      return { delivered: false }
    }
    viewer.lastGesture = gestureId
    if (contact) {
      cancelContact(guest, contact)
    }
    contact = { touchInputId, gestureId, fingers: new Set() }
    contacts.set(guest, contact)
  }
  if (type === 'touchStart') {
    for (const point of points) {
      contact.fingers.add(point.id)
    }
  } else if (type === 'touchEnd' && points[0]) {
    contact.fingers.delete(points[0].id)
  } else if (type === 'touchCancel' || type === 'touchEnd') {
    contact.fingers.clear()
  }
  try {
    await sendGuestCdpCommand(guest, 'Input.dispatchTouchEvent', { type, touchPoints: points })
    if (!contact.fingers.size && contacts.get(guest) === contact) {
      contacts.delete(guest)
    }
    return { delivered: true }
  } catch (error) {
    cancelContact(guest, contact)
    throw error
  }
}
