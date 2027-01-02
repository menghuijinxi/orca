import { Directory, File as FsFile, Paths } from 'expo-file-system'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils'
import { createDownloadHash, downloadSha256 } from '../../files/media/download-sha256'
import {
  MOBILE_MEDIA_CHUNK_BYTES,
  type MobileMediaSink,
  type MobileMediaStat
} from '../../files/media/mobile-file-media-download'
import { readSelfHostedRelayAccount } from '../../transport/p2p/self-hosted-relay-account'

const activeTransfers = new Set<string>()

export function resumableFileSink(
  destination: FsFile,
  present: () => string,
  hostId: string,
  key: string,
  stat: MobileMediaStat
): MobileMediaSink {
  const account = readSelfHostedRelayAccount().account
  const fingerprint = JSON.stringify([
    account?.httpUrl,
    account?.loginCode,
    hostId,
    key,
    stat.size,
    stat.mtime,
    stat.ctime
  ])
  const id = downloadSha256(utf8ToBytes(fingerprint))
  const folder = new Directory(Paths.cache, 'orca-partial-downloads')
  folder.create({ intermediates: true, idempotent: true })
  const partial = new FsFile(folder, `${id}.part`)
  const checkpoint = new FsFile(folder, `${id}.sha256`)
  if (activeTransfers.has(id)) {
    throw new Error('该文件正在下载中')
  }
  for (const file of folder.list()) {
    if (
      file instanceof FsFile &&
      file.modificationTime &&
      Date.now() - file.modificationTime > 86400000 &&
      !activeTransfers.has(file.name.split('.')[0])
    ) {
      file.delete()
    }
  }
  if (
    !partial.exists ||
    !checkpoint.exists ||
    stat.ctime === undefined ||
    partial.size > stat.size
  ) {
    partial.create({ overwrite: true })
    checkpoint.create({ overwrite: true })
  }
  const handle = partial.open()
  let hash = createDownloadHash()
  let closed = false
  activeTransfers.add(id)
  const close = (): void => {
    if (!closed) {
      closed = true
      activeTransfers.delete(id)
      handle.close()
    }
  }
  return {
    async resume(signal) {
      let offset = 0
      const size = partial.size
      while (offset < size) {
        if (signal.aborted || closed) {
          throw new Error('已取消下载')
        }
        const bytes = handle.readBytesSync(Math.min(MOBILE_MEDIA_CHUNK_BYTES, size - offset))
        if (!bytes.length) {
          break
        }
        hash.update(bytes)
        offset += bytes.length
        if (offset % (MOBILE_MEDIA_CHUNK_BYTES * 4) === 0) {
          await new Promise<void>((resolve) => setTimeout(resolve, 0))
        }
      }
      if (signal.aborted || closed) {
        throw new Error('已取消下载')
      }
      if (size && (offset !== size || checkpoint.textSync() !== bytesToHex(hash.snapshot()))) {
        handle.offset = 0
        offset = 0
        hash = createDownloadHash()
      }
      if (Paths.availableDiskSpace < stat.size - offset + 16 * 1024 * 1024) {
        throw new Error('手机剩余存储空间不足')
      }
      return offset
    },
    append(bytes) {
      handle.writeBytesSync(bytes)
      hash.update(bytes)
      checkpoint.writeSync(bytesToHex(hash.snapshot()))
    },
    async verify() {
      if (
        partial.size !== stat.size ||
        (await partial.digest('SHA-256')).toLowerCase() !== bytesToHex(hash.snapshot())
      ) {
        throw new Error('本地文件校验失败，请重试')
      }
    },
    finish() {
      close()
      partial.moveSync(destination)
      checkpoint.delete()
      return present()
    },
    dispose: close
  }
}
