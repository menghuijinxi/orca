import { useEffect, useState } from 'react'
import type {
  DirectAccountRequest,
  DirectAccountStatus
} from '../../../../../../shared/remote-runtime/self-hosted/desktop-contract'
import { SELF_HOSTED_RELAY_DEFAULT_HTTP_URL } from '../../../../../../shared/remote-runtime/self-hosted/account-api'
import { Button } from '../../../ui/button'
import { Input } from '../../../ui/input'

export function DirectAccountSection({
  onChanged
}: {
  onChanged?: () => void
}): React.JSX.Element | null {
  const invoke = window.api.runtimeEnvironments.directAccount
  const [status, setStatus] = useState<DirectAccountStatus>()
  const [register, setRegister] = useState(false)
  const [server, setServer] = useState(SELF_HOSTED_RELAY_DEFAULT_HTTP_URL)
  const [login, setLogin] = useState('')
  const [password, setPassword] = useState('')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [code, setCode] = useState('')
  const [grant, setGrant] = useState('')
  const [inviteUrl, setInviteUrl] = useState('')
  const [qr, setQr] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  useEffect(() => {
    if (!invoke || busy) {
      return
    }
    let active = true
    const refresh = (): void => {
      void invoke({ action: 'devices' })
        .then((next) => {
          if (active) {
            setStatus(next)
          }
        })
        .catch(() => {
          if (active) {
            setError('无法获取直连状态')
          }
        })
    }
    refresh()
    const timer = setInterval(refresh, 2000)
    return () => {
      active = false
      clearInterval(timer)
    }
  }, [invoke, busy])
  useEffect(() => {
    if (!inviteUrl) {
      setQr('')
      return
    }
    let active = true
    void import('qrcode')
      .then(({ default: QRCode }) =>
        QRCode.toDataURL(inviteUrl, { width: 224, margin: 1, errorCorrectionLevel: 'M' })
      )
      .then((data) => {
        if (active) {
          setQr(data)
        }
      })
      .catch(() => setQr(''))
    return () => {
      active = false
    }
  }, [inviteUrl])
  useEffect(() => {
    if (!grant) {
      return
    }
    const timer = setTimeout(() => setGrant(''), 300_000)
    return () => clearTimeout(timer)
  }, [grant])
  if (!invoke) {
    return null
  }
  const run = async (request: DirectAccountRequest): Promise<void> => {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const next = await invoke(request)
      setStatus(next)
      setPassword('')
      setGrant(next.code ?? '')
      setInviteUrl(next.inviteUrl ?? '')
      if (request.action === 'connect' || request.action === 'redeem') {
        setCode('')
        onChanged?.()
        setNotice('已建立直连授权，电脑已添加到远程列表。')
      } else if (request.action === 'revoke') {
        setNotice('已撤销该设备访问权限。')
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '操作失败')
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="space-y-3 rounded-lg border border-border p-4 text-sm">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-medium">自建账号 · P2P 直连</h3>
        {status?.server && (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void run({ action: 'logout' })}
          >
            退出登录
          </Button>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        服务器只负责账号、授权和连接协商。启用后仅使用加密直连，连接失败或退出登录都不会切换到中转。
      </p>
      {status?.server ? (
        <>
          <p className="break-words">
            {status.server} · 用户 ID {status.userId ?? '—'} · {status.device}
          </p>
          <p className="text-xs text-muted-foreground">
            信令：
            {status.state === 'connected'
              ? '在线'
              : status.state === 'connecting'
                ? '连接中'
                : '离线'}{' '}
            · P2P 已发送 {(status.sent / 1048576).toFixed(2)} MiB · 已接收{' '}
            {(status.received / 1048576).toFixed(2)} MiB
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              disabled={busy || status.state !== 'connected'}
              onClick={() => void run({ action: 'create' })}
            >
              生成 5 分钟配对码
            </Button>
            {grant && <code className="select-all break-all">{grant}（5 分钟有效）</code>}
          </div>
          {qr && (
            <img className="h-56 w-56 rounded bg-white p-2" src={qr} alt="Orca P2P 配对二维码" />
          )}
          <div className="space-y-1">
            {status.hosts?.map((host) => (
              <div
                key={host.hostId}
                className="flex items-center justify-between gap-2 rounded border border-border p-2"
              >
                <span>{host.deviceName}</span>
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={() => void run({ action: 'connect', hostId: host.hostId })}
                >
                  直连并添加
                </Button>
              </div>
            ))}
            {status.guests?.map((guest) => (
              <div
                key={guest.proof}
                className="flex items-center justify-between gap-2 rounded border border-border p-2"
              >
                <span>{guest.deviceName}</span>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void run({ action: 'revoke', proof: guest.proof })}
                >
                  撤销
                </Button>
              </div>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">
            同账号在线电脑直接连接。不同账号在手机扫码或输入配对码；不需要 Orca 账号。
          </p>
          <div className="flex gap-2">
            <Input
              aria-label="对方的授权码"
              placeholder="电脑或手机生成的 Orca P2P 配对码 / 二维码文本"
              value={code}
              onChange={(event) => setCode(event.target.value)}
            />
            <Button
              variant="outline"
              disabled={busy || !code.trim()}
              onClick={() => void run({ action: 'redeem', code })}
            >
              连接并添加电脑
            </Button>
          </div>
        </>
      ) : (
        <form
          className="space-y-2"
          onSubmit={(event) => {
            event.preventDefault()
            void run({
              action: register ? 'register' : 'login',
              server,
              login,
              password,
              email,
              phone
            })
          }}
        >
          <Input
            required
            aria-label="自建服务地址"
            placeholder="https://公网 IP"
            value={server}
            onChange={(event) => setServer(event.target.value)}
          />
          <div className="grid gap-2 sm:grid-cols-2">
            <Input
              required
              aria-label="账号"
              placeholder={register ? '用户名' : '用户名、邮箱或手机号'}
              value={login}
              onChange={(event) => setLogin(event.target.value)}
            />
            <Input
              required
              type="password"
              aria-label="密码"
              placeholder="密码"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
            {register && (
              <Input
                required
                type="email"
                aria-label="邮箱"
                placeholder="邮箱"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            )}
            {register && (
              <Input
                required
                aria-label="手机号"
                placeholder="手机号"
                value={phone}
                onChange={(event) => setPhone(event.target.value)}
              />
            )}
          </div>
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={busy}>
              {register ? '注册并登录' : '登录自建服务'}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => setRegister(!register)}
            >
              {register ? '已有账号' : '注册账号'}
            </Button>
          </div>
        </form>
      )}
      {!status?.server && (
        <div className="space-y-2 rounded border border-border p-3">
          <p className="text-xs text-muted-foreground">
            也可以直接输入电脑生成的配对码；不需要登录账号。
          </p>
          <div className="flex gap-2">
            <Input
              aria-label="Orca P2P 配对码"
              placeholder="24 位配对码或 orca-p2p://pair 二维码文本"
              value={code}
              onChange={(event) => setCode(event.target.value)}
            />
            <Button
              variant="outline"
              disabled={busy || !code.trim()}
              onClick={() => void run({ action: 'redeem', code })}
            >
              连接电脑
            </Button>
          </div>
        </div>
      )}
      {notice && <p role="status">{notice}</p>}
      {(error || status?.error) && (
        <p className="break-words text-destructive" role="alert">
          {error || status?.error}
        </p>
      )}
    </section>
  )
}
