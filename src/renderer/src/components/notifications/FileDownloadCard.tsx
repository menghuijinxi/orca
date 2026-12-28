import { ChevronRight, Download } from 'lucide-react'
import { useSyncExternalStore } from 'react'
import {
  downloadPercent,
  type FileDownload
} from '../../../../shared/file-content/file-download-progress'
import { formatBytes } from '../../../../shared/text/format-bytes'
import { useTranslate } from '@/i18n/use-translate'
import { fileDownloads } from '@/lib/files/download/file-downloads'
import { Card } from '../ui/card'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '../ui/collapsible'
import { LoadingSpinner } from '../ui/LoadingSpinner'
import { Progress } from '../ui/progress'

function FileDownloadRow({ download }: { download: FileDownload }) {
  const percent = downloadPercent(download)
  const { name, receivedBytes, totalBytes } = download
  return (
    <div className="flex flex-col gap-1.5 px-3 py-2">
      <div className="flex items-center gap-2 text-xs">
        <span className="min-w-0 flex-1 truncate font-medium" dir="auto">
          {name}
        </span>
        {percent === null ? (
          <LoadingSpinner className="size-3.5 text-muted-foreground" />
        ) : (
          <span className="tabular-nums">{percent}%</span>
        )}
      </div>
      {percent !== null && <Progress aria-label={name} value={percent} className="h-1.5" />}
      <span className="text-xs text-muted-foreground tabular-nums">
        {formatBytes(receivedBytes)}
        {percent !== null && totalBytes !== undefined && ` / ${formatBytes(totalBytes)}`}
      </span>
    </div>
  )
}

export function FileDownloadCard() {
  const downloads = useSyncExternalStore(fileDownloads.subscribe, fileDownloads.getSnapshot)
  return downloads.length ? <FileDownloadList downloads={downloads} /> : null
}

export function FileDownloadList({ downloads }: { downloads: readonly FileDownload[] }) {
  const t = useTranslate()
  const single = downloads.length === 1 ? downloads[0] : null
  const percent = single && downloadPercent(single)
  return (
    <Card size="notice" className="overflow-hidden">
      <Collapsible defaultOpen>
        <CollapsibleTrigger variant="full-bleed-row" className="gap-2 px-3 text-xs">
          <ChevronRight className="size-3.5 text-muted-foreground group-data-[state=open]:rotate-90" />
          <Download className="size-4" />
          <span className="flex-1">
            {t('auto.components.browser.pane.BrowserPane.759f32af29', 'Downloading')}
          </span>
          <span className="text-muted-foreground tabular-nums">
            {single ? (
              <span className="group-data-[state=open]:hidden">
                {percent === null ? formatBytes(single.receivedBytes) : `${percent}%`}
              </span>
            ) : (
              downloads.length
            )}
          </span>
        </CollapsibleTrigger>
        <CollapsibleContent className="scrollbar-sleek max-h-64 divide-y divide-border overflow-y-auto border-t border-border">
          {downloads.map((download) => (
            <FileDownloadRow key={download.id} download={download} />
          ))}
        </CollapsibleContent>
      </Collapsible>
    </Card>
  )
}
