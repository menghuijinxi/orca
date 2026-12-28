import { useCallback, useLayoutEffect, useRef } from 'react'
import { useFocusEffect, useNavigation } from 'expo-router'
import { hasBinaryFileExtension } from '../../../src/shared/file-preview/binary-file-extensions'
import { filePreviewExtension } from '../../../src/shared/file-preview/file-preview-kind'
import { translate } from '../i18n/mobile-i18n'
import { useFileSharer } from '../platform/file-sharing/file-sharer'
import { FileShareRefusedError } from '../platform/file-sharing/file-sharer-contract'
import type { BridgeFileShareParams } from '../mobile-web-shell/bridge/native-capabilities/bridge-file-share-verb'
import { hostOs } from '../platform/host-os'
import { mobileFileMediaMime } from './media/mobile-file-media'
import { mobileImageMimeType } from './preview/mobile-artifact-kind'

const INSTALLERS = new Set([
  '.apk',
  '.apks',
  '.aab',
  '.xapk',
  '.ipa',
  '.msi',
  '.dmg',
  '.deb',
  '.rpm'
])

function needsDownload(path: string): boolean {
  return (
    INSTALLERS.has(filePreviewExtension(path)) ||
    (hasBinaryFileExtension(path) && !mobileImageMimeType(path) && !mobileFileMediaMime(path))
  )
}

function targetPath(target: BridgeFileShareParams): string {
  if ('relativePath' in target) {
    return target.relativePath
  }
  return 'absolutePath' in target ? target.absolutePath : target.attachmentPath
}

function requiresLinkedTargetGrant(target: BridgeFileShareParams): boolean {
  return 'attachmentPath' in target || 'source' in target
}

/** Android's native share flow downloads the file and offers Save to Downloads. */
export function useMobileFileLinkDownload(scope: string, onFailure: (message: string) => void) {
  const sharer = useFileSharer()
  const navigation = useNavigation()
  const pending = useRef<string | null>(null)
  const cancel = useCallback(() => {
    if (pending.current) {
      pending.current = null
      sharer?.cancel()
    }
  }, [sharer])
  useLayoutEffect(() => cancel, [cancel, scope])
  useFocusEffect(useCallback(() => cancel, [cancel]))

  return useCallback(
    (target: BridgeFileShareParams): boolean => {
      if (
        !sharer ||
        hostOs() !== 'android' ||
        !needsDownload(targetPath(target)) ||
        (requiresLinkedTargetGrant(target) && !sharer.canShareLinkedFileTargets)
      ) {
        return false
      }
      const key = JSON.stringify(target)
      if (!navigation.isFocused() || pending.current === key) {
        return true
      }
      pending.current = key
      void sharer.share(target).then(
        () => {
          if (pending.current === key) {
            pending.current = null
          }
        },
        (error: unknown) => {
          if (pending.current !== key) {
            return
          }
          pending.current = null
          onFailure(
            error instanceof FileShareRefusedError
              ? error.message
              : translate('browser.pagePrompt.downloadFailed', "Couldn't finish the download.")
          )
        }
      )
      return true
    },
    [navigation, onFailure, sharer]
  )
}
