# Orca 自托管直连信令服务端

部署、配对和测试步骤见 `TESTING.md`，协议见 `direct-transport.md`，项目级要求见仓库中的 `docs/self-hosted-relay-requirements.md`。程序沿用 `orca-relay-server.exe` 文件名，但仅处理信令，不提供数据中继。不能直连就失败。

当前实现提供独立账号 API、SQLite 存储、一次性设备配对，以及仅用于 ICE/SDP 的 WebSocket 信令通道。认证流程复用 DiffTool 的 `AuthModule`；服务端进程本身使用 C++17。

## 本地构建

需要 Visual Studio 2022 C++ 工具链、CMake、DiffTool 的静态 vcpkg 依赖环境，以及本机 DiffTool 源码。默认模块位置为 `E:/Project/CMakeProject/DiffTool/AuthModule`，可通过 `DIFFTOOL_AUTH_MODULE_DIR` 覆盖。在 Orca 仓库根目录执行：

```powershell
cmake -S cloud/apps/self-hosted-relay -B out/self-hosted-relay -G "Visual Studio 17 2022" -A x64 `
  -DCMAKE_TOOLCHAIN_FILE=E:/Project/CMakeProject/out/vcpkg/scripts/buildsystems/vcpkg.cmake `
  -DVCPKG_TARGET_TRIPLET=x64-windows-static -DORCA_RELAY_INCLUDE_IP_HTTPS=ON
cmake --build out/self-hosted-relay --config Release --parallel 3
cmake --install out/self-hosted-relay --config Release --prefix dist/self-hosted-relay
```

`ORCA_RELAY_INCLUDE_IP_HTTPS=ON` 从 DiffTool 的 `scripts/windows` 复制通用安装程序，预设本服务的 API、WSS 路由和请求体限制，不写入公网 IP、邮箱或证书。若只构建 EXE 和启动脚本可省略该选项。CMake 本身不下载 Nginx 或 simple-acme；若需离线提供工具，将安装脚本指定版本的官方 ZIP 放在 `deploy` 下。

### 打包三端测试版

在仓库根目录准备好上述服务端安装目录、Windows x64 安装包、Android arm64 APK，以及 `nginx-1.31.6.zip` 和 `simple-acme.v2.4.0.2350.win-x64.trimmed.zip` 两个原始工具包。按实际路径运行：

```powershell
$env:ORCA_ANDROID_P2P_TEST = "1"
Push-Location mobile
pnpm exec expo prebuild --clean --platform android --no-install
Push-Location android
.\gradlew.bat assembleRelease
Pop-Location
Pop-Location
Remove-Item Env:ORCA_ANDROID_P2P_TEST

.\cloud\apps\self-hosted-relay\tools\package-test-kit.ps1 `
  -ServerDir dist/self-hosted-relay -ToolsDir out/offline-tools `
  -WindowsSetup dist/p2p-installer/orca-windows-setup.exe `
  -AndroidApk mobile/android/app/build/outputs/apk/release/app-release.apk `
  -Destination "dist/Orca-P2P-test-$(git rev-parse --short HEAD)"
```

该构建通过 `ORCA_ANDROID_P2P_TEST=1` 使用独立的 `dev.orca.p2p` 包名和 `Orca P2P` 桌面名称，可与正式版并装；它不包含正式版 Firebase 配置，因此不提供 Firebase 推送通知。正式 Android 发布不设置此环境变量，仍使用 `dev.orca.app`。

输出目录必须不存在。脚本核对工具包 SHA-256，仅按白名单封装服务端并解压逐项比对，另提供客户端、验收指南和 `SHA256SUMS.txt`。不要把运行过的 `server` 目录重新压缩分发，其中可能含有本地账号数据。

## 本地启动

建议运行 `start-orca.cmd`。也可以从服务端目录直接运行 EXE，默认只监听 loopback：

