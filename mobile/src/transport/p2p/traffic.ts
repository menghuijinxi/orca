let sentBytes = 0
let receivedBytes = 0
let failure = ''

export const directTraffic = {
  count(sent: number, received: number) {
    sentBytes += sent
    receivedBytes += received
    if (received) {
      failure = ''
    }
  },
  fail(reason: string) {
    failure = reason
  },
  summary() {
    const sent = (sentBytes / 1024 / 1024).toFixed(2)
    const received = (receivedBytes / 1024 / 1024).toFixed(2)
    return `P2P · 本次启动 ↑ ${sent} MiB ↓ ${received} MiB${failure ? ` · 直连失败：${failure}` : ''}`
  }
}
