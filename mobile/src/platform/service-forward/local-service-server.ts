import TcpSocket from 'react-native-tcp-socket'
import { randomUUID } from 'expo-crypto'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import { forwardServiceSocket, type SocketFailure } from './service-socket'

export type ServicePage = {
  uri: string
  headers: Record<string, string>
  localOrigin: string
  takeSocketFailure: () => SocketFailure | null
}

export type ServerFailure = { stage: 'listen' | 'offline'; code: string }

export function listenForService(
  client: RpcClient,
  url: URL,
  ready: (page: ServicePage) => void,
  failed: (error: ServerFailure) => void
) {
  const token = randomUUID()
  const connections = new Set<() => void>()
  let closed = false
  let localOrigin = ''
  let socketFailure: SocketFailure | null = null
  const server = TcpSocket.createServer((socket) => {
    if (closed || !localOrigin || connections.size >= 16 || client.getState() !== 'connected') {
      socket.destroy()
      return
    }
    const dispose = forwardServiceSocket(
      socket,
      client,
      { origin: url.origin, localOrigin, token },
      (error) => {
        // An idle or subresource socket must not replace a working page with an error.
        socketFailure = error
      }
    )
    connections.add(dispose)
    socket.on('close', () => connections.delete(dispose))
  })
  let off: (() => void) | undefined
  const stop = () => {
    if (closed) {
      return
    }
    closed = true
    for (const close of connections) {
      close()
    }
    connections.clear()
    if (localOrigin) {
      server.close()
    }
    off?.()
  }
  off = client.onStateChange((state) => {
    if (!closed && state !== 'connected') {
      failed({ stage: 'offline', code: state })
      stop()
    }
  })
  if (closed) {
    off()
    return stop
  }
  server.on('error', () => {
    if (!closed) {
      failed({ stage: 'listen', code: 'listen_failed' })
    }
  })
  server.listen({ host: '127.0.0.1', port: 0, reuseAddress: false }, () => {
    if (closed) {
      server.close()
      return
    }
    const address = server.address()
    if (!address?.port) {
      server.close()
      failed({ stage: 'listen', code: 'no_port' })
      return
    }
    localOrigin = `http://127.0.0.1:${address.port}`
    ready({
      uri: localOrigin + url.pathname + url.search + url.hash,
      headers: { 'X-Orca-Preview': token },
      localOrigin,
      takeSocketFailure() {
        const error = socketFailure
        socketFailure = null
        return error
      }
    })
  })
  return stop
}
