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
import type { Repo } from '../../../../../../shared/repository/repo-types'
import {
  openRepoCodexSession,
  parseCodexThreadReference
} from '@/lib/workspace/creation/open-repo-codex-session'

export function ResumeCodexSessionDialog({
  repo,
  open,
  onOpenChange
}: {
  repo: Repo
  open: boolean
  onOpenChange: (open: boolean) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [reference, setReference] = useState('')
  const [error, setError] = useState<string | null>(null)
  const field = useFieldError(error)
  const [submitting, setSubmitting] = useState(false)
  const close = (): void => {
    setError(null)
    onOpenChange(false)
  }

  const submit = async (): Promise<void> => {
    if (submitting) {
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
        setReference('')
        close()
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
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !submitting) {
          close()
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
          <DialogDescription>
            {t(
              'auto.components.sidebar.RepoHeaderProjectActionsMenuContent.resumeCodexDescription',
              'Paste a Codex thread link or thread ID to continue it in this project.'
            )}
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
          <Button type="button" variant="ghost" disabled={submitting} onClick={close}>
            {t('auto.components.sidebar.RepoHeaderProjectActionsMenuContent.cancel', 'Cancel')}
          </Button>
          <Button
            type="button"
            className="w-44"
            aria-busy={submitting}
            disabled={submitting}
            onClick={() => void submit()}
          >
            {submitting ? <LoadingSpinner className="size-4" /> : null}
            {submitting
              ? t(
                  'auto.components.sidebar.RepoHeaderProjectActionsMenuContent.resumeCodexConnecting',
                  'Connecting...'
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
