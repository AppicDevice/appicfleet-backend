import { z } from 'zod'
import {
  DEPRECIATION_METHODS,
  FIXED_ASSET_CATEGORIES,
  FIXED_ASSET_DISPOSAL_KINDS,
} from '../constants/accounting.js'
import { currencySchema, objectIdSchema, paginationQuerySchema } from './common.validation.js'
import { instantSchema, moneySchema } from './vehicle.validation.js'

const financialMethodSchema = z.enum([
  DEPRECIATION_METHODS.STRAIGHT_LINE,
  DEPRECIATION_METHODS.DECLINING_BALANCE,
])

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
  category: z.enum([
    FIXED_ASSET_CATEGORIES.VEHICLE,
    FIXED_ASSET_CATEGORIES.EQUIPMENT,
    FIXED_ASSET_CATEGORIES.BUILDING,
    FIXED_ASSET_CATEGORIES.FURNITURE,
    FIXED_ASSET_CATEGORIES.OTHER,
  ]).optional(),
  purchaseDate: instantSchema.optional(),
  supplierId: objectIdSchema.optional(),
  supplierName: z.string().trim().max(200).optional(),
  purchaseInvoice: z.string().trim().max(80).optional(),
  acquisitionCost: moneySchema.optional(),
  recoverableVat: moneySchema.optional(),
  capitalizedCost: moneySchema.optional(),
  cost: moneySchema.optional(),
  residualValue: moneySchema,
  usefulLifeMonths: z.coerce.number().int().min(1).max(600),
  method: financialMethodSchema.optional(),
  taxDepreciationMethod: z.string().trim().max(40).optional(),
  decliningRatePercent: moneySchema.optional(),
  availableForUseDate: instantSchema,
  vehicleId: objectIdSchema.optional(),
  location: z.string().trim().max(200).optional(),
  currency: currencySchema.optional(),
  activate: z.boolean().optional(),
  fundingSource: z.enum(['payable', 'cash', 'bank', 'finance']).optional(),
}).refine((body) => Boolean(body.cost || body.capitalizedCost || body.acquisitionCost), {
  message: 'Provide acquisition cost or capitalized cost.',
  path: ['acquisitionCost'],
})

export const capitalizeAssetBodySchema = z.object({
  fundingSource: z.enum(['payable', 'cash', 'bank', 'finance']).optional(),
  availableForUseDate: instantSchema.optional(),
})

export const disposeAssetBodySchema = z.object({
  kind: z.enum([
    FIXED_ASSET_DISPOSAL_KINDS.DISPOSAL,
    FIXED_ASSET_DISPOSAL_KINDS.SALE,
    FIXED_ASSET_DISPOSAL_KINDS.WRITE_OFF,
  ]).optional(),
  proceeds: moneySchema.optional(),
  disposalDate: instantSchema.optional(),
  useBank: z.boolean().optional(),
})

export const transferAssetBodySchema = z.object({
  branchId: objectIdSchema,
  location: z.string().trim().max(200).optional(),
})

export const revalueAssetBodySchema = z.object({
  newCost: moneySchema,
  approved: z.literal(true),
  revaluationDate: instantSchema.optional(),
})

export const impairAssetBodySchema = z.object({
  amount: moneySchema,
  impairmentDate: instantSchema.optional(),
})

export const updateAssetBodySchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  residualValue: moneySchema.optional(),
  usefulLifeMonths: z.coerce.number().int().min(1).max(600).optional(),
  decliningRatePercent: moneySchema.optional(),
  location: z.string().trim().max(200).optional(),
  taxDepreciationMethod: z.string().trim().max(40).optional(),
})

export const runDepreciationBodySchema = z.object({
  asOf: instantSchema.optional(),
  post: z.boolean().optional(),
})

export const previewDepreciationQuerySchema = z.object({
  asOf: instantSchema.optional(),
})

export type ListAssetsQuery = z.infer<typeof listAssetsQuerySchema>
export type CreateAssetBody = z.infer<typeof createAssetBodySchema>
export type UpdateAssetBody = z.infer<typeof updateAssetBodySchema>
export type RunDepreciationBody = z.infer<typeof runDepreciationBodySchema>
export type DisposeAssetBody = z.infer<typeof disposeAssetBodySchema>
export type CapitalizeAssetBody = z.infer<typeof capitalizeAssetBodySchema>
export type TransferAssetBody = z.infer<typeof transferAssetBodySchema>
export type RevalueAssetBody = z.infer<typeof revalueAssetBodySchema>
export type ImpairAssetBody = z.infer<typeof impairAssetBodySchema>
export type PreviewDepreciationQuery = z.infer<typeof previewDepreciationQuerySchema>
