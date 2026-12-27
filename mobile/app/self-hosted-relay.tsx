import { useEffect, useState } from 'react'
import { View } from 'react-native'
import { useRouter } from 'expo-router'
import * as Crypto from 'expo-crypto'
import { TextField } from '../src/ui/components/TextField'
import { directTraffic } from '../src/transport/p2p/traffic'
import { SheetPrimaryButton } from '../src/components/sheets/SheetPrimaryButton'
import { useMobileTranslation } from '../src/i18n/use-mobile-translation'
import {
  clearSelfHostedRelayAccount,
  preloadSelfHostedRelayAccount,
  readSelfHostedRelayAccount,
  signInSelfHostedRelayAccount
} from '../src/transport/p2p/self-hosted-relay-account'
import { handOffDirectHost } from '../src/pairing/pasted-pairing-code'
import { SELF_HOSTED_RELAY_DEFAULT_HTTP_URL } from '../../src/shared/remote-runtime/self-hosted/account-api'
import {
  listDirectDevices,
  type DirectHost,
  type DirectLogin
} from '../../src/shared/remote-runtime/self-hosted/direct-access'
import {
  SettingsNote,
  SettingsScreen,
  SettingsSection
} from '../src/settings/settings-screen-frame'
import { spacing } from '../src/theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../src/theme/themed-styles'

