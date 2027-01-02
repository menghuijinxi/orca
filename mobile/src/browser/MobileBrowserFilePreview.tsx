import { useEffect, useState } from 'react'
import {
  MobileLoadErrorState,
  MobileOfflineState,
  MobileStateView
} from '../components/feedback/MobileStateView'
import { resolveMobileMarkdownHostFileLink } from '../files/markdown/mobile-markdown-host-file-link'
import type { MobileFilePreviewRpcSender } from '../files/preview/mobile-file-preview-operations'
import { loadMobileFilePreview } from '../files/preview/mobile-file-preview-request'
import {
  previewError,
  type MobileFilePreviewResult
} from '../files/preview/mobile-file-preview-response'
import { displayNameFromPreviewPath } from '../files/preview/mobile-file-preview-route'
import { previewSourceFromRoute } from '../files/preview/mobile-file-preview-source'
import { FileReader } from '../files/session-documents/MobileSessionFileReader'
import type { ReadyFileDocState } from '../files/session-documents/session-document-state'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { useWorkspaceExecutionHost } from '../navigation/workspace-execution-host'

function localDocument(preview: MobileFilePreviewResult): ReadyFileDocState | null {
  if (preview.status !== 'ready') {
    return null
  }
  if (preview.kind === 'image' || preview.kind === 'media') {
    return preview
  }
  if (!preview.truncated && (preview.kind === 'html' || preview.kind === 'svg')) {
    return { ...preview, kind: preview.kind }
  }
  return null
}

export function MobileBrowserFilePreview({
  client,
  hostId,
  worktreeId,
  path
}: {
  client: MobileFilePreviewRpcSender | null
  hostId: string
  worktreeId: string
  path: string
}) {
  const t = useMobileTranslation()
  const executionHost = useWorkspaceExecutionHost()
  const [attempt, setAttempt] = useState(0)
  const [preview, setPreview] = useState<MobileFilePreviewResult | null>(null)
  const [document, setDocument] = useState({ worktreeId, path })
  const loaded = preview?.status === 'ready'
  useEffect(() => {
    if (!client || loaded) {
      return
    }
    let current = true
    async function read(sender: MobileFilePreviewRpcSender) {
      const resolved = await resolveMobileMarkdownHostFileLink(
        sender,
        { hostId, executionHost, worktreeId },
        { path, line: null, column: null }
      )
      if (!current) {
        return
      }
      if (!resolved.ok) {
        setPreview({ status: 'error', message: resolved.message, reconnect: false })
        return
      }
      const source = previewSourceFromRoute(resolved.href.params)
      const result = source
        ? await loadMobileFilePreview(sender, source, undefined, { isCurrent: () => current })
        : previewError('')
      if (current) {
        if (source) {
          setDocument({
            worktreeId: source.worktreeId,
            path: source.source === 'worktree' ? source.relativePath : source.absolutePath
          })
        }
        setPreview(result)
      }
    }
    void read(client).catch((error) => {
      if (current) {
        setPreview(previewError(error instanceof Error ? error.message : ''))
      }
    })
    return () => {
      current = false
    }
  }, [client, hostId, executionHost, worktreeId, path, attempt, loaded])

  if (!loaded && (!client || preview?.status === 'waiting')) {
    return <MobileOfflineState onReconnect={null} />
  }
  if (!preview) {
    return <MobileStateView loading title={t('session.fileReader.loading', 'Loading file…')} />
  }
  const doc = localDocument(preview)
  if (doc) {
    return (
      <FileReader
        client={client}
        worktreeId={document.worktreeId}
        title={displayNameFromPreviewPath(path)}
        relativePath={document.path}
        doc={doc}
      />
    )
  }
  return (
    <MobileLoadErrorState
      error={
        preview.status === 'error'
          ? preview.message
          : preview.status === 'empty'
            ? t('files.filePreviewBody.emptyFile', 'Empty file')
            : t('files.filePreviewScreen.loadFailed', 'Unable to load preview')
      }
      onRetry={() => {
        setPreview(null)
        setAttempt((n) => n + 1)
      }}
    />
  )
}
