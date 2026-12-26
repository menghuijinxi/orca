import { EventEmitter } from 'node:events'
import { randomUUID } from 'node:crypto'
import WebSocket, { type ClientOptions } from 'ws'
import { RTCPeerConnection } from 'node-datachannel/polyfill'
import { SELF_HOSTED_ICE_SERVERS, type SelfHostedPeerConnection } from './direct-peer-session'
import { createDirectViewer } from './direct-viewer'
import { deriveSelfHostedRelayHostId } from './host-id'
import {
  desktopDirect,
  trustedSignalOrigin,
  type DesktopDirectAccount
} from './desktop-direct-state'
import type { DataChannelWebSocket } from './datachannel-websocket'
import type { PairedRuntimeConnection } from '../pairing/paired-runtime-connection'

class DesktopDirectSocket extends EventEmitter {
  readonly OPEN = 1
  readonly CLOSED = 3
  private readonly socket: DataChannelWebSocket

  constructor(account: DesktopDirectAccount, hostId: string) {
    super()
    const websocketUrl = trustedSignalOrigin(account.websocketUrl)
    const peer = new RTCPeerConnection({
      iceServers: SELF_HOSTED_ICE_SERVERS.map(({ urls }) => ({ urls }))
    })
    this.socket = createDirectViewer(
      {
        ...account,
        websocketUrl,
        hostId,
        onTraffic: desktopDirect.count,
        onFailure: (reason) => {
          desktopDirect.stats.error = `P2P 直连失败：${reason}`
        }
      },
      randomUUID(),
      peer as unknown as SelfHostedPeerConnection,
      (url) =>
        new WebSocket(url, {
          maxPayload: 96 * 1024,
          handshakeTimeout: 12_000
        }) as unknown as globalThis.WebSocket
    )
    this.socket.onopen = () => {
      desktopDirect.stats.error = ''
      this.emit('open')
    }
    this.socket.onmessage = ({ data }) => {
      this.emit(
        'message',
        typeof data === 'string' ? Buffer.from(data) : data,
        typeof data !== 'string'
      )
    }
    this.socket.onpong = () => this.emit('pong')
    this.socket.onerror = () => {
      if (this.listenerCount('error')) {
        this.emit('error', new Error(desktopDirect.stats.error || 'P2P 直连失败'))
      }
    }
    this.socket.onclose = () => this.emit('close', 1006, Buffer.alloc(0))
  }

  get readyState(): number {
    return this.socket.readyState
  }

  get bufferedAmount(): number {
    return this.socket.bufferedAmount
  }

  send(data: string | Uint8Array | ArrayBuffer): void {
    this.socket.send(data)
  }

  ping(): void {
    this.socket.ping()
  }

  close(): void {
    this.socket.close()
  }

  terminate(): void {
    this.close()
  }
}

export function dialRuntimeSocket(
  connection: PairedRuntimeConnection,
  options: ClientOptions
): WebSocket {
  const account = desktopDirect.account()
  if (!account && desktopDirect.required()) {
    throw new Error('请先登录自建直连账号，不会切换到中转连接')
  }
  const socket = account
    ? new DesktopDirectSocket(account, deriveSelfHostedRelayHostId(connection.hostPublicKeyB64))
    : new WebSocket(connection.endpoint, options)
  desktopDirect.sockets.add(socket)
  socket.once('close', () => desktopDirect.sockets.delete(socket))
  return socket as WebSocket
}
