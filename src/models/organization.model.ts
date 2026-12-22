import { Schema, model } from 'mongoose'
import { ENTITY_STATUSES } from '../constants/roles.js'
import type { IOrganization } from '../interfaces/organization.interface.js'

const pdfBrandingSchema = new Schema(
  {
    letterheadImageStorageKey: { type: String, trim: true, maxlength: 128 },
    letterheadImageMimeType: { type: String, trim: true, maxlength: 100 },
    // Legacy fields kept so existing uploads remain readable.
    headerImageStorageKey: { type: String, trim: true, maxlength: 128 },
    headerImageMimeType: { type: String, trim: true, maxlength: 100 },
    footerImageStorageKey: { type: String, trim: true, maxlength: 128 },
    footerImageMimeType: { type: String, trim: true, maxlength: 100 },
    termsAndConditions: { type: String, trim: true },
  },
  { _id: false },
)

const organizationSchema = new Schema<IOrganization>(
  {
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 120 },
    code: { type: String, required: true, unique: true, uppercase: true, trim: true, maxlength: 32 },
    status: { type: String, required: true, enum: Object.values(ENTITY_STATUSES), default: 'ACTIVE' },
    /** When true, leftover days bill as a daily fraction of the selected period rate. */
    applyProratedRental: { type: Boolean, default: false },
    pdfBranding: { type: pdfBrandingSchema },
  },
  { timestamps: true, collection: 'organizations' },
)

organizationSchema.index({ status: 1 })

export const Organization = model<IOrganization>('Organization', organizationSchema)
