import { InvalidArgumentError, type RpcContext } from '../../core'
import { isPersonCaller } from '../orchestration/access/worker-approval-access'
import { omitChatNamingForNonDesktopCaller } from '../../../client/settings/runtime-client-settings-shape'

export type ProviderSettingsProjection = {
  chatNaming?: unknown
  agentProviderProfiles?: { agent: string; env: Record<string, string> }[]
  activeAgentProviderIds?: Partial<Record<string, string>>
  agentDefaultEnv?: Partial<Record<string, Record<string, string>>>
}

export const isLocalDesktopProviderSettingsCaller = (ctx: RpcContext): boolean =>
  ctx.clientKind === 'desktop' && ctx.caller?.kind === 'desktop' && ctx.plugin === undefined

export const isPairedDesktopPerson = (ctx: RpcContext): boolean =>
  ctx.callerScope?.kind === 'runtime-paired' &&
  !ctx.callerScope.browser &&
  ctx.caller?.kind === 'paired-device' &&
  isPersonCaller(ctx)

export function projectAgentProviderSettingsForCaller<T extends ProviderSettingsProjection>(
  settings: T,
  isLocalDesktopPerson: boolean
): T {
  if (isLocalDesktopPerson) {
    return settings
  }

  const profileEnvNames = new Map<string, Set<string>>()
  for (const profile of settings.agentProviderProfiles ?? []) {
    const names = profileEnvNames.get(profile.agent) ?? new Set<string>()
    for (const name of Object.keys(profile.env)) {
      names.add(name)
    }
    profileEnvNames.set(profile.agent, names)
  }
  const agentDefaultEnv = settings.agentDefaultEnv
    ? Object.fromEntries(
        Object.entries(settings.agentDefaultEnv).map(([agent, env]) => [
          agent,
          Object.fromEntries(
            Object.entries(env).filter(([name]) => !profileEnvNames.get(agent)?.has(name))
          )
        ])
      )
    : settings.agentDefaultEnv
  return {
    ...settings,
    agentProviderProfiles: settings.agentProviderProfiles?.map((profile) => ({
      ...profile,
      env: {}
    })),
    activeAgentProviderIds: {},
    ...(agentDefaultEnv !== undefined ? { agentDefaultEnv } : {})
  }
}

export function projectClientSettingsForCaller<T extends ProviderSettingsProjection>(
  settings: T,
  ctx: RpcContext
): T {
  const projected = isPairedDesktopPerson(ctx)
    ? settings
    : omitChatNamingForNonDesktopCaller(settings)
  return projectAgentProviderSettingsForCaller(projected, isLocalDesktopProviderSettingsCaller(ctx))
}

export function assertLocalDesktopProviderSettingsWrite(
  ctx: RpcContext,
  updates: Pick<ProviderSettingsProjection, 'agentProviderProfiles' | 'activeAgentProviderIds'>
): void {
  if (
    (updates.agentProviderProfiles !== undefined || updates.activeAgentProviderIds !== undefined) &&
    !isLocalDesktopProviderSettingsCaller(ctx)
  ) {
    throw new InvalidArgumentError('Change agent providers from the local Orca desktop app.')
  }
}
