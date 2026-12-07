import { z } from 'zod'
import { DEPRECIATION_METHODS } from '../constants/accounting.js'
import { currencySchema, objectIdSchema, paginationQuerySchema } from './common.validation.js'
import { instantSchema, moneySchema } from './vehicle.validation.js'

export const listAssetsQuerySchema = paginationQuerySchema.extend({
  organizationId: objectIdSchema.optional(),
  legalEntityId: objectIdSchema.optional(),
})

export const createAssetBodySchema = z.object({
  organizationId: objectIdSchema.optional(),
  legalEntityId: objectIdSchema,
  branchId: objectIdSchema,
  assetNumber: z.string().trim().min(1).max(40),
  name: z.string().trim().min(1).max(200),
  cost: moneySchema,
  residualValue: moneySchema,
  usefulLifeMonths: z.coerce.number().int().min(1).max(600),
  method: z.enum([DEPRECIATION_METHODS.STRAIGHT_LINE, DEPRECIATION_METHODS.DECLINING_BALANCE]).optional(),
  decliningRatePercent: moneySchema.optional(),
  availableForUseDate: instantSchema,
  vehicleId: objectIdSchema.optional(),
  currency: currencySchema.optional(),
  activate: z.boolean().optional(),
})

export const updateAssetBodySchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  residualValue: moneySchema.optional(),
  usefulLifeMonths: z.coerce.number().int().min(1).max(600).optional(),
  decliningRatePercent: moneySchema.optional(),
})

export const runDepreciationBodySchema = z.object({
  asOf: instantSchema.optional(),
  post: z.boolean().optional(),
})

export type ListAssetsQuery = z.infer<typeof listAssetsQuerySchema>
export type CreateAssetBody = z.infer<typeof createAssetBodySchema>
export type UpdateAssetBody = z.infer<typeof updateAssetBodySchema>
export type RunDepreciationBody = z.infer<typeof runDepreciationBodySchema>
