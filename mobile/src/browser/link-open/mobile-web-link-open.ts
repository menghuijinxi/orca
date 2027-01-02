import { openExternalLink } from '../../platform/external-links/external-link'
import type { MobileLinkOpenMode } from '../../storage/preferences'
import { isLoopbackBrowserUrl } from '../../../../src/shared/browser/navigation/loopback-browser-url'

/**
 * Where a web link tapped in terminal output or chat opens. The phone's browser stands in
 * wherever no Orca browser tab can open (see useOpenUrlInOrca).
 */
export function openMobileWebLink(
  url: string,
  mode: MobileLinkOpenMode,
  openInOrca: ((url: string) => void) | undefined,
  ask: (url: string) => void,
  openService: (url: string) => boolean
): void {
  if (openService(url)) {
    return
  }
  // Why: a loopback URL names the host that printed it; the phone's own browser would load the phone.
  if (mode === 'orca-browser' && openInOrca) {
    openInOrca(url)
  } else if (mode === 'ask' || isLoopbackBrowserUrl(url)) {
    ask(url)
  } else {
    void openExternalLink(url).then((opened) => {
      if (!opened) {
        ask(url)
      }
    })
  }
}
