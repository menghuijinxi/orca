import {
  isHttpDefaultLocalIpv6,
  isPrivateIpv4
} from '../../browser/navigation/http-default-local-host'
import { isEligibleLocalCertificateHost } from '../../browser/navigation/browser-url'

export function mobileServiceUrl(raw: string): URL | null {
  try {
    const url = new URL(raw)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      return null
    }
    const host = url.hostname
    return isEligibleLocalCertificateHost(host) ||
      isPrivateIpv4(host) ||
      (host.startsWith('[') && isHttpDefaultLocalIpv6(host))
      ? url
      : null
  } catch {
    return null
  }
}
