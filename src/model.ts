import { attachment } from './attachments.ts'
import { tr } from './i18n.ts'
import { z } from 'zod'
export const idSchema = z.string().regex(/^SOH-\d{4,}$/)
export const phases = [
  'PENDING',
  'SETUP',
  'PLANNING',
  'DEVELOPING',
  'TESTING',
  'REVIEWING',
  'COMMITTING',
  'COMPLETED',
  'FAILED',
  'CANCELLED',
] as const
const cap = z.int().min(0).max(100)
export const settingsSchema = z.strictObject({ five: cap, week: cap })
export const preferencesSchema = settingsSchema.extend({
  autoResume: z.boolean().optional(),
})
export const extensionSchema = settingsSchema.extend({
  attempt: z.int().nonnegative(),
})
const counter = z
  .object({ last: z.number(), spent: z.number(), reset: z.number() })
  .optional()
export const taskSchema = z.strictObject({
  id: idSchema,
  budget: z
    .object({
      active: z.boolean().optional(),
      caps: settingsSchema,
      extensions: z
        .array(extensionSchema.extend({ at: z.number() }))
        .optional(),
      five: counter,
      week: counter,
    })
    .optional(),
  origin: z.enum(['codex', 'web', 'cli']).optional(),
  attachments: z.array(attachment).max(8).optional(),
  request: z.string().trim().min(1).max(20000),
  base: z.string().regex(/^[a-f0-9]{40}$/),
  phase: z.enum(phases),
  fixes: z.int().min(0).max(2),
  attempt: z.int().nonnegative(),
  quotaRetryAt: z.int().positive().optional(),
  hold: z.enum(['PAUSED', 'NEEDS_INPUT']).optional(),
  reason: z.string().optional(),
  plan: z.string().optional(),
  changes: z.string().optional(),
  review: z.string().optional(),
  feedback: z.string().optional(),
  tree: z.string().optional(),
  sourceApproved: z.string().optional(),
  sourceFiles: z.array(z.string()).optional(),
  approvedAt: z.number().optional(),
  commit: z
    .string()
    .regex(/^[a-f0-9]{40}$/)
    .optional(),
  rollback: z
    .strictObject({
      at: z.number(),
      branch: z.string(),
      reverse: z.string().optional(),
    })
    .optional(),
  checks: z.array(z.string()),
  answers: z.array(z.string()),
  files: z.array(z.string()),
})
export type Task = z.infer<typeof taskSchema>
export const roles = {
  conductor: ['ready', 'input'],
  developer: ['ready', 'input'],
  reviewer: ['approved', 'changes', 'input'],
} as const
export type Role = keyof typeof roles
export const response = (role: Role) =>
  z.strictObject({
    decision: z.enum(roles[role]),
    summary: z.string().trim().min(1),
  })
export type Reply = z.infer<ReturnType<typeof response>> & {
  changelog?: string
}
export function retry(t: Task, feedback: string) {
  t.feedback = feedback
  if (t.fixes === 2) {
    t.phase = 'FAILED'
    t.reason = tr('model.both_fix_attempts_have_been_used') + feedback
  } else {
    t.fixes++
    t.phase = 'DEVELOPING'
  }
}
