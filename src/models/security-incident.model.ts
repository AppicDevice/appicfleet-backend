import { Schema, model } from 'mongoose'

const securityIncidentSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', default: null, index: true },
    title: { type: String, required: true, trim: true, maxlength: 200 },
    severity: {
      type: String,
      required: true,
      enum: ['low', 'medium', 'high', 'critical'],
      default: 'medium',
    },
    status: {
      type: String,
      required: true,
      enum: ['open', 'investigating', 'resolved', 'closed'],
      default: 'open',
      index: true,
    },
    summary: { type: String, required: true, trim: true, maxlength: 2000 },
    reportedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    assignedTo: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    resolvedAt: { type: Date, default: null },
    resolution: { type: String, trim: true, maxlength: 2000, default: null },
  },
  { timestamps: true, collection: 'security_incidents' },
)

securityIncidentSchema.index({ organizationId: 1, createdAt: -1 })

export const SecurityIncident = model('SecurityIncident', securityIncidentSchema)
