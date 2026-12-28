import { toast } from 'sonner'
import { agentActionSender } from '@/lib/workspace/ownership/owner-agent-action'
import { parseRoutableExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import type { ExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import { useAppStore } from '@/store/index'
import { CLI_CONVERSATION_ADOPTING_AGENTS } from '../../../../../../shared/agent-session/view/structured-agent-cli-conversation-adoption'
import type { CliConversationRowAgent } from '../../../../../../shared/agent-session/view/structured-agent-cli-conversation-adoption'
import { isLegacySharedCodexHome } from '../../../../../../shared/ai-vault/resume/ai-vault-resume-preparation'
import { prepareAiVaultSessionForResume } from '@/lib/agent-session/resume/history/ai-vault-session-resume-preparation'
import { adoptAgentSessionLaunchVerdict } from '@/lib/agent-session/launch/routing/agent-session-launch-plan'
import { activateAndRevealWorkspace } from '@/lib/workspace/activation/worktree-activation'
import { selectWorkspaceShown } from '@/lib/workspace/creation/worktree-creation-surface'
import {
  beginStructuredAgentSessionProvisionalLaunch,
  structuredLaunchOwner
} from '@/lib/agent-session/structured-agent-session-provisional-tab'
import { admitStructuredLaunchOnHost } from '@/lib/agent-session/launch/structured-agent-session-host-admission'
import { toRuntimeWorktreeSelector } from '@/runtime/rpc/targets/runtime-worktree-selector'
import {
  projectResumeUnconfirmedMessage,
  resumeFailureMessage
} from './ai-vault-session-launch-feedback'
import { activateAiVaultStructuredSession } from '@/lib/agent-session/open/activate-ai-vault-structured-session'
import { structuredLaunchConversationOwner } from '@/lib/agent-session/launch/structured-agent-session-launch-failure'
import { workspaceHasSleepingAgentSessions } from '@/lib/workspace/activation/worktree-agent-activation-gate'
import { resolveWebSessionVisibleTabId } from '@/runtime/web-session-tabs-sync/navigation/web-session-focus-intent'
import { watchChatOpenIntent } from '@/lib/agent-session/open/chat-open-intent'
import type { AiVaultSession } from '../../../../../../shared/ai-vault/contracts/ai-vault-types'

import type { TuiAgent } from '../../../../../../shared/agent-launch/catalog/tui-agent'
import type { StructuredAgentLaunchSettlement } from '@/lib/agent-session/launch/continuation/structured-agent-launch-settlement'
import type { NativeChatComposerFocusIntent } from '@/lib/text-input/focus/native-chat-composer-focus-intent'

/** A chat the resumed one takes the place of: it opens right after that tab. */
export type AiVaultChatReplacement = {
  afterTabId: string
  /** Told the new tab's id once it opens. */
  focusIntent: NativeChatComposerFocusIntent
  /** Returns false once the user navigated away so delayed preparation never steals focus. */
  current?: () => boolean
  /** Called once; null means no launch began. Return true to suppress the already-handled failure toast. */
  onSettled: (settlement: StructuredAgentLaunchSettlement | null) => boolean
}

export function activateAiVaultResumeWorkspace(
  workspaceId: string,
  executionHostId?: ExecutionHostId
): boolean {
  return (
    activateAndRevealWorkspace(workspaceId, executionHostId ? { executionHostId } : undefined) !==
    false
  )
}

type AiVaultSessionResumeReference = Pick<AiVaultSession, 'executionHostId' | 'sessionId'> &
  ({ prepared: true; source?: 'project' } | { source: 'project' })

type ResumeResult = { ok: true } | { ok: false; message?: string }

/** Adopt through the eligibility verdict; silent terminal fallback would hide actionable refusals. */
export async function resumeAiVaultSessionInNewChat(
  session: AiVaultSession | AiVaultSessionResumeReference,
  rowAgent: CliConversationRowAgent,
  worktreeId: string,
  requestId: string,
  replacing?: AiVaultChatReplacement
): Promise<ResumeResult> {
  const fromProject = 'source' in session && session.source === 'project'
  const failed = (error: unknown): ResumeResult => {
    const message = resumeFailureMessage(error, rowAgent, fromProject)
    if (!fromProject) {
      toast.error(message)
    }
    return { ok: false, message }
  }
  try {
    const recordingHost = parseRoutableExecutionHostId(session.executionHostId)
    // Both the project picker and the owner listener checked the host-qualified workspace.
    const workspaceOwner = structuredLaunchOwner(
      {
        route: 'structured-native-chat',
        executionHostId: 'filePath' in session ? undefined : session.executionHostId
      },
      worktreeId
    )
    if (
      !recordingHost ||
      recordingHost.kind === 'ssh' ||
      workspaceOwner?.executionHostId !== recordingHost.id
    ) {
      throw new Error('The conversation workspace is no longer on its recording host.')
    }
    const executionHostId = recordingHost.id
    // Only legacy shared homes need readying; the create picks the account, and its refusal names the owning chat.
    const prepared =
      'filePath' in session && isLegacySharedCodexHome(session.codexHome)
        ? prepareAiVaultSessionForResume(session)
        : session
    const send =
      !replacing && !('prepared' in session) && agentActionSender(worktreeId, executionHostId)
    if (send) {
      const { sessionId } = await prepared
      let message: string | undefined
      const sent = await send(
        {
          action: 'resume',
          agent: rowAgent,
          sessionId,
          source: fromProject ? 'project' : undefined
        },
        requestId,
        fromProject
          ? (reason, timeout) => {
              message = timeout ? projectResumeUnconfirmedMessage() : reason
            }
          : undefined
      )
      return sent ? { ok: true } : { ok: false, message }
    }
    const intent = replacing ? undefined : watchChatOpenIntent()
    try {
      const [preparedSession, agent] = await Promise.all([
        prepared,
        adoptingAgentOnHost(rowAgent, worktreeId, executionHostId)
      ])
      if (replacing?.current?.() === false) {
        replacing.onSettled(null)
        return { ok: false }
      }
      if (intent?.moved()) {
        return { ok: false }
      }
      const plan = adoptAgentSessionLaunchVerdict({
        route: 'structured-native-chat',
        requestId,
        agent,
        worktreeId,
        executionHostId,
        resumeFrom: { providerSessionId: preparedSession.sessionId }
      })
      const selection = useAppStore.getState()
      const waitForCreate = workspaceHasSleepingAgentSessions(selection, worktreeId)
      let openedTabId: string | null = null
      let dropOpenedTab = false
      const dropChat = (): void => {
        dropOpenedTab = true
        if (openedTabId) {
          const tabId = openedTabId
          openedTabId = null
          useAppStore.getState().closeUnifiedTab(tabId)
        }
      }
      const launch = beginStructuredAgentSessionProvisionalLaunch({
        plan,
        hooks: {},
        ...(replacing
          ? {
              afterTabId: replacing.afterTabId,
              focusIntent: replacing.focusIntent,
              ...(replacing.current ? { canOpenAdmitted: replacing.current } : {})
            }
          : {
              canOpenAdmitted: () => !intent?.moved(),
              onTabOpenSettled: (tabId) => {
                openedTabId = tabId
                if (dropOpenedTab) {
                  dropChat()
                }
              }
            }),
        beforeOpen: waitForCreate
          ? undefined
          : () => {
              if (replacing?.current?.() === false || intent?.moved()) {
                return false
              }
              if (
                !selectWorkspaceShown(useAppStore.getState(), worktreeId) ||
                structuredLaunchOwner({ route: 'structured-native-chat' }, worktreeId)
                  ?.executionHostId !== executionHostId
              ) {
                const activate = () =>
                  activateAndRevealWorkspace(worktreeId, {
                    executionHostId,
                    providesInitialSurface: true
                  }) !== false
                return intent ? intent.navigate(activate) : activate()
              }
              return true
            }
      })
      if (!launch) {
        replacing?.onSettled(null)
        return { ok: false }
      }
      const settlement = await launch.settlement
      const moved = intent?.moved() ?? false
      const state = useAppStore.getState()
      let selectionChanged = moved
      if (waitForCreate && !moved && !selectWorkspaceShown(state, worktreeId)) {
        const selectionUnchanged =
          state.activeWorktreeId === selection.activeWorktreeId &&
          state.activeWorkspaceExecutionHostId === selection.activeWorkspaceExecutionHostId &&
          state.activeView === selection.activeView &&
          state.worktreeNavHistory === selection.worktreeNavHistory &&
          state.worktreeNavHistoryIndex === selection.worktreeNavHistoryIndex &&
          resolveWebSessionVisibleTabId(state, selection.activeWorktreeId ?? '') ===
            resolveWebSessionVisibleTabId(selection, selection.activeWorktreeId ?? '')
        selectionChanged = !selectionUnchanged
        if (selectionUnchanged && settlement.kind === 'structured') {
          activateAiVaultResumeWorkspace(worktreeId, executionHostId)
        }
      }
      const handled = replacing?.onSettled(settlement) === true
      if (settlement.kind !== 'failed') {
        if (fromProject && settlement.kind === 'visibility-unknown') {
          return { ok: false, message: projectResumeUnconfirmedMessage() }
        }
        if (fromProject) {
          return { ok: settlement.kind === 'structured' }
        }
        return { ok: settlement.kind !== 'cancelled' }
      }
      if ((settlement.notified && !fromProject) || handled) {
        return { ok: false }
      }
      const owner = !replacing && structuredLaunchConversationOwner(settlement.error)
      if (owner) {
        if (selectionChanged) {
          dropChat()
          return { ok: false }
        }
        const openOwner = async (): Promise<boolean> => {
          const opened = await activateAiVaultStructuredSession(
            { structuredSession: owner },
            { retry: openOwner, onSuperseded: dropChat },
            workspaceOwner.target
          )
          if (opened || fromProject) {
            dropChat()
          }
          return opened
        }
        return { ok: await openOwner() }
      }
      if (fromProject) {
        dropChat()
      }
      return failed(settlement.error)
    } finally {
      intent?.stop()
    }
  } catch (error) {
    replacing?.onSettled(null)
    return failed(error)
  }
}

/** Try chats until one is not refused; an unreachable host keeps the requested chat so its launch reports the error. */
export async function adoptingAgentOnHost(
  rowAgent: CliConversationRowAgent,
  worktreeId: string,
  executionHostId?: ExecutionHostId
): Promise<TuiAgent> {
  const [first, ...rest] = CLI_CONVERSATION_ADOPTING_AGENTS[rowAgent]
  const owner = structuredLaunchOwner(
    { route: 'structured-native-chat', ...(executionHostId ? { executionHostId } : {}) },
    worktreeId
  )
  const selector = toRuntimeWorktreeSelector(worktreeId)
  let agent: TuiAgent = first
  for (const next of rest) {
    if (
      !owner ||
      (await admitStructuredLaunchOnHost(owner.target, selector, agent)).kind !== 'declined'
    ) {
      return agent
    }
    agent = next
  }
  return agent
}
