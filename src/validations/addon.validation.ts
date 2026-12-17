import { z } from 'zod'
import { ADDON_CATEGORIES, ADDON_CHARGE_TYPES, ADDON_LIABILITY_KINDS } from '../constants/addons.js'
import {
  AT_LEAST_ONE_FIELD_MESSAGE,
  atLeastOneField,
  businessCodeSchema,
  entityStatusSchema,
  idParamsSchema,
  objectIdSchema,
  paginationQuerySchema,
} from './common.validation.js'
import { enumInput, optionalText } from './vehicle.validation.js'

const categoryInput = enumInput(Object.values(ADDON_CATEGORIES))
const chargeTypeInput = enumInput(Object.values(ADDON_CHARGE_TYPES))
const liabilityKindInput = enumInput(Object.values(ADDON_LIABILITY_KINDS))
const nameSchema = z.string().trim().min(1).max(120)
const vehicleTypeNameSchema = z.string().trim().min(1).max(60)
const vehicleTypesSchema = z.array(vehicleTypeNameSchema).max(40)

export const createAddonBodySchema = z.object({
  organizationId: objectIdSchema.optional(),
  code: businessCodeSchema,
  name: nameSchema,
  nameAr: optionalText(120),
  category: categoryInput,
  chargeType: chargeTypeInput.optional(),
  liabilityKind: liabilityKindInput.optional(),
  includesProtection: z.boolean().optional(),
  defaultFee: z.number().min(0).optional(),
  dailyFee: z.number().min(0).optional(),
  weeklyFee: z.number().min(0).optional(),
  monthlyFee: z.number().min(0).optional(),
  /** Empty array = applies to no vehicle types. */
  vehicleTypes: vehicleTypesSchema.optional(),
  showOnContract: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(10_000).optional(),
  status: entityStatusSchema.optional(),
})

export const updateAddonBodySchema = z
  .object({
    name: nameSchema.optional(),
    nameAr: optionalText(120).nullable().optional(),
    category: categoryInput.optional(),
    chargeType: chargeTypeInput.optional(),
    liabilityKind: liabilityKindInput.optional(),
    includesProtection: z.boolean().optional(),
    defaultFee: z.number().min(0).nullable().optional(),
    dailyFee: z.number().min(0).nullable().optional(),
    weeklyFee: z.number().min(0).nullable().optional(),
    monthlyFee: z.number().min(0).nullable().optional(),
    vehicleTypes: vehicleTypesSchema.nullable().optional(),
    showOnContract: z.boolean().optional(),
    sortOrder: z.number().int().min(0).max(10_000).optional(),
    status: entityStatusSchema.optional(),
  })
  .refine(atLeastOneField, AT_LEAST_ONE_FIELD_MESSAGE)

export const addonIdParamsSchema = idParamsSchema

export const listAddonsQuerySchema = paginationQuerySchema.extend({
  organizationId: objectIdSchema.optional(),
  status: entityStatusSchema.optional(),
  category: categoryInput.optional(),
  showOnContract: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => (value === undefined ? undefined : value === 'true')),
})

export type CreateAddonBody = z.infer<typeof createAddonBodySchema>
export type UpdateAddonBody = z.infer<typeof updateAddonBodySchema>
export type AddonIdParams = z.infer<typeof addonIdParamsSchema>
export type ListAddonsQuery = z.infer<typeof listAddonsQuerySchema>
