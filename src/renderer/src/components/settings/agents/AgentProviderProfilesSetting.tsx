import { Check, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import type { TuiAgent } from '../../../../../shared/agent-launch/catalog/tui-agent'
import type { AgentProviderProfile } from '../../../../../shared/agent-launch/providers/agent-provider-profiles'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import { Button } from '../../ui/button'
import { Input } from '../../ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../ui/select'
import { SettingsGroup } from '../section-layout/SettingsGroup'

const SUPPORTED_AGENTS: readonly TuiAgent[] = ['codex', 'claude']

function providerEnvNames(agent: TuiAgent): { baseUrl: string; apiKey: string } {
  return agent === 'claude'
    ? { baseUrl: 'ANTHROPIC_BASE_URL', apiKey: 'ANTHROPIC_AUTH_TOKEN' }
    : { baseUrl: 'OPENAI_BASE_URL', apiKey: 'OPENAI_API_KEY' }
}

function createProfile(agent: TuiAgent): AgentProviderProfile {
  const id = createNonSecureContextUuid()
  return { id, name: agent === 'claude' ? 'Claude provider' : 'Codex provider', agent, env: {} }
}

export function AgentProviderProfilesSetting({
  settings,
  updateSettings
}: {
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => void | Promise<void>
}): React.JSX.Element {
  const profiles = settings.agentProviderProfiles ?? []
  const activeIds = settings.activeAgentProviderIds ?? {}
  const save = (nextProfiles: AgentProviderProfile[], nextActive = activeIds): void => {
    void updateSettings({
      agentProviderProfiles: nextProfiles,
      activeAgentProviderIds: nextActive
    })
  }
  const add = (agent: TuiAgent): void => {
    const profile = createProfile(agent)
    save([...profiles, profile], { ...activeIds, [agent]: profile.id })
  }
  const remove = (profile: AgentProviderProfile): void => {
    const nextProfiles = profiles.filter((candidate) => candidate.id !== profile.id)
    const nextActive = { ...activeIds }
    if (nextActive[profile.agent] === profile.id) {
      delete nextActive[profile.agent]
    }
    save(nextProfiles, nextActive)
  }
  const setActive = (profile: AgentProviderProfile): void =>
    save(profiles, { ...activeIds, [profile.agent]: profile.id })

  return (
    <SettingsGroup
      title="Agent providers"
      description="Save multiple API endpoints and switch the provider used by new sessions without restarting Orca."
      action={
        <div className="flex flex-wrap gap-2">
          {SUPPORTED_AGENTS.map((agent) => (
            <Button
              key={agent}
              type="button"
              size="sm"
              variant="outline"
              onClick={() => add(agent)}
            >
              <Plus aria-hidden />
              Add {agent}
            </Button>
          ))}
        </div>
      }
    >
      {profiles.length ? (
        <div className="space-y-4 py-4">
          {profiles.map((profile) => (
            <ProviderProfileEditor
              key={profile.id}
              profile={profile}
              active={activeIds[profile.agent] === profile.id}
              onSave={(next) =>
                save(profiles.map((candidate) => (candidate.id === next.id ? next : candidate)))
              }
              onActivate={() => setActive(profile)}
              onRemove={() => remove(profile)}
            />
          ))}
        </div>
      ) : (
        <p className="py-4 text-sm text-muted-foreground">
          No provider profiles yet. Add one for Codex or Claude to get started.
        </p>
      )}
    </SettingsGroup>
  )
}

function ProviderProfileEditor({
  profile,
  active,
  onSave,
  onActivate,
  onRemove
}: {
  profile: AgentProviderProfile
  active: boolean
  onSave: (profile: AgentProviderProfile) => void
  onActivate: () => void
  onRemove: () => void
}): React.JSX.Element {
  const [draft, setDraft] = useState(profile)
  const names = providerEnvNames(draft.agent)
  const setEnv = (name: string, value: string): void =>
    setDraft((current) => ({ ...current, env: { ...current.env, [name]: value } }))
  const save = (): void => {
    const name = draft.name.trim()
    if (!name) {
      return
    }
    onSave({ ...draft, name })
  }
  return (
    <div className="space-y-3 rounded-lg border border-border bg-background/50 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          value={draft.name}
          onChange={(event) => setDraft((current) => ({ ...current, name: event.target.value }))}
          aria-label="Provider name"
          placeholder="Provider name"
          className="h-8 min-w-48 flex-1"
        />
        <Select
          value={draft.agent}
          onValueChange={(value) => {
            const agent = value as TuiAgent
            setDraft((current) => ({ ...current, agent, env: {} }))
          }}
        >
          <SelectTrigger size="sm" className="min-w-24" aria-label="Agent">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SUPPORTED_AGENTS.map((agent) => (
              <SelectItem key={agent} value={agent}>
                {agent}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          type="button"
          size="sm"
          variant={active ? 'secondary' : 'outline'}
          onClick={onActivate}
        >
          <Check aria-hidden />
          {active ? 'Active' : 'Use'}
        </Button>
        <Button type="button" size="icon-sm" variant="ghost-muted-destructive" onClick={onRemove}>
          <Trash2 aria-hidden />
          <span className="sr-only">Remove provider</span>
        </Button>
      </div>
      <SettingsRowLike
        label={names.baseUrl}
        value={draft.env[names.baseUrl] ?? ''}
        onChange={(value) => setEnv(names.baseUrl, value)}
        type="url"
        placeholder="https://api.example.com/v1"
      />
      <SettingsRowLike
        label={names.apiKey}
        value={draft.env[names.apiKey] ?? ''}
        onChange={(value) => setEnv(names.apiKey, value)}
        type="password"
        placeholder="API key"
      />
      <div className="flex justify-end">
        <Button type="button" size="sm" onClick={save} disabled={!draft.name.trim()}>
          Save
        </Button>
      </div>
    </div>
  )
}

function SettingsRowLike({
  label,
  value,
  onChange,
  type,
  placeholder
}: {
  label: string
  value: string
  onChange: (value: string) => void
  type: string
  placeholder: string
}): React.JSX.Element {
  return (
    <label className="grid gap-1.5 text-xs text-muted-foreground">
      <span>{label}</span>
      <Input
        type={type}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        autoComplete="off"
        spellCheck={false}
        placeholder={placeholder}
        className="h-8"
      />
    </label>
  )
}
