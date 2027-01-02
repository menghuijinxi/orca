import type TcpSocket from 'react-native-tcp-socket'
import { z } from 'zod'
import { SERVICE_FRAME_BYTES } from '../../../../src/shared/workspace/ports/mobile-service-forward'
import {
  decodeCanonicalBase64Bytes,
  encodeBase64Bytes
} from '../../transport/encryption/base64-byte-codec'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import { defineRpcOperation, runRpcOperation } from '../../transport/rpc/rpc-operation'
import { rpcResultVariant } from '../../transport/rpc/rpc-operation-result-reader'
import { RpcRefusedError } from '../../transport/rpc/rpc-refused-error'

const write = defineRpcOperation({
  name: 'mobileServiceWrite',
  method: 'mobileWeb.service.write',
  acceptance: 'require-result-or-throw-message',
  barrier: 'on-settle',
  read: rpcResultVariant('written', z.object({ accepted: z.literal(true) }))
})
const frame = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ready'), subscriptionId: z.string().uuid() }),
  z.object({
    type: z.literal('data'),
    data: z.string().max((SERVICE_FRAME_BYTES * 4) / 3)
  }),
  z.object({
    type: z.literal('error'),
    error: z.object({ code: z.string() }).optional()
  }),
  z.object({ type: z.literal('end') })
])

export type SocketFailure = { stage: 'connect' | 'transfer'; code: string }

export function forwardServiceSocket(
  socket: TcpSocket.Socket,
  client: RpcClient,
  target: { origin: string; localOrigin: string; token: string },
  onFailure: (failure: SocketFailure) => void
) {
  let disposed = false
  let id: string | undefined
  let unsubscribe: (() => void) | undefined
  let pendingAck = 0
  let ackTimer: ReturnType<typeof setTimeout> | undefined
  const timeout = setTimeout(() => fail('timeout'), 15000)
  const dispose = () => {
    if (disposed) {
      return
    }
    disposed = true
    clearTimeout(timeout)
    clearTimeout(ackTimer)
    unsubscribe?.()
    socket.destroy()
  }
  function fail(code: string) {
    if (!disposed) {
      onFailure({
        stage: id ? 'transfer' : 'connect',
        code: /^[a-z_]{1,48}$/.test(code) ? code : 'unknown'
      })
    }
    dispose()
  }
  const writeFailed = (error: unknown) => {
    fail(error instanceof RpcRefusedError ? error.code : 'write_failed')
  }
  const send = async (part: { data: string } | { ack: number }) => {
    if (!id || disposed) {
      return
    }
    await runRpcOperation(
      client,
      write,
      { subscriptionId: id, ...part },
      { failWhenDisconnected: true, timeoutMs: 30000 }
    )
  }
  const flushAck = () => {
    clearTimeout(ackTimer)
    ackTimer = undefined
    const ack = pendingAck
    pendingAck = 0
    if (ack) {
      void send({ ack }).catch(writeFailed)
    }
  }
  const acknowledge = (bytes: number) => {
    if (disposed) {
      return
    }
    pendingAck += bytes
    if (pendingAck >= 2 * SERVICE_FRAME_BYTES) {
      flushAck()
    } else {
      // Small responses and the last partial frame also need credit to finish.
      ackTimer ??= setTimeout(flushAck, 8)
    }
  }
  socket.setNoDelay(true)
  socket.pause()
  socket.on('error', () => fail('socket_error'))
  socket.on('close', dispose)
  socket.on('data', (chunk) => {
    socket.pause()
    const data = typeof chunk === 'string' ? new TextEncoder().encode(chunk) : chunk
    const upload = async () => {
      for (let offset = 0; !disposed && offset < data.length; offset += SERVICE_FRAME_BYTES) {
        // Buffer.subarray can return a plain Uint8Array with no base64-aware toString.
        await send({ data: encodeBase64Bytes(data.subarray(offset, offset + SERVICE_FRAME_BYTES)) })
      }
      if (!disposed) {
        socket.resume()
      }
    }
    void upload().catch(writeFailed)
  })
  unsubscribe = client.subscribe(
    'mobileWeb.service.connect',
    target,
    (raw) => {
      if (disposed) {
        return
      }
      const parsed = frame.safeParse(raw)
      if (!parsed.success) {
        return fail('invalid_frame')
      }
      const message = parsed.data
      if (message.type === 'error') {
        fail(message.error?.code ?? 'interrupted')
      } else if (message.type === 'ready' && !id) {
        clearTimeout(timeout)
        id = message.subscriptionId
        socket.resume()
      } else if (message.type === 'data' && id) {
        const data = decodeCanonicalBase64Bytes(message.data)
        if (!data?.length) {
          return fail('invalid_base64')
        }
        try {
          socket.write(data, undefined, (err) => {
            if (err) {
              fail('socket_write')
            } else {
              acknowledge(data.length)
            }
          })
        } catch {
          fail('socket_write')
        }
      } else if (message.type === 'end') {
        socket.end()
      } else {
        fail('unexpected_frame')
      }
    },
    {
      holdReplay: () => {
        dispose()
        return true
      }
    }
  )
  if (disposed) {
    unsubscribe()
  }
  return dispose
}
