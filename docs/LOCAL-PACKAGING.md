# 本地打包交付

收到“重新打包”时，从仓库根目录（本机 `F:\orca`）打开新的 PowerShell，**先跑环境预检**，通过后按顺序执行后面三段。只需单端时，把另一端的开关设为 `$false`。默认交付 Windows x64 安装器、便携 ZIP 和 Android arm64 P2P 测试 APK，不上传 GitHub。

**四段共用同一个 PowerShell 进程。** 自动化工具每次调用可能都是新进程，建议一次执行四段；分开执行时需重设环境并沿用同一个 `$stamp`。不要把变量写入系统环境。预检通过就直接打包，不必再搜索历史会话、全盘找 SDK 或重装依赖。

## 本机速查

以下是 2026-12-28 多轮打包记录与本机核对结果。版本随仓库升级，以根目录 `package.json`、已安装依赖和 Gradle Wrapper 为准。

| 项目     | 已验证的位置或参数                                                                                                                                                                                             |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 命令环境 | Windows PowerShell 5.1，Node `24.15.0`，Corepack `0.34.6`，pnpm `12.18.0`。先把 `C:\Program Files\nodejs\node_modules\corepack\shims` 放到 `PATH` 前面，使用 `pnpm.cmd`。                                      |
| 桌面端   | `ORCA_BACKGROUND_LAUNCH=1`；`ORCA_LOCAL_BUILD_VERSION=<根版本>-local.<yyyyMMdd-HHmmss>`。例如 `1.4.214-local.20261228-174208` 对应 `dist/Orca-20261228-174208/`，不要复用示例时间戳。                          |
| Electron | `45.8.2`，electron-builder `26.15.3`。优先用 `%LOCALAPPDATA%\electron\Cache\*\electron-v45.8.2-win32-x64.zip`，校验 SHA-256 后传 **ZIP 所在目录**。NSIS 等工具缓存在 `%LOCALAPPDATA%\electron-builder\Cache`。 |
| 7-Zip    | `C:\Program Files\7-Zip\7z.exe`；在交付目录压缩整个 `win-unpacked`，用 `a -tzip -mx=3`，保留顶层目录。                                                                                                         |
| Java     | `JAVA_HOME=C:\Program Files\Microsoft\jdk-17.0.9.8-hotspot`。本机默认 `java` 可能先命中 Oracle，显式指定 JDK 17。                                                                                              |
| Android  | `ANDROID_HOME` 和 `ANDROID_SDK_ROOT` 均为仓库下 `out\android-sdk` 的绝对路径；`GRADLE_USER_HOME` 为 `out\gradle` 的绝对路径。无需寻找 Android Studio。                                                         |
| 已有组件 | SDK 平台 `android-36`、`android-37.0`，Build Tools `36.0.0`、`37.0.0`，NDK `27.1.12297006`，CMake `3.22.1`，Gradle `9.4.1`。`out/` 不随 Git 分发，新工作树需确认这两个目录实际存在。                           |
| APK 环境 | 仅在移动端步骤设置 `ORCA_ANDROID_P2P_TEST=1`、`NODE_ENV=production`、`CI=1`、`EXPO_NO_TELEMETRY=1`。测试应用 ID `dev.orca.p2p`，仅 `arm64-v8a`。                                                               |

## 环境预检

这段只检查依赖和缓存，不编译、不创建交付目录。若当前工作目录是 `mobile/` 或 `mobile/android/`，请先回到仓库根；对应 SDK 相对路径分别为 `../out/android-sdk` 和 `../../out/android-sdk`。

