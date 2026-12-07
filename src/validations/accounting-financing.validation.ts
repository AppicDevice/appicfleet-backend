import { z } from 'zod'
import { FINANCE_AGREEMENT_TYPES } from '../constants/accounting.js'
import { currencySchema, objectIdSchema, paginationQuerySchema } from './common.validation.js'
import { instantSchema, moneySchema } from './vehicle.validation.js'

export const listFinancingQuerySchema = paginationQuerySchema.extend({
  organizationId: objectIdSchema.optional(),
  legalEntityId: objectIdSchema.optional(),
})

export const createAgreementBodySchema = z.object({
  organizationId: objectIdSchema.optional(),
  legalEntityId: objectIdSchema,
  branchId: objectIdSchema,
  agreementNumber: z.string().trim().min(1).max(40),
  agreementType: z.enum([
    FINANCE_AGREEMENT_TYPES.OWNED,
    FINANCE_AGREEMENT_TYPES.BORROWED,
    FINANCE_AGREEMENT_TYPES.FINANCED,
    FINANCE_AGREEMENT_TYPES.LEASED,
    FINANCE_AGREEMENT_TYPES.INVESTOR,
  ]),
  legalOwnerName: z.string().trim().min(1).max(200),
  counterpartyName: z.string().trim().max(200).optional(),
  principal: moneySchema,
  interestRatePercent: moneySchema.optional(),
  installmentCount: z.coerce.number().int().min(1).max(600),
  startsOn: instantSchema,
  vehicleId: objectIdSchema.optional(),
  currency: currencySchema.optional(),
  activate: z.boolean().optional(),
})

export const recordPaymentBodySchema = z.object({
  paymentAmount: moneySchema,
  paymentDate: instantSchema.optional(),
  post: z.boolean().optional(),
})

export const previewPaymentQuerySchema = z.object({
  paymentAmount: moneySchema,
})

export const createInvestorBodySchema = z.object({
  organizationId: objectIdSchema.optional(),
  legalEntityId: objectIdSchema,
  branchId: objectIdSchema,
  investorName: z.string().trim().min(1).max(200),
  investorReference: z.string().trim().max(80).optional(),
  sharePercent: moneySchema,
  vehicleId: objectIdSchema.optional(),
})

export type ListFinancingQuery = z.infer<typeof listFinancingQuerySchema>
export type CreateAgreementBody = z.infer<typeof createAgreementBodySchema>
export type RecordPaymentBody = z.infer<typeof recordPaymentBodySchema>
export type CreateInvestorBody = z.infer<typeof createInvestorBodySchema>
