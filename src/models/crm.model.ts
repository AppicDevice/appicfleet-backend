import { Schema, model } from 'mongoose'
import {
  COMMISSION_STATUSES,
  CRM_QUOTE_STATUSES,
  FOLLOWUP_STATUSES,
  LEAD_SOURCES,
  LEAD_STAGES,
} from '../constants/crm.js'

const quoteLineSchema = new Schema(
  {
    description: { type: String, required: true, trim: true, maxlength: 500 },
    quantity: { type: Number, required: true, min: 0 },
    unitAmount: { type: String, required: true },
    totalAmount: { type: String, required: true },
  },
  { _id: false },
)

/** D032 — sales lead / pipeline opportunity. */
const leadSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    legalEntityId: { type: Schema.Types.ObjectId, ref: 'LegalEntity', required: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    leadNumber: { type: String, required: true, trim: true, maxlength: 40 },
    stage: {
      type: String,
      required: true,
      enum: Object.values(LEAD_STAGES),
      default: LEAD_STAGES.NEW,
    },
    source: {
      type: String,
      required: true,
      enum: Object.values(LEAD_SOURCES),
      default: LEAD_SOURCES.MANUAL,
    },
    contactName: { type: String, required: true, trim: true, maxlength: 200 },
    email: { type: String, trim: true, lowercase: true, maxlength: 200 },
    phone: { type: String, trim: true, maxlength: 40 },
    companyName: { type: String, trim: true, maxlength: 200 },
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer' },
    ownerUserId: { type: Schema.Types.ObjectId, ref: 'User' },
    currency: { type: String, uppercase: true, maxlength: 3, default: 'AED' },
    expectedValue: { type: String, trim: true, maxlength: 20 },
    notes: { type: String, trim: true, maxlength: 4000 },
    lostReason: { type: String, trim: true, maxlength: 500 },
    websiteReady: { type: Boolean, default: false },
    externalReference: { type: String, trim: true, maxlength: 120 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true, collection: 'crm_leads' },
)

leadSchema.index({ organizationId: 1, leadNumber: 1 }, { unique: true })
leadSchema.index({ organizationId: 1, branchId: 1, stage: 1, createdAt: -1 })
leadSchema.index({ organizationId: 1, ownerUserId: 1, stage: 1 })
leadSchema.index({ organizationId: 1, customerId: 1 })
leadSchema.index(
  { organizationId: 1, source: 1, externalReference: 1 },
  { unique: true, partialFilterExpression: { externalReference: { $type: 'string' } } },
)

/**
 * D032 — commercial CRM quote.
 * Accepting this document updates CRM state only; it must never post a GL journal.
 */
const crmQuoteSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    legalEntityId: { type: Schema.Types.ObjectId, ref: 'LegalEntity', required: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    leadId: { type: Schema.Types.ObjectId, ref: 'CrmLead', required: true },
    quoteNumber: { type: String, required: true, trim: true, maxlength: 40 },
    status: {
      type: String,
      required: true,
      enum: Object.values(CRM_QUOTE_STATUSES),
      default: CRM_QUOTE_STATUSES.DRAFT,
    },
    currency: { type: String, required: true, uppercase: true, maxlength: 3 },
    lines: { type: [quoteLineSchema], default: [] },
    totalAmount: { type: String, required: true },
    validUntil: { type: Date },
    notes: { type: String, trim: true, maxlength: 4000 },
    /** Hard marker: CRM acceptance is not a financial document. */
    postsJournalOnAccept: { type: Boolean, required: true, default: false },
    sentAt: { type: Date },
    acceptedAt: { type: Date },
    acceptedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    rejectedAt: { type: Date },
    rejectionReason: { type: String, trim: true, maxlength: 500 },
    /** Optional later booking link — never set by accept alone. */
    bookingId: { type: Schema.Types.ObjectId, ref: 'Booking' },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true, collection: 'crm_quotes' },
)

crmQuoteSchema.index({ organizationId: 1, quoteNumber: 1 }, { unique: true })
crmQuoteSchema.index({ leadId: 1, status: 1, createdAt: -1 })
crmQuoteSchema.index({ organizationId: 1, branchId: 1, status: 1, createdAt: -1 })

const followupSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    legalEntityId: { type: Schema.Types.ObjectId, ref: 'LegalEntity', required: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    leadId: { type: Schema.Types.ObjectId, ref: 'CrmLead', required: true },
    status: {
      type: String,
      required: true,
      enum: Object.values(FOLLOWUP_STATUSES),
      default: FOLLOWUP_STATUSES.OPEN,
    },
    dueAt: { type: Date, required: true },
    notes: { type: String, required: true, trim: true, maxlength: 2000 },
    assignedUserId: { type: Schema.Types.ObjectId, ref: 'User' },
    completedAt: { type: Date },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true, collection: 'crm_followups' },
)

followupSchema.index({ leadId: 1, status: 1, dueAt: 1 })
followupSchema.index({ organizationId: 1, assignedUserId: 1, status: 1, dueAt: 1 })

const salesTargetSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    legalEntityId: { type: Schema.Types.ObjectId, ref: 'LegalEntity', required: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    /** Calendar month key YYYY-MM. */
    periodKey: { type: String, required: true, trim: true, maxlength: 7 },
    ownerUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    currency: { type: String, required: true, uppercase: true, maxlength: 3 },
    targetAmount: { type: String, required: true },
    notes: { type: String, trim: true, maxlength: 2000 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true, collection: 'crm_sales_targets' },
)

salesTargetSchema.index(
  { organizationId: 1, ownerUserId: 1, periodKey: 1 },
  { unique: true },
)

/** Soft CRM commission accrual — not a GL posting. */
const commissionSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    legalEntityId: { type: Schema.Types.ObjectId, ref: 'LegalEntity', required: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    leadId: { type: Schema.Types.ObjectId, ref: 'CrmLead', required: true },
    quoteId: { type: Schema.Types.ObjectId, ref: 'CrmQuote' },
    ownerUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    currency: { type: String, required: true, uppercase: true, maxlength: 3 },
    amount: { type: String, required: true },
    status: {
      type: String,
      required: true,
      enum: Object.values(COMMISSION_STATUSES),
      default: COMMISSION_STATUSES.ACCRUED,
    },
    notes: { type: String, trim: true, maxlength: 2000 },
    /** Explicit: CRM commission rows are not journals. */
    isJournalEntry: { type: Boolean, required: true, default: false },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true, collection: 'crm_commissions' },
)

commissionSchema.index({ organizationId: 1, ownerUserId: 1, status: 1, createdAt: -1 })
commissionSchema.index({ leadId: 1, createdAt: -1 })
commissionSchema.index({ quoteId: 1 }, { sparse: true })

const crmCounterSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    name: { type: String, required: true, trim: true, maxlength: 40 },
    seq: { type: Number, required: true, default: 0 },
  },
  { timestamps: true, collection: 'crm_counters' },
)

crmCounterSchema.index({ organizationId: 1, name: 1 }, { unique: true })

export const CrmLead = model('CrmLead', leadSchema)
export const CrmQuote = model('CrmQuote', crmQuoteSchema)
export const CrmFollowup = model('CrmFollowup', followupSchema)
export const CrmSalesTarget = model('CrmSalesTarget', salesTargetSchema)
export const CrmCommission = model('CrmCommission', commissionSchema)
export const CrmCounter = model('CrmCounter', crmCounterSchema)
