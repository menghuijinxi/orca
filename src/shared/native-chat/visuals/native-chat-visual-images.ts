// Local images a visual names by path: where the page names them, and the page with them filled in.
import { htmlSourceTags } from '../../file-preview/html-source-tags'

/** Apart from the 512 KiB page: per image, per page, and distinct images per page. */
export const NATIVE_CHAT_VISUAL_IMAGE_MAX_BYTES = 8 * 1024 * 1024
export const NATIVE_CHAT_VISUAL_IMAGES_MAX_BYTES = 16 * 1024 * 1024
export const NATIVE_CHAT_VISUAL_IMAGES_MAX_COUNT = 32
// Uses filled in per page; later ones keep their path, so a page repeating one name can't multiply its size.
const MAX_REFS = 256
const SRC_MAX_LENGTH = 1024

const IMAGE_PATH = /\.(?:png|jpe?g|gif|webp|avif|bmp|svg)$/i
// Segments never start with `.` or space (blocking `..` and hidden dirs); no `?` or leading `#` so `#icon.svg` stays a fragment while `C#/plot.png` works.
const RELATIVE_PATH = /^(?:\.\/)?[^\s./\\:#?][^/\\:?]*(?:\/[^\s./\\:?][^/\\:?]*)*$/
// Attributes whose value is a URL the page draws; others (alt, title, data) may mention a file without showing it.
const IMAGE_ATTRIBUTES = new Set(['src', 'href', 'xlink:href', 'poster', 'background', 'data-src'])
const NON_IMAGE_HREF_TAGS = new Set(['a', 'link', 'area'])
const TAG_NAME = /^<([A-Za-z][A-Za-z0-9:-]*)/
const ATTRIBUTE = /\s([^\s"'<>/=]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g
const CSS_URL = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^"'()\s]*))\s*\)/gi
// Whole comment and string tokens, escapes included, so a `don't` in a comment or an empty string never shifts which quotes pair up.
const SCRIPT_TOKEN = /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|(["'`])((?:\\[\s\S]|(?!\1)[^\\])*)\1/g
// Quoted values inside a string that holds markup, such as a template building `<img src="…">`.
const INNER_QUOTED = /(["'])([^"'\\\r\n<>]*)\1/g
const CSS_COMMENT = /\/\*[\s\S]*?(?:\*\/|$)/g

/** CSS with comments blanked in place, so offsets still match the page. */
function withoutCssComments(css: string): string {
  return css.replace(CSS_COMMENT, (comment) => ' '.repeat(comment.length))
}

const HAS_PARENT_SEGMENT = /(?:^|[\\/])\.\.(?:$|[\\/])/
const ABSOLUTE_LOCAL_IMAGE = /^(?:file:\/\/|[A-Za-z]:[\\/]|\/(?!\/))/i

/** A local image path a page may name: absolute, `file:`, Windows drive, or relative inside the chat's folder. */
export function isLocalNativeChatVisualImagePath(path: string): boolean {
  const validShape = Boolean(path) && !path.includes('?') && !HAS_PARENT_SEGMENT.test(path)
  if (!validShape || !IMAGE_PATH.test(path)) {
    return false
  }
  return ABSOLUTE_LOCAL_IMAGE.test(path) || RELATIVE_PATH.test(path)
}

/** Strip trailing `?query` and/or `#fragment`, preserving literal `#` path segments like `C#/plot.png?v=1`. */
export function stripNativeChatVisualImageQuery(src: string): string {
  const q = src.indexOf('?')
  const base = q === -1 ? src : src.slice(0, q)
  if (base !== src && isLocalNativeChatVisualImagePath(base)) {
    return base
  }
  for (let cut = base.lastIndexOf('#'); cut > 0; cut = base.lastIndexOf('#', cut - 1)) {
    const candidate = base.slice(0, cut)
    if (isLocalNativeChatVisualImagePath(candidate)) {
      return candidate
    }
  }
  return base
}

export function isNativeChatVisualImageSrc(src: string): boolean {
  if (!src || src.length > SRC_MAX_LENGTH) {
    return false
  }
  return (
    isLocalNativeChatVisualImagePath(src) ||
    isLocalNativeChatVisualImagePath(stripNativeChatVisualImageQuery(src))
  )
}

/** `start`/`end` bound the path itself, inside any quotes or `url()`. */
export type NativeChatVisualImageRef = { start: number; end: number; src: string }

type ImageSourceCheck = (src: string) => boolean

function collect(
  refs: NativeChatVisualImageRef[],
  text: string,
  offset: number,
  pattern: RegExp,
  accept: (match: RegExpMatchArray) => string | undefined,
  isImageSrc: ImageSourceCheck
): void {
  for (const match of text.matchAll(pattern)) {
    if (refs.length >= MAX_REFS) {
      return
    }
    const src = accept(match)
    if (src !== undefined && isImageSrc(src)) {
      const start = offset + match.index + match[0].lastIndexOf(src)
      refs.push({ start, end: start + src.length, src })
    }
  }
}

const cssUrl = (match: RegExpMatchArray): string | undefined => match[1] ?? match[2] ?? match[3]

/** Collect local image URLs from an HTML `srcset` attribute, preserving each candidate's exact span. */
function collectSrcset(
  refs: NativeChatVisualImageRef[],
  value: string,
  offset: number,
  isImageSrc: ImageSourceCheck
): void {
  const token = /[^\s,]\S*/g
  for (let match = token.exec(value); match && refs.length < MAX_REFS; match = token.exec(value)) {
    const raw = match[0]
    const candidate = raw.replace(/,+$/, '')
    if (isImageSrc(candidate)) {
      const start = offset + match.index
      refs.push({ start, end: start + candidate.length, src: candidate })
    }
    if (candidate.length === raw.length) {
      const comma = value.indexOf(',', token.lastIndex)
      token.lastIndex = comma === -1 ? value.length : comma + 1
    }
  }
}

function collectAttributes(
  refs: NativeChatVisualImageRef[],
  tag: string,
  offset: number,
  isImageSrc: ImageSourceCheck
): void {
  const tagName = TAG_NAME.exec(tag)?.[1].toLowerCase()
  for (const match of tag.matchAll(ATTRIBUTE)) {
    if (refs.length >= MAX_REFS) {
      return
    }
    const name = match[1].toLowerCase()
    const value = match[2] ?? match[3] ?? match[4]
    const valueStart = offset + match.index + match[0].lastIndexOf(value)
    if (name === 'style') {
      collect(refs, withoutCssComments(value), valueStart, CSS_URL, cssUrl, isImageSrc)
    } else if (name === 'srcset') {
      collectSrcset(refs, value, valueStart, isImageSrc)
    } else if (
      IMAGE_ATTRIBUTES.has(name) &&
      !((name === 'href' || name === 'xlink:href') && tagName && NON_IMAGE_HREF_TAGS.has(tagName))
    ) {
      const trimmed = value.trim()
      if (isImageSrc(trimmed)) {
        const leading = value.length - value.trimStart().length
        const start = valueStart + leading
        refs.push({ start, end: start + trimmed.length, src: trimmed })
      }
    }
  }
}

// Chat visuals allow only file: URLs in scripts; other strings may be captions or URL parts.
const isChatScriptImage = (src: string): boolean =>
  /^file:\/\//i.test(src) && isNativeChatVisualImageSrc(src)

function collectScript(
  refs: NativeChatVisualImageRef[],
  script: string,
  offset: number,
  documentImageSrc?: ImageSourceCheck
): void {
  const isImageSrc = documentImageSrc ?? isChatScriptImage
  for (const match of script.matchAll(SCRIPT_TOKEN)) {
    if (refs.length >= MAX_REFS) {
      return
    }
    const value = match[2]
    if (value === undefined) {
      continue
    }
    const valueStart = offset + match.index + 1
    if (documentImageSrc && /^url\(/i.test(value)) {
      collect(refs, value, valueStart, CSS_URL, cssUrl, isImageSrc)
    } else if (isImageSrc(value)) {
      refs.push({ start: valueStart, end: valueStart + value.length, src: value })
    } else {
      collect(refs, value, valueStart, INNER_QUOTED, (inner) => inner[2], isImageSrc)
    }
  }
}

/** Whether a `<script>` tag runs as code; data blocks (JSON and such) only hold text. */
function isJavaScript(tag: string): boolean {
  const type = /\stype\s*=\s*["']?([^"'\s>]*)/i.exec(tag)?.[1].toLowerCase()
  return !type || type === 'module' || /^(?:text|application)\/(?:java|ecma)script$/.test(type)
}

/**
 * Image paths in image attributes and CSS `url()`, and absolute ones in script strings, in document
 * order. One pass: comments and text between tags are skipped, never scanned.
 */
export function findNativeChatVisualImageRefs(html: string): NativeChatVisualImageRef[] {
  return findHtmlImageRefs(html)
}

/** A document reader supplies its own path rules; chat visuals keep their stricter script policy. */
export function findHtmlImageRefs(
  html: string,
  documentImages?: { isImageSrc: ImageSourceCheck; isScriptImageSrc: ImageSourceCheck }
): NativeChatVisualImageRef[] {
  const isImageSrc = documentImages?.isImageSrc ?? isNativeChatVisualImageSrc
  const refs: NativeChatVisualImageRef[] = []
  for (const { tag, at, element, bodyStart, bodyEnd } of htmlSourceTags(html)) {
    collectAttributes(refs, tag, at, isImageSrc)
    if (element === 'style') {
      const css = withoutCssComments(html.slice(bodyStart, bodyEnd))
      collect(refs, css, bodyStart, CSS_URL, cssUrl, isImageSrc)
    } else if (
      element === 'script' &&
      (isJavaScript(tag) || (documentImages && /\stype\s*=\s*["']?application\/json\b/i.test(tag)))
    ) {
      collectScript(
        refs,
        html.slice(bodyStart, bodyEnd),
        bodyStart,
        documentImages?.isScriptImageSrc
      )
    }
    if (refs.length >= MAX_REFS) {
      break
    }
  }
  return refs.slice(0, MAX_REFS)
}

export type NativeChatVisualImageFailure =
  | 'not_found'
  | 'not_an_image'
  | 'too_large'
  | 'unavailable'

export type NativeChatVisualImageRead =
  | { ok: true; revision: string; uri: string; bytes: number }
  | { ok: false; reason: NativeChatVisualImageFailure }

/** What a placeholder says for each failure, in the reader's language. */
export type NativeChatVisualImageLabels = Readonly<Record<NativeChatVisualImageFailure, string>>

function escapeXml(text: string): string {
  return text.replace(
    /[<>&"']/g,
    (char) =>
      ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[char] ?? char
  )
}

function displayName(src: string): string {
  const bare = IMAGE_PATH.test(src) ? src : stripNativeChatVisualImageQuery(src) || src
  // By code point, so an emoji is never split.
  const name = Array.from(bare.split(/[\\/]/).pop() ?? bare)
  return name.length > 40
    ? `${name.slice(0, 18).join('')}…${name.slice(-18).join('')}`
    : name.join('')
}

/** A visible stand-in that names the file and why it isn't shown; safe inside any quote or `url()`. */
export function nativeChatVisualImagePlaceholder(src: string, message: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="120" viewBox="0 0 320 120" font-family="system-ui,-apple-system,sans-serif" font-size="13"><rect x="0.5" y="0.5" width="319" height="119" rx="8" fill="#8881" stroke="#8888" stroke-dasharray="4 3"/><g fill="none" stroke="#888" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" transform="translate(148 24)"><rect x="2" y="2" width="20" height="20" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m22 15-5-5L6 21M2 2l20 20"/></g><text x="160" y="74" text-anchor="middle" fill="#888" font-weight="600">${escapeXml(message)}</text><text x="160" y="94" text-anchor="middle" fill="#888">${escapeXml(displayName(src))}</text></svg>`
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg).replace(/['()]/g, (char) => `%${char.charCodeAt(0).toString(16)}`)}`
}

/** The page with each named image replaced by its data URI, or a placeholder for any read that failed or wasn't made. */
export function composeNativeChatVisualImages(
  html: string,
  refs: readonly NativeChatVisualImageRef[],
  reads: ReadonlyMap<string, NativeChatVisualImageRead>,
  labels: NativeChatVisualImageLabels
): string {
  const sources = new Map<string, string>()
  const parts: string[] = []
  let cursor = 0
  for (const ref of refs) {
    let source = sources.get(ref.src)
    if (source === undefined) {
      // Past the per-page count nothing was read.
      const read = reads.get(ref.src) ?? { ok: false, reason: 'unavailable' }
      source = read.ok ? read.uri : nativeChatVisualImagePlaceholder(ref.src, labels[read.reason])
      sources.set(ref.src, source)
    }
    parts.push(html.slice(cursor, ref.start), source)
    cursor = ref.end
  }
  parts.push(html.slice(cursor))
  return parts.join('')
}

function decodeHtmlEntities(value: string): string {
  return value.replace(
    /&(?:amp|quot|apos|lt|gt|#(\d+)|#x([0-9a-fA-F]+));/g,
    (entity, dec?: string, hex?: string) => {
      if (dec !== undefined || hex !== undefined) {
        const codePoint = Number.parseInt(dec ?? hex ?? '', dec !== undefined ? 10 : 16)
        if (Number.isInteger(codePoint) && codePoint > 0 && codePoint <= 0x10ffff) {
          try {
            return String.fromCodePoint(codePoint)
          } catch {
            return entity
          }
        }
        return entity
      }
      return (
        { '&amp;': '&', '&quot;': '"', '&apos;': "'", '&lt;': '<', '&gt;': '>' }[entity] ?? entity
      )
    }
  )
}

/** Literal http(s) anchor hrefs in the raw pre-inlining HTML; isolated visuals may open only these. */
export function extractNativeChatVisualStaticLinks(html: string): ReadonlySet<string> {
  const links = new Set<string>()
  for (const { tag } of htmlSourceTags(html)) {
    const tagName = TAG_NAME.exec(tag)?.[1].toLowerCase()
    if (tagName === 'a') {
      for (const match of tag.matchAll(ATTRIBUTE)) {
        if (match[1].toLowerCase() !== 'href') {
          continue
        }
        const raw = decodeHtmlEntities((match[2] ?? match[3] ?? match[4] ?? '').trim())
        try {
          const parsed = new URL(raw)
          if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
            links.add(parsed.href)
          }
        } catch {
          // Relative or non-URL hrefs cannot open externally.
        }
      }
    }
  }
  return links
}
