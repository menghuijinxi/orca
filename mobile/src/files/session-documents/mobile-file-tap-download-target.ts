import type { RuntimeNativeChatFileContext } from '../../../../src/shared/native-chat/file-access/native-chat-file-context'
import type { BridgeFileShareParams } from '../../mobile-web-shell/bridge/native-capabilities/bridge-file-share-verb'
import {
  createMobileFilePreviewHref,
  type MobileFilePreviewHref
} from '../preview/mobile-file-preview-route'

export function terminalArtifactFileShareTarget(input: {
  worktreeId: string
  absolutePath: string
  grantId: string
  terminalHandle?: string | null
  pathText: string
  cwd?: string | null
  nativeChatContext?: RuntimeNativeChatFileContext | null
}): BridgeFileShareParams {
  return {
    source: 'terminalArtifact',
    worktreeId: input.worktreeId,
    absolutePath: input.absolutePath,
    grantId: input.grantId,
    ...(input.terminalHandle ? { terminal: input.terminalHandle } : {}),
    pathText: input.pathText,
    ...(input.cwd ? { cwd: input.cwd } : {}),
    ...(input.nativeChatContext
      ? {
          nativeChatTab: input.nativeChatContext.tabId,
          nativeChatSession: input.nativeChatContext.sessionId
        }
      : {})
  }
}

export function terminalArtifactFilePreviewHref(input: {
  hostId: string
  worktreeId: string
  absolutePath: string
  grantId: string
  pathText: string
  cwd?: string | null
  terminalHandle?: string | null
  nativeChatContext?: RuntimeNativeChatFileContext | null
  name?: string
  line: number | null
  column: number | null
  worktreeName?: string
}): MobileFilePreviewHref {
  return createMobileFilePreviewHref({
    hostId: input.hostId,
    worktreeId: input.worktreeId,
    source: 'terminalArtifact',
    absolutePath: input.absolutePath,
    grantId: input.grantId,
    pathText: input.pathText,
    ...(input.cwd && input.cwd.trim() ? { cwd: input.cwd } : {}),
    ...(input.terminalHandle && input.terminalHandle.trim()
      ? { terminal: input.terminalHandle }
      : {}),
    ...(input.nativeChatContext
      ? {
          nativeChatTab: input.nativeChatContext.tabId,
          nativeChatSession: input.nativeChatContext.sessionId
        }
      : {}),
    ...(input.name ? { name: input.name } : {}),
    ...(input.line !== null ? { line: String(input.line) } : {}),
    ...(input.column !== null ? { column: String(input.column) } : {}),
    ...(input.worktreeName ? { worktreeName: input.worktreeName } : {})
  })
}
