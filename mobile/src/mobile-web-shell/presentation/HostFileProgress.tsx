import { useSyncExternalStore } from 'react'
import { ActivityIndicator, Text, View } from 'react-native'
import {
  downloadPercent,
  type FileDownloadProgress
} from '../../../../src/shared/file-content/file-download-progress'
import { formatBytes } from '../../../../src/shared/text/format-bytes'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { radii, spacing, type } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'

export function HostFileProgress({
  downloads,
  bottom
}: {
  downloads: FileDownloadProgress
  bottom: number
}) {
  const [download] = useSyncExternalStore(downloads.subscribe, downloads.getSnapshot)
  const styles = useThemedStyles(stylesSheet)
  const t = useMobileTranslation()
  if (!download) {
    return null
  }
  const percent = downloadPercent(download)
  const { name, receivedBytes, totalBytes } = download
  return (
    <View pointerEvents="none" style={[styles.notice, { bottom: bottom + spacing.md }]}>
      <View style={styles.row}>
        <Text style={styles.name} numberOfLines={1} ellipsizeMode="middle">
          {name}
        </Text>
        {percent === null ? <ActivityIndicator /> : <Text style={styles.meta}>{percent}%</Text>}
      </View>
      {percent !== null && (
        <View
          style={styles.track}
          accessibilityRole="progressbar"
          accessibilityLabel={name}
          accessibilityValue={{ min: 0, max: 100, now: percent }}
        >
          <View style={[styles.fill, { width: `${percent}%` }]} />
        </View>
      )}
      <Text style={styles.meta}>
        {percent !== null && totalBytes !== undefined
          ? t('files.fileMediaPreview.downloading', 'Downloading {{bytes}} of {{total}}', {
              bytes: formatBytes(receivedBytes),
              total: formatBytes(totalBytes)
            })
          : t('newWorkspace.loadingDrawer.downloading', 'Downloading')}
      </Text>
    </View>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  notice: {
    position: 'absolute',
    alignSelf: 'center',
    width: '92%',
    maxWidth: 360,
    padding: spacing.md,
    gap: spacing.sm,
    backgroundColor: colors.bgPanel,
    borderWidth: 1,
    borderColor: colors.floatingCardBorder,
    borderRadius: radii.surface
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  name: { ...type.sectionHeader, flex: 1, color: colors.textPrimary },
  meta: { ...type.meta, color: colors.textSecondary },
  track: { height: spacing.xs, borderRadius: radii.pill, backgroundColor: colors.borderSubtle },
  fill: { height: '100%', borderRadius: radii.pill, backgroundColor: colors.accentBlue }
}))
