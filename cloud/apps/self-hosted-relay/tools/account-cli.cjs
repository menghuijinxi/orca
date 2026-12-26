const crypto = require('node:crypto')
const readline = require('node:readline/promises')

async function main() {
  const [command, httpUrl, ...args] = process.argv.slice(2)
  if (!command || !httpUrl) {
    throw new Error(
      'Usage: node account-cli.cjs login <server> <loginName> [deviceName] | register <server> <username> <email> <phone> | pairing-code <server> <hostId>'
    )
  }
  if (command === 'login') {
    const [loginName, deviceName = 'Orca Desktop'] = args
    if (!loginName) {
      throw new Error('login requires a username, email or phone')
    }
    const password = await readPassword()
    const config = await request(`${httpUrl}/v1/config`)
    const passwordHash = hashPassword(password, config.clientPasswordSalt)
    print(
      await request(`${httpUrl}/v1/auth/login`, {
        loginName,
        passwordHash,
        deviceName,
        clientKind: 'desktop',
        remember: true
      })
    )
    return
  }
  if (command === 'register') {
    const [username, email, phone] = args
    if (!username || !email || !phone) {
      throw new Error('register requires a username, email and phone')
    }
    const password = await readPassword()
    const config = await request(`${httpUrl}/v1/config`)
    print(
      await request(`${httpUrl}/v1/auth/register`, {
        username,
        email,
        phone,
        passwordHash: hashPassword(password, config.clientPasswordSalt)
      })
    )
    return
  }
  if (command === 'pairing-code') {
    const [hostId, deviceName = 'Orca Desktop'] = args
    const loginCode = process.env.ORCA_RELAY_LOGIN_CODE
    if (!hostId || !loginCode) {
      throw new Error('pairing-code requires a host id and ORCA_RELAY_LOGIN_CODE')
    }
    print(
      await request(`${httpUrl}/v1/relay/pairing/create`, {
        hostId,
        deviceName,
        loginCode
      })
    )
    return
  }
  throw new Error(`Unknown command: ${command}`)
}

async function readPassword() {
  if (process.env.ORCA_RELAY_PASSWORD) {
    return process.env.ORCA_RELAY_PASSWORD
  }
  const prompt = readline.createInterface({ input: process.stdin, output: process.stderr })
  try {
    return await prompt.question('Password: ')
  } finally {
    prompt.close()
  }
}

function hashPassword(password, clientPasswordSalt) {
  const firstHash = crypto.createHash('sha256').update(password, 'utf8').digest('hex').toUpperCase()
  return crypto
    .createHash('sha256')
    .update(firstHash + clientPasswordSalt, 'utf8')
    .digest('hex')
    .toUpperCase()
}

async function request(url, body) {
  const response = await fetch(url, {
    method: body ? 'POST' : 'GET',
    ...(body
      ? {
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body)
        }
      : {})
  })
  const value = await response.json()
  if (!response.ok) {
    throw new Error(value.error ?? `HTTP ${response.status}`)
  }
  return value
}

function print(value) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`)
}

main().catch((error) => {
  console.error(error.message)
  process.exitCode = 1
})
