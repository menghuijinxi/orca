import { EventEmitter } from 'node:events'
import type { WebSocket } from 'ws'
import type { MobileSocketPayload, MobileSocketTransport } from './mobile-socket-transport'
import type { SelfHostedDataChannel } from '../../../../shared/remote-runtime/self-hosted/direct-peer-session'
import { ENROLL_PREFIX } from '../../../../shared/remote-runtime/self-hosted/direct-enrollment'

export class SelfHostedDataChannelTransport implements MobileSocketTransport {
  private messageHandler:
    | ((message: MobileSocketPayload, reply: (response: string) => void, ws: WebSocket) => void)
    | null = null
  private closeHandler:
    | ((clientId: string | null, ws: WebSocket, hasOtherConnections: boolean) => void)
    | null = null
  private readonly sockets = new Map<WebSocket, SelfHostedDataChannelSocket>()
  private readonly clientIds = new Map<WebSocket, string>()
  private readonly readyHandlers = new Map<WebSocket, () => void>()

  onMessage(
    handler: (
      message: MobileSocketPayload,
      reply: (response: string) => void,
      ws: WebSocket
    ) => void
  ): void {
    this.messageHandler = handler
  }

  onConnectionClose(
    handler: (clientId: string | null, ws: WebSocket, hasOtherConnections: boolean) => void
  ): void {
    this.closeHandler = handler
  }

  setClientId(ws: WebSocket, clientId: string): void {
    this.clientIds.set(ws, clientId)
  }

  terminateClientConnections(clientId: string): number {
    const matches = Array.from(this.clientIds).filter(([, id]) => id === clientId)
    for (const [socket] of matches) {
      socket.terminate()
    }
    return matches.length
  }

  attach(
    channel: SelfHostedDataChannel,
    onClosed: () => void,
    onAuthenticated: () => void,
    enroll: (request: string) => string
  ): WebSocket {
    const socket = new SelfHostedDataChannelSocket(channel)
    const typedSocket = socket as unknown as WebSocket
    this.sockets.set(typedSocket, socket)
    this.readyHandlers.set(typedSocket, onAuthenticated)
    let first = true
    let enrolling = false
    channel.onmessage = ({ data }) => {
      if (enrolling) {
        socket.terminate()
        return
      }
      if (first && typeof data === 'string' && data.startsWith(ENROLL_PREFIX)) {
        enrolling = true
        try {
          socket.send(enroll(data.slice(ENROLL_PREFIX.length)))
        } catch {
          socket.terminate()
        }
        return
      }
      first = false
      const message = asPayload(data)
      if (message !== null) {
        this.messageHandler?.(message, () => {}, typedSocket)
      }
    }
    channel.onclose = () => {
      socket.markClosed()
      onClosed()
      const clientId = this.clientIds.get(typedSocket) ?? null
      this.sockets.delete(typedSocket)
      this.clientIds.delete(typedSocket)
      this.readyHandlers.delete(typedSocket)
      const hasOtherConnections =
        clientId !== null && Array.from(this.clientIds.values()).includes(clientId)
      this.closeHandler?.(clientId, typedSocket, hasOtherConnections)
    }
    channel.onerror = () => socket.terminate()
    return typedSocket
  }

  closeAll(): void {
    for (const socket of this.sockets.values()) {
      socket.terminate()
    }
  }

  markSecureReady(ws: WebSocket): void {
    this.readyHandlers.get(ws)?.()
  }
}

class SelfHostedDataChannelSocket extends EventEmitter {
  readonly OPEN = 1
  readonly CLOSED = 3
  readyState = this.OPEN
  private closeEmitted = false

  constructor(private readonly channel: SelfHostedDataChannel) {
    super()
  }

  get bufferedAmount(): number {
    return this.channel.bufferedAmount
  }

  send(data: string | Buffer | Uint8Array, _options?: { binary?: boolean }): void {
    if (this.readyState !== this.OPEN) {
      throw new Error('Data channel is closed')
    }
    this.channel.send(data)
  }

  close(): void {
    if (this.readyState === this.CLOSED) {
      return
    }
    this.readyState = this.CLOSED
    this.emitClose()
    this.channel.close()
  }

  terminate(): void {
    this.close()
  }

  markClosed(): void {
    this.readyState = this.CLOSED
    this.emitClose()
  }

  private emitClose(): void {
    if (this.closeEmitted) {
      return
    }
    this.closeEmitted = true
    this.emit('close')
  }
}

function asPayload(value: unknown): MobileSocketPayload | null {
  if (typeof value === 'string') {
    return value
  }
  if (value instanceof Uint8Array) {
    return value
  }
  if (value instanceof ArrayBuffer) {
    return new Uint8Array(value)
  }
  return null
}
