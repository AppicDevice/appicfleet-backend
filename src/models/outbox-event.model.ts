import { Schema, model } from 'mongoose'

const outboxEventSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', default: null, index: true },
    eventType: { type: String, required: true, trim: true, maxlength: 120 },
    aggregateType: { type: String, required: true, trim: true, maxlength: 80 },
    aggregateId: { type: String, required: true, trim: true, maxlength: 64 },
    payload: { type: Schema.Types.Mixed, default: {} },
    status: {
      type: String,
      required: true,
      enum: ['pending', 'processing', 'processed', 'failed', 'dead'],
      default: 'pending',
      index: true,
    },
    attempts: { type: Number, default: 0, min: 0 },
    availableAt: { type: Date, default: () => new Date(), index: true },
    processedAt: { type: Date, default: null },
    lastError: { type: String, trim: true, maxlength: 1000, default: null },
    idempotencyKey: { type: String, required: true, trim: true, maxlength: 160 },
    correlationId: { type: String, trim: true, maxlength: 128 },
    sourceModule: { type: String, trim: true, maxlength: 40 },
    workflow: { type: String, trim: true, maxlength: 80 },
    recoveryHint: { type: String, trim: true, maxlength: 500 },
    actorUserId: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true, collection: 'outbox_events', minimize: false },
)

outboxEventSchema.index({ organizationId: 1, idempotencyKey: 1 }, { unique: true })
outboxEventSchema.index({ status: 1, availableAt: 1 })

export const OutboxEvent = model('OutboxEvent', outboxEventSchema)
