import { ExternalLink, Loader2, Monitor } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { basename, getRelativePathInsideRoot } from '@/lib/path'
import { isBlankBrowserUrl } from '@/lib/browser/palette/browser-palette-search'
import { runtimeEnvironmentIdOrLocalUnlessTwin } from '@/lib/workspace/ownership/worktree-runtime-owner'
import { workspaceOwnerKeys } from '@/lib/workspace/ownership/worktree-runtime-owner-state'
import { findKnownWorktreeById } from '@/store/slices/worktrees/listing/detected-worktree-meta'
import { useAppStoreFields } from '@/store/use-app-store-keys'
import type { RemoteBrowserPageHandle } from '@/store/slices/browser/browser-slice-contract'
import { readRemoteFileContent } from '@/runtime/files/reads/runtime-remote-file-content'
import type { RuntimeReadableFileContent } from '@/runtime/files/runtime-file-client-types'
import { toRuntimeWorktreeSelector } from '@/runtime/rpc/targets/runtime-worktree-selector'
import ImageViewer from '@/components/editor/document-images/ImageViewer'
import MediaViewer from '@/components/editor/document-media/MediaViewer'
import { browserPreviewFilePath } from '../../../../../shared/file-links/html-file-url'
import { filePreviewForPath } from '../../../../../shared/file-preview/file-preview-kind'
import { useServerPageOpenExternal } from '../describe-page/use-server-page-open-external'
import { LocalHtmlFrame } from '../workspace-doc/LocalHtmlFrame'

type PageOwner = { environmentId: string; worktreeId: string }

// The stream mounts its own input handlers and resizes the host. Do neither while choosing.
export function RemoteBrowserPageChoice({
  handle,
  environmentId,
  worktreeId,
  url,
  title,
  children
}: PageOwner & {
  handle: RemoteBrowserPageHandle | null
  url: string
  title: string
  children: ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const openLocal = useServerPageOpenExternal(url, environmentId, worktreeId)
  const [control, setControl] = useState(() => !!handle?.staged && isBlankBrowserUrl(url))
  const path = browserPreviewFilePath(url)
  const relativePath = useAppStoreFields(
    [...workspaceOwnerKeys, 'floatingWorkspacePath'],
    (state) =>
      path &&
      handle &&
      !handle.staged &&
      !handle.restoredFromSession &&
      handle.placement?.kind !== 'client' &&
      runtimeEnvironmentIdOrLocalUnlessTwin(state, worktreeId) === environmentId
        ? getRelativePathInsideRoot(path, findKnownWorktreeById(state, worktreeId)?.path ?? null)
        : null
  )
  if (relativePath && (/\.html?$/i.test(relativePath) || filePreviewForPath(relativePath))) {
    return (
      <LocalFilePage
        key={relativePath}
        environmentId={environmentId}
        worktreeId={worktreeId}
        relativePath={relativePath}
      />
    )
  }
  if (control) {
    return <>{children}</>
  }
  return (
    <div className="scrollbar-sleek flex min-h-0 flex-1 flex-col items-center justify-center gap-3 overflow-auto bg-background p-4 text-center">
      <Monitor className="size-5 shrink-0 text-muted-foreground" />
      <p className="max-w-full truncate text-sm font-medium">
        {URL.canParse(url) ? new URL(url).host || title : title}
      </p>
      <p className="text-xs text-muted-foreground">
        {t(
          'browser.remoteEgress.controlNotice',
          'Remote control sends clicks and typing to the host browser.'
        )}
      </p>
      <div className="flex flex-wrap justify-center gap-2">
        {openLocal ? (
          <Button size="sm" onClick={openLocal}>
            <ExternalLink />
            {t('browser.remoteEgress.openLocal', 'Open locally')}
          </Button>
        ) : null}
        <Button size="sm" variant="outline" onClick={() => setControl(true)}>
          <Monitor />
          {t('browser.remoteEgress.control', 'Control remotely')}
        </Button>
      </div>
    </div>
  )
}

function LocalFilePage({
  environmentId,
  worktreeId,
  relativePath
}: PageOwner & { relativePath: string }): React.JSX.Element {
  const t = useTranslate()
  const [file, setFile] = useState<RuntimeReadableFileContent | null | undefined>()
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    let current = true
    void readRemoteFileContent(
      {
        target: { kind: 'environment', environmentId },
        worktree: toRuntimeWorktreeSelector(worktreeId),
        relativePath
      },
      { pageOversizedBinary: true }
    )
      .catch(() => null)
      .then((content) => {
        if (current) {
          setFile(content)
        }
      })
    return () => {
      current = false
    }
  }, [environmentId, worktreeId, relativePath, revision])
  const preview = filePreviewForPath(relativePath)
  if (file && !file.isBinary && /\.html?$/i.test(relativePath)) {
    return <LocalHtmlFrame title={basename(relativePath)} html={file.content} />
  }
  if (
    file &&
    preview &&
    (preview.kind === 'image' || preview.kind === 'pdf') &&
    (file.mediaUrl || file.isImage)
  ) {
    return (
      <ImageViewer
        filePath={relativePath}
        src={file.mediaUrl}
        content={file.content}
        mimeType={preview.mimeType}
        byteSize={file.size}
      />
    )
  }
  if (file?.mediaUrl && (preview?.kind === 'audio' || preview?.kind === 'video')) {
    return <MediaViewer filePath={relativePath} src={file.mediaUrl} mimeType={preview.mimeType} />
  }
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-2 text-sm">
      {file === undefined ? (
        <Loader2 className="size-5 animate-spin" />
      ) : (
        <>
          {t(
            'auto.components.editor.HtmlDocPreview.previewUnavailableTitle',
            'Preview unavailable'
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setFile(undefined)
              setRevision((value) => value + 1)
            }}
          >
            {t('browser.remoteEgress.retry', 'Retry')}
          </Button>
        </>
      )}
    </div>
  )
}
