import { EventEmitter } from 'node:events'
import { randomUUID } from 'node:crypto'
import WebSocket, { type ClientOptions } from 'ws'
import { RTCPeerConnection } from 'node-datachannel/polyfill'
import { SELF_HOSTED_ICE_SERVERS, type SelfHostedPeerConnection } from './direct-peer-session'
import { createDirectViewer } from './direct-viewer'
import { deriveSelfHostedRelayHostId } from './host-id'
import { resolveDirectAccess, type DirectAccess } from './direct-access'
import { desktopDirect, trustedSignalOrigin } from './desktop-direct-state'
import type { DataChannelWebSocket } from './datachannel-websocket'
import type { PairedRuntimeConnection } from '../pairing/paired-runtime-connection'
import type { RemoteRuntimeClientHandshake } from '../remote-runtime-client-framing'

class DesktopDirectSocket extends EventEmitter {
  readonly OPEN = 1
  readonly CLOSED = 3
  private readonly socket: DataChannelWebSocket

  constructor(access: DirectAccess, hostId: string, handshake: RemoteRuntimeClientHandshake) {
    super()
    const peer = new RTCPeerConnection({
      iceServers: SELF_HOSTED_ICE_SERVERS.map(({ urls }) => ({ urls }))
    })
    this.socket = createDesktopSignalSocket(access, hostId, peer)
    handshake.onAuthenticated = () => {
      try {
        this.socket.markSecureReady?.()
      } catch {
        this.close()
      }
    }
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

export function createDesktopSignalSocket(
  access: DirectAccess,
  hostId: string,
  peer = new RTCPeerConnection({
    iceServers: SELF_HOSTED_ICE_SERVERS.map(({ urls }) => ({ urls }))
  })
): DataChannelWebSocket {
  return createDirectViewer(
    {
      deviceName: access.deviceName,
      websocketUrl: trustedSignalOrigin(access.websocketUrl),
      hostId,
      ...('pairingToken' in access
        ? { pairingToken: access.pairingToken }
        : { loginCode: access.loginCode }),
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
}

export function dialRuntimeSocket(
  connection: PairedRuntimeConnection,
  options: ClientOptions,
  handshake: RemoteRuntimeClientHandshake
): WebSocket {
  const account = desktopDirect.account()
  const endpoint = new URL(connection.endpoint)
  const directEndpoint = endpoint.pathname.startsWith('/p2p/')
  const access = directEndpoint
    ? resolveDirectAccess(
        connection.endpoint,
        connection.hostPublicKeyB64,
        account,
        desktopDirect.guests
      )
    : null
  if (directEndpoint && !access) {
    throw new Error('此设备没有该电脑的直连授权，不会切换到中转连接')
  }
  if (!directEndpoint && !account && desktopDirect.required()) {
    throw new Error('请先登录自建直连账号，不会切换到中转连接')
  }
  const socket = access
    ? new DesktopDirectSocket(
        access,
        deriveSelfHostedRelayHostId(connection.hostPublicKeyB64),
        handshake
      )
    : new WebSocket(connection.endpoint, options)
  desktopDirect.sockets.add(socket)
  socket.once('close', () => desktopDirect.sockets.delete(socket))
  return socket as WebSocket
}
