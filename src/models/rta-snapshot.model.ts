import { Schema, model } from 'mongoose'

const rtaSnapshotSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    client_id: { type: String, required: true, trim: true, maxlength: 64 },
    traffic_file_no: { type: String, required: true, trim: true, maxlength: 64 },
    total_tickets: { type: Number, required: true, min: 0 },
    total_amount: { type: String, required: true, trim: true, maxlength: 20 },
    fines: { type: [Schema.Types.Mixed], required: true, default: [] },
  },
  { timestamps: true, collection: 'rta_snapshots' },
)

rtaSnapshotSchema.index({ organizationId: 1, createdAt: -1 })
rtaSnapshotSchema.index({ organizationId: 1, client_id: 1, createdAt: -1 })
rtaSnapshotSchema.index({ organizationId: 1, traffic_file_no: 1, createdAt: -1 })

export const RtaSnapshot = model('RtaSnapshot', rtaSnapshotSchema)
