import type { BrowserTouchInput } from '../../../../src/shared/rpc-contract/browser/browser-extras-params'
import type { BrowserPoint } from './browser-touch-geometry'
import type { MobileBrowserPageInput } from './use-mobile-browser-page-input-queue'

type Finger = BrowserTouchInput['points'][number]
type Gesture = {
  id: number
  pending: BrowserTouchInput[]
  wake?: () => void
  finished: boolean
}

/** One ordered page-input step per gesture, with at most one unsent move between contact changes. */
export function createBrowserTouchController(
  touchInputId: string,
  pageInput: MobileBrowserPageInput,
  send: (input: BrowserTouchInput) => Promise<boolean>
) {
  const fingers = new Map<number, Finger>()
  const queued = new Set<Gesture>()
  let nextId = 0
  let current: Gesture | null = null

  const cancel = (): void => {
    fingers.clear()
    current = null
    for (const gesture of queued) {
      gesture.pending.length = 0
      gesture.finished = true
      gesture.wake?.()
    }
  }

  const run = async (gesture: Gesture): Promise<void> => {
    let started = false
    try {
      while (gesture.pending.length || !gesture.finished) {
        const input = gesture.pending.shift()
        if (!input) {
          await new Promise<void>((resolve) => {
            gesture.wake = resolve
          })
          gesture.wake = undefined
          continue
        }
        started = true
        if (!(await send(input))) {
          break
        }
        if (input.type === 'touchEnd' && input.points.length === 0) {
          started = false
        }
      }
    } finally {
      queued.delete(gesture)
      if (gesture === current) {
        current = null
        fingers.clear()
      }
      if (started) {
        await send({ type: 'touchCancel', points: [], gestureId: gesture.id, touchInputId })
      }
    }
  }

  const emit = (type: BrowserTouchInput['type'], points: Finger[]): void => {
    const gesture = current
    if (!gesture) {
      return
    }
    const last = gesture.pending.at(-1)
    if (type === 'touchMove' && last?.type === type) {
      last.points = points
    } else {
      gesture.pending.push({ type, points, gestureId: gesture.id, touchInputId })
    }
    if (!fingers.size) {
      gesture.finished = true
      current = null
    }
    gesture.wake?.()
  }

  const move = (pointerId: number, point: BrowserPoint): void => {
    const finger = fingers.get(pointerId)
    if (!finger || (finger.x === point.x && finger.y === point.y)) {
      return
    }
    fingers.set(pointerId, { ...point, id: finger.id })
    emit('touchMove', [...fingers.values()])
  }

  return {
    down(pointerId: number, point: BrowserPoint, primary: boolean): boolean {
      if (primary && current) {
        cancel()
      }
      if ((!primary && !current) || fingers.has(pointerId) || fingers.size >= 5) {
        return false
      }
      const used = new Set([...fingers.values()].map((finger) => finger.id))
      let id = 0
      while (used.has(id)) {
        id++
      }
      fingers.set(pointerId, { ...point, id })
      const first = !current
      const gesture = (current ??= { id: ++nextId, pending: [], finished: false })
      emit('touchStart', [...fingers.values()])
      if (first) {
        queued.add(gesture)
        void pageInput.queue([{ run: () => run(gesture) }])
      }
      return true
    },
    move,
    up(pointerId: number, point: BrowserPoint): void {
      move(pointerId, point)
      const finger = fingers.get(pointerId)
      if (finger) {
        fingers.delete(pointerId)
        // CDP releases all contacts for an empty list, otherwise just the named finger.
        emit('touchEnd', fingers.size ? [finger] : [])
      }
    },
    lost(pointerId: number): void {
      if (fingers.has(pointerId)) {
        cancel()
      }
    },
    cancel
  }
}
