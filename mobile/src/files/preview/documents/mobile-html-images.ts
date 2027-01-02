import {
  isPathInsideOrEqual,
  isRuntimePathAbsolute,
  normalizeRuntimePathForComparison,
  relativePathInsideRoot,
  resolveRuntimePath
} from '../../../../../src/shared/file-access/cross-platform-path'
import { detectBrowserImageMimeType } from '../../../../../src/shared/file-content/image-file-signature'
import { filesystemPathToFileUri } from '../../../../../src/shared/file-links/file-uri-path'
import { browserPreviewFilePath } from '../../../../../src/shared/file-links/html-file-url'
import { filePreviewForPath } from '../../../../../src/shared/file-preview/file-preview-kind'
import { buildImageDataUri } from '../../../../../src/shared/file-preview/image-data-uri'
import { decodeBase64Prefix } from '../../../../../src/shared/file-preview/raster-image-base64-preview'
import {
  findHtmlImageRefs,
  nativeChatVisualImagePlaceholder,
  NATIVE_CHAT_VISUAL_IMAGE_MAX_BYTES,
  NATIVE_CHAT_VISUAL_IMAGES_MAX_COUNT,
  type NativeChatVisualImageLabels,
  type NativeChatVisualImageRef
} from '../../../../../src/shared/native-chat/visuals/native-chat-visual-images'
import { splitWorktreeIdForFilesystem } from '../../../../../src/shared/worktree/id'
import { MobileImageBase64Accumulator } from '../../attachments/mobile-image-base64-accumulator'
import {
  downloadMobileFileMedia,
  MobileMediaTooLargeError,
  type MobileMediaDownloadTarget
} from '../../media/mobile-file-media-download'
import {
  documentImageRead,
  terminalArtifactImageRead,
  terminalArtifactPathResolve,
  type MobileFilePreviewRpcSender
} from '../mobile-file-preview-operations'
import { isFileTooLargePreviewRefusal } from '../mobile-file-preview-response'

// This bounds the final srcdoc too: a repeated image costs one read, but multiple copies.
const MAX_INLINE_CHARS = 32 * 1024 * 1024

type ImageTarget = {
  path: string
  relativePath: string | null
  external: boolean
}

type ImagePlan = {
  worktreeId: string
  entryRelativePath: string | null
  refs: (NativeChatVisualImageRef & { key: string })[]
  targets: Map<string, ImageTarget>
  external: string[]
}