```powershell
$env:ORCA_RELAY_BIND = "127.0.0.1"
$env:ORCA_RELAY_WS_BIND = "127.0.0.1"
.\orca-relay-server.exe
```

默认 HTTP API 端口为 `8080`，WebSocket 端口为 `8081`。可用 `ORCA_RELAY_HTTP_PORT`、`ORCA_RELAY_WS_PORT` 覆盖；`ORCA_RELAY_DATA_DIR` 指定数据目录，`ORCA_RELAY_PUBLIC_URL` 和 `ORCA_RELAY_WEBSOCKET_URL` 设置客户端配置接口返回的公开地址。

首次启动会生成 `data/relay-secrets.json`，账号和配对关系保存在 `data/relay.sqlite3`。这两个文件需要一起备份；不能删除或重建 secrets 文件，否则已有密码将无法验证。SQLite 首位注册用户按 DiffTool 认证模块规则获得管理员权限，因此应先在 loopback 下创建管理员，再开放任何公网入口。

管理后台内置在服务端 EXE 中。打开 `http://127.0.0.1:8080/admin`，点击「注册账号」，填写用户名、邮箱、手机号和两次密码。全新库的首个账号自动获得管理员权限并进入后台，后续注册的普通账号只能登录电脑端、手机端。已在客户端或本地脚本注册的首位用户直接登录即可，无需重复注册。公网访问必须通过 HTTPS。

管理员登录后可点「新增用户」创建普通账号，不会切换当前管理员，审计日志记录操作人。后台还支持用户资料修改、账号停用/启用、密码重置、客户端登录记录、已认证信令/P2P 状态和最近 5000 条审计事件（页面显示最新 200 条）。

## API

- `GET /`、`GET /health`：服务健康状态，返回 `transport: "direct-only"` 和 `serverDataRelay: false`；根路径兼容 DiffTool 的 Nginx IP HTTPS 部署检查。
- `GET /admin`：内置注册和管理员登录页面。
- `POST /v1/admin/login`、`POST /v1/admin/logout`：管理员会话登录/退出；所有其他 `/v1/admin/*` API 仅允许有效管理员调用。
- `GET /v1/admin/users`：用户资料、停用状态和客户端登录记录。
- `POST /v1/admin/users`：管理员创建普通账号，参数同自助注册，由服务端记录操作人。
- `GET /v1/admin/connections`：当前主机/查看端信令状态；仅双方通过设备级 E2EE 认证后显示 P2P 直连已建立。信令在线不代表会话直连成功。
- `GET /v1/admin/logs?limit=200`：最近审计日志，最多返回 500 条。
- `PATCH /v1/admin/users/{id}`：修改用户名、邮箱和手机号。
- `PATCH /v1/admin/users/{id}/disabled`：停用/启用账号；停用会撤销登录并断开该账号连接，不能停用最后一个有效管理员。
- `POST /v1/admin/users/{id}/password`：重置密码并撤销该用户现有登录。
- `GET /v1/config`：返回客户端密码盐和公开服务地址。
- `POST /v1/auth/register`：注册 `{username,email,phone,passwordHash}`。
- `POST /v1/auth/login`：登录 `{loginName,passwordHash,deviceName,clientKind,remember}`。
- `POST /v1/auth/session`：用 `{loginCode,deviceName}` 校验会话。
- `POST /v1/relay/host/register`：登记 `{loginCode,deviceName,hostId}`。
- `POST /v1/relay/pairing/create`：主机所有者生成 5 分钟有效的一次性配对码。
- `POST /v1/relay/pairing/redeem`：另一账号兑换配对码。
- `POST /v1/relay/pairing/revoke`：主机所有者撤销指定 viewer；已连接 socket 会立即断开。

客户端密码哈希遵循 DiffTool 模块规则：先计算 UTF-8 密码的 SHA-256 大写十六进制，再对“该结果 + `clientPasswordSalt`”做一次 SHA-256 大写十六进制。服务端只接收哈希，不接收明文密码。

