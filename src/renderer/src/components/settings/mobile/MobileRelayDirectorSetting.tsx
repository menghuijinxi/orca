import { useEffect, useState } from 'react'
import { appStoreActions } from '@/store/actions'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '../../ui/button'
import { Input } from '../../ui/input'
import { Label } from '../../ui/label'
import { SearchableSetting } from '../section-layout/SearchableSetting'
import { resolveMobilePairingRelayDirectorUrl } from '../../../../../shared/remote-runtime/pairing/mobile-pairing-relay-settings'

const RELAY_DIRECTOR_INPUT_ID = 'mobile-relay-director-url'

export function MobileRelayDirectorSetting(): React.JSX.Element {
  const t = useTranslate()
  const savedValue = useAppStoreKey(
    'settings',
    (settings) => settings?.mobilePairingRelayDirectorUrl?.trim() ?? ''
  )
  const [draft, setDraft] = useState(savedValue)
  const [invalid, setInvalid] = useState(false)

  useEffect(() => {
    setDraft(savedValue)
    setInvalid(false)
  }, [savedValue])

  const save = (): void => {
    const trimmed = draft.trim()
    const relayUrl = trimmed
      ? resolveMobilePairingRelayDirectorUrl(trimmed, import.meta.env.DEV)
      : null
    if (trimmed && !relayUrl) {
      setInvalid(true)
      return
    }
    setInvalid(false)
    setDraft(relayUrl ?? '')
    void appStoreActions.updateSettings({ mobilePairingRelayDirectorUrl: relayUrl })
  }

  return (
    <SearchableSetting
      title={t('components.settings.mobile.relayDirector.title', 'Relay server')}
      description={t(
        'components.settings.mobile.relayDirector.description',
        'Use a self-hosted Relay director for mobile traffic. Orca account sign-in remains unchanged; changing this reconnects immediately.'
      )}
      keywords={[
        'mobile',
        'pairing',
        'relay',
        'self-hosted',
        'tunnel',
        'server',
        '内网穿透',
        '中继'
      ]}
      className="space-y-2 py-3"
    >
      <div className="space-y-1">
        <Label htmlFor={RELAY_DIRECTOR_INPUT_ID}>
          {t('components.settings.mobile.relayDirector.label', 'Relay director URL')}
        </Label>
        <p className="text-xs text-muted-foreground">
          {t(
            'components.settings.mobile.relayDirector.help',
            'Leave blank for the Orca Relay service. Enter an HTTPS origin, for example https://relay.example.com.'
          )}
        </p>
      </div>
      <form
        className="flex min-w-0 max-w-full items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          save()
        }}
      >
        <Input
          id={RELAY_DIRECTOR_INPUT_ID}
          value={draft}
          onChange={(event) => {
            setDraft(event.target.value)
            setInvalid(false)
          }}
          placeholder="https://relay.example.com"
          autoCapitalize="none"
          autoCorrect="off"
          autoComplete="url"
          spellCheck={false}
          aria-invalid={invalid}
          className="w-72 min-w-0"
        />
        <Button type="submit" size="sm" variant="outline">
          {t('components.settings.mobile.relayDirector.save', 'Save')}
        </Button>
      </form>
      {invalid ? (
        <p className="text-xs text-destructive" role="alert">
          {t(
            'components.settings.mobile.relayDirector.invalid',
            'Enter an HTTPS origin without a path, or leave blank to use Orca Relay.'
          )}
        </p>
      ) : null}
    </SearchableSetting>
  )
}
