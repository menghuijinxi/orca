import { describe, expect, it } from 'vitest'
import { deriveSelfHostedRelayHostId } from './host-id'

describe('self-hosted relay host id', () => {
  it('derives a stable id shared by desktop and mobile from the E2EE public key', () => {
    expect(deriveSelfHostedRelayHostId('server-public-key')).toBe(
      'orca-006f9c9fb3b751aa29e9a48b882307a8fec59bc8c7421e9e5ec2587c12c5de5d'
    )
  })
})
