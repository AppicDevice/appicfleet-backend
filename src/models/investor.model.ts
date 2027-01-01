import { Schema, model } from 'mongoose'
import {
  INVESTOR_AGREEMENT_STATUSES,
  INVESTOR_PAYMENT_STATUSES,
  INVESTOR_PROFIT_SHARE_METHODS,
  INVESTOR_REPORT_KEYS,
  INVESTOR_SETTLEMENT_STATUSES,
  INVESTOR_STATUSES,
} from '../constants/investors.js'

const scopeSchema = new Schema(
  {
    legalEntityIds: { type: [{ type: Schema.Types.ObjectId, ref: 'LegalEntity' }], default: [] },
    branchIds: { type: [{ type: Schema.Types.ObjectId, ref: 'Branch' }], default: [] },
    vehicleIds: { type: [{ type: Schema.Types.ObjectId, ref: 'Vehicle' }], default: [] },
    reportKeys: {
      type: [{ type: String, enum: Object.values(INVESTOR_REPORT_KEYS) }],
      default: [],
    },
  },
  { _id: false },
)

/**
 * Investor identity linked 1:1 to a user account with role INVESTOR.
 * Access is default-deny: empty scope arrays grant no fleet/financial data.
 */
const investorSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    investorNumber: { type: String, required: true, trim: true, maxlength: 32 },
    displayName: { type: String, required: true, trim: true, maxlength: 200 },
    legalName: { type: String, trim: true, maxlength: 200 },
    contactEmail: { type: String, required: true, trim: true, lowercase: true, maxlength: 200 },
    phone: { type: String, trim: true, maxlength: 40 },
    status: {
      type: String,
      required: true,
      enum: Object.values(INVESTOR_STATUSES),
      default: INVESTOR_STATUSES.INVITED,
    },
    accessStartsAt: { type: Date },
    accessEndsAt: { type: Date },
    scope: { type: scopeSchema, required: true, default: () => ({}) },
    notes: { type: String, trim: true, maxlength: 2000 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    invitedAt: { type: Date },
    activatedAt: { type: Date },
    suspendedAt: { type: Date },
    revokedAt: { type: Date },
  },
  { timestamps: true, collection: 'investors' },
)

investorSchema.index({ organizationId: 1, investorNumber: 1 }, { unique: true })
investorSchema.index({ userId: 1 }, { unique: true })
investorSchema.index({ organizationId: 1, status: 1, displayName: 1 })
investorSchema.index({ organizationId: 1, contactEmail: 1 })
investorSchema.index({ 'scope.branchIds': 1 })
investorSchema.index({ 'scope.legalEntityIds': 1 })
investorSchema.index({ 'scope.vehicleIds': 1 })

const invitationSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    investorId: { type: Schema.Types.ObjectId, ref: 'Investor', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    /** SHA-256 hex of the raw invitation token. Raw token is never stored. */
    tokenHash: { type: String, required: true, trim: true, maxlength: 128 },
    expiresAt: { type: Date, required: true },
    usedAt: { type: Date },
    revokedAt: { type: Date },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false }, collection: 'investor_invitations' },
)

invitationSchema.index({ tokenHash: 1 }, { unique: true })
invitationSchema.index({ investorId: 1, createdAt: -1 })
invitationSchema.index({ expiresAt: 1 })

const counterSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    name: { type: String, required: true, trim: true, maxlength: 40 },
    seq: { type: Number, required: true, min: 0, default: 0 },
  },
  { timestamps: true, collection: 'investor_counters' },
)
counterSchema.index({ organizationId: 1, name: 1 }, { unique: true })

const money = { type: String, required: true, trim: true, maxlength: 20 }

const agreementVehicleSchema = new Schema(
  {
    vehicleId: { type: Schema.Types.ObjectId, ref: 'Vehicle', required: true },
    ownershipPercent: { type: String, required: true, trim: true, maxlength: 8 },
  },
  { _id: false },
)

const investorAgreementSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    investorId: { type: Schema.Types.ObjectId, ref: 'Investor', required: true },
    legalEntityId: { type: Schema.Types.ObjectId, ref: 'LegalEntity', required: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    agreementNumber: { type: String, required: true, trim: true, maxlength: 32 },
    investmentAmount: money,
    vehicles: { type: [agreementVehicleSchema], default: [] },
    effectiveFrom: { type: Date, required: true },
    effectiveTo: { type: Date },
    profitShareMethod: {
      type: String,
      required: true,
      enum: Object.values(INVESTOR_PROFIT_SHARE_METHODS),
    },
    profitSharePercent: { type: String, required: true, trim: true, maxlength: 8 },
    agreedDeductionAmount: { ...money, default: '0.00' },
    agreedDeductionPercent: { type: String, required: true, trim: true, maxlength: 8, default: '0.00' },
    eligibleExpenseCategories: { type: [{ type: String, trim: true, uppercase: true, maxlength: 40 }], default: [] },
    settlementTerms: { type: String, required: true, trim: true, maxlength: 2000 },
    status: {
      type: String,
      required: true,
      enum: Object.values(INVESTOR_AGREEMENT_STATUSES),
      default: INVESTOR_AGREEMENT_STATUSES.ACTIVE,
    },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true, collection: 'investor_agreements' },
)
investorAgreementSchema.index({ organizationId: 1, agreementNumber: 1 }, { unique: true })
investorAgreementSchema.index({ organizationId: 1, investorId: 1, status: 1 })
investorAgreementSchema.index({ organizationId: 1, 'vehicles.vehicleId': 1, status: 1 })

const investorSettlementSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    investorId: { type: Schema.Types.ObjectId, ref: 'Investor', required: true },
    agreementId: { type: Schema.Types.ObjectId, ref: 'InvestorAgreement', required: true },
    legalEntityId: { type: Schema.Types.ObjectId, ref: 'LegalEntity', required: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    settlementNumber: { type: String, required: true, trim: true, maxlength: 32 },
    periodStart: { type: Date, required: true },
    periodEnd: { type: Date, required: true },
    rentalIncome: money,
    eligibleExpenses: money,
    agreedDeductions: money,
    netProfit: { type: String, required: true, trim: true, maxlength: 20 },
    profitSharePercent: { type: String, required: true, trim: true, maxlength: 8 },
    profitShareMethod: {
      type: String,
      required: true,
      enum: Object.values(INVESTOR_PROFIT_SHARE_METHODS),
    },
    profitShare: money,
    previousSettlements: money,
    currentPayable: money,
    paidAmount: { ...money, default: '0.00' },
    paymentStatus: {
      type: String,
      required: true,
      enum: Object.values(INVESTOR_PAYMENT_STATUSES),
      default: INVESTOR_PAYMENT_STATUSES.UNPAID,
    },
    vehicleIds: { type: [{ type: Schema.Types.ObjectId, ref: 'Vehicle' }], default: [] },
    accrualJournalId: { type: Schema.Types.ObjectId, ref: 'JournalEntry' },
    status: {
      type: String,
      required: true,
      enum: Object.values(INVESTOR_SETTLEMENT_STATUSES),
      default: INVESTOR_SETTLEMENT_STATUSES.POSTED,
    },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true, collection: 'investor_settlements' },
)
investorSettlementSchema.index({ organizationId: 1, settlementNumber: 1 }, { unique: true })
investorSettlementSchema.index({ organizationId: 1, investorId: 1, periodStart: -1 })
investorSettlementSchema.index({ agreementId: 1, periodStart: 1, periodEnd: 1 })

const investorSettlementPaymentSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    investorId: { type: Schema.Types.ObjectId, ref: 'Investor', required: true },
    settlementId: { type: Schema.Types.ObjectId, ref: 'InvestorSettlement', required: true },
    amount: money,
    paymentDate: { type: Date, required: true },
    journalId: { type: Schema.Types.ObjectId, ref: 'JournalEntry' },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false }, collection: 'investor_settlement_payments' },
)
investorSettlementPaymentSchema.index({ settlementId: 1, createdAt: -1 })
investorSettlementPaymentSchema.index({ investorId: 1, createdAt: -1 })

export const Investor = model('Investor', investorSchema)
export const InvestorInvitation = model('InvestorInvitation', invitationSchema)
export const InvestorCounter = model('InvestorCounter', counterSchema)
export const InvestorAgreement = model('InvestorAgreement', investorAgreementSchema)
export const InvestorSettlement = model('InvestorSettlement', investorSettlementSchema)
export const InvestorSettlementPayment = model('InvestorSettlementPayment', investorSettlementPaymentSchema)
