import type { MobileMediaDownloadTarget } from '../../files/media/mobile-file-media-download'
import type { MobileTerminalArtifactPreviewSource } from '../../files/terminal-artifacts/mobile-terminal-artifact-grant-refresh'

export type HostFileRequest =
  | { worktreeId: string; relativePath: string; executionHost?: `runtime:${string}` }
  | { attachmentPath: string; executionHost?: `runtime:${string}` }
  | {
      source: 'terminalArtifact'
      worktreeId: string
      absolutePath: string
      grantId: string
      terminal?: string
      pathText?: string
      cwd?: string
      nativeChatTab?: string
      nativeChatSession?: string
      executionHost?: `runtime:${string}`
    }

export function hostFileRequestPath(request: HostFileRequest): string {
  return 'attachmentPath' in request
    ? request.attachmentPath
    : 'relativePath' in request
      ? request.relativePath
      : request.absolutePath
}

export function nativeHostFileMediaTarget(
  request: Exclude<HostFileRequest, { attachmentPath: string }>
): { target: MobileMediaDownloadTarget; key: string } {
  if ('source' in request) {
    const artifact: MobileTerminalArtifactPreviewSource = {
      source: 'terminalArtifact',
      worktreeId: request.worktreeId,
      absolutePath: request.absolutePath,
      grantId: request.grantId,
      ...(request.terminal ? { terminalHandle: request.terminal } : {}),
      ...(request.pathText ? { pathText: request.pathText } : {}),
      ...(request.cwd ? { cwd: request.cwd } : {}),
      ...(request.nativeChatTab && request.nativeChatSession
        ? {
            nativeChatContext: {
              tabId: request.nativeChatTab,
              sessionId: request.nativeChatSession
            }
          }
        : {})
    }
    return {
      target: { source: 'terminalArtifact', artifact },
      key: JSON.stringify([
        artifact.source,
        artifact.worktreeId,
        artifact.absolutePath,
        artifact.grantId,
        request.executionHost ?? ''
      ])
    }
  }
  return {
    target: { worktreeId: request.worktreeId, relativePath: request.relativePath },
    key: JSON.stringify([
      'worktree',
      request.worktreeId,
      request.relativePath,
      request.executionHost ?? ''
    ])
  }
}
