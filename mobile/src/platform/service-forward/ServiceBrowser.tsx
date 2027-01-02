import { useEffect, useRef, useState } from 'react'
import { Modal, Pressable, Text, View } from 'react-native'
import { ArrowLeft, CircleAlert, RefreshCw, WifiOff, X } from 'lucide-react-native'
import { WebView } from 'react-native-webview'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { MobileStateView } from '../../components/feedback/MobileStateView'
import type { Translate } from '../../i18n/mobile-i18n'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { spacing, type } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import { useHostClient } from '../../transport/connection/host-client-hooks'
import { listenForService, type ServerFailure, type ServicePage } from './local-service-server'
import type { SocketFailure } from './service-socket'

type ServiceFailure = ServerFailure | SocketFailure | { stage: 'webview' | 'http'; code: string }

function failureMessage(t: Translate, failure: ServiceFailure | null) {
  if (failure?.code === 'forbidden') {
    return t(
      'browser.service.forbidden',
      'The computer refused forwarding. Check that this phone is paired directly with it and that its Orca version supports forwarding.'
    )
  }
  if (failure?.code === 'method_not_found') {
    return t(
      'browser.service.update',
      'Update Orca on both your phone and computer to forward this service.'
    )
  }
  switch (failure?.stage) {
    case 'listen':
      return t('browser.service.listenFailed', 'Could not open a local port on this phone.')
    case 'connect':
      return t(
        'browser.service.connectFailed',
        'The computer did not open the forwarding connection.'
      )
    case 'transfer':
      return t(
        'browser.service.transferFailed',
        'The connection failed while transferring page data.'
      )
    case 'http':
      return t(
        'browser.service.gatewayFailed',
        'HTTP 502. Check that the service opens on the paired computer at this address and port.'
      )
    case 'webview':
      return t(
        'browser.service.loadFailed',
        'The browser on this phone could not load the forwarded page.'
      )
    default:
      return t('common.offline.message', 'Check that the host is awake and Orca is running.')
  }
}

export function ServiceBrowser({
  hostId,
  url,
  close
}: {
  hostId: string
  url: URL
  close: () => void
}) {
  const { client, state } = useHostClient(hostId)
  const t = useMobileTranslation()
  const insets = useSafeAreaInsets()
  const styles = useThemedStyles(sheet)
  const colors = useMobileColors()
  const web = useRef<WebView>(null)
  const [page, setPage] = useState<ServicePage | null>(null)
  const [failure, setFailure] = useState<ServiceFailure | null>(null)
  const [canBack, setCanBack] = useState(false)
  const [address, setAddress] = useState(url.href)
  const connected = client && state === 'connected'
  useEffect(() => {
    if (!connected || failure) {
      return
    }
    let active = true
    const stop = listenForService(
      client,
      url,
      (p) => {
        if (active) {
          setPage(p)
        }
      },
      (error) => {
        if (active) {
          setFailure(error)
        }
      }
    )
    return () => {
      active = false
      stop()
      setPage(null)
      setCanBack(false)
    }
  }, [client, connected, failure, url])
  const back = () => (canBack && web.current ? web.current.goBack() : close())
  const retry = () => {
    if (!connected) {
      client?.notifyDemand?.()
    }
    setFailure(null)
    if (page) {
      page.takeSocketFailure()
      web.current?.reload()
    }
  }
  return (
    <Modal visible onRequestClose={back}>
      <View style={[styles.root, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
        <View style={styles.bar}>
          {canBack && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('common.back', 'Back')}
              onPress={back}
              style={styles.button}
            >
              <ArrowLeft size={20} color={colors.textPrimary} />
            </Pressable>
          )}
          <View style={styles.label}>
            <Text style={styles.mode}>{t('browser.service.title', 'Service forwarding')}</Text>
            <Text style={styles.url} numberOfLines={1} ellipsizeMode="middle">
              {address}
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('browser.service.reload', 'Reload')}
            onPress={retry}
            style={styles.button}
          >
            <RefreshCw size={19} color={colors.textPrimary} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('common.close', 'Close')}
            onPress={close}
            style={styles.button}
          >
            <X size={22} color={colors.textPrimary} />
          </Pressable>
        </View>
        {!connected || failure ? (
          <MobileStateView
            icon={connected ? CircleAlert : WifiOff}
            title={
              !connected
                ? t('browser.service.offline', 'Computer disconnected')
                : t('browser.service.failed', 'Could not forward this service')
            }
            message={failureMessage(t, connected ? failure : null)}
            details={`${url.origin}\n${connected && failure ? `${failure.stage}: ${failure.code}` : state}`}
            action={{ label: t('common.retry', 'Retry'), onPress: retry }}
          />
        ) : !page ? (
          <MobileStateView
            loading
            title={t('browser.service.connecting', 'Connecting to service')}
          />
        ) : (
          <WebView
            ref={web}
            source={{ uri: page.uri, headers: page.headers }}
            originWhitelist={['*']}
            allowFileAccess={false}
            allowFileAccessFromFileURLs={false}
            allowUniversalAccessFromFileURLs={false}
            thirdPartyCookiesEnabled={false}
            javaScriptCanOpenWindowsAutomatically={false}
            setSupportMultipleWindows={false}
            onShouldStartLoadWithRequest={(request) => {
              if (request.url.startsWith(page.localOrigin + '/')) {
                if (request.isTopFrame !== false) {
                  page.takeSocketFailure()
                }
                return true
              }
              if (request.url.startsWith(url.origin + '/') && request.isTopFrame !== false) {
                const local = page.localOrigin + request.url.slice(url.origin.length)
                web.current?.injectJavaScript(`location.assign(${JSON.stringify(local)});true;`)
              }
              return false
            }}
            onNavigationStateChange={(nav) => {
              setCanBack(nav.canGoBack)
              if (nav.url.startsWith(page.localOrigin + '/')) {
                setAddress(url.origin + nav.url.slice(page.localOrigin.length))
              }
            }}
            onError={({ nativeEvent }) => {
              const code = nativeEvent.description?.match(/^(?:net::)?(ERR_[A-Z_]+)$/)?.[1]
              setFailure(
                page.takeSocketFailure() ?? {
                  stage: 'webview',
                  code: code ?? String(nativeEvent.code)
                }
              )
            }}
            onHttpError={({ nativeEvent }) => {
              if (nativeEvent.statusCode === 502) {
                setFailure({ stage: 'http', code: '502' })
              }
            }}
            onRenderProcessGone={() => setFailure({ stage: 'webview', code: 'renderer_gone' })}
            onContentProcessDidTerminate={() =>
              setFailure({ stage: 'webview', code: 'renderer_gone' })
            }
          />
        )}
      </View>
    </Modal>
  )
}

const sheet = themedStyleSheet((colors) => ({
  root: { flex: 1, backgroundColor: colors.bgBase },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.bgPanel,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs
  },
  label: { flex: 1, paddingHorizontal: spacing.sm },
  button: { height: 44, width: 44, alignItems: 'center', justifyContent: 'center' },
  mode: { ...type.meta, color: colors.accentBlue },
  url: { ...type.sectionHeader, color: colors.textPrimary }
}))
