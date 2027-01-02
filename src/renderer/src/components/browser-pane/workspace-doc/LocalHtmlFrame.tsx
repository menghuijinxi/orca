import { useMemo } from 'react'
import { isolatedHtmlPreview } from '../../../../../shared/file-preview/isolated-html-preview'

export function LocalHtmlFrame({
  html,
  title
}: {
  html: string
  title: string
}): React.JSX.Element {
  const document = useMemo(() => isolatedHtmlPreview(html), [html])
  return (
    <iframe
      className="min-h-0 w-full flex-1 border-0 bg-white"
      title={title}
      sandbox="allow-scripts"
      allow="camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'; display-capture 'none'"
      referrerPolicy="no-referrer"
      srcDoc={document}
    />
  )
}
