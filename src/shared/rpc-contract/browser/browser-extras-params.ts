import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { MouseButton, MouseXY } from './browser-params'
import { BrowserTarget, OptionalFiniteNumber } from '../rpc-param-primitives'

export const BrowserTouch = lazyZodSchema(() =>
  BrowserTarget.extend({
    page: z.string().min(1),
    touchInputId: z.string().min(1).max(128),
    gestureId: z.number().int().positive(),
    type: z.enum(['touchStart', 'touchMove', 'touchEnd', 'touchCancel']),
    points: z
      .array(z.object({ id: z.number().int().min(0).max(4), x: z.number(), y: z.number() }))
      .max(5),
    captureClipboard: z.literal(true).optional(),
    clipboardViewerId: z.string().min(1).max(128).optional()
  }).refine(({ type, points }) => {
    if (new Set(points.map((point) => point.id)).size !== points.length) {
      return false
    }
    if (type === 'touchCancel') {
      return points.length === 0
    }
    return type === 'touchEnd' ? points.length <= 1 : points.length > 0
  })
)

export type BrowserTouchInput = Pick<
  z.infer<typeof BrowserTouch>,
  'touchInputId' | 'gestureId' | 'type' | 'points'
>

export const MouseClick = lazyZodSchema(() =>
  MouseButton.merge(MouseXY).extend({
    radius: OptionalFiniteNumber,
    // The phone shows a tap's file picker refusal instead of replaying the tap as a press; old hosts strip it.
    fileChooserRefusal: z.literal(1).optional()
  })
)

// Host paths a viewer staged, dropped on the page at x, y as a file drag would.
export const DropFiles = lazyZodSchema(() =>
  MouseXY.extend({
    files: z.array(z.string().min(1)).min(1)
  })
)
