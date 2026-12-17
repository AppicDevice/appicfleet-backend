import { Schema, model } from 'mongoose'
import { ADDON_CATEGORIES, ADDON_CHARGE_TYPES, ADDON_LIABILITY_KINDS } from '../constants/addons.js'
import { ENTITY_STATUSES } from '../constants/roles.js'
import type { IContractAddon } from '../interfaces/addon.interface.js'

const contractAddonSchema = new Schema<IContractAddon>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    code: { type: String, required: true, uppercase: true, trim: true, maxlength: 40 },
    name: { type: String, required: true, trim: true, minlength: 1, maxlength: 120 },
    nameAr: { type: String, trim: true, maxlength: 120 },
    category: {
      type: String,
      required: true,
      enum: Object.values(ADDON_CATEGORIES),
    },
    chargeType: {
      type: String,
      required: true,
      enum: Object.values(ADDON_CHARGE_TYPES),
      default: ADDON_CHARGE_TYPES.NONE,
    },
    liabilityKind: {
      type: String,
      required: true,
      enum: Object.values(ADDON_LIABILITY_KINDS),
      default: ADDON_LIABILITY_KINDS.NONE,
    },
    includesProtection: { type: Boolean, required: true, default: false },
    defaultFee: { type: Number, min: 0 },
    dailyFee: { type: Number, min: 0 },
    weeklyFee: { type: Number, min: 0 },
    monthlyFee: { type: Number, min: 0 },
    vehicleTypes: {
      type: [String],
      default: undefined,
      validate: {
        validator(value: unknown) {
          if (value == null) return true
          if (!Array.isArray(value)) return false
          return value.every((row) => typeof row === 'string' && row.trim().length > 0 && row.trim().length <= 60)
        },
        message: 'vehicleTypes must be an array of short type names',
      },
    },
    showOnContract: { type: Boolean, required: true, default: true },
    sortOrder: { type: Number, required: true, default: 100 },
    isSystem: { type: Boolean, required: true, default: false },
    status: {
      type: String,
      required: true,
      enum: Object.values(ENTITY_STATUSES),
      default: ENTITY_STATUSES.ACTIVE,
    },
  },
  { timestamps: true, collection: 'contract_addons' },
)

contractAddonSchema.index({ organizationId: 1, code: 1 }, { unique: true })
contractAddonSchema.index({ organizationId: 1, status: 1, showOnContract: 1, sortOrder: 1 })

export const ContractAddon = model<IContractAddon>('ContractAddon', contractAddonSchema)
