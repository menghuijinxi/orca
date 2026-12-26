import { randomUUID } from 'node:crypto'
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

function accountPath(): string {
  return join(getProfileUserDataPath(), 'self-hosted-direct.json')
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
      if (!current) {
        throw new Error('请先登录自建账号')
      }
      const proof = { loginCode: current.loginCode, deviceName: current.deviceName }
      const hostId = desktopDirect.stats.hostId
      if (request.action === 'redeem') {
        await requestAccount(current.server, 'relay/pairing/redeem', {
          ...proof,
          pairingCode: request.code.trim()
        })
      } else if (request.action === 'create') {
        const result = await requestAccount(current.server, 'relay/pairing/create', {
          ...proof,
          hostId
        })
        if (typeof result.pairingCode !== 'string') {
          throw new Error('服务器未返回授权码')
        }
        return { ...desktopDirect.status(), code: result.pairingCode }
      } else if (request.action === 'revoke') {
        if (!Number.isSafeInteger(request.viewerUserId) || request.viewerUserId < 1) {
          throw new Error('请输入有效的用户 ID')
        }
        await requestAccount(current.server, 'relay/pairing/revoke', {
          ...proof,
          hostId,
          viewerUserId: request.viewerUserId
        })
      } else {
        throw new Error('未知账号操作')
      }
    }
    return desktopDirect.status()
  } finally {
    changing = false
  }
}
