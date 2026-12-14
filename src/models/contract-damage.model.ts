import { Schema, model } from 'mongoose'
import { DAMAGE_DIRECTIONS, DAMAGE_PART_TYPES } from '../constants/contracts.js'

const contractDamageSchema = new Schema(
  {
    contractId: { type: Schema.Types.ObjectId, ref: 'Contract', required: true },
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    /** Vehicle on the contract when the damage was recorded (supports replacement history PDFs). */
    vehicleId: { type: Schema.Types.ObjectId, ref: 'Vehicle' },
    direction: { type: String, required: true, enum: Object.values(DAMAGE_DIRECTIONS) },
    partType: { type: String, required: true, enum: Object.values(DAMAGE_PART_TYPES) },
    description: { type: String, required: true, trim: true, maxlength: 2000 },
    storageKey: { type: String, required: true, trim: true, maxlength: 128 },
    originalFilename: { type: String, required: true, trim: true, maxlength: 200 },
    byteSize: { type: Number, required: true, min: 1, validate: Number.isInteger },
    mimeType: { type: String, required: true, trim: true, maxlength: 100 },
    recordedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true, collection: 'contract_damages' },
)

contractDamageSchema.index({ contractId: 1, createdAt: -1 })

export const ContractDamage = model('ContractDamage', contractDamageSchema)
