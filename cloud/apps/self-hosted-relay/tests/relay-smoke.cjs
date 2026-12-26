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
  const outsiderName = `relay-outsider-${suffix}`

  await register(ownerName, passwordHash)
  await register(viewerName, passwordHash)
  await register(outsiderName, passwordHash)

  const hostLogin = await login(ownerName, 'smoke-pc', 'desktop', passwordHash)
  await login(ownerName, 'smoke-pc-secondary', 'desktop', passwordHash)
  const viewerLogin = await login(viewerName, 'smoke-phone', 'mobile', passwordHash)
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
  let outsiderSocket
  try {
    const host = await openPeer(`/v1/host/${hostId}`, {
      type: 'host-auth',
      hostId,
      loginCode: hostLogin.loginCode,
      deviceName: 'smoke-pc'
    })
    hostSocket = host.socket
    if (!JSON.parse(host.message.data).ok) {
      throw new Error('Host authentication failed')
    }

    const outsider = await openPeer(`/v1/connect/${hostId}`, {
      type: 'client-auth',
      hostId,
      loginCode: outsiderLogin.loginCode,
      deviceName: 'outsider-phone'
    })
    outsiderSocket = outsider.socket
    if (JSON.parse(outsider.message.data).ok) {
      throw new Error('Unpaired account connected to host')
    }

    const client = await openPeer(`/v1/connect/${hostId}`, {
      type: 'client-auth',
      hostId,
      loginCode: viewerLogin.loginCode,
      deviceName: 'smoke-phone'
    })
    clientSocket = client.socket
    if (!JSON.parse(client.message.data).ok) {
      throw new Error('Paired account authentication failed')
    }

    const hostTextMessage = waitForMessage(hostSocket)
    clientSocket.send('phone-to-pc')
    const hostText = await hostTextMessage
    if (hostText.data !== 'phone-to-pc') {
      throw new Error('Text frame did not reach the desktop')
    }

    const clientBinaryMessage = waitForMessage(clientSocket)
    hostSocket.send(new Uint8Array([0, 1, 2, 255]))
    const clientBinary = await clientBinaryMessage
    if (!(clientBinary.data instanceof ArrayBuffer) ||
        Buffer.from(clientBinary.data).toString('hex') !== '000102ff') {
      throw new Error('Binary frame did not reach the phone')
    }

    const largeFrame = new Uint8Array(8 * 1024 * 1024)
    for (let index = 0; index < largeFrame.length; index += 1) {
      largeFrame[index] = index % 251
    }
    const largeFrameDigest = crypto.createHash('sha256').update(largeFrame).digest('hex')
    const largeFrameMessage = waitForMessage(hostSocket)
    clientSocket.send(largeFrame)
    const forwardedLargeFrame = await largeFrameMessage
    if (!(forwardedLargeFrame.data instanceof ArrayBuffer) ||
        crypto.createHash('sha256').update(Buffer.from(forwardedLargeFrame.data)).digest('hex') !==
          largeFrameDigest) {
      throw new Error('8 MiB frame was not forwarded intact')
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
  } finally {
    for (const socket of [hostSocket, clientSocket, outsiderSocket]) {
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
