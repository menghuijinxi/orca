import * as z from 'zod'
import { isChatAttachmentStorePath } from '../../../../../src/shared/native-chat/attachments/native-chat-text-attachment-references'

const fileShareOpenParamsSchema = z.union([
  z.strictObject({
    action: z.literal('open'),
    worktreeId: z.string().min(1),
    relativePath: z.string().min(1),
    executionHost: z.templateLiteral(['runtime:', z.string().min(1)]).optional()
  }),
  z.strictObject({
    action: z.literal('open'),
    attachmentPath: z.string().refine(isChatAttachmentStorePath),
    executionHost: z.templateLiteral(['runtime:', z.string().min(1)]).optional()
  }),
  z
    .strictObject({
      action: z.literal('open'),
      source: z.literal('terminalArtifact'),
      worktreeId: z.string().min(1),
      absolutePath: z.string().min(1),
      grantId: z.string().min(1),
      terminal: z.string().min(1).optional(),
      pathText: z.string().min(1).optional(),
      cwd: z.string().min(1).optional(),
      nativeChatTab: z.string().min(1).optional(),
      nativeChatSession: z.string().min(1).optional(),
      executionHost: z.templateLiteral(['runtime:', z.string().min(1)]).optional()
    })
    .refine(
      (params) => (params.nativeChatTab === undefined) === (params.nativeChatSession === undefined)
    )
])

export const fileShareParamsSchema = z.union([
  fileShareOpenParamsSchema,
  z.strictObject({ action: z.literal('cancel') })
])
export const fileShareResultSchema = z.strictObject({})

export type BridgeFileShareParams =
  z.infer<typeof fileShareOpenParamsSchema> extends infer Params
    ? Params extends { action: 'open' }
      ? Omit<Params, 'action'>
      : never
    : never
