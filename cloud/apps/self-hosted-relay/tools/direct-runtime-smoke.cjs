require('tsx/cjs')
const assert = require('node:assert/strict')
const { appendFileSync, mkdtempSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { dirname, join, resolve } = require('node:path')
const { createHash, randomBytes, randomUUID } = require('node:crypto')
const http = require('node:http')
const net = require('node:net')
const { once } = require('node:events')
const { WebSocket, WebSocketServer } = require('ws')
const { RTCPeerConnection } = require('node-datachannel/polyfill')
const { RpcDispatcher } = require('../../../../src/main/runtime/rpc/dispatcher.ts')
const {
  NETWORK_PORT_FORWARD_METHODS
} = require('../../../../src/main/runtime/rpc/methods/workspace-ports/network-port-forward.ts')
const {
  PairedPortForwardTunnel
} = require('../../../../src/main/ports/paired-forwards/paired-port-forward-tunnel.ts')
const {
  runtimeHostKeyFingerprint
} = require('../../../../src/main/ipc/runtime-environments/catalog/runtime-environment-host-key.ts')
const {
  pipeUpstreamToClient
} = require('../../../../src/main/browser/network/tunnels/remote-browser-socks-upstream.ts')
const {
  readLocalFileRange
} = require('../../../../src/main/filesystem/local-file-io/local-file-range-read.ts')
const {
  RemoteRuntimeRequestConnection
} = require('../../../../src/shared/remote-runtime/requests/remote-runtime-request-connection.ts')
const {
  DeviceRegistry
} = require('../../../../src/main/runtime/rpc/server/pairing/device-registry.ts')
const {
  loadOrCreateE2EEKeypair
} = require('../../../../src/main/runtime/rpc/server/pairing/e2ee-keypair.ts')
const {
  MobileSocketWiring
} = require('../../../../src/main/runtime/rpc/mobile/mobile-socket-wiring.ts')
const {
  SelfHostedRelayHost
} = require('../../../../src/main/runtime/rpc/mobile/self-hosted-relay-host.ts')
const {
  deriveSelfHostedRelayHostId
} = require('../../../../src/shared/remote-runtime/self-hosted/host-id.ts')
const {
  desktopDirect
} = require('../../../../src/shared/remote-runtime/self-hosted/desktop-direct-state.ts')
const {
  loginDirectAccount,
  requestAccount,
  serverOrigin
} = require('../../../../src/shared/remote-runtime/self-hosted/account-api.ts')
const {
  directEndpoint,
  inviteProof,
  listDirectDevices,
  loginProof,
  redeemDirectInvite
} = require('../../../../src/shared/remote-runtime/self-hosted/direct-access.ts')
const {
  SELF_HOSTED_DESKTOP_STUN_URL
} = require('../../../../src/shared/remote-runtime/self-hosted/direct-peer-session.ts')
const {
  enrollDirectDevice
} = require('../../../../src/shared/remote-runtime/self-hosted/direct-enrollment.ts')
const {
  createDesktopSignalSocket
} = require('../../../../src/shared/remote-runtime/self-hosted/desktop-direct-socket.ts')
const {
  sendRemoteRuntimeRequestOnOwnSocket
} = require('../../../../src/shared/remote-runtime/requests/remote-runtime-request-own-socket.ts')

async function checkWeb(connection) {
  const tunnel = new PairedPortForwardTunnel(
    'smoke',
    runtimeHostKeyFingerprint(connection.hostPublicKeyB64),
    async () => ({ connection })
  )
  const image = randomBytes(2 * 1024 * 1024)
  const origin = http.createServer((request, response) => {
    if (request.url === '/events') {
      response.writeHead(200, { 'Content-Type': 'text/event-stream' })
      response.write('data: first\n\n')
      response.end('data: second\n\n')
    } else {
      response.end(image)
    }
  })
  const echoes = new WebSocketServer({ server: origin })
  echoes.on('connection', (peer) => peer.on('message', (message) => peer.send(message)))
  const forwarded = net.createServer((socket) => {
    socket.on('error', () => socket.destroy())
    void tunnel.open({ host: '127.0.0.1', port: origin.address().port }).then(
      (upstream) => {
        socket.once('close', () => upstream.destroy())
        upstream.once('error', () => socket.destroy())
        pipeUpstreamToClient(upstream, socket)
        socket.pipe(upstream)
      },
      (error) => socket.destroy(error)
    )
  })
  let viewer
  try {
    await once(origin.listen(0, '127.0.0.1'), 'listening')
    await tunnel.ensureConnected()
    await once(forwarded.listen(0, '127.0.0.1'), 'listening')
    const address = `127.0.0.1:${forwarded.address().port}`
    const request = (path) =>
      fetch(`http://${address}${path}`, { signal: AbortSignal.timeout(15000) })
    const result = Buffer.from(await (await request('/image')).arrayBuffer())
    assert.ok(image.equals(result), 'HTTP response bytes changed')
    assert.equal(await (await request('/events')).text(), 'data: first\n\ndata: second\n\n')
    viewer = new WebSocket(`ws://${address}/live`, { handshakeTimeout: 15000 })
    await once(viewer, 'open')
    const message = once(viewer, 'message', { signal: AbortSignal.timeout(15000) })
    viewer.send('Orca 直连')
    assert.equal((await message)[0].toString(), 'Orca 直连')
    console.log('Paired port forward passed: HTTP 2 MiB, SSE and WebSocket echo')
  } finally {
    viewer?.terminate()
    for (const peer of echoes.clients) {
      peer.terminate()
    }
    echoes.close()
    forwarded.close()
    tunnel.dispose()
    origin.closeAllConnections()
    origin.close()
  }
}

async function checkFile(connection, filePath) {
  const expected = createHash('sha256')
  const actual = createHash('sha256')
  const size = 257 * 1024 * 1024
  for (let written = 0; written < size; written += 1024 * 1024) {
    const bytes = randomBytes(1024 * 1024)
    appendFileSync(filePath, bytes)
    expected.update(bytes)
  }
  const client = new RemoteRuntimeRequestConnection(connection)
  const length = 384 * 1024
  let offset = 0
  try {
    while (offset < size) {
      const response = await client.request('files.readChunk', { offset, length }, 20000)
      assert.ok(response.ok)
      const chunk = response.result
      const bytes = Buffer.from(chunk.contentBase64, 'base64')
      assert.equal(bytes.length, Math.min(size - offset, length))
      assert.equal(chunk.sha256, createHash('sha256').update(bytes).digest('hex'))
      actual.update(bytes)
      offset += bytes.length
      assert.equal(chunk.eof, offset === size)
      if (offset === 32 * length) {
        client.close()
        console.log('Interrupted at', offset, 'bytes; reconnecting at saved offset')
      }
    }
    assert.equal(actual.digest('hex'), expected.digest('hex'))
    console.log('Direct encrypted file transfer passed:', offset, 'bytes, chunk and full SHA-256')
  } finally {
    client.close()
  }
}

async function signIn() {
  const httpUrl = serverOrigin(
    process.env.ORCA_RELAY_TEST_HTTP_URL ?? 'http://127.0.0.1:18182',
    'http'
  )
  const login = process.env.ORCA_RELAY_TEST_LOGIN
  const password = process.env.ORCA_RELAY_TEST_PASSWORD
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(new URL(httpUrl).hostname)
  if ((!local || login || password) && !(login && password)) {
    throw new Error('Provide a dedicated ORCA_RELAY_TEST_LOGIN and ORCA_RELAY_TEST_PASSWORD')
  }
  const username = login ?? `desktop-${randomUUID().slice(0, 8)}`
  const credentials = {
    httpUrl,
    loginName: username,
    password: password ?? randomUUID(),
    clientKind: 'desktop'
  }
  const suffix = randomUUID().slice(0, 8)
  const owner = await loginDirectAccount({
    ...credentials,
    deviceName: `smoke-host-${suffix}`,
    register: login
      ? undefined
      : { username, email: `${username}@example.test`, phone: `${Date.now()}` }
  })
  const viewer = await loginDirectAccount({ ...credentials, deviceName: `smoke-viewer-${suffix}` })
  return { owner, viewer }
}

function enrollmentSocket(access, hostId) {
  const peer = new RTCPeerConnection({ iceServers: [{ urls: SELF_HOSTED_DESKTOP_STUN_URL }] })
  peer.addEventListener('connectionstatechange', () => {
    if (peer.connectionState === 'connected') {
      const pair = peer.selectedCandidatePair()
      if (pair) {
        console.log(
          'Enrollment ICE:',
          pair.local.type,
          '->',
          pair.remote.type,
          pair.remote.transportType
        )
      }
    }
  })
  return createDesktopSignalSocket(access, hostId, peer)
}

async function enroll(host, access, code, deviceRegistry, grant) {
  const offer = await enrollDirectDevice(host, access, code, 'runtime', randomBytes, () =>
    enrollmentSocket(access, host.hostId)
  )
  const enrolled = deviceRegistry.validateToken(offer.deviceToken)
  if (!enrolled || enrolled.directGrant !== `${access.websocketUrl}/${grant}`) {
    throw new Error('E2EE enrollment did not bind the expected direct-only credential')
  }
  return {
    endpoint: directEndpoint(access),
    hostPublicKeyB64: host.publicKeyB64,
    credential: { kind: 'token', deviceToken: offer.deviceToken }
  }
}

async function run(directory) {
  const { owner, viewer } = await signIn()
  const deviceRegistry = new DeviceRegistry(directory)
  const e2eeKeypair = loadOrCreateE2EEKeypair(directory)
  const hostId = deriveSelfHostedRelayHostId(e2eeKeypair.publicKeyB64)
  const payload = `直连测试-${randomBytes(768 * 1024).toString('base64')}`
  const filePath = join(directory, 'payload.bin')
  const handlers = new Map()
  const cleanup = new Map()
  const dispatcher = new RpcDispatcher({
    runtime: {
      getRuntimeId: () => 'smoke',
      registerSubscriptionCleanup: (_id, dispose, connectionId) =>
        cleanup.set(connectionId, dispose)
    },
    methods: NETWORK_PORT_FORWARD_METHODS
  })
  const wiring = new MobileSocketWiring({
    deviceRegistry,
    e2eeKeypair,
    onReady: (socket) => host.markSecureReady(socket.ws),
    onText: async (socket, plaintext, reply, sendBinary) => {
      const request = JSON.parse(plaintext)
      const { connectionId } = socket
      if (request.method === 'network.portForward') {
        await dispatcher.dispatchStreaming(request, reply, {
          connectionId,
          clientKind: socket.device.scope,
          pairedDeviceId: socket.device.deviceId,
          clientCapabilities: socket.clientCapabilities,
          callerScope: { kind: 'runtime-paired', grants: [] },
          sendBinary,
          registerBinaryMessageHandler: (handler) => {
            handlers.set(connectionId, handler)
            return () => handlers.delete(connectionId)
          }
        })
        return
      }
      const result =
        request.method === 'files.readChunk'
          ? await readLocalFileRange(filePath, request.params.offset, request.params.length)
          : payload
      reply(JSON.stringify({ id: request.id, ok: true, result, _meta: { runtimeId: 'smoke' } }))
    },
    onBinary: (socket, bytes) => handlers.get(socket.connectionId)?.(bytes),
    onClose: (socket) => {
      cleanup.get(socket?.connectionId)?.()
      cleanup.delete(socket?.connectionId)
    }
  })
  const online = Promise.withResolvers()
  let signalFailure
  const host = new SelfHostedRelayHost({
    ...owner,
    hostId,
    deviceRegistry,
    e2eeKeypair,
    wiring,
    onState: (state, detail) => {
      if (state === 'connected') {
        online.resolve()
      } else if (state === 'failed') {
        signalFailure = new Error(`Host signaling failed: ${detail}`)
        online.reject(signalFailure)
      }
    }
  })
  const timeout = setTimeout(() => online.reject(new Error('Host registration timeout')), 10000)
  let invitation
  try {
    host.start()
    await online.promise
    desktopDirect.set({ ...viewer, server: viewer.httpUrl })
    const { hosts } = await listDirectDevices(viewer.httpUrl, viewer)
    const target = hosts.find((entry) => entry.hostId === hostId)
    assert.ok(target, 'Same-account viewer did not discover the host')
    const sameAccount = await enroll(target, viewer, '', deviceRegistry, `owner:${owner.userId}`)
    const status = await sendRemoteRuntimeRequestOnOwnSocket(
      sameAccount,
      'runtime.status',
      {},
      20000
    )
    assert.ok(status.ok && status.result === payload, 'Same-account RPC did not round-trip intact')
    console.log('Same-account discovery, enrollment without code and encrypted RPC passed')
    desktopDirect.set(null)
    const code = randomBytes(12).toString('hex')
    const proof = inviteProof(code)
    const request = { ...loginProof(owner), hostId, proof }
    await requestAccount(owner.httpUrl, 'relay/guests/create', request)
    invitation = request
    desktopDirect.invite(proof)
    const guest = await redeemDirectInvite(code, 'smoke-guest', owner.httpUrl)
    const connection = await enroll(
      guest.host,
      guest.access,
      code,
      deviceRegistry,
      `guest:${proof}`
    )
    desktopDirect.guests = [guest.access]
    const before = desktopDirect.stats.received
    const result = await sendRemoteRuntimeRequestOnOwnSocket(
      connection,
      'runtime.status',
      {},
      20000
    )
    const received = desktopDirect.stats.received - before
    if (!result.ok || result.result !== payload || received < 768 * 1024) {
      throw new Error('Large encrypted RPC response did not round-trip intact')
    }
    console.log(
      'Guest encrypted RPC passed:',
      Buffer.byteLength(payload),
      'bytes;',
      received,
      'P2P bytes'
    )
    await checkWeb(connection)
    if (process.argv.includes('--large-file') || process.env.ORCA_DIRECT_LARGE_FILE === '1') {
      await checkFile(connection, filePath)
    }
    assert.ifError(signalFailure)
    console.log(
      'Total viewer P2P bytes:',
      desktopDirect.stats.sent,
      'sent,',
      desktopDirect.stats.received,
      'received'
    )
  } finally {
    clearTimeout(timeout)
    host.stop()
    desktopDirect.set(null)
    desktopDirect.guests = []
    wiring.dispose()
    deviceRegistry.flushPendingLastSeen()
    if (invitation) {
      await requestAccount(owner.httpUrl, 'relay/guests/revoke', invitation)
      const { guests } = await listDirectDevices(owner.httpUrl, owner, hostId)
      assert.ok(!guests.some((guest) => guest.proof === invitation.proof))
      console.log('Test guest revoked')
    }
  }
}

const directory = mkdtempSync(join(resolve(tmpdir()), 'orca-p2p-check-'))
run(directory)
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => {
    assert.equal(dirname(directory), resolve(tmpdir()))
    rmSync(directory, { recursive: true, force: true })
  })
