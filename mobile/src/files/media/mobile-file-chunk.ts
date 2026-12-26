import { sha256 } from '@noble/hashes/sha256'
import { bytesToHex } from '@noble/hashes/utils'
import { decodeCanonicalBase64Bytes } from '../../transport/encryption/base64-byte-codec'
import { pairedE2EENativeCodec } from '../../transport/encryption/paired-e2ee-native-codec'
import type { MobileMediaStat } from './mobile-file-media-download'

export function decodeChunkBase64(value: string): Uint8Array {
  const native = pairedE2EENativeCodec()
  const bytes = native ? native.decodeBase64(value) : decodeCanonicalBase64Bytes(value)
  if (!bytes) {
    throw new Error('File chunk is not valid base64')
  }
  return bytes
}

export function verifyFileChunk(
  chunk: Partial<MobileMediaStat> & {
    contentBase64: string
    bytesRead: number
    eof: boolean
    sha256?: string
  },
  stat: MobileMediaStat,
  offset: number,
  length: number
): Uint8Array {
  const bytes = decodeChunkBase64(chunk.contentBase64)
  if (chunk.sha256 !== undefined && bytesToHex(sha256(bytes)) !== chunk.sha256) {
    throw new Error('文件分块校验失败，请重试')
  }
  if (
    (chunk.size !== undefined && chunk.size !== stat.size) ||
    (chunk.mtime !== undefined && chunk.mtime !== stat.mtime) ||
    (chunk.ctime !== undefined && stat.ctime !== undefined && chunk.ctime !== stat.ctime) ||
    bytes.byteLength !== chunk.bytesRead ||
    chunk.bytesRead === 0 ||
    chunk.bytesRead > length ||
    (chunk.eof && offset + chunk.bytesRead !== stat.size)
  ) {
    throw new Error('File changed during download. Retry the preview')
  }
  return bytes
}
