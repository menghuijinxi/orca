# Orca 自托管直连穿透方案

## 结论

采用进程内 WebRTC，不使用 `frpc`，也不把公网服务器当作数据中转。

- 桌面使用 `node-datachannel` 的 WebRTC 接口，Android 使用 `react-native-webrtc`。
- ICE 通过主机候选和 STUN 地址发现尝试直连。当前客户端配置 Cloudflare 和 Google STUN，不向 STUN 服务发送业务内容。
- C++ 服务端只保存账号/设备/配对状态，并交换 SDP、ICE candidate 和连接状态。
- Orca PC 与手机端各自在进程内运行 ICE/DTLS/SCTP，正常流量直接走两端之间的
  DataChannel。

## 强制策略

1. 服务端不实现终端、网页、图片、文件或 HTTP 的数据转发。
2. 服务端 WebSocket 只接受 `offer`、`answer`、`ice-candidate`、
   `ice-complete`、`direct-ready`、`direct-close`、`keepalive`。
3. 收到二进制帧或未知消息时返回明确错误并关闭连接；超大信令直接关闭连接。
4. 客户端必须把链路状态显示为“直连/穿透/失败”。
5. ICE 失败时远程会话失败，不允许静默切换到服务器中转。
6. 禁止 TURN、旧云中继及手动或自动数据回退。服务端拒绝带 `typ relay` 的候选。

## 会话建立

1. 主机和 viewer 通过 `/v1/signal/host/{hostId}` 与
   `/v1/signal/client/{hostId}` 登录并完成配对鉴权。每条 viewer socket 生成唯一、
   高熵的 `sessionId`，并在认证首帧中提交。
2. 当前协商由 viewer 创建 `RTCPeerConnection` 和 `offer`；双方所有 SDP/ICE 信令都
   携带该 `sessionId`。服务端按会话定向路由，不广播给同一主机的其它 viewer。
3. 主机回复 `answer`，双方持续交换 `ice-candidate`，最后发送 `ice-complete`。
4. 双方只接受 `transport: "direct-only"`、`serverDataRelay: false` 的服务端握手。通道打开后仍须通过 Orca 的 E2EE 设备认证，不能用 `direct-ready` 或信令账号代替。
5. 信令 WebSocket 保留保活与关闭通知。单次协商每方向只接受一次 SDP 描述、最多 132 条且合计不超过 64 KiB 的协商消息。业务内容只从 DataChannel 发送。

## 数据通道

每条连接使用一个可靠有序的 `orca-remote-v2` DataChannel，复用 Orca 已有的文本 RPC、二进制帧和设备级加密。它同时承载终端、会话事件、图片、浏览器、文件和端口转发。不是为每种业务建立独立物理通道。

每包最多 16 KiB，含 1 字节类型及 4 字节大端完整帧长度。发送端根据缓冲量暂停发送并限制队列长度。文件按偏移分块读取；手机原生工作区分享/保存每次请求最多 384 KiB，校验分块、临时文件和源文件状态。重试时校验临时文件摘要后从已完成偏移继续。

PC 通过加密的 `network.portForward` 请求访问主机 loopback 服务。公网信令服务器不登记业务端口、不监听站点、不接收任何 HTTP 请求正文或响应内容。手机通过主机浏览器与页面交互，不在手机系统上另开转发端口。

## 失败行为

客户端需要区分并显示以下错误：

- `ice_timeout`：建连起算 12 秒内 DataChannel 未打开。
- `ice_failed`：ICE 状态进入 failed。
- `signal_failed`、`signal_closed`：协商失败或信令断开。
- `datachannel_failed`：DataChannel 未能打开。
- `binary_data_relay_disabled`：服务端拒绝二进制 WebSocket 帧。
- `unsupported_signal_type`：服务端拒绝非信令消息。
- `session_id_mismatch`：消息试图越过当前 viewer 会话边界。

出现上述错误时，不能重试到旧的 `/v1/host/*`、`/v1/connect/*` 或其它服务器
代理路径。用户可以手动重新发起一次新的直连协商。

## 验收

- 服务器连接字节只包含认证、配对、SDP/ICE 和 keepalive。
- 文本、图片、网页、文件和 HTTP 服务流量在两端直连后不经过服务器。
- 撤销、信令断开或主机离线会关闭对应会话。信令必须保持在线以接收撤销，不能以停掉服务后连接仍可用作为验收标准。
- 直连失败时 UI 明确报错，服务器不会产生隐藏的流量兜底。
