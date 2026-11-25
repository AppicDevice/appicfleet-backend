import { Schema, model } from 'mongoose'
import { CONTRACT_DOCUMENT_TYPES } from '../constants/contracts.js'

const contractDocumentSchema = new Schema(
  {
    contractId: { type: Schema.Types.ObjectId, ref: 'Contract', required: true },
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    documentType: { type: String, required: true, enum: Object.values(CONTRACT_DOCUMENT_TYPES) },
    storageKey: { type: String, required: true, trim: true, maxlength: 128 },
    originalFilename: { type: String, required: true, trim: true, maxlength: 200 },
    byteSize: { type: Number, required: true, min: 1, validate: Number.isInteger },
    mimeType: { type: String, required: true, trim: true, maxlength: 100 },
    uploadedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true, collection: 'contract_documents' },
)

contractDocumentSchema.index({ contractId: 1, createdAt: -1 })

export const ContractDocument = model('ContractDocument', contractDocumentSchema)
