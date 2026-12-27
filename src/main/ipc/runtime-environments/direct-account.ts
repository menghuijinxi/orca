import { randomBytes, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { safeStorage } from 'electron'
import {
  loginDirectAccount,
  requestAccount,
  serverOrigin
} from '../../../shared/remote-runtime/self-hosted/account-api'
import type {
  DirectAccountRequest,
  DirectAccountStatus
} from '../../../shared/remote-runtime/self-hosted/desktop-contract'
import {
  desktopDirect,
  type DesktopDirectAccount
} from '../../../shared/remote-runtime/self-hosted/desktop-direct-state'
import { writeSecureJsonFile } from '../../../shared/secure-storage/secure-file'
import { getProfileUserDataPath } from '../../orca-profiles/profile-storage-paths'
import { mainProcessState } from '../../startup/main-process-state'
import { encodePairingOffer } from '../../../shared/remote-runtime/pairing/pairing'
import {
  encodeDirectInvite,
  inviteProof,
  listDirectDevices,
  parseGuestAccess,
  redeemDirectInvite,
  type DirectLogin
} from '../../../shared/remote-runtime/self-hosted/direct-access'
import { enrollDirectDevice } from '../../../shared/remote-runtime/self-hosted/direct-enrollment'
import { createDesktopSignalSocket } from '../../../shared/remote-runtime/self-hosted/desktop-direct-socket'
import { verifyAndAddRuntimeEnvironmentFromPairingCode } from './pairing/runtime-environment-pairing-verification'
import { publishVerifiedPairing } from './pairing/runtime-environment-verified-pairing-publish'

function accountPath(): string {
  return join(getProfileUserDataPath(), 'self-hosted-direct.json')
}
function guestsPath(): string {
  return join(getProfileUserDataPath(), 'self-hosted-direct-guests.json')
}

function activateAccount(account: DesktopDirectAccount | null): void {
  mainProcessState.core.relayHost?.stop()
  mainProcessState.core.relayHost = null
  desktopDirect.set(account)
}

export function restoreDirectAccount(): void {
  delete process.env.ORCA_SELF_HOSTED_RELAY_LOGIN_CODE
  if (desktopDirect.required()) {
    return
  }
  try {
    const rawGuests = JSON.parse(readFileSync(guestsPath(), 'utf8'))
    if (typeof rawGuests !== 'string') {
      throw new Error('无效的访客凭据文件')
    }
    desktopDirect.guests = parseGuestAccess(
      safeStorage.decryptString(Buffer.from(rawGuests, 'base64'))
    )
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) {
      desktopDirect.stats.error = '无法读取已配对电脑凭据'
    }
  }
  try {
    const stored: unknown = JSON.parse(readFileSync(accountPath(), 'utf8'))
    if (stored === null) {
      activateAccount(null)
      return
    }
    if (typeof stored !== 'string') {
      throw new Error('无效的账号文件')
    }
    const saved: DesktopDirectAccount = JSON.parse(
      safeStorage.decryptString(Buffer.from(stored, 'base64'))
    )
    const server = serverOrigin(saved.server, 'http')
    const websocketUrl = serverOrigin(saved.websocketUrl, 'ws')
    if (
      !saved.loginCode ||
      !saved.deviceName ||
      new URL(server).hostname !== new URL(websocketUrl).hostname
    ) {
      throw new Error('凭据不完整')
    }
    activateAccount({ ...saved, server, websocketUrl })
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      activateAccount(null)
      return
    }
    activateAccount(null)
    desktopDirect.stats.error = '无法读取直连凭据，请重新登录'
  }
}

let changing = false

