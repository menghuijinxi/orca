import { decodeCanonicalBase64Bytes } from '../encryption/base64-byte-codec'

export { encodeBase64Bytes as fromByteArray } from '../encryption/base64-byte-codec'

export function toByteArray(value: string): Uint8Array {
  const bytes = decodeCanonicalBase64Bytes(value)
  if (!bytes) {
    throw new Error('Invalid WebRTC binary message')
  }
  return bytes
}
