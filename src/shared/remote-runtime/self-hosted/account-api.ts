import { sha256 } from '@noble/hashes/sha256'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils'

export const SELF_HOSTED_RELAY_DEFAULT_HTTP_URL = 'https://39.99.153.9'
export const SELF_HOSTED_RELAY_DEFAULT_WEBSOCKET_URL = 'wss://39.99.153.9'

export function serverOrigin(value: string, kind: 'http' | 'ws'): string {
  const url = new URL(value.trim())
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
  if (
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash ||
    (url.protocol !== `${kind}s:` && !(local && url.protocol === `${kind}:`))
  ) {
    throw new Error('请输入不带路径的 HTTPS/WSS 地址，仅本机允许明文连接')
  }
  return url.origin
}

export async function requestAccount(
  server: string,
  path: string,
  body?: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 15_000)
  try {
    const response = await fetch(`${serverOrigin(server, 'http')}/v1/${path}`, {
      method: body ? 'POST' : 'GET',
      redirect: 'error',
      signal: controller.signal,
      ...(body
        ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
        : {})
    })
    const result: unknown = await response.json()
    if (!result || typeof result !== 'object' || Array.isArray(result)) {
      throw new Error('服务器返回无效响应')
    }
    if (!response.ok) {
      throw new Error(
        'error' in result && typeof result.error === 'string'
          ? result.error
          : `HTTP ${response.status}`
      )
    }
    return result as Record<string, unknown>
  } finally {
    clearTimeout(timer)
  }
}

export async function loginDirectAccount(input: {
  httpUrl: string
  loginName: string
  password: string
  deviceName: string
  clientKind: 'desktop' | 'mobile'
  register?: { username: string; email: string; phone: string }
}) {
  const httpUrl = serverOrigin(input.httpUrl, 'http')
  const config = await requestAccount(httpUrl, 'config')
  if (typeof config.clientPasswordSalt !== 'string' || typeof config.websocketUrl !== 'string') {
    throw new Error('自建服务配置不完整')
  }
  const websocketUrl = serverOrigin(config.websocketUrl, 'ws')
  if (new URL(websocketUrl).hostname !== new URL(httpUrl).hostname) {
    throw new Error('信令服务器与账号服务器地址不一致，请检查服务端公开地址')
  }
  const hash = (value: string) => bytesToHex(sha256(utf8ToBytes(value))).toUpperCase()
  const passwordHash = hash(hash(input.password) + config.clientPasswordSalt)
  if (input.register) {
    await requestAccount(httpUrl, 'auth/register', { ...input.register, passwordHash })
  }
  const login = await requestAccount(httpUrl, 'auth/login', {
    loginName: input.loginName,
    passwordHash,
    deviceName: input.deviceName,
    clientKind: input.clientKind,
    remember: true
  })
  if (typeof login.loginCode !== 'string' || !login.loginCode) {
    throw new Error('服务端未返回登录凭据')
  }
  const user = login.user
  const userId =
    user && typeof user === 'object' && 'id' in user && typeof user.id === 'number'
      ? user.id
      : undefined
  return { httpUrl, websocketUrl, loginCode: login.loginCode, deviceName: input.deviceName, userId }
}
