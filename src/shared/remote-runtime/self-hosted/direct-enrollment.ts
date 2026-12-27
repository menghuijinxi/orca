import nacl from 'tweetnacl'
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils'
import type { PairingOffer } from '../pairing/mobile-relay-pairing-offer'
import { directEndpoint, type DirectAccess, type DirectHost } from './direct-access'
import type { DataChannelWebSocket } from './datachannel-websocket'

export const ENROLL_PREFIX = 'orca-p2p-enroll-v1:'

function seal(value: object, publicKey: Uint8Array, secretKey: Uint8Array, nonce: Uint8Array) {
  const box = nacl.box(utf8ToBytes(JSON.stringify(value)), nonce, publicKey, secretKey)
  return bytesToHex(nonce) + bytesToHex(box)
}

function open(message: string, publicKey: Uint8Array, secretKey: Uint8Array) {
  if (typeof message !== 'string' || message.length > 2048) {
    throw new Error('无效的配对请求')
  }
  const bytes = hexToBytes(message)
  const data = nacl.box.open(bytes.slice(24), bytes.slice(0, 24), publicKey, secretKey)
  if (!data) {
    throw new Error('无法验证配对信息')
  }
  return JSON.parse(new TextDecoder().decode(data)) as Record<string, unknown>
}

export function answerDirectEnrollment(
  message: string,
  secretKey: Uint8Array,
  issue: (scope: 'mobile' | 'runtime', code: string) => { token: string; deviceId: string }
): string {
  const clientKey = hexToBytes(message.slice(0, 64))
  const request = open(message.slice(64), clientKey, secretKey)
  if (
    request.type !== 'enroll' ||
    (request.scope !== 'mobile' && request.scope !== 'runtime') ||
    typeof request.code !== 'string'
  ) {
    throw new Error('无效的设备申请')
  }
  const { token, deviceId } = issue(request.scope, request.code)
  return seal({ token, deviceId }, clientKey, secretKey, nacl.randomBytes(24))
}

export async function enrollDirectDevice(
  host: DirectHost,
  access: DirectAccess,
  code: string,
  scope: 'mobile' | 'runtime',
  random: (length: number) => Uint8Array,
  dial: () => DataChannelWebSocket
): Promise<PairingOffer> {
  const endpoint = directEndpoint(access)
  const hostKey = Uint8Array.from(atob(host.publicKeyB64), (character) => character.charCodeAt(0))
  const client = nacl.box.keyPair.fromSecretKey(random(32))
  const request = seal({ type: 'enroll', scope, code }, hostKey, client.secretKey, random(24))
  const socket = dial()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await new Promise<PairingOffer>((resolve, reject) => {
      const fail = () => reject(new Error('无法直连电脑，请检查网络与授权。访客请重新生成配对码。'))
      timer = setTimeout(fail, 20_000)
      socket.onclose = socket.onerror = fail
      socket.onopen = () => {
        try {
          socket.send(ENROLL_PREFIX + bytesToHex(client.publicKey) + request)
        } catch {
          fail()
        }
      }
      socket.onmessage = ({ data }) => {
        try {
          const result = open(String(data), hostKey, client.secretKey)
          if (
            typeof result.token !== 'string' ||
            !/^[0-9a-f]{48}$/.test(result.token) ||
            typeof result.deviceId !== 'string' ||
            !/^[0-9a-f-]{36}$/.test(result.deviceId)
          ) {
            fail()
            return
          }
          resolve({
            v: 2,
            scope,
            endpoint,
            publicKeyB64: host.publicKeyB64,
            deviceToken: result.token,
            pairedDeviceId: result.deviceId
          })
        } catch {
          fail()
        }
      }
    })
  } finally {
    clearTimeout(timer)
    socket.close()
  }
}
