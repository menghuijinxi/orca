import { getRepoExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { isFolderRepo } from '../../../../../shared/repository/repo-kind'
import type { Repo } from '../../../../../shared/repository/repo-types'
import {
  getRepoMainWorktreeId,
  worktreeIdsEqual,
  worktreeIdsShareCheckout
} from '../../../../../shared/worktree/id'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import { resumeAiVaultSessionInNewChat } from '@/lib/agent-session/resume/history/ai-vault-session-resume-in-chat-launch'
import { useAppStore } from '@/store'
import { appStoreActions } from '@/store/actions'
import { selectWorktreesByRepo } from '@/store/workspaces/catalog/workspace-record-fields'
import { translate } from '@/i18n/i18n'

const CODEX_THREAD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export function parseCodexThreadReference(value: string): string | null {
  const reference = value.trim()
  let threadId = reference
  if (/^codex:/i.test(reference)) {
    try {
      const url = new URL(reference)
      const match = /^\/([0-9a-f-]+)$/i.exec(url.pathname)
      if (
        url.protocol !== 'codex:' ||
        url.hostname !== 'threads' ||
        url.username ||
        url.password ||
        url.port ||
        url.search ||
        url.hash ||
        !match
      ) {
        return null
      }
      threadId = match[1]!
    } catch {
      return null
    }
  }
  return CODEX_THREAD_ID.test(threadId) ? threadId.toLowerCase() : null
}

function findProjectWorkspace(repo: Repo) {
  const executionHostId = getRepoExecutionHostId(repo)
  const mainWorktreeId = getRepoMainWorktreeId(repo)
  return (
    appStoreActions.getKnownWorktreeById(mainWorktreeId, executionHostId) ??
    selectWorktreesByRepo(useAppStore.getState())[repo.id]?.find(
      (candidate) =>
        candidate.hostId === executionHostId &&
        !candidate.isBare &&
        !candidate.isArchived &&
        (worktreeIdsEqual(candidate.id, mainWorktreeId) ||
          (isFolderRepo(repo) && worktreeIdsShareCheckout(candidate.id, mainWorktreeId)))
    )
  )
}

export async function openRepoCodexSession(repo: Repo, threadId: string) {
  const executionHostId = getRepoExecutionHostId(repo)
  let worktree = findProjectWorkspace(repo)
  if ((!worktree || worktree.unverified) && !isFolderRepo(repo)) {
    await appStoreActions.fetchWorktrees(repo.id, { executionHostId })
    worktree = findProjectWorkspace(repo)
  }
  if (!worktree || worktree.unverified || worktree.isBare || worktree.isArchived) {
    return {
      ok: false as const,
      message: translate(
        'threads.unavailable',
        'That workspace is unavailable. Choose another workspace.'
      )
    }
  }

  return resumeAiVaultSessionInNewChat(
    { executionHostId, sessionId: threadId, source: 'project' },
    'codex',
    worktree.id,
    createNonSecureContextUuid()
  )
}
