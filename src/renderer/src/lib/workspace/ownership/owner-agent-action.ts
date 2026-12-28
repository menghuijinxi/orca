import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { structuredAgentSessionTabId } from '../../../../../shared/agent-session/view/chat-pane-address'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import type { ForegroundAgentAction } from '../../../../../shared/window-ownership/window-ownership-agent-launch'
import * as windows from './window-ownership-client'

/** Only local callers continue. Never replay a routed launch after a timeout. */
export function agentActionSender(key: string, hostId?: ExecutionHostId, sessionId?: string) {
  const owner = windows.ownerWindowKeyOfWorkspace(key, hostId)
  const tabId = sessionId ? structuredAgentSessionTabId(sessionId) : undefined
  const target = tabId ? windows.ownerWindowKeyOfTab(key, tabId, hostId) : owner
  if (
    target === windows.currentWindowKey() ||
    (target === owner && windows.isCurrentTabWindowWorkspace(key, hostId))
  ) {
    return null
  }
  const workspace = windows.workspaceRefForRenderer(key, hostId)
  return async (
    action: ForegroundAgentAction,
    requestId = createNonSecureContextUuid(),
    onFailure?: (message: string, timeout: boolean) => void
  ) => {
    const api = window.api.ownership
    const delivery =
      target !== owner
        ? api?.select(workspace, { focus: true, tabId })
        : api?.launchAgent({ requestId, workspace, payload: { kind: 'foreground', ...action } })
    const result = await delivery?.catch(() => null)
    if (!result?.ok) {
      const message = result && 'message' in result ? result.message : undefined
      const reason =
        message ||
        translate(
          'auto.components.automations.AutomationsPage.e1bf9b1512',
          'Workspace is not available.'
        )
      if (onFailure) {
        onFailure(reason, !!result && 'code' in result && result.code === 'timeout')
      } else {
        toast.error(reason)
      }
    }
    return !!result?.ok
  }
}