## WebSocket 信令（直连模式）

- 主机：`/v1/signal/host/{hostId}`，首帧 JSON 为 `{"type":"host-auth","hostId":"...","loginCode":"...","deviceName":"..."}`。
- viewer：`/v1/signal/client/{hostId}`，首帧 JSON 为 `{"type":"client-auth","hostId":"...","loginCode":"...","deviceName":"...","sessionId":"<随机高熵标识>"}`。`sessionId` 至少 16 个字母/数字/`-`/`_` 字符，每条 viewer socket 必须唯一。
- 认证成功返回 `{"type":"relay-hello","ok":true,"transport":"direct-only","serverDataRelay":false,...}`；viewer 的响应会回显 `sessionId`。
- 后续只允许小型文本信令消息：`offer`、`answer`、`ice-candidate`、`ice-complete`、`direct-ready`、`direct-close`、`keepalive`。除 `keepalive` 外，每条消息都必须带对应 `sessionId`。
- 信令转发格式为 `{"type":"signal","fromDevice":"...","message":{...}}`。服务端按 `sessionId` 将主机消息定向发给对应 viewer，不再向同一主机的所有手机广播。
- **禁止二进制帧、终端输出、网页、图片和文件通过该 WebSocket 转发。** 二进制帧收到 `binary_data_relay_disabled`，未知消息收到 `unsupported_signal_type`，随后连接断开。
- HTTP 请求体不超过 16 KiB；单条信令上限为 64 KiB，每次协商每方向最多 132 条且合计不超过 64 KiB（保活和关闭不计入协商预算）。当前服务限制 64 条信令连接、每主机最多 16 个 viewer。
- 旧路径 `/v1/host/{hostId}`、`/v1/connect/{hostId}` 已停用，不再提供数据中继。

## Orca 客户端测试接入

桌面端和手机端现在都能使用自托管账号信令建立点对点 DataChannel。服务器只转发协商消息；桌面和手机之间的 RPC、E2EE 帧及二进制消息直接经 DataChannel 传输。没有 TURN 配置，也没有服务器流量回退。

主机 ID 由 Orca 配对公钥稳定生成：`orca-` 加上公钥 Base64 文本 UTF-8 字节的 SHA-256 小写十六进制。手机和桌面自动使用同一算法，无需手工填写主机 ID。

测试包使用图形界面登录，不需要设置环境变量。开发时如需手动指定已有凭据，可在桌面端启动前设置：

```powershell
$env:ORCA_SELF_HOSTED_RELAY_WEBSOCKET_URL = "wss://公网IPv4"
$env:ORCA_SELF_HOSTED_RELAY_LOGIN_CODE = "<桌面账号登录返回的 loginCode>"
$env:ORCA_SELF_HOSTED_RELAY_DEVICE_NAME = "Orca Desktop"
```

`ORCA_SELF_HOSTED_RELAY_DEVICE_NAME` 必须与生成登录凭据时的设备名一致；缺省值为 `Orca Desktop`。公网必须使用 `wss://`。启动后桌面日志会打印 `host id` 和信令连接状态。

手机端打开“设置 → 自建账号 · P2P 直连”，填写服务端 HTTPS 地址并登录或注册自建账号。使用主机所有者账号时不需要额外的账号授权码；跨账号访问时，先在主机创建一次性授权码，再在手机设置页兑换。两种情况都需要设备配对。

命令行辅助工具（在源码的 `cloud/apps/self-hosted-relay` 下运行，不随服务端发布）：

```powershell
node tools/account-cli.cjs register https://公网IPv4 <用户名> <邮箱> <手机号>
node tools/account-cli.cjs login https://公网IPv4 <用户名或邮箱> "Orca Desktop"
$env:ORCA_RELAY_LOGIN_CODE = "<上一步输出的 loginCode>"
node tools/account-cli.cjs pairing-code https://公网IPv4 <host-id> "Orca Desktop"
```

