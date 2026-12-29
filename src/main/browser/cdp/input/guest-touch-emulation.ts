import type { WebContents } from 'electron'

// Omit maxTouchPoints when disabling: Chromium rejects 0 even then (#22749).
const TOUCH_EMULATION_DISABLED = { enabled: false } as const
const TOUCH_EMULATION_MOBILE = { enabled: true, maxTouchPoints: 5 } as const

export function touchEmulationParams(mobile: boolean) {
  return mobile ? TOUCH_EMULATION_MOBILE : TOUCH_EMULATION_DISABLED
}

type TouchSettings = { viewers: number; preset: Record<string, unknown> }
const settings = new WeakMap<WebContents, TouchSettings>()

function settingsFor(guest: WebContents): TouchSettings {
  let current = settings.get(guest)
  if (!current) {
    current = { viewers: 0, preset: TOUCH_EMULATION_DISABLED }
    settings.set(guest, current)
    guest.debugger.once('detach', () => settings.delete(guest))
  }
  return current
}

/** Keep the latest desktop preset, including changes made while a phone is viewing the page. */
export function guestTouchPreset(
  guest: WebContents,
  preset: Record<string, unknown>
): Record<string, unknown> {
  const current = settingsFor(guest)
  current.preset = preset
  return current.viewers ? TOUCH_EMULATION_MOBILE : preset
}

export function holdGuestTouchEmulation(guest: WebContents): () => void {
  const current = settingsFor(guest)
  const apply = (params: Record<string, unknown>): void => {
    if (!guest.isDestroyed() && guest.debugger.isAttached()) {
      void guest.debugger.sendCommand('Emulation.setTouchEmulationEnabled', params).catch(() => {})
    }
  }
  if (++current.viewers === 1) {
    apply(TOUCH_EMULATION_MOBILE)
  }
  return () => {
    if (--current.viewers === 0 && settings.get(guest) === current) {
      apply(current.preset)
    }
  }
}
