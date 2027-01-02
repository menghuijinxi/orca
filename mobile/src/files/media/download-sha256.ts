import { sha256 } from '@noble/hashes/sha256'
import { bytesToHex } from '@noble/hashes/utils'
import type { OrcaGzipUtf8CodecModule } from '../../../modules/orca-gzip-utf8-codec/src/index'

type DownloadHash = {
  update(input: Uint8Array): void
  snapshot(): Uint8Array
}

let digest = (bytes: Uint8Array): Uint8Array => sha256(bytes)
let create = (): DownloadHash => {
  const hash = sha256.create()
  return { update: (bytes) => hash.update(bytes), snapshot: () => hash.clone().digest() }
}

// Some Android providers cannot clone a digest. Probe before relying on snapshots for resume.
export function provideDownloadHashes(codec: OrcaGzipUtf8CodecModule | null): void {
  if (!codec?.sha256) {
    return
  }
  try {
    const bytes = new Uint8Array([1, 2, 3])
    const expected = bytesToHex(sha256(bytes))
    if (bytesToHex(codec.sha256(bytes)) !== expected) {
      return
    }
    digest = (input) => codec.sha256!(input)
    const NativeHash = codec.DownloadSha256
    if (NativeHash) {
      const probe = new NativeHash()
      probe.update(bytes)
      const first = bytesToHex(probe.snapshot())
      probe.update(bytes)
      if (
        first === expected &&
        bytesToHex(probe.snapshot()) === bytesToHex(sha256(new Uint8Array([...bytes, ...bytes])))
      ) {
        create = () => new NativeHash()
      }
    }
  } catch {
    // Keep the JS implementation for any operation the installed binary cannot provide.
  }
}

export function downloadSha256(bytes: Uint8Array): string {
  return bytesToHex(digest(bytes))
}

export function createDownloadHash(): DownloadHash {
  return create()
}
