export function isSelfHostedRelayHello(value: unknown): value is {
  type: 'relay-hello'
  ok: boolean
  transport?: string
  serverDataRelay?: boolean
  code?: string
} {
  return !!value && typeof value === 'object' && 'type' in value && value.type === 'relay-hello'
}
