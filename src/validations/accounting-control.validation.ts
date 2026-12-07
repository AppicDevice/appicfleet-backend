import { z } from 'zod'
import {
  JOURNAL_TYPES,
  RECURRING_JOURNAL_FREQUENCIES,
  RECURRING_JOURNAL_STATUSES,
} from '../constants/accounting.js'
import { objectIdSchema, paginationQuerySchema } from './common.validation.js'
import { enumInput, instantSchema, optionalText } from './vehicle.validation.js'
import { journalLineSchema } from './accounting.validation.js'

const journalTypeInput = enumInput(Object.values(JOURNAL_TYPES))
const frequencyInput = enumInput(Object.values(RECURRING_JOURNAL_FREQUENCIES))
const recurringStatusInput = enumInput(Object.values(RECURRING_JOURNAL_STATUSES))

export const openingBalanceBodySchema = z.object({
  organizationId: objectIdSchema.optional(),
  legalEntityId: objectIdSchema,
  branchId: objectIdSchema,
  fiscalYearId: objectIdSchema,
  accountingDate: instantSchema.optional(),
  description: optionalText(2000),
  reference: optionalText(120),
  currency: z.string().trim().length(3).optional(),
  equityAccountId: objectIdSchema.optional(),
  lines: z.array(journalLineSchema).min(1).max(200),
})

export const listRecurringQuerySchema = paginationQuerySchema.extend({
  organizationId: objectIdSchema.optional(),
  legalEntityId: objectIdSchema.optional(),
  status: recurringStatusInput.optional(),
})

export const createRecurringBodySchema = z.object({
  organizationId: objectIdSchema.optional(),
  legalEntityId: objectIdSchema,
  branchId: objectIdSchema,
  name: z.string().trim().min(1).max(160),
  description: z.string().trim().min(1).max(2000),
  journalType: journalTypeInput.optional(),
  frequency: frequencyInput.optional(),
  dayOfMonth: z.number().int().min(1).max(28).optional(),
  currency: z.string().trim().length(3).optional(),
  autoPost: z.boolean().optional(),
  nextRunDate: instantSchema,
  lines: z.array(journalLineSchema).min(2).max(200),
})

export const recurringStatusBodySchema = z.object({
  status: recurringStatusInput,
})

export const runRecurringBodySchema = z.object({
  accountingDate: instantSchema.optional(),
  force: z.boolean().optional(),
})

export const runDueRecurringQuerySchema = z.object({
  organizationId: objectIdSchema.optional(),
  asOf: instantSchema.optional(),
})
