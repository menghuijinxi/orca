const crypto = require('node:crypto')
const { RTCPeerConnection } = require('node-datachannel/polyfill')

const httpOrigin = process.env.ORCA_RELAY_TEST_HTTP_URL ?? 'http://127.0.0.1:18182'
const wsOrigin = process.env.ORCA_RELAY_TEST_WS_URL ?? 'ws://127.0.0.1:18183'

function waitForOpen(socket) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('WebSocket open timed out')), 5000)
    socket.addEventListener(
      'open',
      () => {
        clearTimeout(timer)
        resolve()
      },
      { once: true }
    )
    socket.addEventListener(
      'error',
      () => {
        clearTimeout(timer)
        reject(new Error('WebSocket connection failed'))
      },
      { once: true }
    )
  })
}

function waitForMessage(socket) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('WebSocket message timed out')), 5000)
    socket.addEventListener(
      'message',
      (event) => {
        clearTimeout(timer)
        resolve(event)
      },
      { once: true }
    )
    socket.addEventListener(
      'error',
      () => {
        clearTimeout(timer)
        reject(new Error('WebSocket connection failed'))
      },
      { once: true }
    )
  })
}

function waitForPeerSignal(socket, type, sessionId) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.removeEventListener('message', onMessage)
      reject(new Error(`Peer signal ${type} timed out`))
    }, 5000)
    const onMessage = (event) => {
      let payload
      try {
        payload = JSON.parse(event.data.toString())
      } catch {
        return
      }
      if (
        payload.type !== 'signal' ||
        payload.message?.type !== type ||
        payload.message?.sessionId !== sessionId
      ) {
        return
      }
      clearTimeout(timer)
      socket.removeEventListener('message', onMessage)
      resolve(payload)
    }
    socket.addEventListener('message', onMessage)
  })
}

function waitForClose(socket) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('WebSocket close timed out')), 5000)
    socket.addEventListener(
      'close',
      () => {
        clearTimeout(timer)
        resolve()
      },
      { once: true }
    )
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

function withTimeout(promise, message, timeoutMs = 15000) {
  let timer
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), timeoutMs)
    })
  ]).finally(() => clearTimeout(timer))
}

function sendPeerSignal(socket, signal) {
  socket.send(JSON.stringify(signal))
}

function listenForPeerSignal(socket, peer, sessionId, role) {
  let remoteDescriptionSet = false
  const pendingCandidates = []
  let fail
  const failed = new Promise((_, reject) => {
    fail = reject
  })
  peer.onicecandidate = ({ candidate }) => {
    if (!candidate) {
      sendPeerSignal(socket, { type: 'ice-complete', sessionId })
      return
    }
    sendPeerSignal(socket, {
      type: 'ice-candidate',
      sessionId,
      candidate: candidate.candidate.replace(/^a=/, ''),
      sdpMid: candidate.sdpMid ?? '0'
    })
  }
  peer.onconnectionstatechange = () => {
    if (peer.connectionState === 'failed') {
      fail(new Error(`${role} ICE connection failed`))
    }
  }
  const onMessage = async (event) => {
    let payload
    try {
      payload = JSON.parse(event.data.toString())
    } catch {
      return fail(new Error(`${role} received invalid signaling JSON`))
    }
    if (payload.type !== 'signal' || payload.message?.sessionId !== sessionId) {
      return
    }
    const signal = payload.message
    try {
      if (signal.type === 'ice-candidate') {
        const candidate = { candidate: signal.candidate, sdpMid: signal.sdpMid }
        if (!remoteDescriptionSet) {
          pendingCandidates.push(candidate)
        } else {
          await peer.addIceCandidate(candidate)
        }
        return
      }
      if (signal.type !== (role === 'host' ? 'offer' : 'answer')) {
        return
      }
      await peer.setRemoteDescription({ type: signal.type, sdp: signal.sdp })
      remoteDescriptionSet = true
      for (const candidate of pendingCandidates.splice(0)) {
        await peer.addIceCandidate(candidate)
      }
      if (role === 'host') {
        const answer = await peer.createAnswer()
        await peer.setLocalDescription(answer)
        const local = peer.localDescription
        sendPeerSignal(socket, {
          type: 'answer',
          sessionId,
          sdp: local.sdp
        })
      }
    } catch (error) {
      fail(error)
    }
  }
  socket.addEventListener('message', onMessage)
  return {
    failed,
    dispose: () => socket.removeEventListener('message', onMessage)
  }
}

