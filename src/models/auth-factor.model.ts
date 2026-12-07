import { Schema, model } from 'mongoose'

const authFactorSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    kind: { type: String, required: true, enum: ['password', 'totp'] },
    status: {
      type: String,
      required: true,
      enum: ['pending', 'active', 'revoked'],
      default: 'pending',
    },
    /** Encrypted or hashed secret material — never returned to clients. */
    secretHash: { type: String, trim: true, maxlength: 256, default: null },
    label: { type: String, trim: true, maxlength: 80, default: '' },
    verifiedAt: { type: Date, default: null },
    revokedAt: { type: Date, default: null },
  },
  { timestamps: true, collection: 'auth_factors' },
)

authFactorSchema.index({ userId: 1, kind: 1, status: 1 })

export const AuthFactor = model('AuthFactor', authFactorSchema)
