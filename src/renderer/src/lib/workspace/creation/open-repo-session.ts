import { toast } from 'sonner'
import { getRepoExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { isGitRepoKind } from '../../../../../shared/repository/repo-kind'
import type { Repo } from '../../../../../shared/repository/repo-types'
import { getRepoMainWorktreeId } from '../../../../../shared/worktree/id'
import { composeWorktreeHostIdentity } from '../../../../../shared/worktree/host-qualified-identity'
import { cancelPendingBotThreadOpen } from '@/lib/agent-session/open/bot-thread-open-lifecycle'
import { watchChatOpenIntent } from '@/lib/agent-session/open/chat-open-intent'
import { useAppStore } from '@/store'
import { selectWorktreesByRepo } from '@/store/workspaces/catalog/workspace-record-fields'
import { translate } from '@/i18n/i18n'
import { startThread } from '@/components/sidebar/threads/start-thread'

const pendingRepoSessions = new Set<string>()

/** Start a fresh agent session in the project's existing main checkout. */
export function openRepoSession(repo: Repo): void {
  if (!isGitRepoKind(repo)) {
    return
  }
  const state = useAppStore.getState()
  const hostId = getRepoExecutionHostId(repo)
  const worktreeId = getRepoMainWorktreeId(repo)
  const worktree =
    state.getKnownWorktreeById(worktreeId, hostId) ??
    selectWorktreesByRepo(state)[repo.id]?.find(
      (candidate) => candidate.id === worktreeId && candidate.hostId === hostId
    )
  if (!worktree || worktree.isBare) {
    toast.error(
      translate('threads.unavailable', 'That workspace is unavailable. Choose another workspace.')
    )
    return
  }

  const requestKey = composeWorktreeHostIdentity(hostId, worktree.id)
  if (pendingRepoSessions.has(requestKey)) {
    return
  }
  pendingRepoSessions.add(requestKey)
  cancelPendingBotThreadOpen()
  const intent = watchChatOpenIntent()
  void startThread({ id: worktree.id, hostId }, () => intent.moved())
    .catch((error: unknown) => {
      if (!intent.moved()) {
        toast.error(
          error instanceof Error
            ? error.message
            : translate('threads.error', 'Could not start thread')
        )
      }
    })
    .finally(() => {
      intent.stop()
      pendingRepoSessions.delete(requestKey)
    })
}
