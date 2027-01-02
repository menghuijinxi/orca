import { requireOptionalNativeModule } from 'expo-modules-core'

export type OrcaGzipUtf8CodecModule = {
  sha256?(input: Uint8Array): Uint8Array
  DownloadSha256?: new () => {
    update(input: Uint8Array): void
    snapshot(): Uint8Array
  }
  // Inflate one gzip member with header/CRC32/length checks, rejecting trailing bytes; stop at outputLimit with remainder unread, and throw for other failures.
  gunzip(input: Uint8Array, outputLimit: number): Uint8Array
  /** Well-formed UTF-8 with no leading BOM, decoded; null otherwise. */
  decodeUtf8(input: Uint8Array): string | null
  /** Inflate one brotli stream into at most outputLimit bytes, off the JS thread; throws on bad input. */
  brotliDecompress(input: Uint8Array, outputLimit: number): Promise<Uint8Array<ArrayBuffer>>
}

/** Null in a binary built before the module existed. */
export const OrcaGzipUtf8Codec =
  requireOptionalNativeModule<OrcaGzipUtf8CodecModule>('OrcaGzipUtf8Codec')
