import type { WebSocket } from 'ws'
import type { MobileSocketPayload, MobileSocketTransport } from './mobile-socket-transport'
import type { SelfHostedDataChannel } from '../../../../shared/remote-runtime/self-hosted/direct-peer-session'

export class SelfHostedDataChannelTransport implements MobileSocketTransport {
  private messageHandler:
    | ((message: MobileSocketPayload, reply: (response: string) => void, ws: WebSocket) => void)
    | null = null
  private closeHandler:
    | ((clientId: string | null, ws: WebSocket, hasOtherConnections: boolean) => void)
    | null = null
  private readonly sockets = new Map<WebSocket, SelfHostedDataChannelSocket>()
  private readonly clientIds = new Map<WebSocket, string>()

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

  attach(channel: SelfHostedDataChannel, onClosed: () => void): WebSocket {
    const socket = new SelfHostedDataChannelSocket(channel)
    const typedSocket = socket as unknown as WebSocket
    this.sockets.set(typedSocket, socket)
    channel.onmessage = ({ data }) => {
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
}

class SelfHostedDataChannelSocket {
  readonly OPEN = 1
  readonly CLOSED = 3
  readyState = this.OPEN

  constructor(private readonly channel: SelfHostedDataChannel) {}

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
    this.channel.close()
  }

  terminate(): void {
    this.close()
  }

  markClosed(): void {
    this.readyState = this.CLOSED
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