async function verifyDirectDataChannel(hostSocket, clientSocket, sessionId, onReady) {
  const hostPeer = new RTCPeerConnection({ iceServers: [], iceTransportPolicy: 'all' })
  const clientPeer = new RTCPeerConnection({ iceServers: [], iceTransportPolicy: 'all' })
  const hostSignal = listenForPeerSignal(hostSocket, hostPeer, sessionId, 'host')
  const clientSignal = listenForPeerSignal(clientSocket, clientPeer, sessionId, 'client')
  const payload = 'direct-p2p-payload-'.repeat(8192)
  let resolvePayload
  const receivedPayload = new Promise((resolve) => {
    resolvePayload = resolve
  })
  let clientChannel
  const hostChannelReady = new Promise((resolve) => {
    hostPeer.ondatachannel = ({ channel }) => {
      channel.onopen = resolve
      channel.onmessage = ({ data }) => resolvePayload(String(data))
      if (channel.readyState === 'open') {
        resolve()
      }
    }
  })
  const clientChannelReady = new Promise((resolve) => {
    clientChannel = clientPeer.createDataChannel('orca-remote-v2', { ordered: true })
    clientChannel.onopen = resolve
  })
  try {
    const offer = await clientPeer.createOffer()
    await clientPeer.setLocalDescription(offer)
    sendPeerSignal(clientSocket, {
      type: 'offer',
      sessionId,
      sdp: clientPeer.localDescription.sdp
    })
    await withTimeout(
      Promise.race([
        Promise.all([hostChannelReady, clientChannelReady]),
        hostSignal.failed,
        clientSignal.failed
      ]),
      'DataChannel did not open'
    )
    const delivery = withTimeout(receivedPayload, 'Direct payload was not received')
    clientChannel.send(payload)
    if ((await delivery) !== payload) {
      throw new Error('Direct DataChannel payload did not match')
    }
    const viewerReady = waitForPeerSignal(hostSocket, 'direct-ready', sessionId)
    sendPeerSignal(clientSocket, { type: 'direct-ready', sessionId })
    await viewerReady
    const hostReady = waitForPeerSignal(clientSocket, 'direct-ready', sessionId)
    sendPeerSignal(hostSocket, { type: 'direct-ready', sessionId })
    await hostReady
    await onReady?.()
  } finally {
    hostSignal.dispose()
    clientSignal.dispose()
    hostPeer.close()
    clientPeer.close()
  }
}

