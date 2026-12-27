import type { DirectAccess } from '../../../../src/shared/remote-runtime/self-hosted/direct-access'

export function directSocketFactory(_access: DirectAccess, _publicKey: string): () => WebSocket {
  throw new Error('Use the native app for direct pairing')
}
