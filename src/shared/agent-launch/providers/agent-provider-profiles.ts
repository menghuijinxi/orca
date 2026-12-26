import type { TuiAgent } from '../catalog/tui-agent'
import { isTuiAgent } from '../catalog/tui-agent-config'

export type AgentProviderProfile = {
  id: string
  name: string
  agent: TuiAgent
  env: Record<string, string>
}

export type AgentProviderSettings = {
  agentProviderProfiles?: AgentProviderProfile[]
  activeAgentProviderIds?: Partial<Record<TuiAgent, string>>
}

export function projectAgentProviderSettings(
  settings: AgentProviderSettings
): Required<AgentProviderSettings> {
  return {
    agentProviderProfiles: settings.agentProviderProfiles ?? [],
    activeAgentProviderIds: settings.activeAgentProviderIds ?? {}
  }
}

const MAX_PROVIDER_PROFILES = 32

function normalizeEnv(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object') {
    return {}
  }
  const entries: [string, string][] = []
  for (const [rawName, rawValue] of Object.entries(value)) {
    const name = rawName.trim()
    if (name && typeof rawValue === 'string') {
      entries.push([name, rawValue])
    }
  }
  return Object.fromEntries(entries)
}

export function normalizeAgentProviderProfiles(value: unknown): AgentProviderProfile[] {
  if (!Array.isArray(value)) {
    return []
  }
  const profiles: AgentProviderProfile[] = []
  for (const raw of value.slice(0, MAX_PROVIDER_PROFILES)) {
    if (!raw || typeof raw !== 'object') {
      continue
    }
    const record = raw as Record<string, unknown>
    const id = typeof record.id === 'string' ? record.id.trim() : ''
    const name = typeof record.name === 'string' ? record.name.trim() : ''
    const agent = record.agent
    if (!id || !name || !isTuiAgent(agent)) {
      continue
    }
    profiles.push({ id, name, agent, env: normalizeEnv(record.env) })
  }
  return profiles
}

export function normalizeActiveAgentProviderIds(value: unknown): Partial<Record<TuiAgent, string>> {
  if (!value || typeof value !== 'object') {
    return {}
  }
  const result: Partial<Record<TuiAgent, string>> = {}
  for (const [rawAgent, rawId] of Object.entries(value)) {
    if (isTuiAgent(rawAgent) && typeof rawId === 'string' && rawId.trim()) {
      result[rawAgent] = rawId.trim()
    }
  }
  return result
}

export function activeAgentProviderEnv(
  agent: string,
  profiles: AgentProviderProfile[] | null | undefined,
  activeIds: Partial<Record<TuiAgent, string>> | null | undefined
): Record<string, string> {
  if (!isTuiAgent(agent) || !profiles || !activeIds) {
    return {}
  }
  const id = activeIds[agent]
  if (!id) {
    return {}
  }
  const profile = profiles.find((candidate) => candidate.id === id && candidate.agent === agent)
  return profile ? { ...profile.env } : {}
}
