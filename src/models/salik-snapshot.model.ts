import { Schema, model } from 'mongoose'

const salikSnapshotSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    client_id: { type: String, required: true, trim: true, maxlength: 64 },
    account_name: { type: String, required: true, trim: true, maxlength: 200 },
    available_balance: { type: String, required: true, trim: true, maxlength: 20 },
    last_updated: { type: String, required: true, trim: true, maxlength: 40 },
    toll_trips: { type: [Schema.Types.Mixed], required: true, default: [] },
    parking: { type: [Schema.Types.Mixed], required: true, default: [] },
    parking_pending_amount: { type: String, required: true, trim: true, maxlength: 20 },
  },
  { timestamps: true, collection: 'salik_snapshots' },
)

salikSnapshotSchema.index({ organizationId: 1, createdAt: -1 })
salikSnapshotSchema.index({ organizationId: 1, client_id: 1, createdAt: -1 })

export const SalikSnapshot = model('SalikSnapshot', salikSnapshotSchema)
