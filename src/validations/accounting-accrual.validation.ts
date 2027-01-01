import { z } from 'zod'
import { objectIdSchema, paginationQuerySchema } from './common.validation.js'
import { currencySchema } from './common.validation.js'
import { instantSchema, moneySchema, optionalText } from './vehicle.validation.js'

export const listAccrualsQuerySchema = paginationQuerySchema.extend({
  organizationId: objectIdSchema.optional(),
  legalEntityId: objectIdSchema.optional(),
})

export const createAccrualBodySchema = z.object({
  organizationId: objectIdSchema.optional(),
  legalEntityId: objectIdSchema,
  branchId: objectIdSchema,
  description: z.string().trim().min(1).max(2000),
  totalAmount: moneySchema,
  startDate: instantSchema,
  endDate: instantSchema,
  contractId: objectIdSchema.optional(),
  vehicleId: objectIdSchema.optional(),
  assignmentId: objectIdSchema.optional(),
  currency: currencySchema.optional(),
  activate: z.boolean().optional(),
})

export const recognizeAccrualBodySchema = z.object({
  from: instantSchema,
  to: instantSchema,
  post: z.boolean().optional(),
})

export const previewAccrualQuerySchema = z.object({
  from: instantSchema,
  to: instantSchema,
})

export const revenueConceptsQuerySchema = z.object({
  organizationId: objectIdSchema.optional(),
  legalEntityId: objectIdSchema,
})

export type ListAccrualsQuery = z.infer<typeof listAccrualsQuerySchema>
export type CreateAccrualBody = z.infer<typeof createAccrualBodySchema>
export type RecognizeAccrualBody = z.infer<typeof recognizeAccrualBodySchema>
export type RevenueConceptsQuery = z.infer<typeof revenueConceptsQuerySchema>