export async function handleDirectAccount(
  _event: Electron.IpcMainInvokeEvent,
  request: DirectAccountRequest
): Promise<DirectAccountStatus> {
  if (request.action === 'status') {
    return desktopDirect.status()
  }
  if (changing) {
    throw new Error('请等待当前账号操作完成')
  }
  changing = true
  try {
    const current = desktopDirect.account()
    if (request.action === 'devices') {
      if (!current) {
        return desktopDirect.status()
      }
      const devices = await listDirectDevices(
        current.server,
        current as DirectLogin,
        desktopDirect.stats.hostId
      )
      return { ...desktopDirect.status(), hosts: devices.hosts, guests: devices.guests }
    }
    if (request.action === 'logout') {
      writeSecureJsonFile(accountPath(), null, { durable: true })
      activateAccount(null)
    } else if (request.action === 'login' || request.action === 'register') {
      if (
        !safeStorage.isEncryptionAvailable() ||
        (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')
      ) {
        throw new Error('系统安全存储不可用，无法保存登录凭据')
      }
      const login = request.login.trim()
      if (!login || !request.password) {
        throw new Error('请输入账号和密码')
      }
      const { httpUrl, ...credentials } = await loginDirectAccount({
        httpUrl: request.server,
        loginName: login,
        password: request.password,
        clientKind: 'desktop',
        deviceName: current?.deviceName ?? `Orca PC ${randomUUID().slice(0, 12)}`,
        register:
          request.action === 'register'
            ? { username: login, email: request.email.trim(), phone: request.phone.trim() }
            : undefined
      })
      const next = { ...credentials, server: httpUrl }
      writeSecureJsonFile(
        accountPath(),
        safeStorage.encryptString(JSON.stringify(next)).toString('base64'),
        { durable: true }
      )
      activateAccount(next)
    } else {
      if (request.action === 'redeem') {
        if (
          !safeStorage.isEncryptionAvailable() ||
          (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')
        ) {
          throw new Error('系统安全存储不可用，不能保存配对凭据')
        }
        const accessResult = await redeemDirectInvite(
          request.code,
          current?.deviceName ?? `Orca PC ${randomUUID().slice(0, 12)}`,
          current?.server
        )
        desktopDirect.guests = [
          ...desktopDirect.guests.filter((entry) => entry.hostId !== accessResult.host.hostId),
          accessResult.access
        ]
        writeSecureJsonFile(
          guestsPath(),
          safeStorage.encryptString(JSON.stringify(desktopDirect.guests)).toString('base64'),
          { durable: true }
        )
        const offer = await enrollDirectDevice(
          accessResult.host,
          accessResult.access,
          accessResult.code,
          'runtime',
          (length) => randomBytes(length),
          () => createDesktopSignalSocket(accessResult.access, accessResult.host.hostId)
        )
        const verified = await verifyAndAddRuntimeEnvironmentFromPairingCode(
          getProfileUserDataPath(),
          { name: accessResult.host.deviceName, pairingCode: encodePairingOffer(offer) }
        )
        if (!verified.ok) {
          throw new Error(verified.message)
        }
        await publishVerifiedPairing(getProfileUserDataPath(), verified, null)
        return desktopDirect.status()
      }
      if (!current) {
        throw new Error('请先登录自建账号')
      }
      const proof = { loginCode: current.loginCode, deviceName: current.deviceName }
      const hostId = desktopDirect.stats.hostId
      if (request.action === 'create') {
        const code = randomBytes(12).toString('hex')
        const grantProof = inviteProof(code)
        await requestAccount(current.server, 'relay/guests/create', {
          ...proof,
          hostId,
          proof: grantProof
        })
        desktopDirect.invite(grantProof)
        const inviteUrl = encodeDirectInvite(current.server, hostId, code)
        return { ...desktopDirect.status(), code, inviteUrl }
      } else if (request.action === 'connect') {
        const { hosts } = await listDirectDevices(current.server, current as DirectLogin, hostId)
        const host = hosts.find((entry) => entry.hostId === request.hostId)
        if (!host) {
          throw new Error('电脑已离线或不属于当前账号')
        }
        const offer = await enrollDirectDevice(
          host,
          current as DirectLogin,
          '',
          'runtime',
          (length) => randomBytes(length),
          () => createDesktopSignalSocket(current as DirectLogin, host.hostId)
        )
        const verified = await verifyAndAddRuntimeEnvironmentFromPairingCode(
          getProfileUserDataPath(),
          { name: host.deviceName, pairingCode: encodePairingOffer(offer) }
        )
        if (!verified.ok) {
          throw new Error(verified.message)
        }
        await publishVerifiedPairing(getProfileUserDataPath(), verified, null)
        return desktopDirect.status()
      }
      if (request.action === 'revoke') {
        const guest = (
          await listDirectDevices(current.server, current as DirectLogin, hostId)
        ).guests.find((entry) => entry.proof === request.proof)
        if (!guest) {
          throw new Error('找不到此配对设备')
        }
        await requestAccount(current.server, 'relay/guests/revoke', {
          ...proof,
          hostId,
          proof: guest.proof
        })
        desktopDirect.revoke(guest.proof)
        desktopDirect.guests = desktopDirect.guests.filter((entry) => entry.proof !== guest.proof)
        writeSecureJsonFile(
          guestsPath(),
          safeStorage.encryptString(JSON.stringify(desktopDirect.guests)).toString('base64'),
          { durable: true }
        )
        return desktopDirect.status()
      }
      throw new Error('未知账号操作')
    }
    return desktopDirect.status()
  } finally {
    changing = false
  }
}
