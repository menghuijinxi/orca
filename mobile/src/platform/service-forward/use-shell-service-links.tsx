import { useEffect, useState } from 'react'
import { useNavigation } from 'expo-router'
import { mobileServiceUrl } from '../../../../src/shared/workspace/ports/mobile-service-url'
import { linkOpenParamsSchema } from '../../mobile-web-shell/bridge/native-capabilities/bridge-native-verbs'
import { openExternalLink } from '../external-links/external-link'
import { serveNativeLinkOpenVerb } from '../external-links/native-link-open-verb'
import { ServiceBrowser } from './ServiceBrowser'

export function useShellServiceLinks(hostId: string, sessionId: string | null) {
  const navigation = useNavigation()
  const [service, setService] = useState<{ session: string; host: string; url: URL } | null>(null)
  useEffect(() => {
    const close = () => setService(null)
    navigation.addListener('blur', close)
    return () => navigation.removeListener('blur', close)
  }, [navigation])
  const forward = (url: URL) => {
    if (!sessionId || !navigation.isFocused() || url.username || url.password) {
      return false
    }
    setService({ session: sessionId, host: hostId, url })
    return true
  }
  return {
    open(raw: string) {
      const target = mobileServiceUrl(raw)
      if (target) {
        forward(target)
      } else {
        void openExternalLink(raw)
      }
    },
    async serve(verb: 'native.service.open' | 'native.link.open', params: unknown) {
      const target = mobileServiceUrl(linkOpenParamsSchema.parse(params).url)
      if (target || verb === 'native.service.open') {
        return { opened: !!target && forward(target) }
      }
      return serveNativeLinkOpenVerb(params)
    },
    browser: service && service.session === sessionId && service.host === hostId && (
      <ServiceBrowser
        key={service.url.href}
        hostId={hostId}
        url={service.url}
        close={() => setService(null)}
      />
    )
  }
}
