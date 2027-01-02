import { randomUUID } from 'node:crypto'
import { Duplex } from 'node:stream'
import { defineMethod, defineStreamingMethod, type RpcContext } from '../../core'
import { isHostOwnPhone } from '../../callers/host-own-phone'
import {
  MobileServiceCloseParams,
  MobileServiceConnectParams,
  MobileServiceWriteParams,
  SERVICE_FRAME_BYTES
} from '../../../../../shared/workspace/ports/mobile-service-forward'
import { serviceTarget, serveMobileService } from './mobile-service-http'

function owner(ctx: RpcContext) {
  if (
    !isHostOwnPhone(ctx) ||
    ctx.callerScope?.kind !== 'mobile' ||
    ctx.callerScope.delegated ||
    !ctx.pairedDeviceId ||
    !ctx.connectionId ||
    ctx.signal?.aborted
  ) {
    throw new Error('service_requires_paired_phone')
  }
  return JSON.stringify([ctx.pairedDeviceId, ctx.connectionId])
}

const INITIAL_WINDOW_BYTES = 4 * SERVICE_FRAME_BYTES
const MAX_WINDOW_BYTES = 32 * SERVICE_FRAME_BYTES

// Grow only a full window as the phone drains it; short responses keep their small budget.
class ServiceSocket extends Duplex {
  private outstanding = 0
  private windowBytes = INITIAL_WINDOW_BYTES
  private resumeWrite?: () => void
  private readonly idle = setTimeout(() => this.destroy(), 120_000).unref()

  constructor(
    readonly ownerKey: string,
    private readonly send: (data: string) => void
  ) {
    super({ allowHalfOpen: false })
    this.once('close', () => clearTimeout(this.idle))
  }

  setTimeout(ms: number) {
    if (ms > 0) {
      this.idle.refresh()
    }
    return this
  }

  override _read() {}

  override _write(chunk: Buffer, _encoding: BufferEncoding, done: (error?: Error | null) => void) {
    let offset = 0
    const pump = () => {
      while (!this.destroyed && offset < chunk.length && this.outstanding < this.windowBytes) {
        const length = Math.min(SERVICE_FRAME_BYTES, this.windowBytes - this.outstanding)
        const part = chunk.subarray(offset, offset + length)
        offset += part.length
        this.outstanding += part.length
        this.idle.refresh()
        this.send(part.toString('base64'))
      }
      if (offset === chunk.length) {
        done()
      } else {
        this.resumeWrite = pump
      }
    }
    pump()
  }

  override _final(done: () => void) {
    if (this.outstanding) {
      this.resumeWrite = () => this._final(done)
    } else {
      done()
      this.destroy()
    }
  }

  receive(data?: string, ack?: number) {
    if (
      this.destroyed ||
      (ack && ack > this.outstanding) ||
      this.readableLength > 8 * SERVICE_FRAME_BYTES
    ) {
      this.destroy()
      throw new Error('invalid_service_frame')
    }
    this.idle.refresh()
    if (ack) {
      if (this.outstanding === this.windowBytes && this.windowBytes < MAX_WINDOW_BYTES) {
        // Share extra credit across one phone's parallel HTTP connections.
        let available = MAX_WINDOW_BYTES
        for (const socket of active.values()) {
          if (socket !== this && socket.ownerKey === this.ownerKey) {
            available -= socket.windowBytes - INITIAL_WINDOW_BYTES
          }
        }
        this.windowBytes = Math.min(available, this.windowBytes + ack)
      }
      this.outstanding -= ack
      if (!this.outstanding) {
        this.windowBytes = INITIAL_WINDOW_BYTES
      }
      const resume = this.resumeWrite
      this.resumeWrite = undefined
      resume?.()
    }
    if (data) {
      this.push(Buffer.from(data, 'base64'))
    }
  }
}

const active = new Map<string, ServiceSocket>()

function ownedSocket(ctx: RpcContext, id: string) {
  const key = owner(ctx)
  const socket = active.get(id)
  if (!socket || socket.ownerKey !== key) {
    throw new Error('unknown_service_connection')
  }
  return socket
}

export const MOBILE_SERVICE_METHODS = [
  defineStreamingMethod({
    name: 'mobileWeb.service.connect',
    permission: 'workspace',
    share: 'not-shared',
    params: MobileServiceConnectParams,
    handler: async ({ origin, localOrigin, token }, ctx, emit) => {
      const key = owner(ctx)
      const target = serviceTarget(origin, localOrigin)
      if (
        active.size >= 128 ||
        [...active.values()].filter((s) => s.ownerKey === key).length >= 24
      ) {
        throw new Error('too_many_service_connections')
      }
      const subscriptionId = randomUUID()
      await new Promise<void>((resolve) => {
        const socket = new ServiceSocket(key, (data) => emit({ type: 'data', data }))
        const close = () => {
          socket.destroy()
        }
        socket.on('error', close)
        socket.once('close', () => {
          active.delete(subscriptionId)
          ctx.signal?.removeEventListener('abort', close)
          ctx.runtime.cleanupSubscription(subscriptionId)
          resolve()
          emit({ type: 'end' })
        })
        active.set(subscriptionId, socket)
        ctx.runtime.registerSubscriptionCleanup(subscriptionId, close, ctx.connectionId)
        ctx.signal?.addEventListener('abort', close, { once: true })
        serveMobileService(socket, target, token)
        emit({ type: 'ready', subscriptionId })
      })
    }
  }),
  defineMethod({
    name: 'mobileWeb.service.write',
    permission: 'workspace',
    share: 'not-shared',
    params: MobileServiceWriteParams,
    handler: async ({ subscriptionId, data, ack }, ctx) => {
      ownedSocket(ctx, subscriptionId).receive(data, ack)
      return { accepted: true }
    }
  }),
  defineMethod({
    name: 'mobileWeb.service.close',
    permission: 'workspace',
    share: 'not-shared',
    params: MobileServiceCloseParams,
    handler: async ({ subscriptionId }, ctx) => {
      ownedSocket(ctx, subscriptionId).destroy()
      return { closed: true }
    }
  })
]
