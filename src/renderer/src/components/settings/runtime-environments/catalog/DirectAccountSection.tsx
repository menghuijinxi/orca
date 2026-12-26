import { useEffect, useState } from 'react'
import type {
  DirectAccountRequest,
  DirectAccountStatus
} from '../../../../../../shared/remote-runtime/self-hosted/desktop-contract'
import { Button } from '../../../ui/button'
import { Input } from '../../../ui/input'

export function DirectAccountSection(): React.JSX.Element | null {
  const invoke = window.api.runtimeEnvironments.directAccount
  const [status, setStatus] = useState<DirectAccountStatus>()
  const [register, setRegister] = useState(false)
  const [server, setServer] = useState('')
  const [login, setLogin] = useState('')
  const [password, setPassword] = useState('')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [code, setCode] = useState('')
  const [grant, setGrant] = useState('')
  const [viewer, setViewer] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  useEffect(() => {
    if (!invoke || busy) {
      return
    }
    let active = true
    const refresh = (): void => {
      void invoke({ action: 'status' })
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
      setCode('')
      setGrant(next.code ?? '')
      if (request.action === 'redeem') {
        setNotice('已获得访问权限，请在下方添加服务器并粘贴对方的设备配对链接。')
      } else if (request.action === 'revoke') {
        setViewer('')
        setNotice('已撤销该用户的访问权限。')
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
              生成一次性授权码
            </Button>
            {grant && (
              <span>
                <code className="select-all break-all">{grant}</code>（5 分钟有效）
              </span>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            同账号直接配对设备。不同账号先兑换授权码，再用下方的分享功能生成设备配对链接或用手机扫码。
          </p>
          <div className="flex gap-2">
            <Input
              aria-label="对方的授权码"
              placeholder="对方的一次性授权码"
              value={code}
              onChange={(event) => setCode(event.target.value)}
            />
            <Button
              variant="outline"
              disabled={busy || !code.trim()}
              onClick={() => void run({ action: 'redeem', code })}
            >
              兑换授权码
            </Button>
          </div>
          <div className="flex gap-2">
            <Input
              aria-label="撤销用户 ID"
              placeholder="要撤销的用户 ID"
              value={viewer}
              onChange={(event) => setViewer(event.target.value)}
            />
            <Button
              variant="outline"
              disabled={busy || !viewer.trim()}
              onClick={() => void run({ action: 'revoke', viewerUserId: Number(viewer) })}
            >
              撤销访问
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
      {notice && <p role="status">{notice}</p>}
      {(error || status?.error) && (
        <p className="break-words text-destructive" role="alert">
          {error || status?.error}
        </p>
      )}
    </section>
  )
}
