import { ScanQrCode, Settings } from 'lucide-react-native'
import { Text, useWindowDimensions, View } from 'react-native'
import { useRouter } from 'expo-router'
import { OrcaLogo } from '../../components/icons/OrcaLogo'
import { NAV_BAR_HEIGHT } from '../../components/nav-bar/NavBar'
import { NavBarButton } from '../../components/nav-bar/NavBarButton'
import { MobileHomeTabHeader, useMobileHomeTabTitle } from '../../home/tabs/MobileHomeTabHeader'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { spacing } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import { usePhoneAccountState } from '../phone-account'
import { AccountButton } from './AccountButton'
import { AccountPageFrame } from './AccountPageFrame'
import { accountTextStylesSheet } from './account-text-styles'

/** Home for a phone with no computer and no account. */
export function AccountStartScreen() {
  const t = useMobileTranslation()
  const router = useRouter()
  const colors = useMobileColors()
  const text = useThemedStyles(accountTextStylesSheet)
  const styles = useThemedStyles(stylesSheet)
  const tabTitle = useMobileHomeTabTitle()
  const largeText = useWindowDimensions().fontScale > 1.3
  if (usePhoneAccountState() === 'unknown') {
    return <View style={styles.waiting} />
  }
  return (
    <AccountPageFrame
      centred
      header={
        <MobileHomeTabHeader
          tabTitle={tabTitle}
          trailing={
            <NavBarButton
              icon={Settings}
              accessibilityLabel={t('common.settings', 'Settings')}
              onPress={() => router.push('/settings')}
            />
          }
        />
      }
      foot={
        <>
          <AccountButton
            tone="primary"
            label={t('settings.selfHostedRelay.title', '自建账号 · P2P 直连')}
            onPress={() => router.push('/self-hosted-relay')}
          />
          <Text style={styles.or}>{t('account.start.or', 'or')}</Text>
          <AccountButton
            icon={<ScanQrCode size={18} color={colors.textMuted} strokeWidth={2.2} />}
            label={t('account.start.scanOrCode', '扫码或输入配对码')}
            onPress={() => router.push({ pathname: '/pair-scan', params: { entry: 'code' } })}
          />
        </>
      }
    >
      <OrcaLogo size={46} />
      <Text style={[text.largeTitle, text.centred, styles.title]} accessibilityRole="header">
        {t('account.start.title', 'Your agents,\non your phone')}
      </Text>
      <Text style={[text.message, text.centred, styles.message]}>
        {t(
          'account.start.directMessage',
          '扫码或输入电脑生成的配对码即可远程连接，无需登录。登录自建账号后，同账号在线电脑会自动显示。'
        )}
      </Text>
      {/* Large text needs the room more than a centred logo. */}
      {largeText ? null : <View style={styles.headerBalance} />}
    </AccountPageFrame>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  waiting: { flex: 1, backgroundColor: colors.groupedPage },
  title: { marginTop: spacing.xl },
  // As tall as the header, so the logo sits in the middle of the screen.
  headerBalance: { height: NAV_BAR_HEIGHT + spacing.xs + spacing.xsm },
  message: { maxWidth: 260 },
  or: {
    fontSize: 13,
    lineHeight: 18,
    marginVertical: 6,
    color: colors.textMuted,
    textAlign: 'center'
  }
}))
