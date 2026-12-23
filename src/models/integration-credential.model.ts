import { Schema, model } from 'mongoose'

const integrationCredentialSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    keyHash: { type: String, trim: true, maxlength: 64 },
    keyPrefix: { type: String, trim: true, maxlength: 16 },
    salikClientId: { type: String, trim: true, maxlength: 64 },
    rtaClientId: { type: String, trim: true, maxlength: 64 },
    status: { type: String, required: true, enum: ['ACTIVE', 'INACTIVE'], default: 'ACTIVE' },
  },
  { timestamps: true, collection: 'integration_credentials' },
)

integrationCredentialSchema.index({ organizationId: 1 }, { unique: true })
integrationCredentialSchema.index(
  { keyHash: 1 },
  { unique: true, partialFilterExpression: { keyHash: { $type: 'string' } } },
)
integrationCredentialSchema.index(
  { salikClientId: 1 },
  { unique: true, partialFilterExpression: { salikClientId: { $type: 'string' } } },
)
integrationCredentialSchema.index(
  { rtaClientId: 1 },
  { unique: true, partialFilterExpression: { rtaClientId: { $type: 'string' } } },
)

export const IntegrationCredential = model('IntegrationCredential', integrationCredentialSchema)
