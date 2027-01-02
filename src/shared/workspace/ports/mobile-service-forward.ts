import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

export const SERVICE_FRAME_BYTES = 48 * 1024
export const MobileServiceConnectParams = lazyZodSchema(() =>
  z.strictObject({
    origin: z.string().max(320),
    localOrigin: z.string().max(64),
    token: z.string().uuid()
  })
)

export const MobileServiceWriteParams = lazyZodSchema(() =>
  z.strictObject({
    subscriptionId: z.string().uuid(),
    data: z
      .string()
      .max((4 * SERVICE_FRAME_BYTES) / 3)
      .base64()
      .optional(),
    ack: z
      .number()
      .int()
      .positive()
      .max(SERVICE_FRAME_BYTES * 8)
      .optional()
  })
)

export const MobileServiceCloseParams = lazyZodSchema(() =>
  z.strictObject({ subscriptionId: z.string().uuid() })
)
