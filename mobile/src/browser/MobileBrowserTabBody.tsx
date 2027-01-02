import { useState, type ComponentProps } from 'react'
import { Monitor } from 'lucide-react-native'
import { mobileServiceUrl } from '../../../src/shared/workspace/ports/mobile-service-url'
import { useOpenMobileService } from '../platform/service-forward/open-mobile-service'
import { MobileStateView } from '../components/feedback/MobileStateView'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { openExternalLink } from '../platform/external-links/external-link'
import { phoneOpenableBrowserUrl } from './link-open/phone-openable-browser-url'
import { isPhoneOpenedBrowserPage } from './pane-view/mobile-browser-view-mode-state'
import { mobileBrowserFilePath } from './pane-view/browser-url'
import { MobileBrowserFilePreview } from './MobileBrowserFilePreview'
import { MobileBrowserPane } from './MobileBrowserPane'
import { MobileBrowserClientHostState } from './pane-view/MobileBrowserClientHostState'

export function MobileBrowserTabBody({
  hostId,
  ...props
}: ComponentProps<typeof MobileBrowserPane> & { hostId?: string }) {
  const { clientHost, url } = props.tab
  const t = useMobileTranslation()
  const openService = useOpenMobileService()
  const service = !props.bare && mobileServiceUrl(url)
  if (service && !clientHost) {
    return (
      <MobileStateView
        icon={Monitor}
        title={service.host}
        message={t('browser.service.title', 'Service forwarding')}
        action={{
          label: t('browser.service.open', 'Open on phone via forwarding'),
          onPress: () => {
            openService(url)
          }
        }}
        bottomInset={props.bottomInset}
      />
    )
  }
  return <BrowserContent {...props} hostId={hostId} />
}

function BrowserContent({
  hostId,
  ...props
}: ComponentProps<typeof MobileBrowserPane> & { hostId?: string }) {
  const { clientHost, url } = props.tab
  const t = useMobileTranslation()
  const [remote, setRemote] = useState(() =>
    isPhoneOpenedBrowserPage(props.worktreeId, props.tab.browserPageId)
  )
  if (clientHost) {
    return (
      <MobileBrowserClientHostState
        clientHost={clientHost}
        url={url}
        bottomInset={props.bottomInset}
        onToast={props.onToast}
      />
    )
  }
  const filePath = mobileBrowserFilePath(url)
  if (!props.bare && hostId && filePath) {
    return (
      <MobileBrowserFilePreview
        key={JSON.stringify([hostId, props.worktreeId, filePath])}
        client={props.client}
        hostId={hostId}
        worktreeId={props.worktreeId}
        path={filePath}
      />
    )
  }
  if (!props.bare && !remote) {
    const external = phoneOpenableBrowserUrl(url)
    const control = {
      label: t('browser.paneView.control', 'Control remotely'),
      onPress: () => setRemote(true)
    }
    return (
      <MobileStateView
        icon={Monitor}
        title={
          external
            ? new URL(external).host
            : props.tab.title || t('browser.paneView.remotePage', 'Remote browser tab')
        }
        message={t(
          'browser.paneView.controlNotice',
          'Remote control sends clicks and typing to the host browser.'
        )}
        action={control}
        secondaryAction={
          external
            ? {
                label: t('session.linkActionSheet.openInBrowser', 'Open in phone browser'),
                onPress: () =>
                  void openExternalLink(external).then((opened) => {
                    if (!opened) {
                      props.onToast(
                        t('browser.paneView.openFailed', 'Could not open on this device'),
                        1800
                      )
                    }
                  })
              }
            : null
        }
        bottomInset={props.bottomInset}
      />
    )
  }
  return <MobileBrowserPane {...props} />
}
