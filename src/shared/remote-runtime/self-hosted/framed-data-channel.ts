import type { SelfHostedDataChannel } from './direct-peer-session'

const HEADER = 5
const CHUNK = 16 * 1024 - HEADER
const LARGE_CHUNK = 64 * 1024 - HEADER
export const DIRECT_LARGE_RECEIVE_PROTOCOL = 'orca-remote-v2.rx64'
const HIGH_WATER = 512 * 1024
const MAX_FRAME = 8 * 1024 * 1024 + 64
const MAX_QUEUE = 2 * MAX_FRAME
const TEXT = 1
const BINARY = 2
const PING = 3
const PONG = 4

function bytesOf(data: string | ArrayBuffer | ArrayBufferView): Uint8Array {
  if (typeof data === 'string') {
    return new TextEncoder().encode(data)
  }
  return ArrayBuffer.isView(data)
    ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
    : new Uint8Array(data)
}

export function frameDirectChannel(
  raw: SelfHostedDataChannel,
  host: boolean,
  onTraffic?: (sent: number, received: number) => void
): SelfHostedDataChannel {
  // The opener advertises its receive capability. Legacy hosts ignore the protocol and send 16 KiB.
  const largeReceive = raw.protocol === DIRECT_LARGE_RECEIVE_PROTOCOL
  const sendChunk = host && largeReceive ? LARGE_CHUNK : CHUNK
  const maxReceiveChunk = !host && largeReceive ? LARGE_CHUNK : CHUNK
  const canResumeOnLow = host && 'onbufferedamountlow' in raw
  const queue: { type: number; bytes: Uint8Array; offset: number }[] = []
  let queued = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let incoming: Uint8Array<ArrayBuffer> | null = null
  let incomingType = 0
  let incomingChunk = CHUNK
  let received = 0
  let closed = false

  function close(): void {
    if (closed) {
      return
    }
    closed = true
    clearTimeout(timer)
    queue.length = 0
    queued = 0
    incoming = null
    if (canResumeOnLow) {
      raw.onbufferedamountlow = null
    }
    raw.onmessage = raw.onclose = raw.onerror = null
    if (raw.readyState !== 'closed') {
      raw.close()
    }
    channel.onclose?.()
  }

  function drain(): void {
    timer = undefined
    try {
      while (!closed && queue.length) {
        if (raw.bufferedAmount > HIGH_WATER) {
          timer = setTimeout(drain, 8)
          return
        }
        const item = queue[0]
        const length = Math.min(item.bytes.length - item.offset, sendChunk)
        const packet = new Uint8Array(HEADER + length)
        packet[0] = item.type
        new DataView(packet.buffer).setUint32(1, item.bytes.length)
        packet.set(item.bytes.subarray(item.offset, item.offset + length), HEADER)
        raw.send(packet)
        item.offset += length
        queued -= length
        if (item.offset === item.bytes.length) {
          queue.shift()
        }
        onTraffic?.(packet.length, 0)
      }
    } catch {
      close()
    }
  }

  if (canResumeOnLow) {
    raw.bufferedAmountLowThreshold = HIGH_WATER / 2
    raw.onbufferedamountlow = () => {
      if (timer !== undefined) {
        clearTimeout(timer)
        drain()
      }
    }
  }

  function send(type: number, bytes: Uint8Array): void {
    if (
      closed ||
      bytes.length > MAX_FRAME ||
      queued + bytes.length > MAX_QUEUE ||
      queue.length >= 2048
    ) {
      close()
      throw new Error('Direct channel closed or exceeded send budget')
    }
    queue.push({ type, bytes: bytes.slice(), offset: 0 })
    queued += bytes.length
    if (!timer) {
      drain()
    }
  }

  const channel: SelfHostedDataChannel = {
    label: raw.label,
    get readyState() {
      return closed ? 'closed' : raw.readyState
    },
    get bufferedAmount() {
      return closed ? 0 : queued + raw.bufferedAmount
    },
    onopen: null,
    onmessage: null,
    onerror: null,
    onclose: null,
    send: (data) => send(typeof data === 'string' ? TEXT : BINARY, bytesOf(data)),
    ping: () => send(PING, new Uint8Array()),
    close
  }
  raw.onmessage = ({ data }) => {
    if (!(data instanceof ArrayBuffer || ArrayBuffer.isView(data))) {
      close()
      return
    }
    const packet = bytesOf(data)
    if (packet.length < HEADER || packet.length > HEADER + maxReceiveChunk) {
      close()
      return
    }
    onTraffic?.(0, packet.length)
    const type = packet[0]
    const size = new DataView(packet.buffer, packet.byteOffset).getUint32(1)
    if ((type === PING || type === PONG) && size === 0 && packet.length === HEADER) {
      if (type === PING) {
        send(PONG, new Uint8Array())
      } else {
        channel.onpong?.()
      }
      return
    }
    if (!incoming) {
      incomingChunk = packet.length > HEADER + CHUNK ? LARGE_CHUNK : CHUNK
    }
    if (
      (type !== TEXT && type !== BINARY) ||
      size > (host ? 1024 * 1024 : MAX_FRAME) ||
      (incoming && (incoming.length !== size || type !== incomingType)) ||
      packet.length !== HEADER + Math.min(incomingChunk, size - received)
    ) {
      close()
      return
    }
    incoming ??= new Uint8Array(size)
    incomingType = type
    incoming.set(packet.subarray(HEADER), received)
    received += packet.length - HEADER
    if (received === size) {
      const complete = incoming
      incoming = null
      received = 0
      channel.onmessage?.({
        data: type === TEXT ? new TextDecoder().decode(complete) : complete.buffer
      })
    }
  }
  raw.onclose = close
  raw.onerror = close
  return channel
}
