import { useEffect, useMemo, useState } from 'react'
import { ScrollView, View } from 'react-native'
import { MobileStateView } from '../../../components/feedback/MobileStateView'
import { useMobileTranslation } from '../../../i18n/use-mobile-translation'
import type { MobileFilePreviewRpcSender } from '../mobile-file-preview-operations'
import { inlineMobileHtmlImages, planMobileHtmlImages } from './mobile-html-images'
import type { MobilePreviewMode } from './MobilePreviewSourceTabs'
import { themedStyleSheet, useThemedStyles } from '../../../theme/themed-styles'
import { htmlPreviewWithInertLinks } from './html-preview-inert-links'
import { useHtmlPreviewLinkGrant } from './use-html-preview-link-grant'
import { useMobileNativeChatVisualFrameGrant } from '../../../session/native-chat/visual/use-mobile-native-chat-visual-frame-grant'
import {
  MOBILE_NATIVE_CHAT_VISUAL_FRAME_PATH,
  mobileNativeChatVisualDocumentMessage
} from '../../../session/native-chat/visual/mobile-native-chat-visual-frame-contract'
import { isolatedHtmlPreview } from '../../../../../src/shared/file-preview/isolated-html-preview'
import { recomputeOn } from '../../../hooks/recompute-on'
import { createNonSecureContextUuid } from '../../../../../src/shared/identifiers/non-secure-context-uuid'

export type MobileHtmlPreviewProps = {
  html: string
  client?: MobileFilePreviewRpcSender | null
  worktreeId?: string
  documentPath?: string
  // Rendered when the user flips to "Source" (the existing syntax view).
  renderSource: () => React.ReactNode
  /** Picked in the nav bar's Preview / Source switch. */
  mode: MobilePreviewMode
  /** Shown above the frame, e.g. a save failure the Source view would otherwise only show. */
  notice?: React.ReactNode
}

// Deny scripts/same-origin: artifact gets opaque origin without storage/cookies or shell bridge; native also rejects non-main-frame messages.
// Grant user-activated top navigation only after externalNavigation negotiation: shell cancels tapped links and opens them externally.
// Chromium/WebKit probes allow human tap only; meta refresh/forms/_blank produce no top request and script navigation throws. Older shells render inert links as text.
export const MOBILE_HTML_PREVIEW_SANDBOX = 'allow-top-navigation-by-user-activation'

// Without externalNavigation, omit navigation sandbox token too: older shell cancels/drops taps. Keep this fence and html-preview-inert-links rewrite; neither replaces other.
export const MOBILE_HTML_PREVIEW_SEALED_SANDBOX = ''

// Use srcdoc: inherits shipped CSP without matching frame-src; blob is blocked by frame-src none and WebKit frame-ancestors none.
// Inherited img/font/connect/script policies still constrain artifact; https images can report view through fixed author URL, but scripts cannot add dynamic data.
// Shell Referrer-Policy:no-referrer is required: WebKit ignores iframe referrerPolicy for srcdoc images, unlike Chromium.
export function MobileHtmlPreview({ renderSource, notice, ...props }: MobileHtmlPreviewProps) {
  const styles = useThemedStyles(stylesSheet)
  const { html, client, worktreeId, documentPath, mode } = props
  const documentId = useMemo(
    () => recomputeOn([client, worktreeId, documentPath, html], createNonSecureContextUuid),
    [client, worktreeId, documentPath, html]
  )
  return (
    <View style={styles.container}>
      {mode === 'source' ? (
        renderSource()
      ) : (
        <>
          {notice}
          <HtmlPreviewDocument key={documentId} {...props} />
        </>
      )}
    </View>
  )
}

