# Orca 自托管直连穿透方案

## 结论

采用可嵌入进程的 `libdatachannel + libjuice`，不使用 `frpc`，也不把
公网服务器当作数据中转。

- `libdatachannel` 提供 DTLS、SCTP、DataChannel 和 ICE 会话。
- `libjuice` 提供轻量级 ICE、STUN 候选收集和 UDP 打洞。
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
6. TURN 默认不配置；如果未来确实需要 TURN，也必须由用户显式开启，并在
   UI 中显示“服务器中转”和流量统计。当前版本不提供该兜底。

## 会话建立

1. 主机和 viewer 通过 `/v1/signal/host/{hostId}` 与
   `/v1/signal/client/{hostId}` 登录并完成配对鉴权。每条 viewer socket 生成唯一、
   高熵的 `sessionId`，并在认证首帧中提交。
2. 当前协商由 viewer 创建 `RTCPeerConnection` 和 `offer`；双方所有 SDP/ICE 信令都
   携带该 `sessionId`。服务端按会话定向路由，不广播给同一主机的其它 viewer。
3. 主机回复 `answer`，双方持续交换 `ice-candidate`，最后发送 `ice-complete`。
4. `direct-ready` 只表示 DataChannel 已经建立并完成端到端密钥确认。
5. 之后所有远程会话协议都从 DataChannel 发送，信令 WebSocket 只保留
   keepalive 和重连控制。

## 数据通道规划

- `control`：会话控制、终端输入、RPC。
- `events`：终端输出、会话文本和状态事件。
- `media`：截图、图片和网页预览数据。
- `files`：分块文件传输，包含偏移、长度、SHA-256、取消和续传。
- `http-tunnel`：访问会话中启动的 HTTP/HTTPS 服务，支持 WebSocket、SSE、
  长轮询、上传和下载。

动态 HTTP 服务只在点对点 DataChannel 上暴露。端口注册、撤销和会话生命周期
仍通过服务端控制面完成；会话结束或撤销配对后，客户端立即关闭对应通道。

## 失败行为

客户端需要区分并显示以下错误：

- `ice_timeout`：候选交换完成但在限定时间内没有直连。
- `ice_failed`：ICE 状态进入 failed。
- `dtls_failed`：安全握手失败。
- `datachannel_failed`：DataChannel 未能打开。
- `binary_data_relay_disabled`：服务端拒绝二进制 WebSocket 帧。
- `unsupported_signal_type`：服务端拒绝非信令消息。
- `session_id_mismatch`：消息试图越过当前 viewer 会话边界。

出现上述错误时，不能重试到旧的 `/v1/host/*`、`/v1/connect/*` 或其它服务器
代理路径。用户可以手动重新发起一次新的直连协商。

## 验收

- 服务器连接字节只包含认证、配对、SDP/ICE 和 keepalive。
- 文本、图片、网页、文件和 HTTP 服务流量在两端直连后不经过服务器。
- 禁止服务器出站数据后，已建立的会话仍保持可用。
- 直连失败时 UI 明确报错，服务器不会产生隐藏的流量兜底。