```powershell
$ErrorActionPreference = 'Stop'
$windows = $true
$android = $true
$env:ORCA_BACKGROUND_LAUNCH = '1'
$pkg = Get-Content -Raw -Encoding utf8 package.json | ConvertFrom-Json
$shims = Join-Path (Split-Path (Get-Command node.exe).Source) 'node_modules\corepack\shims'
if (Test-Path "$shims\pnpm.cmd") { $env:Path = "$shims;$env:Path" }
$pnpmVersion = pnpm.cmd --version
if ($LASTEXITCODE -ne 0 -or ($pkg.packageManager -split '\+')[0] -ne "pnpm@$pnpmVersion") {
  throw "Check pnpm PATH and packageManager: $pnpmVersion"
}
Write-Output "Node $(node -v), pnpm $pnpmVersion via $((Get-Command pnpm.cmd).Source)"

if ($windows) {
  $seven = "$env:ProgramFiles\7-Zip\7z.exe"
  Get-Item $seven, 'node_modules\.bin\electron-builder.cmd', 'node_modules\electron\dist\electron.exe' |
    Select-Object -ExpandProperty FullName
  $electron = node -p "require('electron/package.json').version"
  if ($electron -ne $pkg.devDependencies.electron) { throw 'Check installed Electron version' }
  $zipName = "electron-v$electron-win32-x64.zip"
  $zip = Get-ChildItem -LiteralPath "$env:LOCALAPPDATA\electron\Cache" -Recurse -File `
    -Filter $zipName -ErrorAction SilentlyContinue | Select-Object -First 1
  $electronArgs = @()
  if ($zip) {
    $sha = node -p "require('electron/checksums.json')['$zipName']"
    if ($LASTEXITCODE -ne 0 -or (Get-FileHash -LiteralPath $zip.FullName -Algorithm SHA256).Hash -ne $sha) {
      throw "Electron checksum mismatch: $($zip.FullName)"
    }
    $electronArgs = @('--config.electronDist', $zip.DirectoryName)
    Write-Output "Verified: $($zip.FullName)"
  } else {
    Write-Warning "No cached $zipName; electron-builder will need network access."
  }
}
if ($android) {
  $env:JAVA_HOME = 'C:\Program Files\Microsoft\jdk-17.0.9.8-hotspot'
  $env:ANDROID_HOME = (Resolve-Path .\out\android-sdk).Path
  $env:ANDROID_SDK_ROOT = $env:ANDROID_HOME
  $env:GRADLE_USER_HOME = (Resolve-Path .\out\gradle).Path
  $signer = "$env:ANDROID_HOME\build-tools\36.0.0\apksigner.bat"
  Get-Item "$env:JAVA_HOME\bin\javac.exe", $signer, 'mobile\node_modules\.bin\expo.cmd' |
    Select-Object -ExpandProperty FullName
  Write-Output "SDK: $env:ANDROID_HOME; Gradle: $env:GRADLE_USER_HOME"
}
```

## 创建交付目录并构建 Windows

即使只打 APK，也要执行本段开头创建目录。桌面构建会生成内嵌的移动 Web 资源；不要用调试版 `electron-vite build --mode e2e` 的旧输出直接封包。

```powershell
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$outputDir = "dist/Orca-$stamp"
if (Test-Path -LiteralPath $outputDir) { throw "Output already exists: $outputDir" }
New-Item -ItemType Directory -Path $outputDir | Select-Object -ExpandProperty FullName
if ($windows) {
  $env:ORCA_LOCAL_BUILD_VERSION = "$($pkg.version)-local.$stamp"
  pnpm.cmd run build:desktop
  if ($LASTEXITCODE -ne 0) { throw 'Desktop build failed' }
  pnpm.cmd run ensure:electron-runtime
  if ($LASTEXITCODE -ne 0) { throw 'Electron runtime setup failed' }
  pnpm.cmd exec electron-builder --config config/electron-builder.config.cjs `
    --win --x64 --publish never --config.directories.output $outputDir @electronArgs
  if ($LASTEXITCODE -ne 0) { throw 'Windows packaging failed' }
  Push-Location -LiteralPath $outputDir
  try {
    & $seven a -tzip -mx=3 win-unpacked.zip win-unpacked
    if ($LASTEXITCODE -ne 0) { throw 'Portable ZIP creation failed' }
  } finally { Pop-Location }
}
```

## 构建 Android

`expo prebuild --clean` 会删除并重新生成 `mobile/android/`。先确认它是本仓库生成目录，没有需要保留的手工改动，也没有其他任务正在该目录构建。切换包类型时必须重新生成，不能直接沿用旧的 Gradle 项目。

```powershell
if ($android) {
  if ((Get-Item mobile).LinkType -or (Get-Item mobile/android -ErrorAction SilentlyContinue).LinkType) {
    throw 'Check linked Android project before prebuild'
  }
  Push-Location mobile
  try {
    $env:ORCA_ANDROID_P2P_TEST = '1'
    $env:NODE_ENV = 'production'
    $env:CI = '1'
    $env:EXPO_NO_TELEMETRY = '1'
    pnpm.cmd exec expo prebuild --clean --platform android --no-install
    if ($LASTEXITCODE -ne 0) { throw 'Android prebuild failed' }
    Push-Location android
    try {
      .\gradlew.bat :app:assembleRelease --max-workers=4 --console=plain `
        '-Dorg.gradle.jvmargs=-Xmx5g -XX:MaxMetaspaceSize=1g' '-PreactNativeArchitectures=arm64-v8a'
      if ($LASTEXITCODE -ne 0) { throw 'Android APK build failed' }
    } finally { Pop-Location }
  } finally {
    Pop-Location
    Remove-Item Env:ORCA_ANDROID_P2P_TEST, Env:NODE_ENV, Env:CI, Env:EXPO_NO_TELEMETRY -ErrorAction SilentlyContinue
  }
  $release = 'mobile/android/app/build/outputs/apk/release'
  $meta = Get-Content -Raw "$release/output-metadata.json" | ConvertFrom-Json
  if ($meta.applicationId -ne 'dev.orca.p2p') { throw "Wrong APK: $($meta.applicationId)" }
  Copy-Item -LiteralPath "$release/app-release.apk" -Destination "$outputDir/Orca-P2P-android-arm64-v8a.apk"
}
```

## 验包交付

```powershell
Push-Location -LiteralPath $outputDir
try {
  $files = @()
  if ($windows) {
    Get-Item 'orca-windows-setup.exe.blockmap', 'latest.yml', 'win-unpacked\Orca.exe' |
      Select-Object Name, Length
    if ((Get-Content latest.yml) -notcontains "version: $env:ORCA_LOCAL_BUILD_VERSION") {
      throw 'Unexpected Windows version'
    }
    $feed = Get-Content win-unpacked/resources/app-update.yml
    if ($feed -notcontains 'owner: menghuijinxi' -or $feed -notcontains 'repo: orca') {
      throw 'Unexpected update repository'
    }
    & $seven t -t7z orca-windows-setup.exe
    if ($LASTEXITCODE -ne 0) { throw 'Installer verification failed' }
    & $seven t win-unpacked.zip
    if ($LASTEXITCODE -ne 0) { throw 'ZIP verification failed' }
    $files += 'orca-windows-setup.exe', 'win-unpacked.zip'
  }
  if ($android) {
    $apk = 'Orca-P2P-android-arm64-v8a.apk'
    & $signer verify --print-certs $apk
    if ($LASTEXITCODE -ne 0) { throw 'APK signature verification failed' }
    $files += $apk
  }
  Get-Item -LiteralPath $files | Select-Object Name, Length
  Get-FileHash -LiteralPath $files -Algorithm SHA256 | Format-List Path, Hash
} finally { Pop-Location }
```

给用户本次目录中安装器、ZIP 和 APK 的链接，保留 `win-unpacked/`、`.blockmap` 和 `latest.yml`。`dist/` 和 `out/` 不加入源码提交。

用 `-t7z` 检查 NSIS 安装器的内嵌归档时，本机 7-Zip 25.01 曾提示 `There are data after the end of archive`。仅当安装器只有这一项警告、显示 `Everything is Ok`、退出码为 0 且与 ZIP 的文件数一致时，才视为归档校验通过。不要忽略 ZIP 警告、CRC 错误或非零退出码。归档通过不代表 Windows 安装器已正式签名。

## 历史问题与重试

- **`'pnpm' is not recognized`**：仅把外层命令换成 `corepack pnpm` 仍会在嵌套脚本中失败。先检查 `Get-Command pnpm.cmd`。本机 Corepack 缓存在 `%LOCALAPPDATA%\node\corepack\v1\pnpm\12.18.0`。仅在自带 `shims` 缺失时，用 `corepack enable --install-directory <已有的临时目录> pnpm`，再把该目录放到 `PATH` 首位。历史上的 `out\pnpm-shim` 和 `%TEMP%\orca-pnpm12-shim` 是临时目录，不保证存在。PowerShell 应写 `$env:Path = (Resolve-Path .\out\pnpm-shim).Path + ';' + $env:Path`，不要写成 `"$(Resolve-Path out/pnpm-shim).Path"`。
- **Electron 下载 `ETIMEDOUT`**：`ensure:electron-runtime` 成功不等于 builder 不会下载。预检已优先使用校验过的 ZIP，参数等价于 `--config.electronDist $zip.DirectoryName`。无匹配缓存才走在线下载；校验失败时不要跳过检查或借用其他版本。若仅封包失败，源码、版本和 `out/` 都未变，恢复原 `$stamp`、`$outputDir`、`ORCA_LOCAL_BUILD_VERSION`，确认目标为空后从 `electron-builder` 重试，无需重编译。不要覆盖已有交付包。
- **未安装系统 7-Zip**：在仓库根目录用 `$seven = node config/scripts/archives/seven-zip/resolve-7za-path.mjs` 获取项目自带工具路径，替换预检中的 `$seven` 赋值。不要在交付目录里运行这个相对路径命令。
- **Gradle 下载慢**：`out/gradle` 已有对应 Wrapper 和全部依赖时，在 `:app:assembleRelease` 后加 `--offline`；若明确提示缺少缓存，去掉它补齐依赖。不要清空 `out/`，里面还有 SDK。路径细节见 [移动端文档](../mobile/README.md#local-android-sdk)。
- **仅桌面端有变化**：同一轮已构建 APK 且移动端、共享代码、依赖和配置均未变时，可复用已验过的包。先核对 `output-metadata.json` 的 `applicationId`、原始 `app-release.apk` 与待复用 APK 的 SHA-256 一致，再复制到新目录并说明来源。不确定就重建。
- **旧命令仅供排查**：曾用 `ORCA_BUILD_COMMIT=(git rev-parse HEAD)` 标记提交、`CSC_IDENTITY_AUTO_DISCOVERY=false` 关闭证书自动发现、`ELECTRON_BUILDER_7Z_FILTER=BCJ2` 调整压缩，以及 `-mx=5 -mmt=4 -bsp0` 压 ZIP。常规本地包不依赖这些参数，也不依赖旧的 `.tmp/*builder.cjs`。始终保留 `--publish never`，不需要发布凭据。

## Android 包类型

上述 P2P 包不包含正式版 Firebase 推送配置，使用本地 Expo debug 签名，适合并装测试，不是 Google Play 发布包。

正式发布使用应用 ID `dev.orca.app`、上传密钥和仓库的 Android 发布工作流；不要设置 `ORCA_ANDROID_P2P_TEST`。签名配置见 [Android Release Signing](../mobile/README.md#android-release-signing)，正式构建见 [mobile-android-release.yml](../.github/workflows/mobile-android-release.yml)。
