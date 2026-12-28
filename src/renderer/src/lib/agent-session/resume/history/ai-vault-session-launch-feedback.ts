import {
  aiVaultResumeUnsupportedMessage,
  resolveAiVaultSessionLaunchTarget
} from './ai-vault-session-launch-target'
import { toast } from 'sonner'
import { describeAiVaultResumeFailure } from '@/lib/agent-session/resume/history/ai-vault-resume-refusal'
import { translate } from '@/i18n/i18n'
import { agentLabel } from '../../../../../../shared/ai-vault/session-display/ai-vault-session-filters'
import type { AiVaultAgent } from '../../../../../../shared/ai-vault/contracts/ai-vault-types'
import type { CliConversationRowAgent } from '../../../../../../shared/agent-session/view/structured-agent-cli-conversation-adoption'
import { hasRuntimeRpcErrorCode } from '../../../../../../shared/remote-runtime/rpc/runtime-rpc-error-code'
import { agentSessionWriteFailureText } from '@/lib/agent-session/failure-text/agent-session-write-notice-text'
import { structuredLaunchFailure } from '@/lib/agent-session/launch/structured-agent-session-launch-failure'
import { cliConversationExitGuidance } from './cli-conversation-exit-guidance'
import { isWorkerTaskOpenRefusal, workerTaskOpenToastMessage } from './cli-chat-resume-worker-guard'

export function projectResumeUnconfirmedMessage(): string {
  return translate(
    'auto.components.sidebar.RepoHeaderProjectActionsMenuContent.resumeCodexUnconfirmed',
    'The host did not confirm the restore. Check the project window before trying again.'
  )
}

export function resumeFailureMessage(
  error: unknown,
  rowAgent: CliConversationRowAgent,
  fromProject: boolean
): string {
  const failure = structuredLaunchFailure(error)
  if (
    hasRuntimeRpcErrorCode(error, 'agent_session_conflict') ||
    failure?.code === 'agent_session_conflict'
  ) {
    return failure?.details?.reason === 'conversationHeldElsewhere' && !failure.owner
      ? cliConversationExitGuidance(rowAgent)
      : translate(
          'auto.components.right.sidebar.AiVaultPanel.resumeInChatConflict',
          'Another chat is already holding this conversation.'
        )
  }
  if (isWorkerTaskOpenRefusal(failure)) {
    return workerTaskOpenToastMessage()
  }
  if (
    failure?.code === 'agent_session_identity_required' &&
    failure.details?.reason === 'transcriptNotFound'
  ) {
    if (fromProject) {
      return translate(
        'auto.components.sidebar.RepoHeaderProjectActionsMenuContent.resumeCodexNotFound',
        'This host has no saved history for that thread. Open the project on the device that holds the Codex history. A link alone does not transfer it.'
      )
    }
    return translate(
      'components.native-chat.resumeInNewChat.notSavedYet',
      "{{agent}} hasn't saved this conversation yet. Try again after it replies.",
      { agent: agentLabel(rowAgent) }
    )
  }
  if (failure?.code === 'agent_session_identity_required' && failure.details?.otherFolder) {
    return agentSessionWriteFailureText(failure, 'read-history')
  }
  if (
    failure?.code === 'agent_session_identity_required' ||
    hasRuntimeRpcErrorCode(error, 'agent_session_identity_required')
  ) {
    return translate(
      'auto.components.right.sidebar.AiVaultPanel.resumeInChatTranscriptMissing',
      "This conversation's history could not be loaded, so it cannot be resumed in chat."
    )
  }
  return (
    failure?.causeText ??
    translate(
      'auto.components.right.sidebar.AiVaultPanel.resumeInChatFailed',
      'Could not resume this session in a new chat.'
    )
  )
}

export function notifyAiVaultSessionQueued(agent: AiVaultAgent): void {
  toast.success(
    translate(
      'auto.components.right.sidebar.AiVaultPanel.agentSessionQueued',
      '{{value0}} session queued',
      { value0: agentLabel(agent) }
    )
  )
}

export function notifyAiVaultSessionNoContinuationContext(): void {
  toast.error(
    translate(
      'components.agentSessionContinuation.noContext',
      'No session context is available to continue in a new session.'
    )
  )
}

export function notifyAiVaultSessionPreparationFailure(
  error: unknown,
  agent: AiVaultAgent,
  describeFailure: (message: string) => string = (message) => message
): void {
  const described = error instanceof Error ? new Error(describeFailure(error.message)) : error
  toast.error(describeAiVaultResumeFailure(described, agent))
}

export function resolveAiVaultSessionLaunchTargetOrNotify(
  args: Parameters<typeof resolveAiVaultSessionLaunchTarget>[0]
): Extract<ReturnType<typeof resolveAiVaultSessionLaunchTarget>, { status: 'ready' }> | null {
  const target = resolveAiVaultSessionLaunchTarget(args)
  if (target.status === 'missing') {
    toast.error(
      translate(
        'auto.components.right.sidebar.AiVaultPanel.openWorkspaceBeforeResuming',
        'Open a workspace before resuming a session.'
      )
    )
    return null
  }
  if (target.status === 'unsupported') {
    toast.error(aiVaultResumeUnsupportedMessage(target.targetStatus))
    return null
  }
  return target
}
