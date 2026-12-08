import { z } from 'zod'
import {
  CRM_QUOTE_SORT_FIELDS,
  CRM_QUOTE_STATUSES,
  LEAD_SORT_FIELDS,
  LEAD_SOURCES,
  LEAD_STAGES,
} from '../constants/crm.js'
import { objectIdSchema, paginationQuerySchema, currencySchema } from './common.validation.js'
import { enumInput, instantSchema, moneySchema, optionalText } from './vehicle.validation.js'

const leadStageInput = enumInput(Object.values(LEAD_STAGES))
const leadSourceInput = enumInput(Object.values(LEAD_SOURCES))
const quoteStatusInput = enumInput(Object.values(CRM_QUOTE_STATUSES))

export const listLeadsQuerySchema = paginationQuerySchema.extend({
  organizationId: objectIdSchema.optional(),
  stage: leadStageInput.optional(),
  source: leadSourceInput.optional(),
  branchId: objectIdSchema.optional(),
  ownerUserId: objectIdSchema.optional(),
  customerId: objectIdSchema.optional(),
  sort: z.enum(LEAD_SORT_FIELDS).optional(),
  order: z.enum(['asc', 'desc']).optional(),
})

export const createLeadBodySchema = z.object({
  organizationId: objectIdSchema.optional(),
  branchId: objectIdSchema,
  legalEntityId: objectIdSchema.optional(),
  source: leadSourceInput.optional(),
  contactName: z.string().trim().min(2).max(200),
  email: z.string().trim().email().max(200).optional().or(z.literal('')),
  phone: optionalText(40),
  companyName: optionalText(200),
  customerId: objectIdSchema.optional(),
  ownerUserId: objectIdSchema.optional(),
  currency: currencySchema.optional(),
  expectedValue: moneySchema.optional(),
  notes: optionalText(4000),
  websiteReady: z.boolean().optional(),
  externalReference: optionalText(120),
})

export const updateLeadBodySchema = z
  .object({
    contactName: z.string().trim().min(2).max(200).optional(),
    email: z.string().trim().email().max(200).optional().or(z.literal('')),
    phone: optionalText(40),
    companyName: optionalText(200),
    customerId: objectIdSchema.optional().nullable(),
    ownerUserId: objectIdSchema.optional(),
    currency: currencySchema.optional(),
    expectedValue: moneySchema.optional().or(z.literal('')),
    notes: optionalText(4000),
    websiteReady: z.boolean().optional(),
  })
  .refine((body) => Object.keys(body).length > 0, { message: 'Provide at least one field to update.' })

export const moveLeadStageBodySchema = z.object({
  stage: leadStageInput,
  lostReason: optionalText(500),
})

export const listQuotesQuerySchema = paginationQuerySchema.extend({
  organizationId: objectIdSchema.optional(),
  status: quoteStatusInput.optional(),
  leadId: objectIdSchema.optional(),
  branchId: objectIdSchema.optional(),
  sort: z.enum(CRM_QUOTE_SORT_FIELDS).optional(),
  order: z.enum(['asc', 'desc']).optional(),
})

export const createQuoteBodySchema = z.object({
  currency: currencySchema.optional(),
  lines: z
    .array(
      z.object({
        description: z.string().trim().min(1).max(500),
        quantity: z.coerce.number().int().min(0).max(1_000_000),
        unitAmount: moneySchema,
      }),
    )
    .min(1)
    .max(100),
  validUntil: instantSchema.optional(),
  notes: optionalText(4000),
})

export const rejectQuoteBodySchema = z.object({
  reason: z.string().trim().min(2).max(500),
})

export const createFollowupBodySchema = z.object({
  dueAt: instantSchema,
  notes: z.string().trim().min(2).max(2000),
  assignedUserId: objectIdSchema.optional(),
})

export const upsertTargetBodySchema = z.object({
  organizationId: objectIdSchema.optional(),
  branchId: objectIdSchema,
  legalEntityId: objectIdSchema.optional(),
  periodKey: z.string().trim().regex(/^\d{4}-\d{2}$/, 'Use YYYY-MM'),
  ownerUserId: objectIdSchema,
  currency: currencySchema.optional(),
  targetAmount: moneySchema,
  notes: optionalText(2000),
})

export const listTargetsQuerySchema = paginationQuerySchema.extend({
  organizationId: objectIdSchema.optional(),
  periodKey: z.string().trim().regex(/^\d{4}-\d{2}$/).optional(),
  ownerUserId: objectIdSchema.optional(),
  branchId: objectIdSchema.optional(),
})

export const leadQuoteParamsSchema = z.object({
  id: objectIdSchema,
  quoteId: objectIdSchema.optional(),
})

export type ListLeadsQuery = z.infer<typeof listLeadsQuerySchema>
export type CreateLeadBody = z.infer<typeof createLeadBodySchema>
export type UpdateLeadBody = z.infer<typeof updateLeadBodySchema>
export type MoveLeadStageBody = z.infer<typeof moveLeadStageBodySchema>
export type ListQuotesQuery = z.infer<typeof listQuotesQuerySchema>
export type CreateQuoteBody = z.infer<typeof createQuoteBodySchema>
export type RejectQuoteBody = z.infer<typeof rejectQuoteBodySchema>
export type CreateFollowupBody = z.infer<typeof createFollowupBodySchema>
export type UpsertTargetBody = z.infer<typeof upsertTargetBodySchema>
export type ListTargetsQuery = z.infer<typeof listTargetsQuerySchema>