function isImagePath(src: string): boolean {
  if (!src || src.length > 4096 || /[\p{Cc}<>]|^[\\/]{2}/u.test(src)) {
    return false
  }
  if (/^[a-z][\w+.-]*:/i.test(src) && !/^(?:file:\/\/|[a-z]:[\\/])/i.test(src)) {
    return false
  }
  return filePreviewForPath(src.split(/[?#]/, 1)[0])?.kind === 'image'
}

function isScriptImagePath(src: string): boolean {
  return isImagePath(src) && /[\\/]/.test(src) && !/["'`]|\$\{/.test(src)
}

function imageAbsolutePath(src: string, base: string): string | null {
  const path = src.replaceAll('\\', '/').replaceAll('&amp;', '&')
  try {
    const url = new URL(/^[a-z]:\//i.test(path) ? `file:///${path}` : path, base)
    const resolved = browserPreviewFilePath(url.href)
    if (
      !resolved ||
      resolved.replace(/^[a-z]:\//i, '').includes(':') ||
      filePreviewForPath(resolved)?.kind !== 'image'
    ) {
      return null
    }
    return resolveRuntimePath('', resolved)
  } catch {
    return null
  }
}

/** Only paths named in the original file can trigger a read. The sandbox has no file request bridge. */
export function planMobileHtmlImages(
  html: string,
  worktreeId: string,
  documentPath: string
): ImagePlan | null {
  const root = splitWorktreeIdForFilesystem(worktreeId)?.worktreePath
  if (!root || !isRuntimePathAbsolute(root) || !documentPath) {
    return null
  }
  const entry = resolveRuntimePath(root, documentPath)
  const entryRelativePath = relativePathInsideRoot(root, entry)
  const folder = entry.slice(0, entry.lastIndexOf('/') + 1)
  const base = filesystemPathToFileUri(entry)
  const refs: ImagePlan['refs'] = []
  const targets = new Map<string, ImageTarget>()
  const external: string[] = []
  const sources = findHtmlImageRefs(html, {
    isImageSrc: isImagePath,
    isScriptImageSrc: isScriptImagePath
  })
  for (const ref of sources) {
    const path = imageAbsolutePath(ref.src, base)
    if (!path) {
      continue
    }
    const key = normalizeRuntimePathForComparison(path)
    refs.push({ ...ref, key })
    if (targets.has(key) || targets.size >= NATIVE_CHAT_VISUAL_IMAGES_MAX_COUNT) {
      continue
    }
    const relativePath = relativePathInsideRoot(root, path)
    const needsConsent = entryRelativePath ? !relativePath : !isPathInsideOrEqual(folder, path)
    targets.set(key, { path, relativePath, external: needsConsent })
    if (needsConsent) {
      external.push(path)
    }
  }
  return refs.length ? { worktreeId, entryRelativePath, refs, targets, external } : null
}

type ImageResult = { uri: string } | { error: keyof NativeChatVisualImageLabels }

async function readImage(
  client: MobileFilePreviewRpcSender,
  plan: ImagePlan,
  target: ImageTarget,
  signal: AbortSignal
): Promise<ImageResult> {
  const { worktreeId, entryRelativePath } = plan
  const worktree = `id:${worktreeId}`
  const options = { signal, timeoutMs: 30_000, failWhenDisconnected: true }
  let media: MobileMediaDownloadTarget
  let reply
  if (target.relativePath) {
    const relativePath = target.relativePath
    media = { worktreeId, relativePath }
    reply = await documentImageRead.request(
      client,
      {
        worktree,
        relativePath,
        entryRelativePath: entryRelativePath ?? relativePath,
        implicitRootRelativePath: null,
        authorizedRootRelativePaths: ['']
      },
      options
    )
  } else {
    // An absolute document's grant is for that file alone. Resolve every image independently.
    const resolution = terminalArtifactPathResolve.interpret(
      await terminalArtifactPathResolve.request(
        client,
        { worktree, pathText: target.path },
        options
      )
    )
    if (
      !resolution.accepted ||
      !resolution.value.exists ||
      resolution.value.isDirectory !== false
    ) {
      return { error: 'not_found' }
    }
    const file = resolution.value.openTarget
    if (
      file?.kind !== 'absolute-file' ||
      !file.grantId ||
      !file.absolutePath ||
      normalizeRuntimePathForComparison(file.absolutePath) !==
        normalizeRuntimePathForComparison(target.path)
    ) {
      return { error: 'unavailable' }
    }
    const { grantId, absolutePath } = file
    media = {
      source: 'terminalArtifact',
      artifact: { source: 'terminalArtifact', worktreeId, grantId, absolutePath }
    }
    reply = await terminalArtifactImageRead.request(
      client,
      { worktree, grantId, absolutePath },
      options
    )
  }
  let content: string
  if (!reply.ok && isFileTooLargePreviewRefusal(reply.error)) {
    const bytes = new MobileImageBase64Accumulator()
    content = await downloadMobileFileMedia(
      client,
      media,
      { append: (chunk) => bytes.append(chunk), finish: () => bytes.finish(), dispose() {} },
      signal,
      () => {},
      { maxBytes: NATIVE_CHAT_VISUAL_IMAGE_MAX_BYTES }
    )
  } else {
    const image = target.relativePath
      ? documentImageRead.interpret(reply)
      : terminalArtifactImageRead.interpret(reply)
    if (!image.accepted || !image.value.isBinary || !image.value.content) {
      return { error: 'unavailable' }
    }
    content = image.value.content.replace(/\s/g, '')
  }
  // Never interpolate an unchecked host MIME or payload into HTML, CSS or a script literal.
  if (content.length > Math.ceil(NATIVE_CHAT_VISUAL_IMAGE_MAX_BYTES / 3) * 4) {
    return { error: 'too_large' }
  }
  const prefix = decodeBase64Prefix(content, 4096)
  const mime = prefix && detectBrowserImageMimeType(prefix)
  if (!mime || !/^[a-zA-Z0-9+/]+={0,2}$/.test(content)) {
    return { error: 'not_an_image' }
  }
  const uri = buildImageDataUri(mime, content)
  return uri ? { uri } : { error: 'too_large' }
}

export async function inlineMobileHtmlImages(
  client: MobileFilePreviewRpcSender,
  html: string,
  plan: ImagePlan,
  allowExternal: boolean,
  labels: NativeChatVisualImageLabels,
  signal: AbortSignal,
  onProgress: (completed: number) => void
): Promise<string> {
  const queue = plan.targets.entries()
  const results = new Map<string, ImageResult>()
  let remaining = MAX_INLINE_CHARS
  async function worker() {
    for (const [key, target] of queue) {
      signal.throwIfAborted()
      let result: ImageResult
      if (target.external && !allowExternal) {
        result = { error: 'unavailable' }
      } else if (remaining <= 0) {
        result = { error: 'too_large' }
      } else {
        try {
          result = await readImage(client, plan, target, signal)
        } catch (error) {
          result = {
            error: error instanceof MobileMediaTooLargeError ? 'too_large' : 'unavailable'
          }
        }
      }
      signal.throwIfAborted()
      if ('uri' in result) {
        remaining -= result.uri.length
        if (remaining < 0) {
          result = { error: 'too_large' }
        }
      }
      results.set(key, result)
      onProgress(results.size)
    }
  }
  await Promise.all([worker(), worker()])
  const parts: string[] = []
  let cursor = 0
  let budget = MAX_INLINE_CHARS
  for (const ref of plan.refs) {
    const image = results.get(ref.key)
    const source =
      image && 'uri' in image && image.uri.length <= budget
        ? image.uri
        : nativeChatVisualImagePlaceholder(
            ref.src,
            labels[image && 'error' in image ? image.error : 'too_large']
          )
    budget -= source.length
    parts.push(html.slice(cursor, ref.start), source)
    cursor = ref.end
  }
  parts.push(html.slice(cursor))
  return parts.join('')
}
