import { createHash } from 'node:crypto'
import {
  createServer,
  request as httpRequest,
  type IncomingMessage,
  type ServerResponse
} from 'node:http'
import { request as httpsRequest } from 'node:https'
import type { Duplex } from 'node:stream'
import { isIP } from 'node:net'
import { browserTunnelTargetBlockReason } from '../../../../browser/network/tunnels/browser-network-tunnel-destination-policy'
import { mobileServiceUrl } from '../../../../../shared/workspace/ports/mobile-service-url'

export function serviceTarget(origin: string, localOrigin: string) {
  const url = mobileServiceUrl(origin)
  const local = new URL(localOrigin)
  if (
    !url ||
    url.origin !== origin ||
    local.origin !== localOrigin ||
    local.protocol !== 'http:' ||
    local.hostname !== '127.0.0.1' ||
    !local.port
  ) {
    throw new Error('invalid_service_origin')
  }
  let hostname = url.hostname.replace(/^\[|\]$|\.$/g, '')
  if (hostname === '0.0.0.0' || hostname === 'localhost' || hostname.endsWith('.localhost')) {
    hostname = '127.0.0.1'
  }
  if (hostname === '::') {
    hostname = '::1'
  }
  const port = Number(url.port || (url.protocol === 'https:' ? 443 : 80))
  if (!port || !isIP(hostname) || browserTunnelTargetBlockReason(hostname, port)) {
    throw new Error('blocked_service_target')
  }
  return { url, local, hostname, port }
}

type Target = ReturnType<typeof serviceTarget>

function cookiePrefix(token: string) {
  return `svc_${createHash('sha256').update(token).digest('hex').slice(0, 24)}_`
}

// Only this WebView received the bootstrap secret. Never pass it or other loopback cookies upstream.
function requestHeaders(req: IncomingMessage, target: Target, token: string, upgrade: boolean) {
  const { local, url } = target
  const cookies = (req.headers.cookie ?? '').split(/;\s*/)
  if (
    req.headers.host !== local.host ||
    !req.url?.startsWith('/') ||
    !cookies.includes(`orca_${local.port}=${token}`) ||
    (req.headers.origin && req.headers.origin !== local.origin) ||
    req.headers['sec-fetch-site'] === 'cross-site'
  ) {
    return null
  }
  const headers = { ...req.headers, host: url.host }
  delete headers['proxy-authorization']
  delete headers['proxy-connection']
  delete headers['x-orca-preview']
  const prefix = cookiePrefix(token)
  delete headers.cookie
  const ownCookies = cookies
    .filter((value) => value.startsWith(prefix))
    .map((value) => value.slice(prefix.length))
  if (ownCookies.length) {
    headers.cookie = ownCookies.join('; ')
  }
  if (headers.origin) {
    headers.origin = url.origin
  }
  if (headers.referer) {
    headers.referer = headers.referer.replace(local.origin, url.origin)
  }
  if (!upgrade) {
    delete headers.upgrade
    headers.connection = 'close'
  }
  return headers
}

function forward(
  req: IncomingMessage,
  target: Target,
  token: string,
  res?: ServerResponse,
  pending?: Buffer
) {
  const { local, url, hostname, port } = target
  const socket = req.socket
  if (
    res &&
    req.method === 'GET' &&
    req.headers.host === local.host &&
    req.headers['x-orca-preview'] === token &&
    req.url?.startsWith('/') &&
    !req.headers.cookie?.split(/;\s*/).includes(`orca_${local.port}=${token}`)
  ) {
    res
      .writeHead(302, {
        'Set-Cookie': `orca_${local.port}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=14400`,
        'Cache-Control': 'no-store',
        Location: local.origin + req.url
      })
      .end()
    return
  }
  const headers = requestHeaders(req, target, token, !res)
  if (!headers || browserTunnelTargetBlockReason(hostname, port)) {
    if (res) {
      res.writeHead(403).end()
    } else {
      socket.destroy()
    }
    return
  }
  const send = url.protocol === 'https:' ? httpsRequest : httpRequest
  const upstream = send({
    hostname,
    port,
    method: req.method,
    path: req.url,
    headers,
    agent: false,
    ...(url.protocol === 'https:' && !isIP(url.hostname) ? { servername: url.hostname } : {})
  })
  const cancel = () => upstream.destroy()
  const fail = () => {
    if (res && !res.headersSent) {
      res.writeHead(502, { 'Cache-Control': 'no-store' }).end('Service unavailable')
    } else {
      socket.destroy()
    }
  }
  upstream.once('error', fail)
  upstream.setTimeout(30000, cancel)
  req.once('aborted', cancel)
  if (res) {
    res.once('close', cancel)
  } else {
    socket.once('close', cancel)
  }
  upstream.once('response', (response) => {
    if (!res) {
      response.destroy()
      socket.destroy()
      return
    }
    const reply = { ...response.headers }
    delete reply.connection
    delete reply['keep-alive']
    delete reply['alt-svc']
    if (reply.location) {
      try {
        const next = new URL(reply.location, url.origin + req.url)
        if (next.origin === url.origin) {
          reply.location = local.origin + next.pathname + next.search + next.hash
        }
      } catch {
        delete reply.location
      }
    }
    if (reply['set-cookie']) {
      reply['set-cookie'] = reply['set-cookie'].map(
        (cookie) => cookiePrefix(token) + cookie.replace(/;\s*domain=[^;]*/gi, '')
      )
    }
    if (reply['access-control-allow-origin'] === url.origin) {
      reply['access-control-allow-origin'] = local.origin
    }
    res.writeHead(response.statusCode ?? 502, reply)
    response.once('error', () => res.destroy())
    response.pipe(res)
  })
  upstream.once('upgrade', (response, peer, head) => {
    if (res || socket.destroyed) {
      peer.destroy()
      return
    }
    peer.setTimeout(0)
    const lines = ['HTTP/1.1 101 Switching Protocols', 'Connection: Upgrade', 'Upgrade: websocket']
    for (const name of [
      'sec-websocket-accept',
      'sec-websocket-protocol',
      'sec-websocket-extensions'
    ]) {
      if (response.headers[name]) {
        lines.push(`${name}: ${response.headers[name]}`)
      }
    }
    socket.write(`${lines.join('\r\n')}\r\n\r\n`)
    if (head.length) {
      socket.write(head)
    }
    if (pending?.length) {
      peer.write(pending)
    }
    socket.once('close', () => peer.destroy())
    peer.once('error', () => socket.destroy())
    peer.once('close', () => socket.end())
    socket.pipe(peer).pipe(socket)
  })
  req.pipe(upstream)
}

// Let Node parse framing, keep-alive, uploads and upgrades, without opening a desktop listener.
export function serveMobileService(socket: Duplex, target: Target, token: string): void {
  const server = createServer((req, res) => {
    try {
      forward(req, target, token, res)
    } catch {
      socket.destroy()
    }
  })
  server.keepAliveTimeout = 0
  server.timeout = 0
  server.on('clientError', () => socket.destroy())
  server.on('upgrade', (req, peer, head) => {
    if (req.headers.upgrade?.toLowerCase() !== 'websocket') {
      peer.destroy()
    } else {
      try {
        forward(req, target, token, undefined, head)
      } catch {
        socket.destroy()
      }
    }
  })
  server.on('connect', (_req, peer) => peer.destroy())
  server.emit('connection', socket)
}
