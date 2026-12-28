// Keep this dependency-free: electron-builder and release scripts load it directly in Node.
export const RELEASE_OWNER = 'menghuijinxi'
export const RELEASE_REPO_NAME = 'orca'
export const MAIN_RELEASE_REPO = `${RELEASE_OWNER}/${RELEASE_REPO_NAME}`
export const REPOSITORY_URL = `https://github.com/${MAIN_RELEASE_REPO}`
export const RELEASES_URL = `${REPOSITORY_URL}/releases`
export const RELEASES_API_URL = `https://api.github.com/repos/${MAIN_RELEASE_REPO}/releases`
export const LATEST_DOWNLOAD_URL = `${RELEASES_URL}/latest/download`

export function getReleaseDownloadUrl(tag: string): string {
  return `${RELEASES_URL}/download/${encodeURIComponent(tag)}`
}
