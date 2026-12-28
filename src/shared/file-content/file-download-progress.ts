export type FileDownload = {
  id: number
  name: string
  receivedBytes: number
  totalBytes?: number
}

export function downloadPercent({ receivedBytes, totalBytes }: FileDownload): number | null {
  return totalBytes && totalBytes > 0 && receivedBytes <= totalBytes
    ? Math.floor((receivedBytes / totalBytes) * 100)
    : null
}

/** One feed per desktop window or mobile shell session. Only active transfers are retained. */
export function createFileDownloadProgress() {
  const listeners = new Set<() => void>()
  const visible = new Map<number, FileDownload>()
  let snapshot: readonly FileDownload[] = []
  let nextId = 0

  function publish(): void {
    snapshot = Array.from(visible.values())
    for (const listener of listeners) {
      listener()
    }
  }

  return {
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    getSnapshot: () => snapshot,
    start(name: string) {
      const id = ++nextId
      let current: FileDownload = { id, name, receivedBytes: 0 }
      let closed = false
      function flush(): void {
        timer = undefined
        visible.set(id, current)
        publish()
      }
      // Skip fast transfers and coalesce bursts without losing the last chunk before a pause.
      let timer: ReturnType<typeof setTimeout> | undefined = setTimeout(flush, 200)
      return {
        update(receivedBytes: number, totalBytes = current.totalBytes) {
          if (!closed) {
            current = { id, name, receivedBytes, totalBytes }
            timer ??= setTimeout(flush, 100)
          }
        },
        finish() {
          closed = true
          clearTimeout(timer)
          if (visible.delete(id)) {
            publish()
          }
        }
      }
    }
  }
}

export type FileDownloadProgress = ReturnType<typeof createFileDownloadProgress>
