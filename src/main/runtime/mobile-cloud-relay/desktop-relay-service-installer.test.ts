import { describe, expect, it, vi } from 'vitest'
import type { DesktopRelayService } from './desktop-relay-service'
import { createDesktopRelayServiceInstaller } from './desktop-relay-service-installer'

function service() {
  return {
    start: vi.fn(),
    stop: vi.fn(),
    fenceAndCloseNow: vi.fn()
  } as unknown as DesktopRelayService
}

describe('desktop relay service installer', () => {
  it('closes the old service and installs a fresh one when the Relay director changes', async () => {
    const first = service()
    const second = service()
    const created = [first, second]
    const setProvider = vi.fn()
    const installer = createDesktopRelayServiceInstaller({
      runtimeRpc: { setMobileRelayPairingProvider: setProvider },
      whenNetworkReady: Promise.resolve(),
      isFenced: () => false,
      create: () => created.shift() ?? null,
      onInstalled: () => undefined
    })

    await expect(installer.ensure()).resolves.toBe(true)
    await expect(installer.restart()).resolves.toBe(true)

    expect(first.fenceAndCloseNow).toHaveBeenCalledOnce()
    expect(first.stop).toHaveBeenCalledOnce()
    expect(second.start).toHaveBeenCalledOnce()
    expect(setProvider).toHaveBeenNthCalledWith(2, null)
    expect(setProvider).toHaveBeenCalledTimes(3)
  })
})
