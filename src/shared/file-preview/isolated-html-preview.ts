import { NATIVE_CHAT_VISUAL_STORAGE_SCRIPT } from '../native-chat/visuals/native-chat-visual-storage'

const PREVIEW_POLICY = [
  "default-src 'none'",
  "script-src 'unsafe-inline' data: blob:",
  "style-src 'unsafe-inline' data: blob:",
  'font-src data: blob:',
  'img-src data: blob:',
  "base-uri 'none'",
  "form-action 'none'"
].join('; ')

// Only for opaque, allow-scripts-only frames. Install the policy before parsing any file content.
export function isolatedHtmlPreview(html: string): string {
  const content = html.replace(/^\s*<!doctype\s+html\s*>/i, '')
  return `<!doctype html><base href="about:srcdoc"><meta http-equiv="Content-Security-Policy" content="${PREVIEW_POLICY}">
<meta name="referrer" content="no-referrer">
<script>
${NATIVE_CHAT_VISUAL_STORAGE_SCRIPT}
for (const key of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'mozRTCPeerConnection']) {
  try { Object.defineProperty(window, key, { value: undefined, configurable: false, writable: false }) } catch {}
}
window.navigation?.addEventListener('navigate', event => {
  if (!event.hashChange && event.cancelable) event.preventDefault()
})
</script>${content}`
}
