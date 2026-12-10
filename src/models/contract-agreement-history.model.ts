import { Schema, model } from 'mongoose'

const contractAgreementHistorySchema = new Schema(
  {
    contractId: { type: Schema.Types.ObjectId, ref: 'Contract', required: true },
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    storageKey: { type: String, required: true, trim: true, maxlength: 128 },
    originalFilename: { type: String, required: true, trim: true, maxlength: 200 },
    byteSize: { type: Number, required: true, min: 1, validate: Number.isInteger },
    mimeType: { type: String, required: true, trim: true, maxlength: 100, default: 'application/pdf' },
    reason: { type: String, required: true, trim: true, maxlength: 40, default: 'updated' },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false }, collection: 'contract_agreement_history' },
)

contractAgreementHistorySchema.index({ contractId: 1, createdAt: -1 })

export const ContractAgreementHistory = model(
  'ContractAgreementHistory',
  contractAgreementHistorySchema,
)
