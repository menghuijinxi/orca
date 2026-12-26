# Orca 自托管 Relay 服务端

项目级需求和流量约束见 `docs/self-hosted-relay-requirements.md`，穿透方案见 `direct-transport.md`。特别注意：公网服务端只能承担控制面、账号、配对和穿透信令，不能默认承载所有远程会话的数据流量。

当前实现提供独立账号 API、SQLite 存储、一次性设备配对，以及仅用于 ICE/SDP 的 WebSocket 信令通道。认证流程复用 DiffTool 的 `AuthModule`；服务端进程本身使用 C++17。

## 本地构建

需要 Visual Studio 2022 C++ 工具链、CMake、Ninja、DiffTool 的 vcpkg 依赖环境，以及本机 DiffTool 源码。默认模块位置为 `E:/Project/CMakeProject/DiffTool/AuthModule`，可通过 `DIFFTOOL_AUTH_MODULE_DIR` 覆盖。

构建生成 `out/self-hosted-relay/orca-relay-server.exe`。它使用静态 MSVC runtime 和 DiffTool 当前的静态 vcpkg 依赖。

## 本地启动

默认只监听 loopback，适合先在本机验证：

```powershell
$env:ORCA_RELAY_BIND = "127.0.0.1"
$env:ORCA_RELAY_WS_BIND = "127.0.0.1"
.\orca-relay-server.exe
```

默认 HTTP API 端口为 `8080`，WebSocket 端口为 `8081`。可用 `ORCA_RELAY_HTTP_PORT`、`ORCA_RELAY_WS_PORT` 覆盖；`ORCA_RELAY_DATA_DIR` 指定数据目录，`ORCA_RELAY_PUBLIC_URL` 和 `ORCA_RELAY_WEBSOCKET_URL` 设置客户端配置接口返回的公开地址。

首次启动会生成 `data/relay-secrets.json`，账号和配对关系保存在 `data/relay.sqlite3`。这两个文件需要一起备份；不能删除或重建 secrets 文件，否则已有密码将无法验证。SQLite 首位注册用户按 DiffTool 认证模块规则获得管理员权限，因此应先在 loopback 下创建管理员，再开放任何公网入口。

## API

- `GET /`、`GET /health`：服务健康状态；根路径兼容 DiffTool 的 Nginx IP HTTPS 部署检查。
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
- 单条信令上限为 64 KiB；当前服务限制 64 条总连接、每主机最多 16 个 viewer。
- 旧路径 `/v1/host/{hostId}`、`/v1/connect/{hostId}` 已停用，不再提供数据中继。

## 尚未完成

服务端本身提供 HTTP 和 WebSocket，不在 C++ 进程内终止 TLS。公网部署时按 DiffTool 的 IP HTTPS 方案由 Nginx 终止 TLS，Relay 两个后端端口继续只监听 `127.0.0.1`。入站只开放 TCP 80/443；不要把 `8080`/`8081` 直接暴露到公网。

本机冒烟测试覆盖账号、配对、双 viewer 会话级信令隔离、撤销断连和数据帧拒绝；它没有建立真实 ICE 连接。Orca 桌面端和手机端目前还没有接入这些新 API/首帧协议。下一步是把 `libdatachannel + libjuice` 嵌入两端，使用上述信令交换 SDP/ICE，然后把终端、网页、图片和文件全部承载在点对点 DataChannel 上。

本服务**不会提供服务器数据中转兜底**。直连/打洞失败时必须明确显示失败原因并结束本次远程会话；不能自动切换为 WebSocket、HTTP 或其它服务器中继。这样可以保证公网服务器流量不会随会话数据量增长。

## DiffTool Nginx IP HTTPS 接入

DiffTool 的 Windows IP HTTPS 安装脚本支持单个 HTTP 后端端口。先让它将 HTTPS 默认站点代理到 Relay HTTP API 的 `8080`，再把 `deploy/nginx-relay-websocket-location.conf` 内容粘贴到生成的 HTTPS `server` 块内。该片段把 `/v1/signal/host/` 和 `/v1/signal/client/` 升级转发到 WebSocket 端口 `8081`；其它路径继续由已有的 `location /` 转发到 `8080`。片段使用 DiffTool 配置定义的 `$ip_proxy_upgrade`。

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
