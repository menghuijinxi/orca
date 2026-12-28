import React, { useState } from 'react'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useFieldError } from '@/components/ui/field-error'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStoreFields } from '@/store/use-app-store-keys'
import {
  EXECUTION_HOST_LABEL_FIELDS,
  selectExecutionHostDisplayLabel
} from '@/runtime/hosts/display/execution-host-display-label'
import { useOfflineRuntimeHostLabel } from '@/runtime/hosts/connections/use-offline-runtime-host'
import {
  getRepoExecutionHostId,
  parseRoutableExecutionHostId
} from '../../../../../../shared/execution-host/execution-host'
import type { Repo } from '../../../../../../shared/repository/repo-types'
import {
  openRepoCodexSession,
  parseCodexThreadReference
} from '@/lib/workspace/creation/open-repo-codex-session'

export const ResumeCodexContext = React.createContext<((repo: Repo) => void) | null>(null)

// An activated workspace can scroll its virtualized header out of the list before import settles.
export function ResumeCodexProvider({
  children
}: {
  children: React.ReactNode
}): React.JSX.Element {
  const [repo, setRepo] = useState<Repo | null>(null)
  return (
    <ResumeCodexContext.Provider value={setRepo}>
      {children}
      {repo ? <ResumeCodexSessionDialog repo={repo} onClose={() => setRepo(null)} /> : null}
    </ResumeCodexContext.Provider>
  )
}

function ResumeCodexSessionDialog({
  repo,
  onClose
}: {
  repo: Repo
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const hostId = getRepoExecutionHostId(repo)
  const target = parseRoutableExecutionHostId(hostId)
  const host = useAppStoreFields(EXECUTION_HOST_LABEL_FIELDS, (state) =>
    selectExecutionHostDisplayLabel(state, hostId, { t })
  )
  const offline = useOfflineRuntimeHostLabel(
    target?.kind === 'runtime' ? target.environmentId : null
  )
  const [reference, setReference] = useState('')
  const [error, setError] = useState<string | null>(null)
  const field = useFieldError(
    offline
      ? t(
          'auto.components.sidebar.RepoHeaderProjectActionsMenuContent.resumeCodexOffline',
          '{{host}} is offline. Reconnect to load Codex history.',
          { host: offline }
        )
      : error
  )
  const [submitting, setSubmitting] = useState(false)

  const submit = async (): Promise<void> => {
    if (submitting || offline) {
      return
    }
    const threadId = parseCodexThreadReference(reference)
    if (!threadId) {
      setError(
        t(
          'auto.components.sidebar.RepoHeaderProjectActionsMenuContent.resumeCodexInvalid',
          'Enter a valid Codex thread ID or codex://threads link.'
        )
      )
      return
    }
    const fallback = t(
      'auto.components.sidebar.RepoHeaderProjectActionsMenuContent.resumeCodexFailed',
      'Could not start the session. Check the project window and try again.'
    )
    setError(null)
    setSubmitting(true)
    try {
      const result = await openRepoCodexSession(repo, threadId)
      if (result.ok) {
        onClose()
      } else {
        setError(result.message ?? fallback)
      }
    } catch {
      setError(fallback)
    }
    setSubmitting(false)
  }

  return (
    <Dialog
      open
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !submitting) {
          onClose()
        }
      }}
    >
      <DialogContent
        size="form"
        busy={submitting}
        onKeyDown={(event) => event.stopPropagation()}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
      >
        <DialogHeader>
          <DialogTitle>
            {t(
              'auto.components.sidebar.RepoHeaderProjectActionsMenuContent.resumeCodexTitle',
              'Continue a Codex session'
            )}
          </DialogTitle>
          <DialogDescription className="break-words" aria-live="polite">
            {t(
              'auto.components.sidebar.RepoHeaderProjectActionsMenuContent.resumeCodexDescription',
              'Codex history on {{host}}',
              { host }
            )}
            <span className="block break-all">{repo.path}</span>
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <Label htmlFor="resume-codex-thread">
            {t(
              'auto.components.sidebar.RepoHeaderProjectActionsMenuContent.resumeCodexLabel',
              'Codex thread'
            )}
          </Label>
          <Input
            id="resume-codex-thread"
            autoFocus
            disabled={submitting}
            value={reference}
            placeholder={t(
              'auto.components.sidebar.RepoHeaderProjectActionsMenuContent.resumeCodexPlaceholder',
              'codex://threads/...'
            )}
            {...field.props}
            onChange={(event) => {
              setReference(event.target.value)
              setError(null)
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                event.preventDefault()
                void submit()
              }
            }}
          />
          {field.hint}
        </div>
        <DialogFooter>
          <Button type="button" variant="ghost" disabled={submitting} onClick={onClose}>
            {t('auto.components.sidebar.RepoHeaderProjectActionsMenuContent.cancel', 'Cancel')}
          </Button>
          <Button
            type="button"
            className="w-44"
            aria-busy={submitting}
            disabled={submitting || !!offline}
            onClick={() => void submit()}
          >
            {submitting ? <LoadingSpinner className="size-4" /> : null}
            {submitting
              ? t(
                  'auto.components.sidebar.RepoHeaderProjectActionsMenuContent.resumeCodexConnecting',
                  'Restoring history...'
                )
              : t(
                  'auto.components.sidebar.RepoHeaderProjectActionsMenuContent.resumeCodex',
                  'Continue Codex session'
                )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
