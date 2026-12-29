import { useLayoutEffect, useMemo, useRef } from 'react'
import { translate } from '../../i18n/mobile-i18n'
import { browserErrorMessage } from '../screencast/mobile-browser-frame-state'
import { createBrowserTouchController } from './browser-touch-controller'
import { browserTouch } from './mobile-browser-command-operations'
import type { WriteMobileClipboardFn } from './mobile-browser-streamed-clipboard'
import type { MobileBrowserCommandArgs } from './use-mobile-browser-commands'
import type { MobileBrowserPageInput } from './use-mobile-browser-page-input-queue'

export function useMobileBrowserTouch(
  { client, pageParams, touchInputId, onToast }: MobileBrowserCommandArgs,
  pageInput: MobileBrowserPageInput,
  writeClipboard: WriteMobileClipboardFn
) {
  const latest = useRef({ onToast, writeClipboard, touchInputId })
  useLayoutEffect(() => {
    latest.current = { onToast, writeClipboard, touchInputId }
    return () => {
      latest.current.touchInputId = null
    }
  }, [onToast, writeClipboard, touchInputId])

  return useMemo(() => {
    const base = pageParams()
    if (!client || !base || !touchInputId) {
      return null
    }
    return createBrowserTouchController(touchInputId, pageInput, async (input) => {
      const capture = input.type === 'touchStart' || input.type === 'touchEnd'
      try {
        const result = browserTouch.interpret(
          await browserTouch.request(
            client,
            { ...base, ...input, ...(capture ? { captureClipboard: true as const } : {}) },
            { timeoutMs: 5_000 }
          )
        )
        if (result.delivered && capture && latest.current.touchInputId === touchInputId) {
          await latest.current.writeClipboard(result)
        }
        return result.delivered
      } catch (error) {
        // A missing reply does not mean the touch missed. Never replay it as a click.
        if (input.type !== 'touchCancel' && latest.current.touchInputId === touchInputId) {
          latest.current.onToast(
            browserErrorMessage(
              error,
              translate(
                'session.useContentCreateActions.browserCommandFailed',
                'Browser command failed'
              )
            )
          )
        }
        return false
      }
    })
  }, [client, pageParams, touchInputId, pageInput])
}
