import { Schema, model } from 'mongoose'

const financialOperationSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    legalEntityId: { type: Schema.Types.ObjectId, ref: 'LegalEntity', required: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch' },
    operationType: { type: String, required: true, trim: true, maxlength: 64 },
    sourceEvent: { type: String, required: true, trim: true, maxlength: 160 },
    sourceId: { type: String, required: true, trim: true, maxlength: 64 },
    idempotencyKey: { type: String, required: true, trim: true, maxlength: 200 },
    requestHash: { type: String, required: true, maxlength: 64 },
    status: {
      type: String,
      required: true,
      enum: ['PROCESSING', 'COMPLETED', 'FAILED'],
    },
    allocationApplied: { type: Boolean, default: false },
    documentId: { type: String, trim: true, maxlength: 64 },
    documentNumber: { type: String, trim: true, maxlength: 32 },
    documentStatus: { type: String, trim: true, maxlength: 32 },
    journalId: { type: String, trim: true, maxlength: 64 },
    journalNumber: { type: String, trim: true, maxlength: 32 },
    journalStatus: { type: String, trim: true, maxlength: 32 },
    errorMessage: { type: String, trim: true, maxlength: 500 },
    actorUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    requestId: { type: String, trim: true, maxlength: 128 },
    correlationId: { type: String, trim: true, maxlength: 128 },
    lockExpiresAt: { type: Date, required: true },
    completedAt: { type: Date },
    failedAt: { type: Date },
  },
  { timestamps: true, collection: 'financial_operations' },
)

financialOperationSchema.index(
  { organizationId: 1, legalEntityId: 1, operationType: 1, sourceEvent: 1 },
  { unique: true },
)
financialOperationSchema.index({ organizationId: 1, idempotencyKey: 1 }, { unique: true })
financialOperationSchema.index({ organizationId: 1, status: 1, lockExpiresAt: 1 })
financialOperationSchema.index({ organizationId: 1, operationType: 1, sourceId: 1 })

export const FinancialOperation = model('FinancialOperation', financialOperationSchema)
