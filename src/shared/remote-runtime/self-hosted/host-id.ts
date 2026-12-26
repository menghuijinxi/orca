import { sha256 } from '@noble/hashes/sha256'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils'

export function deriveSelfHostedRelayHostId(publicKeyB64: string): string {
  return `orca-${bytesToHex(sha256(utf8ToBytes(publicKeyB64)))}`
}
