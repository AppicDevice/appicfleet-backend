import { z } from 'zod'
import {
  ADJUSTMENT_SOURCE_MODULES,
  ADJUSTMENT_SOURCE_TYPES,
  ADJUSTMENT_STATUSES,
  ADJUSTMENT_TYPES,
} from '../constants/financial-adjustments.js'
import { objectIdSchema, paginationQuerySchema } from './common.validation.js'
import { enumInput, instantSchema, moneySchema, optionalText } from './vehicle.validation.js'

const lineSchema = z.object({
  description: z.string().trim().min(1).max(500),
  quantity: z.coerce.number().int().positive(),
  unitPrice: moneySchema,
  discountAmount: moneySchema.optional(),
  taxRatePercent: moneySchema.optional(),
  taxCode: z.string().trim().max(32).optional(),
  taxTreatment: z.string().trim().max(32).optional(),
  taxCategory: z.string().trim().max(64).optional(),
  originalInvoiceLineId: objectIdSchema.optional(),
  currentCreditAmount: moneySchema.optional(),
})

export const listAdjustmentsQuerySchema = paginationQuerySchema.extend({
  organizationId: objectIdSchema.optional(),
  status: enumInput(Object.values(ADJUSTMENT_STATUSES)).optional(),
  adjustmentType: z.string().trim().max(240).optional(),
  branchId: objectIdSchema.optional(),
  legalEntityId: objectIdSchema.optional(),
  customerId: objectIdSchema.optional(),
  supplierId: objectIdSchema.optional(),
  contractId: objectIdSchema.optional(),
  vehicleId: objectIdSchema.optional(),
  reasonCode: z.string().trim().max(64).optional(),
  currency: z.string().trim().length(3).optional(),
  documentFrom: instantSchema.optional(),
  documentTo: instantSchema.optional(),
  order: z.enum(['asc', 'desc']).optional(),
})

export const createAdjustmentBodySchema = z.object({
  organizationId: objectIdSchema.optional(),
  adjustmentType: enumInput(Object.values(ADJUSTMENT_TYPES)),
  sourceModule: enumInput(Object.values(ADJUSTMENT_SOURCE_MODULES)).optional(),
  sourceType: enumInput(Object.values(ADJUSTMENT_SOURCE_TYPES)).optional(),
  sourceId: z.string().trim().max(64).optional(),
  invoiceId: objectIdSchema.optional(),
  supplierId: objectIdSchema.optional(),
  vendorBillId: objectIdSchema.optional(),
  customerId: objectIdSchema.optional(),
  contractId: objectIdSchema.optional(),
  vehicleId: objectIdSchema.optional(),
  reasonCode: z.string().trim().max(64).optional(),
  description: z.string().trim().min(3).max(2000),
  notes: optionalText(2000),
  issueDate: instantSchema.optional(),
  idempotencyKey: z.string().trim().min(8).max(128).optional(),
  additionalTaxableConsideration: z.boolean().optional(),
  lines: z.array(lineSchema).min(1),
})

export const updateAdjustmentBodySchema = z
  .object({
    description: z.string().trim().min(3).max(2000).optional(),
    notes: optionalText(2000),
    reasonCode: z.string().trim().max(64).optional(),
    lines: z.array(lineSchema).optional(),
  })
  .refine((value) => Object.values(value).some((item) => item !== undefined), {
    message: 'Provide at least one field',
  })

export const reasonBodySchema = z.object({
  reason: z.string().trim().min(3).max(500),
  comments: z.string().trim().max(2000).optional(),
})

export const approveBodySchema = z.object({
  comments: z.string().trim().max(2000).optional(),
})

export const allocateBodySchema = z.object({
  targetDocumentType: z.string().trim().min(2).max(32),
  targetDocumentId: objectIdSchema,
  amount: moneySchema,
})

export const refundFromAdjustmentBodySchema = z.object({
  amount: moneySchema,
  reason: z.string().trim().min(3).max(500),
  idempotencyKey: z.string().trim().min(8).max(128),
})

export const supplierCreditBodySchema = z.object({
  supplierDocumentNumber: z.string().trim().min(1).max(64),
  acknowledgementStatus: z.string().trim().max(32).optional(),
})

export type ListAdjustmentsQuery = z.infer<typeof listAdjustmentsQuerySchema>
export type CreateAdjustmentBody = z.infer<typeof createAdjustmentBodySchema>
export type UpdateAdjustmentBody = z.infer<typeof updateAdjustmentBodySchema>