async function post(path, body) {
  return await fetch(`${httpOrigin}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body)
  })
}

async function adminRequest(path, admin, options = {}) {
  return await fetch(`${httpOrigin}${path}`, {
    ...options,
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${admin.loginCode}`,
      'x-orca-device': admin.deviceName,
      ...(options.headers ?? {})
    }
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
  try {
    await waitForOpen(socket)
    const message = waitForMessage(socket)
    socket.send(JSON.stringify(frame))
    return { socket, message: await message }
  } catch (error) {
    throw new Error(`WebSocket ${path}: ${error instanceof Error ? error.message : String(error)}`)
  }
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
  const firstHash = crypto
    .createHash('sha256')
    .update('RelayTest-2026!')
    .digest('hex')
    .toUpperCase()
  const passwordHash = crypto
    .createHash('sha256')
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
  const secondaryHostLogin = await login(ownerName, 'smoke-pc-secondary', 'desktop', passwordHash)
  const viewerLogin = await login(viewerName, 'smoke-phone', 'mobile', passwordHash)
  const viewer2Login = await login(viewer2Name, 'smoke-phone-2', 'mobile', passwordHash)
  const outsiderLogin = await login(outsiderName, 'outsider-phone', 'mobile', passwordHash)
  const adminLoginResponse = await post('/v1/admin/login', {
    loginName: ownerName,
    passwordHash,
    deviceName: 'smoke-admin'
  })
  const adminLogin = await adminLoginResponse.json()
  if (!adminLoginResponse.ok || (adminLogin.user.permissions & 4) === 0) {
    throw new Error('First registered account did not receive administrator access')
  }
  const ordinaryAdminLogin = await post('/v1/admin/login', {
    loginName: viewerName,
    passwordHash,
    deviceName: 'smoke-non-admin'
  })
  if (ordinaryAdminLogin.status !== 403) {
    throw new Error('Ordinary account was allowed to log into the admin panel')
  }
  const ordinaryAdminRequest = await adminRequest('/v1/admin/users', {
    loginCode: viewerLogin.loginCode,
    deviceName: 'smoke-phone'
  })
  if (ordinaryAdminRequest.ok) {
    throw new Error('Ordinary account accessed the admin API with a client session')
  }
  const adminPage = await fetch(`${httpOrigin}/admin`)
  const adminHtml = await adminPage.text()
  if (!adminPage.ok || !adminHtml.includes('Orca · 自建服务管理')) {
    throw new Error('Admin page was not served')
  }
  const adminUsersResponse = await adminRequest('/v1/admin/users', adminLogin)
  const adminUsers = await adminUsersResponse.json()
  if (!adminUsersResponse.ok || !adminUsers.users.some((user) => user.id === adminLogin.user.id)) {
    throw new Error('Admin user list did not return registered accounts')
  }
  const profileResponse = await adminRequest(
    `/v1/admin/users/${outsiderLogin.user.id}`,
    adminLogin,
    {
      method: 'PATCH',
      body: JSON.stringify({ username: `${outsiderName}-renamed` })
    }
  )
  const updatedProfile = await profileResponse.json()
  if (!profileResponse.ok || updatedProfile.user.username !== `${outsiderName}-renamed`) {
    throw new Error('Admin could not update user profile information')
  }
  const passwordResetResponse = await adminRequest(
    `/v1/admin/users/${outsiderLogin.user.id}/password`,
    adminLogin,
    { method: 'POST', body: JSON.stringify({ passwordHash }) }
  )
  if (!passwordResetResponse.ok) {
    throw new Error('Admin could not reset a user password')
  }
  const staleOutsiderSession = await post('/v1/auth/session', {
    loginCode: outsiderLogin.loginCode,
    deviceName: 'outsider-phone'
  })
  if (staleOutsiderSession.ok) {
    throw new Error('Password reset did not revoke the user session')
  }
  const freshOutsiderLogin = await login(
    `${outsiderName}-renamed`,
    'outsider-after-reset',
    'mobile',
    passwordHash
  )
  const ownerSession = await post('/v1/auth/session', {
    loginCode: hostLogin.loginCode,
    deviceName: 'smoke-pc'
  })
  if (!ownerSession.ok) {
    throw new Error('Logging into a second PC invalidated the first PC session')
  }
  const hostPublicKeyB64 = crypto.randomBytes(32).toString('base64')
  const hostId = `orca-${crypto.createHash('sha256').update(hostPublicKeyB64).digest('hex')}`
  const ownerProof = { loginCode: hostLogin.loginCode, deviceName: 'smoke-pc' }
  const lastAdminDisable = await adminRequest(
    `/v1/admin/users/${adminLogin.user.id}/disabled`,
    adminLogin,
    { method: 'PATCH', body: JSON.stringify({ disabled: true }) }
  )
  if (lastAdminDisable.ok) {
    throw new Error('The last active administrator was allowed to be disabled')
  }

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
    loginCode: freshOutsiderLogin.loginCode,
    deviceName: 'outsider-after-reset',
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
      deviceName: 'smoke-pc',
      publicKeyB64: hostPublicKeyB64
    })
    hostSocket = host.socket
    const hostHello = JSON.parse(host.message.data)
    if (
      !hostHello.ok ||
      hostHello.serverDataRelay !== false ||
      hostHello.transport !== 'direct-only'
    ) {
      throw new Error('Host authentication failed')
    }

    const secondHostPublicKeyB64 = crypto.randomBytes(32).toString('base64')
    const secondHostId = `orca-${crypto.createHash('sha256').update(secondHostPublicKeyB64).digest('hex')}`
    const secondHost = await openPeer(`/v1/signal/host/${secondHostId}`, {
      type: 'host-auth',
      hostId: secondHostId,
      loginCode: secondaryHostLogin.loginCode,
      deviceName: 'smoke-pc-secondary',
      publicKeyB64: secondHostPublicKeyB64
    })
    const deviceListResponse = await post('/v1/relay/devices', {
      ...ownerProof,
      hostId
    })
    const deviceList = await deviceListResponse.json()
    if (
      !deviceListResponse.ok ||
      !deviceList.hosts.some((entry) => entry.hostId === secondHostId) ||
      !Array.isArray(deviceList.guests)
    ) {
      throw new Error('Same-account online hosts were not discoverable')
    }
    const guestCode = crypto.randomBytes(12).toString('hex')
    const guestProof = crypto
      .createHash('sha256')
      .update(`orca-signal-v1:${guestCode}`)
      .digest('hex')
    const createGuest = await post('/v1/relay/guests/create', {
      ...ownerProof,
      hostId,
      proof: guestProof
    })
    if (!createGuest.ok) {
      throw new Error('Guest pairing invite creation failed')
    }
    const guestRedeemResponse = await post('/v1/relay/guests/redeem', {
      proof: guestProof,
      deviceName: 'smoke-guest'
    })
    const guestRedeem = await guestRedeemResponse.json()
    if (
      !guestRedeemResponse.ok ||
      guestRedeem.host.hostId !== hostId ||
      guestRedeem.host.publicKeyB64 !== hostPublicKeyB64 ||
      !/^[0-9a-f]{64}$/i.test(guestRedeem.pairingToken)
    ) {
      throw new Error('Guest pairing redemption failed')
    }
    const guestReplay = await post('/v1/relay/guests/redeem', {
      proof: guestProof,
      deviceName: 'smoke-guest-replay'
    })
    if (guestReplay.ok) {
      throw new Error('Guest pairing code was reusable')
    }
    const guestPeer = await openPeer(`/v1/signal/client/${hostId}`, {
      type: 'client-auth',
      hostId,
      pairingToken: guestRedeem.pairingToken,
      deviceName: 'smoke-guest',
      sessionId: crypto.randomBytes(16).toString('hex')
    })
    if (!JSON.parse(guestPeer.message.data).ok) {
      throw new Error('Guest signal authorization failed')
    }
    guestPeer.socket.close()
    secondHost.socket.close()

    const outsider = await openPeer(`/v1/signal/client/${hostId}`, {
      type: 'client-auth',
      hostId,
      loginCode: freshOutsiderLogin.loginCode,
      deviceName: 'outsider-after-reset',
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
    if (
      !clientHello.ok ||
      clientHello.sessionId !== sessionId ||
      clientHello.serverDataRelay !== false ||
      clientHello.transport !== 'direct-only'
    ) {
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
    clientSocket.send(
      JSON.stringify({
        type: 'offer',
        sdp: 'v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n',
        sessionId
      })
    )
    const hostSignal = JSON.parse((await hostSignalMessage).data)
    if (
      hostSignal.type !== 'signal' ||
      hostSignal.message.type !== 'offer' ||
      hostSignal.fromDevice !== 'smoke-phone'
    ) {
      throw new Error('ICE/SDP signal did not reach the desktop')
    }

    const clientSignalMessage = waitForMessage(clientSocket)
    hostSocket.send(
      JSON.stringify({
        type: 'answer',
        sdp: 'v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n',
        sessionId
      })
    )
    const clientSignal = JSON.parse((await clientSignalMessage).data)
    if (
      clientSignal.type !== 'signal' ||
      clientSignal.message.type !== 'answer' ||
      clientSignal.fromDevice !== 'smoke-pc'
    ) {
      throw new Error('ICE/SDP signal did not reach the phone')
    }
    await expectNoMessage(client2Socket)

    const secondHostSignalMessage = waitForMessage(hostSocket)
    client2Socket.send(
      JSON.stringify({
        type: 'offer',
        sdp: 'v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n',
        sessionId: sessionId2
      })
    )
    const secondHostSignal = JSON.parse((await secondHostSignalMessage).data)
    if (
      secondHostSignal.message.sessionId !== sessionId2 ||
      secondHostSignal.fromDevice !== 'smoke-phone-2'
    ) {
      throw new Error('Second phone offer was not session-scoped')
    }
    const secondClientSignalMessage = waitForMessage(client2Socket)
    hostSocket.send(
      JSON.stringify({
        type: 'answer',
        sdp: 'v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n',
        sessionId: sessionId2
      })
    )
    const secondClientSignal = JSON.parse((await secondClientSignalMessage).data)
    if (secondClientSignal.message.sessionId !== sessionId2) {
      throw new Error('Desktop answer did not reach the matching phone')
    }

    const p2pClient = await openPeer(`/v1/signal/client/${hostId}`, {
      type: 'client-auth',
      hostId,
      loginCode: viewerLogin.loginCode,
      deviceName: 'smoke-phone',
      sessionId: crypto.randomBytes(16).toString('hex')
    })
    const p2pClientSocket = p2pClient.socket
    let closed
    try {
      const p2pHello = JSON.parse(p2pClient.message.data)
      if (!p2pHello.ok || p2pHello.serverDataRelay !== false) {
        throw new Error('P2P viewer did not receive a direct-only signaling session')
      }
      await verifyDirectDataChannel(hostSocket, p2pClientSocket, p2pHello.sessionId, async () => {
        const connectionResponse = await adminRequest('/v1/admin/connections', adminLogin)
        const connectionBody = await connectionResponse.json()
        if (
          !connectionResponse.ok ||
          !connectionBody.connections.some(
            (connection) =>
              connection.sessionId === p2pHello.sessionId &&
              connection.state === 'P2P 加密直连已建立'
          )
        ) {
          throw new Error('Admin panel did not report the authenticated P2P connection')
        }
        const usersResponse = await adminRequest('/v1/admin/users', adminLogin)
        const usersBody = await usersResponse.json()
        const viewer = usersBody.users.find((user) => user.id === viewerLogin.user.id)
        if (
          !usersResponse.ok ||
          !viewer?.clients.some(
            (client) =>
              client.deviceName === 'smoke-phone' && client.connectionState === 'P2P 加密直连已建立'
          )
        ) {
          throw new Error('Admin user details did not show the viewer P2P status')
        }
      })
    } finally {
      closed = waitForMessage(hostSocket)
      p2pClientSocket.close()
    }
    if (JSON.parse((await closed).data).message.type !== 'direct-close') {
      throw new Error('Disconnected viewer did not release the host session')
    }

    const closePromise = waitForClose(clientSocket)
    const revoked = waitForMessage(hostSocket)
    const revokeResponse = await post('/v1/relay/pairing/revoke', {
      ...ownerProof,
      hostId,
      viewerUserId: viewerLogin.user.id
    })
    if (!revokeResponse.ok) {
      throw new Error('Pair revocation failed')
    }
    await closePromise
    const released = JSON.parse((await revoked).data).message
    if (released.type !== 'direct-close' || released.sessionId !== sessionId) {
      throw new Error('The host did not receive the matching revocation')
    }
    const invalid = waitForMessage(client2Socket)
    const invalidated = waitForMessage(hostSocket)
    client2Socket.send(
      JSON.stringify({ type: 'ice-complete', sessionId: sessionId2, data: 'forbidden' })
    )
    if (JSON.parse((await invalid).data).code !== 'invalid_control_message') {
      throw new Error('Extra application data was accepted in a control message')
    }
    await invalidated

    const binaryErrorMessage = waitForMessage(hostSocket)
    const binaryClose = waitForClose(hostSocket)
    hostSocket.send(new Uint8Array([0, 1, 2, 255]))
    const binaryError = JSON.parse((await binaryErrorMessage).data)
    if (
      binaryError.code !== 'binary_data_relay_disabled' ||
      binaryError.serverDataRelay !== false
    ) {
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

  const disableResponse = await adminRequest(
    `/v1/admin/users/${outsiderLogin.user.id}/disabled`,
    adminLogin,
    { method: 'PATCH', body: JSON.stringify({ disabled: true }) }
  )
  if (!disableResponse.ok) {
    throw new Error('Admin could not disable a user')
  }
  const disabledSession = await post('/v1/auth/session', {
    loginCode: freshOutsiderLogin.loginCode,
    deviceName: 'outsider-after-reset'
  })
  if (disabledSession.ok) {
    throw new Error('Disabled account retained an authenticated session')
  }
  const disabledLogin = await post('/v1/auth/login', {
    loginName: `${outsiderName}-renamed`,
    passwordHash,
    deviceName: 'outsider-disabled-login',
    clientKind: 'mobile',
    remember: true
  })
  if (disabledLogin.status !== 403) {
    throw new Error('Disabled account was allowed to create a new session')
  }
  const adminLogsResponse = await adminRequest('/v1/admin/logs?limit=200', adminLogin)
  const adminLogs = await adminLogsResponse.json()
  if (!adminLogsResponse.ok || !adminLogs.logs.some((entry) => entry.action === 'user_disabled')) {
    throw new Error('Admin action was not written to the audit log')
  }
}

run()
  .then(() => console.log('Relay signaling and direct DataChannel smoke test passed'))
  .catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
