// Bare expo-notifications defaults to sandbox entitlements while non-dev push-token.ts reports production, silently losing TestFlight/App Store pushes.
// Derive APNs mode from release workflow env; Expo still supplies app.json, including Fastlane version/buildNumber rewrites, for everything else.
const APS_ENVIRONMENT =
  process.env.ORCA_IOS_APS_ENVIRONMENT === 'production' ? 'production' : 'development'
const IS_ANDROID_P2P_TEST = process.env.ORCA_ANDROID_P2P_TEST === '1'

module.exports = ({ config }) => ({
  ...config,
  name: IS_ANDROID_P2P_TEST ? 'Orca P2P' : config.name,
  scheme: IS_ANDROID_P2P_TEST ? 'orca-p2p' : config.scheme,
  // `expo run` installs a dev-client build cached for the current native fingerprint instead of
  // rebuilding; scripts/native-client.mjs populates the cache.
  buildCacheProvider: { plugin: './scripts/native-build-cache.cjs' },
  android: {
    ...config.android,
    package: IS_ANDROID_P2P_TEST ? 'dev.orca.p2p' : config.android?.package,
    googleServicesFile: IS_ANDROID_P2P_TEST ? undefined : config.android?.googleServicesFile
  },
  ios: {
    ...config.ios,
    entitlements: { ...config.ios?.entitlements, 'aps-environment': APS_ENVIRONMENT }
  },
  plugins: (config.plugins ?? []).map((plugin) =>
    plugin === 'expo-notifications'
      ? [
          'expo-notifications',
          {
            enableBackgroundRemoteNotifications: true,
            mode: APS_ENVIRONMENT,
            icon: './assets/notification-icon.png'
          }
        ]
      : plugin
  )
})
