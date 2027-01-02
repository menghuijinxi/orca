import { MAX_FILE_RANGE_READ_BYTES } from '../../../../src/shared/file-content/file-range-read'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'

export const MOBILE_MEDIA_CHUNK_BYTES = 384 * 1024

const SLOW_READ_MS = 4_000

export async function* readDownloadWindow(
  client: Pick<RpcClient, 'sendRequest' | 'getActivePath'>,
  start: number,
  size: number,
  signal: AbortSignal,
  read: (offset: number, length: number, signal: AbortSignal) => Promise<Uint8Array>
): AsyncGenerator<Uint8Array> {
  // Two 256 KiB replies fit the relay's 1 MiB control queue even after base64 encoding.
  const path = client.getActivePath?.()
  const direct = path !== undefined && path !== 'relay'
  const chunkSize = direct ? MOBILE_MEDIA_CHUNK_BYTES : MAX_FILE_RANGE_READ_BYTES
  const maxWindow = direct ? 3 : 2
  const controller = new AbortController()
  const cancel = () => controller.abort()
  const launch = (offset: number, length: number) => {
    const started = performance.now()
    const request = read(offset, length, controller.signal)
    // A later range can fail before the earlier one settles, or after the consumer stops.
    void request.catch(() => {})
    return { request, started, length }
  }
  const pending: ReturnType<typeof launch>[] = []
  let window = maxWindow
  let next = start
  signal.addEventListener('abort', cancel, { once: true })
  try {
    for (let offset = start; offset < size;) {
      signal.throwIfAborted()
      while (next < size && pending.length < window) {
        const length = Math.min(chunkSize, size - next)
        pending.push(launch(next, length))
        next += length
      }
      const { request, started, length } = pending.shift()!
      const bytes = await request
      signal.throwIfAborted()
      window = performance.now() - started > SLOW_READ_MS ? 1 : maxWindow
      if (!bytes.length || bytes.length > length) {
        throw new Error('Invalid file download range')
      }
      offset += bytes.length
      // A short read must fill the gap before any already-requested later range.
      if (bytes.length < length) {
        pending.unshift(launch(offset, length - bytes.length))
      }
      yield bytes
    }
  } finally {
    signal.removeEventListener('abort', cancel)
    cancel()
  }
}
