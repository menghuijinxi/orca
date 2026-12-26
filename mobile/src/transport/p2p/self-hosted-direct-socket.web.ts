import type { SelfHostedRelayAccount } from './self-hosted-relay-account'

export function directSocketFactory(
  _account: SelfHostedRelayAccount,
  _publicKey: string
): () => WebSocket {
  throw new Error('Use the native app for direct pairing')
}