export default function SelfHostedRelayScreen() {
  const router = useRouter()
  const t = useMobileTranslation()
  const styles = useThemedStyles(stylesSheet)
  const [httpUrl, setHttpUrl] = useState(SELF_HOSTED_RELAY_DEFAULT_HTTP_URL)
  const [loginName, setLoginName] = useState('')
  const [password, setPassword] = useState('')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [onlineHosts, setOnlineHosts] = useState<DirectHost[]>([])
  const [registering, setRegistering] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [accountName, setAccountName] = useState<string | null>(null)
  const [userId, setUserId] = useState<number>()
  const [traffic, setTraffic] = useState(directTraffic.summary)

  useEffect(() => {
    let active = true
    const load = async (): Promise<void> => {
      await preloadSelfHostedRelayAccount()
      const current = readSelfHostedRelayAccount().account
      if (current) {
        setHttpUrl(current.httpUrl)
        setAccountName(current.deviceName)
        setUserId(current.userId)
        if (current.loginCode) {
          try {
            const result = await listDirectDevices(current.httpUrl, current as DirectLogin)
            if (active) {
              setOnlineHosts(result.hosts)
            }
          } catch {
            if (active) {
              setOnlineHosts([])
            }
          }
        }
      }
    }
    void load()
    const hostTimer = setInterval(() => void load(), 5000)
    const timer = setInterval(() => setTraffic(directTraffic.summary()), 1000)
    return () => {
      active = false
      clearInterval(timer)
      clearInterval(hostTimer)
    }
  }, [])

  const submit = async (): Promise<void> => {
    if (busy) {
      return
    }
    setBusy(true)
    setError(null)
    try {
      const deviceName =
        readSelfHostedRelayAccount().account?.deviceName ??
        `Orca Mobile ${Crypto.randomUUID().slice(0, 8)}`
      const connected = await signInSelfHostedRelayAccount({
        httpUrl,
        loginName,
        password,
        deviceName,
        ...(registering ? { register: { username: loginName, email, phone } } : {})
      })
      setPassword('')
      setHttpUrl(connected.httpUrl)
      setUserId(connected.userId)
      setAccountName(deviceName)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '登录失败')
    } finally {
      setBusy(false)
    }
  }

  const disconnect = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      await clearSelfHostedRelayAccount()
      setAccountName(null)
      setUserId(undefined)
      setOnlineHosts([])
      setPassword('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '无法清除凭据')
    } finally {
      setBusy(false)
    }
  }

  return (
    <SettingsScreen
      title={t('settings.selfHostedRelay.title', '自建账号 · P2P 直连')}
      onBack={() => router.back()}
    >
      {!accountName && (
        <SettingsSection
          first
          footer={t(
            'settings.selfHostedRelay.description',
            '服务器只负责账号、授权和连接协商。会话数据使用加密直连，直连失败不会回退到服务器转发。'
          )}
        >
          <View style={styles.fields}>
            <TextField
              label={t('settings.selfHostedRelay.server', '服务器 HTTPS 地址')}
              value={httpUrl}
              onChangeText={setHttpUrl}
              placeholder="https://203.0.113.10"
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              autoComplete="url"
              disabled={busy}
            />
            <TextField
              label={
                registering
                  ? t('settings.selfHostedRelay.username', '用户名')
                  : t('settings.selfHostedRelay.loginName', '用户名、邮箱或手机号')
              }
              value={loginName}
              onChangeText={setLoginName}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="username"
              disabled={busy}
            />
            <TextField
              label={t('settings.selfHostedRelay.password', '密码')}
              value={password}
              onChangeText={setPassword}
              secureTextEntry
              autoComplete="current-password"
              disabled={busy}
            />
            {registering ? (
              <>
                <TextField
                  label={t('settings.selfHostedRelay.email', '邮箱')}
                  value={email}
                  onChangeText={setEmail}
                  keyboardType="email-address"
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="email"
                  disabled={busy}
                />
                <TextField
                  label={t('settings.selfHostedRelay.phone', '手机号')}
                  value={phone}
                  onChangeText={setPhone}
                  keyboardType="phone-pad"
                  autoComplete="tel"
                  disabled={busy}
                />
              </>
            ) : null}
          </View>
        </SettingsSection>
      )}
      {error ? <SettingsNote error>{error}</SettingsNote> : null}
      {accountName ? (
        <SettingsSection
          first
          title={t('settings.selfHostedRelay.signedIn', '已登录自建账号')}
          footer={t(
            'settings.selfHostedRelay.reconnectNote',
            '同账号无需兑换。跨账号先输入主机授权码，再到添加电脑扫码。退出后不会改用云中转。'
          )}
        >
          <View style={styles.fields}>
            <SettingsNote>{`${httpUrl} · 用户 ID ${userId ?? '—'} · ${accountName}`}</SettingsNote>
            <SettingsNote>{traffic}</SettingsNote>
            <SheetPrimaryButton
              label={t('settings.selfHostedRelay.scan', '扫码或输入配对码')}
              onPress={() => router.push({ pathname: '/pair-scan', params: { entry: 'code' } })}
              disabled={busy}
            />
            {onlineHosts.map((host) => {
              const current = readSelfHostedRelayAccount().account
              return (
                <SheetPrimaryButton
                  key={host.hostId}
                  label={`直接连接 ${host.deviceName}`}
                  onPress={() => {
                    if (!current?.loginCode) {
                      setError('登录凭据不可用，请重新登录')
                      return
                    }
                    handOffDirectHost(host, current as DirectLogin)
                    router.push('/pair-scan')
                  }}
                  disabled={busy}
                  size="compact"
                />
              )
            })}
            <SheetPrimaryButton
              label={t('settings.selfHostedRelay.disconnect', '退出自建账号')}
              onPress={() => void disconnect()}
              busy={busy}
              disabled={busy}
            />
          </View>
        </SettingsSection>
      ) : (
        <SettingsSection
          title={
            registering
              ? t('settings.selfHostedRelay.createAccount', '注册账号')
              : t('settings.selfHostedRelay.signIn', '登录')
          }
        >
          <SheetPrimaryButton
            label={
              busy
                ? t('settings.selfHostedRelay.signingIn', '登录中…')
                : registering
                  ? t('settings.selfHostedRelay.registerAndSignIn', '注册并登录')
                  : t('settings.selfHostedRelay.signIn', '登录')
            }
            onPress={() => void submit()}
            busy={busy}
            disabled={
              busy ||
              !httpUrl.trim() ||
              !loginName.trim() ||
              !password ||
              (registering && (!email.trim() || !phone.trim()))
            }
          />
          <View style={styles.secondaryAction}>
            <SheetPrimaryButton
              label={
                registering
                  ? t('settings.selfHostedRelay.useExistingAccount', '使用已有账号')
                  : t('settings.selfHostedRelay.createAccount', '注册账号')
              }
              onPress={() => {
                setRegistering((value) => !value)
                setError(null)
              }}
              disabled={busy}
              size="compact"
            />
          </View>
        </SettingsSection>
      )}
      <SettingsSection
        footer={t(
          'settings.selfHostedRelay.devicePairingNote',
          '登录后在添加电脑中扫描主机的手机配对二维码。配对和会话都通过直连完成，不需要 Orca 云账号。'
        )}
      >
        <SettingsNote>
          {t(
            'settings.selfHostedRelay.noFallbackNote',
            'ICE 或数据通道连接失败时，主机将显示离线。不使用 TURN 或服务器中转。'
          )}
        </SettingsNote>
      </SettingsSection>
    </SettingsScreen>
  )
}

const stylesSheet = themedStyleSheet(() => ({
  fields: { gap: spacing.md, paddingVertical: spacing.md },
  secondaryAction: { marginTop: spacing.md }
}))
