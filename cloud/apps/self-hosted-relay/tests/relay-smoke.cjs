const crypto = require('node:crypto')

const httpOrigin = process.env.ORCA_RELAY_TEST_HTTP_URL ?? 'http://127.0.0.1:18182'
const wsOrigin = process.env.ORCA_RELAY_TEST_WS_URL ?? 'ws://127.0.0.1:18183'

function waitForOpen(socket) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('WebSocket open timed out')), 5000)
    socket.addEventListener('open', () => {
      clearTimeout(timer)
      resolve()
    }, { once: true })
    socket.addEventListener('error', () => {
      clearTimeout(timer)
      reject(new Error('WebSocket connection failed'))
    }, { once: true })
  })
}

function waitForMessage(socket) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('WebSocket message timed out')), 5000)
    socket.addEventListener('message', (event) => {
      clearTimeout(timer)
      resolve(event)
    }, { once: true })
    socket.addEventListener('error', () => {
      clearTimeout(timer)
      reject(new Error('WebSocket connection failed'))
    }, { once: true })
  })
}

function waitForClose(socket) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('WebSocket close timed out')), 5000)
    socket.addEventListener('close', () => {
      clearTimeout(timer)
      resolve()
    }, { once: true })
  })
}

function expectNoMessage(socket, timeoutMs = 100) {
  return new Promise((resolve, reject) => {
    const onMessage = () => {
      clearTimeout(timer)
      socket.removeEventListener('message', onMessage)
      reject(new Error('Signal was delivered to the wrong session'))
    }
    const timer = setTimeout(() => {
      socket.removeEventListener('message', onMessage)
      resolve()
    }, timeoutMs)
    socket.addEventListener('message', onMessage)
  })
}

