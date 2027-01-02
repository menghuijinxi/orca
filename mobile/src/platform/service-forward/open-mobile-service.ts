import { useCallback, useContext } from 'react'
import { Alert } from 'react-native'
import { mobileServiceUrl } from '../../../../src/shared/workspace/ports/mobile-service-url'
import { WorkspaceServerContext } from '../../worktree/execution-hosts/workspace-server-context'
import { translate } from '../../i18n/mobile-i18n'

let open: ((url: string) => Promise<boolean>) | undefined
export function publishServiceOpener(handler: typeof open) {
  open = handler
}

export function useOpenMobileService() {
  const server = useContext(WorkspaceServerContext)
  return useCallback(
    (raw: string) => {
      const url = mobileServiceUrl(raw)
      if (!url) {
        return false
      }
      const title = translate('browser.service.title', 'Service forwarding')
      if (server || url.username || url.password) {
        Alert.alert(
          title,
          translate(
            'browser.service.unsupported',
            'Open this service directly from its paired computer, using an address without credentials.'
          )
        )
        return true
      }
      const unavailable = () =>
        Alert.alert(
          title,
          translate(
            'browser.service.update',
            'Update Orca on both your phone and computer to forward this service.'
          )
        )
      if (!open) {
        unavailable()
      } else {
        void open(url.href).then((opened) => {
          if (!opened) {
            unavailable()
          }
        }, unavailable)
      }
      return true
    },
    [server]
  )
}
