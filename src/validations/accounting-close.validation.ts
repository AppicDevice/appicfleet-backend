import { z } from 'zod'
import { RECONCILIATION_TYPES } from '../constants/accounting.js'
import { objectIdSchema, paginationQuerySchema } from './common.validation.js'
import { enumInput, moneySchema, optionalText } from './vehicle.validation.js'

export const listCloseRunsQuerySchema = paginationQuerySchema.extend({
  organizationId: objectIdSchema.optional(),
  legalEntityId: objectIdSchema.optional(),
  fiscalPeriodId: objectIdSchema.optional(),
})

export const startCloseBodySchema = z.object({
  organizationId: objectIdSchema.optional(),
  legalEntityId: objectIdSchema,
  fiscalPeriodId: objectIdSchema,
  notes: optionalText(2000),
})

export const closeChecklistBodySchema = z.object({
  code: z.string().trim().min(1),
  done: z.boolean(),
  notes: optionalText(500),
})

export const closeReconciliationBodySchema = z.object({
  type: enumInput(Object.values(RECONCILIATION_TYPES)),
  label: z.string().trim().min(1).max(200),
  expectedBalance: moneySchema,
  actualBalance: moneySchema,
  notes: optionalText(1000),
})

export const unlockPeriodBodySchema = z.object({
  reason: z.string().trim().min(1).max(500),
})

export type ListCloseRunsQuery = z.infer<typeof listCloseRunsQuerySchema>
export type StartCloseBody = z.infer<typeof startCloseBodySchema>
export type CloseChecklistBody = z.infer<typeof closeChecklistBodySchema>
export type CloseReconciliationBody = z.infer<typeof closeReconciliationBodySchema>
