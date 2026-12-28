# 本地打包交付

本文记录本机 Windows 上打包桌面 x64 安装器、便携版 ZIP 和 Android arm64 测试 APK 的完整流程。命令从仓库根目录的 PowerShell 执行。本流程只在 `dist/` 生成本地产物，不会上传 GitHub。

需要已安装仓库依赖、pnpm、JDK 17 和 7-Zip。Android SDK 与 Gradle 缓存分别使用 `out/android-sdk` 和 `out/gradle`；路径说明见 [移动端文档](../mobile/README.md#local-android-sdk)。将示例 `JAVA_HOME` 改成这台机器实际的 JDK 17 安装路径。

## 完整打包

下面整段在同一个 PowerShell 会话中运行。每次用时间戳创建新的交付目录，不会覆盖之前的包。

```powershell
$ErrorActionPreference = 'Stop'
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$outputDir = "dist/Orca-$stamp"
$packageVersion = (Get-Content package.json -Raw | ConvertFrom-Json).version

$env:ORCA_BACKGROUND_LAUNCH = '1'
$env:ORCA_LOCAL_BUILD_VERSION = "$packageVersion-local.$stamp"

pnpm run build:desktop
if ($LASTEXITCODE -ne 0) { throw 'Desktop build failed' }

pnpm run ensure:electron-runtime
if ($LASTEXITCODE -ne 0) { throw 'Electron runtime setup failed' }

pnpm exec electron-builder `
  --config config/electron-builder.config.cjs `
  --win --x64 --publish never `
  --config.directories.output $outputDir
if ($LASTEXITCODE -ne 0) { throw 'Windows packaging failed' }

$env:ORCA_ANDROID_P2P_TEST = '1'
$env:JAVA_HOME = 'C:\Program Files\Microsoft\jdk-17.0.9.8-hotspot'
Push-Location mobile
try {
  $env:ANDROID_HOME = (Resolve-Path ..\out\android-sdk).Path
  $env:ANDROID_SDK_ROOT = $env:ANDROID_HOME
  $env:GRADLE_USER_HOME = (Resolve-Path ..\out\gradle).Path

  pnpm exec expo prebuild --clean --platform android --no-install
  if ($LASTEXITCODE -ne 0) { throw 'Android prebuild failed' }

  Push-Location android
  try {
    .\gradlew.bat :app:assembleRelease --max-workers=4 '-PreactNativeArchitectures=arm64-v8a'
    if ($LASTEXITCODE -ne 0) { throw 'Android APK build failed' }
  } finally {
    Pop-Location
  }
} finally {
  Pop-Location
  Remove-Item Env:ORCA_ANDROID_P2P_TEST -ErrorAction SilentlyContinue
}

$apkMetadata = Get-Content mobile/android/app/build/outputs/apk/release/output-metadata.json -Raw |
  ConvertFrom-Json
if ($apkMetadata.applicationId -ne 'dev.orca.p2p') {
  throw "Expected the P2P test APK, got $($apkMetadata.applicationId)"
}
Copy-Item mobile/android/app/build/outputs/apk/release/app-release.apk `
  (Join-Path $outputDir 'Orca-P2P-android-arm64-v8a.apk')

Push-Location $outputDir
try {
  & "$env:ProgramFiles\7-Zip\7z.exe" a -tzip -mx=3 win-unpacked.zip win-unpacked
  if ($LASTEXITCODE -ne 0) { throw 'Portable ZIP creation failed' }

  & "$env:ProgramFiles\7-Zip\7z.exe" t win-unpacked.zip
  if ($LASTEXITCODE -ne 0) { throw 'Portable ZIP verification failed' }
} finally {
  Pop-Location
}

Get-ChildItem $outputDir -File |
  Select-Object Name, Length
Get-FileHash `
  (Join-Path $outputDir 'orca-windows-setup.exe'), `
  (Join-Path $outputDir 'win-unpacked.zip'), `
  (Join-Path $outputDir 'Orca-P2P-android-arm64-v8a.apk') `
  -Algorithm SHA256
```

交付目录中应有 `orca-windows-setup.exe`、对应的 `.blockmap`、`latest.yml`、`win-unpacked/`、`win-unpacked.zip` 和 `Orca-P2P-android-arm64-v8a.apk`。`latest.yml` 是本地包的更新清单；`--publish never` 明确禁止 Electron Builder 上传 GitHub。

## Android 包类型

上述命令设置 `ORCA_ANDROID_P2P_TEST=1`，APK 的应用 ID 是 `dev.orca.p2p`，不包含正式版 Firebase 推送配置，并使用本地 Expo debug 签名。它适合并装测试，不是 Google Play 发布包。切换包类型时必须重新运行 `expo prebuild --clean`，否则 `mobile/android/` 可能保留上一次生成的应用 ID。

正式发布使用应用 ID `dev.orca.app`、上传密钥和仓库的 Android 发布工作流；不要设置 `ORCA_ANDROID_P2P_TEST`。签名配置见 [Android Release Signing](../mobile/README.md#android-release-signing)，正式构建见 [mobile-android-release.yml](../.github/workflows/mobile-android-release.yml)。

构建产物在 Git 忽略的 `dist/` 与 `out/` 中，不要将它们加入源码提交。
