import type { SelfHostedDataChannel } from './direct-peer-session'

type SocketEventHandler = ((event: { target: DataChannelWebSocket }) => void) | null
type MessageEventHandler = ((event: { target: DataChannelWebSocket; data: unknown }) => void) | null

export class DataChannelWebSocket {
  readonly CONNECTING = 0
  readonly OPEN = 1
  readonly CLOSING = 2
  readonly CLOSED = 3
  private openHandler: SocketEventHandler = null
  private messageHandler: MessageEventHandler = null
  private errorHandler: SocketEventHandler = null
  private closeHandler: SocketEventHandler = null
  private state: 0 | 1 | 2 | 3 = 0
  private didEmitClose = false
  private didEmitError = false
  private channel: SelfHostedDataChannel | null = null
  onpong?: () => void
  markSecureReady?: () => void

  constructor(private readonly onDispose: () => void) {}

  attach(channel: SelfHostedDataChannel): void {
    if (this.channel || this.state === this.CLOSED) {
      channel.close()
      return
    }
    this.channel = channel
    channel.onpong = () => this.onpong?.()
    channel.onopen = () => {
      if (this.state !== this.CONNECTING) {
        return
      }
      this.state = this.OPEN
      this.openHandler?.({ target: this })
    }
    channel.onmessage = (event) => {
      this.messageHandler?.({ target: this, data: event.data })
    }
    channel.onerror = () => {
      this.fail()
    }
    channel.onclose = () => {
      this.state = this.CLOSED
      this.onDispose()
      this.emitClose()
    }
    if (channel.readyState === 'open') {
      queueMicrotask(() => channel.onopen?.())
    }
  }

  get readyState(): number {
    return this.state
  }

  get bufferedAmount(): number {
    return this.channel?.bufferedAmount ?? 0
  }

  set onopen(handler: SocketEventHandler) {
    this.openHandler = handler
    if (handler && this.state === this.OPEN) {
      queueMicrotask(() => handler({ target: this }))
    }
  }

  set onmessage(handler: MessageEventHandler) {
    this.messageHandler = handler
  }

  set onerror(handler: SocketEventHandler) {
    this.errorHandler = handler
    if (handler && this.didEmitError) {
      queueMicrotask(() => handler({ target: this }))
    }
  }

  set onclose(handler: SocketEventHandler) {
    this.closeHandler = handler
    if (handler && this.state === this.CLOSED && this.didEmitClose) {
      queueMicrotask(() => handler({ target: this }))
    }
  }

  send(data: string | ArrayBuffer | ArrayBufferView): void {
    if (this.state !== this.OPEN) {
      throw new Error('Data channel is not open')
    }
    if (!this.channel) {
      throw new Error('Data channel is not available')
    }
    this.channel.send(data)
  }

  ping(): void {
    this.channel?.ping?.()
  }

  close(): void {
    if (this.state === this.CLOSED || this.state === this.CLOSING) {
      return
    }
    this.state = this.CLOSING
    this.onDispose()
    this.channel?.close()
    this.state = this.CLOSED
    this.emitClose()
  }

  terminate(): void {
    this.close()
  }

  fail(): void {
    if (this.state === this.CLOSED) {
      return
    }
    this.state = this.CLOSED
    if (!this.didEmitError) {
      this.didEmitError = true
      this.errorHandler?.({ target: this })
    }
    this.onDispose()
    this.channel?.close()
    this.emitClose()
  }

  private emitClose(): void {
    if (this.didEmitClose) {
      return
    }
    this.didEmitClose = true
    this.closeHandler?.({ target: this })
  }
}