`login` 命令会提示输入密码，也可以通过 `ORCA_RELAY_PASSWORD` 传入。桌面创建配对码后，在手机端登录另一个自建账号并兑换。不要把 `loginCode` 或配对码写入公共日志。

**手机和另一台 PC 仍需通过设备配对获得该电脑的 E2EE 凭据。** 自建账号只负责信令访问，不替代设备身份校验。PC 互看要分别授权两个方向。设备配对链接中的公钥用于识别目标主机，客户端经 WebRTC 发起设备认证。

## 当前测试范围与未完成项

当前已具备：

- C++ 服务端账号、登录、一次性配对、撤销与会话级 SDP/ICE 信令。
- Windows 桌面端以进程内 `node-datachannel` 作为 WebRTC 主机及查看端；Android 以 `react-native-webrtc` 作为查看端。两者使用现有 E2EE/RPC，工作区文件可在 Android 上分块下载和重试。
- 在独立临时数据目录启动服务端，设置 `ORCA_RELAY_TEST_HTTP_URL` 和 `ORCA_RELAY_TEST_WS_URL`，再在源码的 `cloud/apps/self-hosted-relay` 下执行以下验证。脚本会写入测试账号和配对数据，请勿指向生产库。

```powershell
$env:ORCA_BACKGROUND_LAUNCH = "1"
node tests/relay-smoke.cjs
node tools/direct-runtime-smoke.cjs --large-file
```

第一项覆盖信令鉴权、会话隔离和 DataChannel 直传。第二项使用加密 RPC、真实端口转发和本地文件分块读取，验证 HTTP、SSE、WebSocket，以及 257 MiB 随机文件断线重连后按偏移续传。测试文件的 RPC 处理器由脚本提供，不是 Android 原生文件界面；真机、公网 NAT、公开证书签发和更新需部署后验证。

服务端本身提供 HTTP 和 WebSocket，不在 C++ 进程内终止 TLS。公网部署时按 DiffTool 的 IP HTTPS 方案由 Nginx 终止 TLS，Relay 两个后端端口继续只监听 `127.0.0.1`。入站只开放 TCP 80/443；不要把 `8080`/`8081` 直接暴露到公网。

## DiffTool Nginx IP HTTPS 接入

测试包的 DiffTool 安装脚本已自动插入 `deploy/nginx-relay-websocket-location.conf`，不要重复添加。已有 Nginx 时可参考此片段手工合并：在 `http` 块定义 `map $http_upgrade $ip_proxy_upgrade { default upgrade; '' close; }`，在 HTTPS `server` 块中设置 `client_max_body_size 16k;` 和信令路由，将普通 API 指向 `127.0.0.1:8080`。仅信令 WebSocket 升级到 `127.0.0.1:8081`。

在启动 Relay 的 PowerShell 窗口中设置公开地址，然后启动 EXE：

```powershell
$env:ORCA_RELAY_BIND = "127.0.0.1"
$env:ORCA_RELAY_WS_BIND = "127.0.0.1"
$env:ORCA_RELAY_HTTP_PORT = "8080"
$env:ORCA_RELAY_WS_PORT = "8081"
$env:ORCA_RELAY_PUBLIC_URL = "https://公网IPv4"
$env:ORCA_RELAY_WEBSOCKET_URL = "wss://公网IPv4"
.\orca-relay-server.exe
```

在 Nginx 安装目录执行 `nginx -t`，通过后重载 Nginx。确认公网 `https://公网IPv4/health` 返回 Relay 健康 JSON，并由客户端通过 `wss://公网IPv4/v1/signal/host/...` 或 `/v1/signal/client/...` 建立信令 WebSocket。DiffTool 的证书申请、短期 IP 证书续期和 Nginx 重载仍按 `E:\Project\CMakeProject\DiffTool\docs\windows-server-2012-nginx-ip-https.md` 操作；申请证书前不能把 HTTPS 当作已启用。