async function post(path, body) {
  return await fetch(`${httpOrigin}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body)
  })
}

async function register(username, passwordHash) {
  const response = await post('/v1/auth/register', {
    username,
    email: `${username}@example.test`,
    phone: `${Date.now()}-${crypto.randomBytes(4).toString('hex')}`,
    passwordHash
  })
  if (!response.ok) {
    throw new Error(`Registration failed with HTTP ${response.status}`)
  }
}

async function login(username, deviceName, clientKind, passwordHash) {
  const response = await post('/v1/auth/login', {
    loginName: username,
    passwordHash,
    deviceName,
    clientKind,
    remember: true
  })
  if (!response.ok) {
    throw new Error(`Login failed with HTTP ${response.status}`)
  }
  return await response.json()
}

async function openPeer(path, frame) {
  const socket = new WebSocket(`${wsOrigin}${path}`)
  socket.binaryType = 'arraybuffer'
  await waitForOpen(socket)
  const message = waitForMessage(socket)
  socket.send(JSON.stringify(frame))
  return { socket, message: await message }
}

async function run() {
  const healthResponse = await fetch(`${httpOrigin}/`)
  const health = await healthResponse.json()
  if (!healthResponse.ok || health.service !== 'orca-self-hosted-relay') {
    throw new Error('Relay root health check failed')
  }

  const configResponse = await fetch(`${httpOrigin}/v1/config`)
  const config = await configResponse.json()
  if (!config.clientPasswordSalt || !config.websocketUrl) {
    throw new Error('Relay configuration is incomplete')
  }
  const firstHash = crypto.createHash('sha256').update('RelayTest-2026!').digest('hex').toUpperCase()
  const passwordHash = crypto.createHash('sha256')
    .update(firstHash + config.clientPasswordSalt)
    .digest('hex')
    .toUpperCase()
  const suffix = crypto.randomBytes(5).toString('hex')
  const ownerName = `relay-owner-${suffix}`
  const viewerName = `relay-viewer-${suffix}`
  const viewer2Name = `relay-viewer2-${suffix}`
  const outsiderName = `relay-outsider-${suffix}`

  await register(ownerName, passwordHash)
  await register(viewerName, passwordHash)
  await register(viewer2Name, passwordHash)
  await register(outsiderName, passwordHash)

  const hostLogin = await login(ownerName, 'smoke-pc', 'desktop', passwordHash)
  await login(ownerName, 'smoke-pc-secondary', 'desktop', passwordHash)
  const viewerLogin = await login(viewerName, 'smoke-phone', 'mobile', passwordHash)
  const viewer2Login = await login(viewer2Name, 'smoke-phone-2', 'mobile', passwordHash)
  const outsiderLogin = await login(outsiderName, 'outsider-phone', 'mobile', passwordHash)
  const ownerSession = await post('/v1/auth/session', {
    loginCode: hostLogin.loginCode,
    deviceName: 'smoke-pc'
  })
  if (!ownerSession.ok) {
    throw new Error('Logging into a second PC invalidated the first PC session')
  }
  const hostId = `host-${suffix}`
  const ownerProof = { loginCode: hostLogin.loginCode, deviceName: 'smoke-pc' }

  const hostRegistration = await post('/v1/relay/host/register', {
    ...ownerProof,
    hostId,
    deviceName: 'smoke-pc'
  })
  if (!hostRegistration.ok) {
    throw new Error('Host registration failed')
  }

  const pairingResponse = await post('/v1/relay/pairing/create', { ...ownerProof, hostId })
  const pairing = await pairingResponse.json()
  if (!pairingResponse.ok) {
    throw new Error('Pairing code creation failed')
  }

  const redeemResponse = await post('/v1/relay/pairing/redeem', {
    loginCode: viewerLogin.loginCode,
    deviceName: 'smoke-phone',
    pairingCode: pairing.pairingCode
  })
  if (!redeemResponse.ok) {
    throw new Error('Pairing code redemption failed')
  }
  const pairing2Response = await post('/v1/relay/pairing/create', { ...ownerProof, hostId })
  const pairing2 = await pairing2Response.json()
  const redeem2Response = await post('/v1/relay/pairing/redeem', {
    loginCode: viewer2Login.loginCode,
    deviceName: 'smoke-phone-2',
    pairingCode: pairing2.pairingCode
  })
  if (!pairing2Response.ok || !redeem2Response.ok) {
    throw new Error('Second viewer pairing failed')
  }

  const reuseResponse = await post('/v1/relay/pairing/redeem', {
    loginCode: outsiderLogin.loginCode,
    deviceName: 'outsider-phone',
    pairingCode: pairing.pairingCode
  })
  if (reuseResponse.ok) {
    throw new Error('Pairing code was reusable')
  }

  let hostSocket
  let clientSocket
  let client2Socket
  let outsiderSocket
  try {
    const host = await openPeer(`/v1/signal/host/${hostId}`, {
      type: 'host-auth',
      hostId,
      loginCode: hostLogin.loginCode,
      deviceName: 'smoke-pc'
    })
    hostSocket = host.socket
    const hostHello = JSON.parse(host.message.data)
    if (!hostHello.ok || hostHello.serverDataRelay !== false ||
        hostHello.transport !== 'direct-only') {
      throw new Error('Host authentication failed')
    }

    const outsider = await openPeer(`/v1/signal/client/${hostId}`, {
      type: 'client-auth',
      hostId,
      loginCode: outsiderLogin.loginCode,
      deviceName: 'outsider-phone',
      sessionId: crypto.randomBytes(16).toString('hex')
    })
    outsiderSocket = outsider.socket
    if (JSON.parse(outsider.message.data).ok) {
      throw new Error('Unpaired account connected to host')
    }

    const client = await openPeer(`/v1/signal/client/${hostId}`, {
      type: 'client-auth',
      hostId,
      loginCode: viewerLogin.loginCode,
      deviceName: 'smoke-phone',
      sessionId: crypto.randomBytes(16).toString('hex')
    })
    clientSocket = client.socket
    const sessionId = JSON.parse(client.message.data).sessionId
    const clientHello = JSON.parse(client.message.data)
    if (!clientHello.ok || clientHello.sessionId !== sessionId ||
        clientHello.serverDataRelay !== false ||
        clientHello.transport !== 'direct-only') {
      throw new Error('Paired account authentication failed')
    }
    const sessionId2 = crypto.randomBytes(16).toString('hex')
    const client2 = await openPeer(`/v1/signal/client/${hostId}`, {
      type: 'client-auth',
      hostId,
      loginCode: viewer2Login.loginCode,
      deviceName: 'smoke-phone-2',
      sessionId: sessionId2
    })
    client2Socket = client2.socket
    if (!JSON.parse(client2.message.data).ok) {
      throw new Error('Second paired account authentication failed')
    }

    const hostSignalMessage = waitForMessage(hostSocket)
    clientSocket.send(JSON.stringify({
      type: 'offer',
      sdp: 'v=0 smoke-offer',
      sessionId
    }))
    const hostSignal = JSON.parse((await hostSignalMessage).data)
    if (hostSignal.type !== 'signal' ||
        hostSignal.message.type !== 'offer' ||
        hostSignal.fromDevice !== 'smoke-phone') {
      throw new Error('ICE/SDP signal did not reach the desktop')
    }

    const clientSignalMessage = waitForMessage(clientSocket)
    hostSocket.send(JSON.stringify({
      type: 'answer',
      sdp: 'v=0 smoke-answer',
      sessionId
    }))
    const clientSignal = JSON.parse((await clientSignalMessage).data)
    if (clientSignal.type !== 'signal' ||
        clientSignal.message.type !== 'answer' ||
        clientSignal.fromDevice !== 'smoke-pc') {
      throw new Error('ICE/SDP signal did not reach the phone')
    }
    await expectNoMessage(client2Socket)

    const secondHostSignalMessage = waitForMessage(hostSocket)
    client2Socket.send(JSON.stringify({
      type: 'offer',
      sdp: 'v=0 smoke-offer-2',
      sessionId: sessionId2
    }))
    const secondHostSignal = JSON.parse((await secondHostSignalMessage).data)
    if (secondHostSignal.message.sessionId !== sessionId2 ||
        secondHostSignal.fromDevice !== 'smoke-phone-2') {
      throw new Error('Second phone offer was not session-scoped')
    }
    const secondClientSignalMessage = waitForMessage(client2Socket)
    hostSocket.send(JSON.stringify({
      type: 'answer',
      sdp: 'v=0 smoke-answer-2',
      sessionId: sessionId2
    }))
    const secondClientSignal = JSON.parse((await secondClientSignalMessage).data)
    if (secondClientSignal.message.sessionId !== sessionId2) {
      throw new Error('Desktop answer did not reach the matching phone')
    }

    const closePromise = waitForClose(clientSocket)
    const revokeResponse = await post('/v1/relay/pairing/revoke', {
      ...ownerProof,
      hostId,
      viewerUserId: viewerLogin.user.id
    })
    if (!revokeResponse.ok) {
      throw new Error('Pair revocation failed')
    }
    await closePromise

    const binaryErrorMessage = waitForMessage(hostSocket)
    const binaryClose = waitForClose(hostSocket)
    hostSocket.send(new Uint8Array([0, 1, 2, 255]))
    const binaryError = JSON.parse((await binaryErrorMessage).data)
    if (binaryError.code !== 'binary_data_relay_disabled' ||
        binaryError.serverDataRelay !== false) {
      throw new Error('Binary data was not explicitly rejected')
    }
    await binaryClose
  } finally {
    for (const socket of [hostSocket, clientSocket, client2Socket, outsiderSocket]) {
      if (socket && socket.readyState < WebSocket.CLOSING) {
        socket.close()
      }
    }
  }
}

run()
  .then(() => console.log('Relay smoke test passed'))
  .catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
