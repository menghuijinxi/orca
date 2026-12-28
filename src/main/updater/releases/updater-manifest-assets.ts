import { RELEASES_URL } from '../../../shared/updater/release-repository'

type ManifestAsset = { url?: unknown; path?: unknown }
type ReleaseManifest = {
  files?: ManifestAsset[]
  path?: unknown
  packages?: Record<string, ManifestAsset> | null
}

function isReleaseAsset(value: unknown): value is string {
  if (typeof value !== 'string' || !value.trim() || value !== value.trim()) {
    return false
  }
  if (!/[/\\:?#]/.test(value)) {
    return value !== '.' && value !== '..'
  }
  // Frozen Windows bridge manifests use absolute links to a previous release.
  try {
    const url = new URL(value)
    return url.href.startsWith(`${RELEASES_URL}/download/`) && !url.search && !url.hash
  } catch {
    return false
  }
}

/** Reject the whole manifest if any installer or secondary package points outside this repo. */
export function getReleaseManifestAssets(manifest: ReleaseManifest | null): string[] {
  const assets: unknown[] = []
  if (Array.isArray(manifest?.files)) {
    for (const file of manifest.files) {
      assets.push(file?.url ?? file?.path)
    }
  }
  if (manifest?.path != null) {
    assets.push(manifest.path)
  }
  for (const pkg of Object.values(manifest?.packages ?? {})) {
    assets.push(pkg?.path)
  }
  return assets.every(isReleaseAsset) ? [...new Set(assets)] : []
}
