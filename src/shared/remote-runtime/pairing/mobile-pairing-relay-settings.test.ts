import { describe, expect, it } from 'vitest'
import { resolveMobilePairingRelayDirectorUrl } from './mobile-pairing-relay-settings'

describe('resolveMobilePairingRelayDirectorUrl', () => {
  it('accepts HTTPS origins and removes the trailing slash', () => {
    expect(resolveMobilePairingRelayDirectorUrl(' https://relay.example.com/ ', false)).toBe(
      'https://relay.example.com'
    )
  })

  it('returns null for blank, non-origin, or insecure remote addresses', () => {
    expect(resolveMobilePairingRelayDirectorUrl('  ', false)).toBeNull()
    expect(resolveMobilePairingRelayDirectorUrl('https://relay.example.com/path', false)).toBeNull()
    expect(resolveMobilePairingRelayDirectorUrl('http://relay.example.com', true)).toBeNull()
  })

  it('allows loopback HTTP for local development only', () => {
    expect(resolveMobilePairingRelayDirectorUrl('http://127.0.0.1:8080', true)).toBe(
      'http://127.0.0.1:8080'
    )
    expect(resolveMobilePairingRelayDirectorUrl('http://127.0.0.1:8080', false)).toBeNull()
  })
})