function HtmlPreviewDocument({
  html,
  client,
  worktreeId,
  documentPath,
  mode
}: Omit<MobileHtmlPreviewProps, 'notice' | 'renderSource'>) {
  const t = useMobileTranslation()
  const styles = useThemedStyles(stylesSheet)
  // Read immutable session grants once after init, before page mounts.
  const linksOpen = useHtmlPreviewLinkGrant()
  const scripted = useMobileNativeChatVisualFrameGrant()
  const plan = useMemo(
    () =>
      client && worktreeId && documentPath
        ? planMobileHtmlImages(html, worktreeId, documentPath)
        : null,
    [client, html, worktreeId, documentPath]
  )
  const [allowExternal, setAllowExternal] = useState<boolean | null>(
    plan?.external.length ? null : false
  )
  const [completed, setCompleted] = useState(0)
  const [rendered, setRendered] = useState<string | null>(plan ? null : html)
  useEffect(() => {
    if (!client || !plan || allowExternal === null) {
      return
    }
    const controller = new AbortController()
    const { signal } = controller
    void inlineMobileHtmlImages(
      client,
      html,
      plan,
      allowExternal,
      {
        not_found: t('chat.nativeChatVisual.imageNotFound', 'Image not found'),
        not_an_image: t('chat.nativeChatVisual.imageNotAnImage', 'Not an image file'),
        too_large: t('chat.nativeChatVisual.imageTooLarge', 'Image too large'),
        unavailable: t('chat.nativeChatVisual.imageUnavailable', 'Image unavailable')
      },
      signal,
      setCompleted
    ).then(
      (result) => {
        if (!signal.aborted) {
          setRendered(result)
        }
      },
      () => {
        if (!signal.aborted) {
          setRendered(html)
        }
      }
    )
    return () => controller.abort()
  }, [client, html, plan, allowExternal, t])

  if (plan && allowExternal === null) {
    return (
      <ScrollView contentContainerStyle={styles.permission}>
        <MobileStateView
          title={t('components.htmlPreview.externalTitle', 'Load images from other folders?')}
          message={t(
            'components.htmlPreview.externalMessage',
            'This HTML file could read these images on the host. Only allow this if you trust the file.'
          )}
          details={plan.external.join('\n')}
          action={{
            label: t('components.htmlPreview.allowOnce', 'Allow once'),
            onPress: () => setAllowExternal(true)
          }}
          secondaryAction={{
            label: t('components.htmlPreview.skip', 'Skip these images'),
            onPress: () => setAllowExternal(false)
          }}
        />
      </ScrollView>
    )
  }
  if (rendered === null) {
    return (
      <MobileStateView
        loading
        title={t('components.htmlPreview.loadingImages', 'Loading images ({{done}}/{{total}})', {
          done: completed,
          total: plan?.targets.size
        })}
      />
    )
  }
  return scripted && mode === 'preview' ? (
    <LocalHtmlFrame html={rendered} />
  ) : (
    <PreviewFrame html={rendered} linksOpen={linksOpen} />
  )
}

// Only the shell's isolated subframe allows inline scripts, never the app's own document.
function LocalHtmlFrame({ html }: { html: string }) {
  const t = useMobileTranslation()
  const styles = useThemedStyles(stylesSheet)
  const title = t('components.htmlPreview.title', 'HTML preview')
  const frameId = useMemo(() => recomputeOn([html], createNonSecureContextUuid), [html])
  return (
    <View style={styles.frame}>
      <iframe
        key={frameId}
        title={title}
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        src={MOBILE_NATIVE_CHAT_VISUAL_FRAME_PATH}
        style={IFRAME_STYLE}
        onLoad={(event) => {
          event.currentTarget.contentWindow?.postMessage(
            mobileNativeChatVisualDocumentMessage(isolatedHtmlPreview(html), title),
            '*'
          )
        }}
      />
    </View>
  )
}

// Use DOM iframe: RN has no primitive. Set srcdoc attribute to parse untrusted content only inside sealed frame.
function PreviewFrame({ html, linksOpen }: { html: string; linksOpen: boolean }) {
  const t = useMobileTranslation()
  const styles = useThemedStyles(stylesSheet)
  const srcDoc = useMemo(
    () => (linksOpen ? html : htmlPreviewWithInertLinks(html)),
    [html, linksOpen]
  )
  return (
    <View style={styles.frame}>
      <iframe
        title={t('components.htmlPreview.title', 'HTML preview')}
        sandbox={linksOpen ? MOBILE_HTML_PREVIEW_SANDBOX : MOBILE_HTML_PREVIEW_SEALED_SANDBOX}
        srcDoc={srcDoc}
        style={IFRAME_STYLE}
        // Prevent navigation referrer/opener access alongside sandbox’s window.open denial; WebKit subresource referrers still require shell header.
        referrerPolicy="no-referrer"
      />
    </View>
  )
}

/** A DOM style, not a `StyleSheet` entry: this element is an `iframe` and not a react-native view. */
const IFRAME_STYLE = {
  border: 'none',
  width: '100%',
  height: '100%',
  // The artifact decides its own background; an unset one here would show the panel through it.
  backgroundColor: '#ffffff'
} as const

const stylesSheet = themedStyleSheet(() => ({
  container: { flex: 1 },
  permission: { flexGrow: 1 },
  frame: { flex: 1, backgroundColor: '#ffffff' }
}))
