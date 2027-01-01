import { Schema, model } from 'mongoose'
import {
  ACCOUNT_ROLES,
  ACCOUNT_STATUSES,
  ACCOUNT_TYPES,
  CLOSE_RUN_STATUSES,
  DEPRECIATION_METHODS,
  DEPRECIATION_RUN_STATUSES,
  FINANCE_AGREEMENT_STATUSES,
  FINANCE_AGREEMENT_TYPES,
  FIXED_ASSET_CATEGORIES,
  FIXED_ASSET_HISTORY_ACTIONS,
  FINANCE_INSTALLMENT_STATUSES,
  FINANCE_INTEREST_METHODS,
  FINANCE_PAYMENT_FREQUENCIES,
  FINANCE_PAYMENT_KINDS,
  FIXED_ASSET_STATUSES,
  INVESTOR_INTEREST_STATUSES,
  JOURNAL_APPROVAL_STATUSES,
  JOURNAL_STATUSES,
  JOURNAL_TYPES,
  LEDGER_STATUSES,
  NORMAL_BALANCES,
  PERIOD_STATUSES,
  RECONCILIATION_STATUSES,
  RECONCILIATION_TYPES,
  RECURRING_JOURNAL_FREQUENCIES,
  RECURRING_JOURNAL_STATUSES,
  REVENUE_RECOGNITION_POLICIES,
  REVENUE_SCHEDULE_STATUSES,
  SOURCE_MODULES,
} from '../constants/accounting.js'

const money = { type: String, required: true, trim: true, maxlength: 20 }

const glAccountSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    legalEntityId: { type: Schema.Types.ObjectId, ref: 'LegalEntity' },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch' },
    code: { type: String, required: true, trim: true, uppercase: true, maxlength: 32 },
    name: { type: String, required: true, trim: true, maxlength: 200 },
    accountType: { type: String, required: true, enum: Object.values(ACCOUNT_TYPES) },
    normalBalance: { type: String, required: true, enum: Object.values(NORMAL_BALANCES) },
    parentAccountId: { type: Schema.Types.ObjectId, ref: 'GlAccount' },
    description: { type: String, trim: true, maxlength: 2000 },
    currency: { type: String, uppercase: true, maxlength: 3 },
    isSystem: { type: Boolean, default: false },
    systemRole: { type: String, enum: [...Object.values(ACCOUNT_ROLES), null], default: null },
    /** Leaf accounts are postable; parents are protected header accounts. */
    isPostable: { type: Boolean, required: true, default: true },
    status: {
      type: String,
      required: true,
      enum: Object.values(ACCOUNT_STATUSES),
      default: ACCOUNT_STATUSES.ACTIVE,
    },
    isActive: { type: Boolean, default: true },
    openingBalance: { type: String, trim: true, maxlength: 20, default: '0.00' },
    allowOpeningBalance: { type: Boolean, default: false },
    version: { type: Number, required: true, min: 1, default: 1 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true, collection: 'gl_accounts' },
)
glAccountSchema.index({ organizationId: 1, code: 1 }, { unique: true })
glAccountSchema.index({ organizationId: 1, accountType: 1, isActive: 1 })
glAccountSchema.index({ organizationId: 1, status: 1, isPostable: 1 })
glAccountSchema.index(
  { organizationId: 1, systemRole: 1 },
  { unique: true, partialFilterExpression: { systemRole: { $type: 'string' } } },
)
glAccountSchema.index({ organizationId: 1, parentAccountId: 1 })

const fiscalYearSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    legalEntityId: { type: Schema.Types.ObjectId, ref: 'LegalEntity', required: true },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    startDate: { type: Date, required: true },
    endDate: { type: Date, required: true },
    status: { type: String, required: true, enum: Object.values(PERIOD_STATUSES), default: PERIOD_STATUSES.OPEN },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true, collection: 'fiscal_years' },
)
fiscalYearSchema.index({ organizationId: 1, legalEntityId: 1, name: 1 }, { unique: true })
fiscalYearSchema.index({ organizationId: 1, legalEntityId: 1, startDate: 1, endDate: 1 })

const fiscalPeriodSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    legalEntityId: { type: Schema.Types.ObjectId, ref: 'LegalEntity', required: true },
    fiscalYearId: { type: Schema.Types.ObjectId, ref: 'FiscalYear', required: true },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    periodNumber: { type: Number, required: true, min: 1, max: 24 },
    startDate: { type: Date, required: true },
    endDate: { type: Date, required: true },
    status: { type: String, required: true, enum: Object.values(PERIOD_STATUSES), default: PERIOD_STATUSES.OPEN },
    closedAt: { type: Date },
    closedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    closeReason: { type: String, trim: true, maxlength: 500 },
    reopenedAt: { type: Date },
    reopenedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    reopenReason: { type: String, trim: true, maxlength: 500 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true, collection: 'fiscal_periods' },
)
fiscalPeriodSchema.index({ organizationId: 1, fiscalYearId: 1, periodNumber: 1 }, { unique: true })
fiscalPeriodSchema.index({ organizationId: 1, legalEntityId: 1, startDate: 1, endDate: 1 })
fiscalPeriodSchema.index({ organizationId: 1, legalEntityId: 1, status: 1 })

const journalEntrySchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    legalEntityId: { type: Schema.Types.ObjectId, ref: 'LegalEntity', required: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    journalNumber: { type: String, trim: true, maxlength: 32 },
    journalType: { type: String, required: true, enum: Object.values(JOURNAL_TYPES) },
    accountingDate: { type: Date, required: true },
    postingDate: { type: Date },
    description: { type: String, required: true, trim: true, maxlength: 2000 },
    reference: { type: String, trim: true, maxlength: 120 },
    sourceModule: { type: String, required: true, enum: Object.values(SOURCE_MODULES) },
    sourceType: { type: String, trim: true, maxlength: 64 },
    sourceId: { type: Schema.Types.ObjectId },
    sourceIdempotencyKey: { type: String, trim: true, maxlength: 160 },
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer' },
    fiscalPeriodId: { type: Schema.Types.ObjectId, ref: 'FiscalPeriod' },
    status: { type: String, required: true, enum: Object.values(JOURNAL_STATUSES), default: JOURNAL_STATUSES.DRAFT },
    currency: { type: String, required: true, uppercase: true, maxlength: 3 },
    totalDebit: money,
    totalCredit: money,
    postedAt: { type: Date },
    postedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    reversedJournalId: { type: Schema.Types.ObjectId, ref: 'JournalEntry' },
    reversalOfJournalId: { type: Schema.Types.ObjectId, ref: 'JournalEntry' },
    reversalReason: { type: String, trim: true, maxlength: 500 },
    cancelledReason: { type: String, trim: true, maxlength: 500 },
    /** D003 — sensitive journals require approval before posting. */
    requiresApproval: { type: Boolean, default: false },
    approvalId: { type: Schema.Types.ObjectId, ref: 'JournalApproval' },
    approvedAt: { type: Date },
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    rejectionReason: { type: String, trim: true, maxlength: 500 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true, collection: 'journal_entries' },
)
journalEntrySchema.index(
  { organizationId: 1, journalNumber: 1 },
  { unique: true, partialFilterExpression: { journalNumber: { $type: 'string' } } },
)
journalEntrySchema.index(
  { organizationId: 1, sourceIdempotencyKey: 1 },
  { unique: true, partialFilterExpression: { sourceIdempotencyKey: { $type: 'string' } } },
)
journalEntrySchema.index({ organizationId: 1, branchId: 1, status: 1, accountingDate: -1 })
journalEntrySchema.index({ organizationId: 1, legalEntityId: 1, accountingDate: -1 })
journalEntrySchema.index({ organizationId: 1, sourceModule: 1, sourceType: 1, sourceId: 1 })
journalEntrySchema.index(
  { organizationId: 1, sourceType: 1, sourceId: 1 },
  {
    unique: true,
    name: 'journal_source_type_id_unique',
    partialFilterExpression: {
      sourceId: { $type: 'objectId' },
      sourceType: { $in: ['INVOICE', 'PAYMENT', 'REVERSAL'] },
    },
  },
)
journalEntrySchema.index({ organizationId: 1, customerId: 1, accountingDate: -1 })
journalEntrySchema.index({ organizationId: 1, fiscalPeriodId: 1, status: 1 })

const journalLineSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    journalId: { type: Schema.Types.ObjectId, ref: 'JournalEntry', required: true },
    lineNumber: { type: Number, required: true, min: 1 },
    accountId: { type: Schema.Types.ObjectId, ref: 'GlAccount', required: true },
    accountCode: { type: String, required: true, trim: true, maxlength: 32 },
    accountName: { type: String, required: true, trim: true, maxlength: 200 },
    debit: money,
    credit: money,
    description: { type: String, trim: true, maxlength: 2000 },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch' },
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer' },
    vendorId: { type: Schema.Types.ObjectId, ref: 'Vendor' },
    vehicleId: { type: Schema.Types.ObjectId, ref: 'Vehicle' },
    contractId: { type: Schema.Types.ObjectId, ref: 'Contract' },
    invoiceId: { type: Schema.Types.ObjectId, ref: 'Invoice' },
    paymentId: { type: Schema.Types.ObjectId, ref: 'Payment' },
    reference: { type: String, trim: true, maxlength: 120 },
  },
  { timestamps: { createdAt: true, updatedAt: false }, collection: 'journal_lines' },
)
journalLineSchema.index({ journalId: 1, lineNumber: 1 }, { unique: true })
journalLineSchema.index({ organizationId: 1, accountId: 1, journalId: 1 })
journalLineSchema.index({ organizationId: 1, customerId: 1 })
journalLineSchema.index({ organizationId: 1, vendorId: 1 })
journalLineSchema.index({ organizationId: 1, invoiceId: 1 })
journalLineSchema.index({ organizationId: 1, paymentId: 1 })

/** Period balances maintained on post for efficient trial balance / account balance. */
const accountBalanceSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    legalEntityId: { type: Schema.Types.ObjectId, ref: 'LegalEntity', required: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch' },
    accountId: { type: Schema.Types.ObjectId, ref: 'GlAccount', required: true },
    fiscalPeriodId: { type: Schema.Types.ObjectId, ref: 'FiscalPeriod', required: true },
    periodDebit: money,
    periodCredit: money,
  },
  { timestamps: true, collection: 'account_balances' },
)
accountBalanceSchema.index(
  { organizationId: 1, accountId: 1, fiscalPeriodId: 1, branchId: 1 },
  { unique: true },
)
accountBalanceSchema.index({ organizationId: 1, fiscalPeriodId: 1 })

/** D002 — effective-dated role → account mapping (open-ended when effectiveTo is null). */
const accountMappingSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    legalEntityId: { type: Schema.Types.ObjectId, ref: 'LegalEntity', required: true },
    role: { type: String, required: true, enum: Object.values(ACCOUNT_ROLES) },
    accountId: { type: Schema.Types.ObjectId, ref: 'GlAccount', required: true },
    effectiveFrom: { type: Date, required: true },
    effectiveTo: { type: Date },
    version: { type: Number, required: true, min: 1, default: 1 },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true, collection: 'account_mappings' },
)
accountMappingSchema.index(
  { organizationId: 1, legalEntityId: 1, role: 1 },
  { unique: true, partialFilterExpression: { effectiveTo: null } },
)
accountMappingSchema.index({ organizationId: 1, legalEntityId: 1, role: 1, effectiveFrom: -1 })

const accountingCounterSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    name: { type: String, required: true, trim: true, maxlength: 40 },
    seq: { type: Number, required: true, min: 0, default: 0 },
  },
  { timestamps: true, collection: 'accounting_counters' },
)
accountingCounterSchema.index({ organizationId: 1, name: 1 }, { unique: true })

const accountingStatusEventSchema = new Schema(
  {
    entityType: { type: String, required: true, trim: true, maxlength: 40 },
    entityId: { type: Schema.Types.ObjectId, required: true },
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch' },
    fromStatus: { type: String, trim: true, maxlength: 40 },
    toStatus: { type: String, required: true, trim: true, maxlength: 40 },
    reason: { type: String, trim: true, maxlength: 500 },
    actorUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false }, collection: 'accounting_status_events' },
)
accountingStatusEventSchema.index({ entityType: 1, entityId: 1, createdAt: 1 })

/** D001 — separate ledger owned by one legal entity. */
const accountingLedgerSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    legalEntityId: { type: Schema.Types.ObjectId, ref: 'LegalEntity', required: true },
    code: { type: String, required: true, trim: true, uppercase: true, maxlength: 32 },
    name: { type: String, required: true, trim: true, maxlength: 200 },
    baseCurrency: { type: String, required: true, uppercase: true, maxlength: 3 },
    status: {
      type: String,
      required: true,
      enum: Object.values(LEDGER_STATUSES),
      default: LEDGER_STATUSES.ACTIVE,
    },
    branchDimensionEnabled: { type: Boolean, required: true, default: true },
    consolidationEnabled: { type: Boolean, required: true, default: false },
    version: { type: Number, required: true, min: 1, default: 1 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true, collection: 'accounting_ledgers' },
)
accountingLedgerSchema.index({ organizationId: 1, legalEntityId: 1 }, { unique: true })
accountingLedgerSchema.index({ organizationId: 1, code: 1 }, { unique: true })
accountingLedgerSchema.index({ organizationId: 1, status: 1 })

/** D001 — branch posting dimension attached to an entity ledger. */
const ledgerBranchDimensionSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    ledgerId: { type: Schema.Types.ObjectId, ref: 'AccountingLedger', required: true },
    legalEntityId: { type: Schema.Types.ObjectId, ref: 'LegalEntity', required: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    isActive: { type: Boolean, required: true, default: true },
    includeInConsolidation: { type: Boolean, required: true, default: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true, collection: 'accounting_ledger_branch_dimensions' },
)
ledgerBranchDimensionSchema.index({ ledgerId: 1, branchId: 1 }, { unique: true })
ledgerBranchDimensionSchema.index({ organizationId: 1, legalEntityId: 1, isActive: 1 })
ledgerBranchDimensionSchema.index({ organizationId: 1, branchId: 1 })

/** D003 — journal approval request. */
const journalApprovalSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    legalEntityId: { type: Schema.Types.ObjectId, ref: 'LegalEntity', required: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    journalId: { type: Schema.Types.ObjectId, ref: 'JournalEntry', required: true },
    status: {
      type: String,
      required: true,
      enum: Object.values(JOURNAL_APPROVAL_STATUSES),
      default: JOURNAL_APPROVAL_STATUSES.PENDING,
    },
    reason: { type: String, trim: true, maxlength: 500 },
    decisionReason: { type: String, trim: true, maxlength: 500 },
    requestedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    decidedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    decidedAt: { type: Date },
  },
  { timestamps: true, collection: 'journal_approvals' },
)
journalApprovalSchema.index({ organizationId: 1, status: 1, createdAt: -1 })
journalApprovalSchema.index({ journalId: 1 }, { unique: true })

/** D004 — rental revenue recognition schedule independent of invoices. */
const revenueScheduleSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    legalEntityId: { type: Schema.Types.ObjectId, ref: 'LegalEntity', required: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    contractId: { type: Schema.Types.ObjectId },
    vehicleId: { type: Schema.Types.ObjectId },
    assignmentId: { type: Schema.Types.ObjectId },
    description: { type: String, required: true, trim: true, maxlength: 2000 },
    currency: { type: String, required: true, uppercase: true, maxlength: 3, default: 'AED' },
    totalAmount: money,
    recognizedAmount: { type: String, required: true, trim: true, maxlength: 20, default: '0.00' },
    startDate: { type: Date, required: true },
    endDate: { type: Date, required: true },
    totalDays: { type: Number, required: true, min: 1 },
    recognitionPolicy: {
      type: String,
      required: true,
      enum: Object.values(REVENUE_RECOGNITION_POLICIES),
      default: REVENUE_RECOGNITION_POLICIES.STRAIGHT_LINE,
    },
    status: {
      type: String,
      required: true,
      enum: Object.values(REVENUE_SCHEDULE_STATUSES),
      default: REVENUE_SCHEDULE_STATUSES.DRAFT,
    },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true, collection: 'revenue_schedules' },
)
revenueScheduleSchema.index({ organizationId: 1, legalEntityId: 1, status: 1, startDate: 1 })
revenueScheduleSchema.index({ organizationId: 1, contractId: 1 })

const revenueRecognitionSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    scheduleId: { type: Schema.Types.ObjectId, ref: 'RevenueSchedule', required: true },
    periodStart: { type: Date, required: true },
    periodEnd: { type: Date, required: true },
    days: { type: Number, required: true, min: 1 },
    amount: money,
    journalId: { type: Schema.Types.ObjectId, ref: 'JournalEntry' },
    status: { type: String, required: true, enum: ['PENDING', 'POSTED', 'CANCELLED'], default: 'PENDING' },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true, collection: 'revenue_recognitions' },
)
revenueRecognitionSchema.index({ scheduleId: 1, periodStart: 1, periodEnd: 1 }, { unique: true })

/** D010 — financial close run with reconciliations. */
const closeRunSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    legalEntityId: { type: Schema.Types.ObjectId, ref: 'LegalEntity', required: true },
    fiscalPeriodId: { type: Schema.Types.ObjectId, ref: 'FiscalPeriod', required: true },
    status: {
      type: String,
      required: true,
      enum: Object.values(CLOSE_RUN_STATUSES),
      default: CLOSE_RUN_STATUSES.DRAFT,
    },
    checklist: [
      {
        code: { type: String, required: true },
        label: { type: String, required: true },
        done: { type: Boolean, required: true, default: false },
        notes: { type: String, trim: true, maxlength: 500 },
      },
    ],
    submittedAt: { type: Date },
    submittedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    approvedAt: { type: Date },
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    completedAt: { type: Date },
    lockedPeriod: { type: Boolean, default: false },
    notes: { type: String, trim: true, maxlength: 2000 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true, collection: 'accounting_close_runs' },
)
closeRunSchema.index({ organizationId: 1, fiscalPeriodId: 1, status: 1 })
closeRunSchema.index({ organizationId: 1, legalEntityId: 1, createdAt: -1 })

const periodReconciliationSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    closeRunId: { type: Schema.Types.ObjectId, ref: 'CloseRun', required: true },
    fiscalPeriodId: { type: Schema.Types.ObjectId, ref: 'FiscalPeriod', required: true },
    type: { type: String, required: true, enum: Object.values(RECONCILIATION_TYPES) },
    label: { type: String, required: true, trim: true, maxlength: 200 },
    expectedBalance: money,
    actualBalance: money,
    variance: money,
    status: {
      type: String,
      required: true,
      enum: Object.values(RECONCILIATION_STATUSES),
      default: RECONCILIATION_STATUSES.OPEN,
    },
    notes: { type: String, trim: true, maxlength: 1000 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true, collection: 'period_reconciliations' },
)
periodReconciliationSchema.index({ closeRunId: 1, type: 1 })

/** D005 — fixed asset register + depreciation runs. */
const fixedAssetSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    legalEntityId: { type: Schema.Types.ObjectId, ref: 'LegalEntity', required: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    vehicleId: { type: Schema.Types.ObjectId, ref: 'Vehicle' },
    assetNumber: { type: String, required: true, trim: true, uppercase: true, maxlength: 40 },
    name: { type: String, required: true, trim: true, maxlength: 200 },
    category: {
      type: String,
      enum: Object.values(FIXED_ASSET_CATEGORIES),
      default: FIXED_ASSET_CATEGORIES.EQUIPMENT,
    },
    purchaseDate: { type: Date },
    supplierId: { type: Schema.Types.ObjectId, ref: 'Vendor' },
    supplierName: { type: String, trim: true, maxlength: 200 },
    purchaseInvoice: { type: String, trim: true, maxlength: 80 },
    acquisitionCost: { type: String, trim: true, maxlength: 20 },
    recoverableVat: { type: String, required: true, trim: true, maxlength: 20, default: '0.00' },
    capitalizedCost: { type: String, trim: true, maxlength: 20 },
    location: { type: String, trim: true, maxlength: 200 },
    method: {
      type: String,
      required: true,
      enum: Object.values(DEPRECIATION_METHODS),
      default: DEPRECIATION_METHODS.STRAIGHT_LINE,
    },
    /** Tax method is stored separately and never drives book depreciation. */
    taxDepreciationMethod: { type: String, trim: true, maxlength: 40 },
    cost: money,
    residualValue: money,
    usefulLifeMonths: { type: Number, required: true, min: 1, max: 600, validate: Number.isInteger },
    decliningRatePercent: { type: String, trim: true, maxlength: 8 },
    availableForUseDate: { type: Date, required: true },
    accumulatedDepreciation: { type: String, required: true, trim: true, maxlength: 20, default: '0.00' },
    accumulatedImpairment: { type: String, required: true, trim: true, maxlength: 20, default: '0.00' },
    currency: { type: String, required: true, uppercase: true, maxlength: 3, default: 'AED' },
    status: {
      type: String,
      required: true,
      enum: Object.values(FIXED_ASSET_STATUSES),
      default: FIXED_ASSET_STATUSES.DRAFT,
    },
    history: [
      {
        at: { type: Date, required: true },
        action: { type: String, required: true, enum: Object.values(FIXED_ASSET_HISTORY_ACTIONS) },
        actorUserId: { type: Schema.Types.ObjectId, ref: 'User' },
        detail: { type: Schema.Types.Mixed },
      },
    ],
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true, collection: 'fixed_assets' },
)
fixedAssetSchema.index({ organizationId: 1, assetNumber: 1 }, { unique: true })
fixedAssetSchema.index({ organizationId: 1, legalEntityId: 1, status: 1 })
fixedAssetSchema.index({ organizationId: 1, vehicleId: 1 })

const depreciationRunSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    assetId: { type: Schema.Types.ObjectId, ref: 'FixedAsset', required: true },
    periodKey: { type: String, required: true, trim: true, maxlength: 16 },
    periodStart: { type: Date, required: true },
    periodEnd: { type: Date, required: true },
    amount: money,
    openingBookValue: { type: String, trim: true, maxlength: 20 },
    accumulatedDepreciation: { type: String, trim: true, maxlength: 20 },
    bookValueAfter: money,
    journalId: { type: Schema.Types.ObjectId, ref: 'JournalEntry' },
    status: {
      type: String,
      required: true,
      enum: Object.values(DEPRECIATION_RUN_STATUSES),
      default: DEPRECIATION_RUN_STATUSES.POSTED,
    },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true, collection: 'depreciation_runs' },
)
depreciationRunSchema.index({ assetId: 1, periodKey: 1 }, { unique: true })
depreciationRunSchema.index({ organizationId: 1, periodStart: -1 })

/** D006 — ownership / financing + investor interests. */
const financeAgreementSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    legalEntityId: { type: Schema.Types.ObjectId, ref: 'LegalEntity', required: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    vehicleId: { type: Schema.Types.ObjectId, ref: 'Vehicle' },
    agreementNumber: { type: String, required: true, trim: true, uppercase: true, maxlength: 40 },
    agreementType: {
      type: String,
      required: true,
      enum: Object.values(FINANCE_AGREEMENT_TYPES),
    },
    /** Legal title holder — separate from operational fleet control. */
    legalOwnerName: { type: String, required: true, trim: true, maxlength: 200 },
    counterpartyName: { type: String, trim: true, maxlength: 200 },
    principal: money,
    remainingPrincipal: money,
    interestRatePercent: { type: String, required: true, trim: true, maxlength: 8, default: '0.00' },
    installmentCount: { type: Number, required: true, min: 1, max: 600, validate: Number.isInteger },
    currency: { type: String, required: true, uppercase: true, maxlength: 3, default: 'AED' },
    startsOn: { type: Date, required: true },
    firstInstallmentDate: { type: Date },
    durationMonths: { type: Number, min: 1, max: 600 },
    paymentFrequency: {
      type: String,
      enum: Object.values(FINANCE_PAYMENT_FREQUENCIES),
      default: FINANCE_PAYMENT_FREQUENCIES.MONTHLY,
    },
    installmentAmount: { type: String, trim: true, maxlength: 20 },
    downPayment: { type: String, trim: true, maxlength: 20, default: '0.00' },
    fees: { type: String, trim: true, maxlength: 20, default: '0.00' },
    balloonPayment: { type: String, trim: true, maxlength: 20, default: '0.00' },
    interestMethod: {
      type: String,
      enum: Object.values(FINANCE_INTEREST_METHODS),
      default: FINANCE_INTEREST_METHODS.REDUCING_BALANCE,
    },
    agreementReference: { type: String, trim: true, maxlength: 80 },
    schedule: [
      {
        installmentNumber: { type: Number, required: true, min: 1 },
        dueDate: { type: Date, required: true },
        openingPrincipal: { type: String, required: true, trim: true, maxlength: 20 },
        interestAmount: { type: String, required: true, trim: true, maxlength: 20 },
        principalRepayment: { type: String, required: true, trim: true, maxlength: 20 },
        feeAmount: { type: String, required: true, trim: true, maxlength: 20, default: '0.00' },
        totalInstallment: { type: String, required: true, trim: true, maxlength: 20 },
        closingPrincipal: { type: String, required: true, trim: true, maxlength: 20 },
        paidInterest: { type: String, required: true, trim: true, maxlength: 20, default: '0.00' },
        paidPrincipal: { type: String, required: true, trim: true, maxlength: 20, default: '0.00' },
        paidFees: { type: String, required: true, trim: true, maxlength: 20, default: '0.00' },
        status: {
          type: String,
          required: true,
          enum: Object.values(FINANCE_INSTALLMENT_STATUSES),
          default: FINANCE_INSTALLMENT_STATUSES.PENDING,
        },
      },
    ],
    status: {
      type: String,
      required: true,
      enum: Object.values(FINANCE_AGREEMENT_STATUSES),
      default: FINANCE_AGREEMENT_STATUSES.DRAFT,
    },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true, collection: 'finance_agreements' },
)
financeAgreementSchema.index({ organizationId: 1, agreementNumber: 1 }, { unique: true })
financeAgreementSchema.index({ organizationId: 1, legalEntityId: 1, status: 1 })
financeAgreementSchema.index({ organizationId: 1, vehicleId: 1 })

const financePaymentSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    agreementId: { type: Schema.Types.ObjectId, ref: 'FinanceAgreement', required: true },
    paymentDate: { type: Date, required: true },
    totalAmount: money,
    principalPortion: money,
    interestPortion: money,
    remainingPrincipalAfter: money,
    feePortion: { type: String, trim: true, maxlength: 20, default: '0.00' },
    installmentNumber: { type: Number, min: 1 },
    paymentKind: { type: String, enum: Object.values(FINANCE_PAYMENT_KINDS) },
    journalId: { type: Schema.Types.ObjectId, ref: 'JournalEntry' },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true, collection: 'finance_payments' },
)
financePaymentSchema.index({ agreementId: 1, paymentDate: -1 })
financePaymentSchema.index({ organizationId: 1, createdAt: -1 })

const investorInterestSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    legalEntityId: { type: Schema.Types.ObjectId, ref: 'LegalEntity', required: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    vehicleId: { type: Schema.Types.ObjectId, ref: 'Vehicle' },
    investorName: { type: String, required: true, trim: true, maxlength: 200 },
    investorReference: { type: String, trim: true, maxlength: 80 },
    sharePercent: { type: String, required: true, trim: true, maxlength: 8 },
    status: {
      type: String,
      required: true,
      enum: Object.values(INVESTOR_INTEREST_STATUSES),
      default: INVESTOR_INTEREST_STATUSES.ACTIVE,
    },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true, collection: 'investor_interests' },
)
investorInterestSchema.index({ organizationId: 1, investorName: 1, vehicleId: 1 })
investorInterestSchema.index({ organizationId: 1, legalEntityId: 1, status: 1 })

/** D041 — recurring journal templates (runs create normal journals via posting engine). */
const recurringJournalLineSchema = new Schema(
  {
    accountId: { type: Schema.Types.ObjectId, ref: 'GlAccount', required: true },
    debit: money,
    credit: money,
    description: { type: String, trim: true, maxlength: 2000 },
  },
  { _id: false },
)

const recurringJournalTemplateSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    legalEntityId: { type: Schema.Types.ObjectId, ref: 'LegalEntity', required: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    name: { type: String, required: true, trim: true, maxlength: 160 },
    description: { type: String, required: true, trim: true, maxlength: 2000 },
    journalType: { type: String, required: true, enum: Object.values(JOURNAL_TYPES) },
    frequency: {
      type: String,
      required: true,
      enum: Object.values(RECURRING_JOURNAL_FREQUENCIES),
      default: RECURRING_JOURNAL_FREQUENCIES.MONTHLY,
    },
    dayOfMonth: { type: Number, min: 1, max: 28, default: 1 },
    currency: { type: String, required: true, uppercase: true, maxlength: 3, default: 'AED' },
    lines: { type: [recurringJournalLineSchema], required: true, validate: [(v: unknown[]) => v.length >= 2, 'min lines'] },
    nextRunDate: { type: Date, required: true },
    lastRunAt: { type: Date },
    lastJournalId: { type: Schema.Types.ObjectId, ref: 'JournalEntry' },
    autoPost: { type: Boolean, default: false },
    status: {
      type: String,
      required: true,
      enum: Object.values(RECURRING_JOURNAL_STATUSES),
      default: RECURRING_JOURNAL_STATUSES.ACTIVE,
    },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true, collection: 'recurring_journal_templates' },
)
recurringJournalTemplateSchema.index({ organizationId: 1, legalEntityId: 1, status: 1, nextRunDate: 1 })
recurringJournalTemplateSchema.index({ organizationId: 1, name: 1 })

export const GlAccount = model('GlAccount', glAccountSchema)
export const FiscalYear = model('FiscalYear', fiscalYearSchema)
export const FiscalPeriod = model('FiscalPeriod', fiscalPeriodSchema)
export const JournalEntry = model('JournalEntry', journalEntrySchema)
export const JournalLine = model('JournalLine', journalLineSchema)
export const AccountBalance = model('AccountBalance', accountBalanceSchema)
export const AccountMapping = model('AccountMapping', accountMappingSchema)
export const AccountingCounter = model('AccountingCounter', accountingCounterSchema)
export const AccountingStatusEvent = model('AccountingStatusEvent', accountingStatusEventSchema)
export const AccountingLedger = model('AccountingLedger', accountingLedgerSchema)
export const LedgerBranchDimension = model('LedgerBranchDimension', ledgerBranchDimensionSchema)
export const JournalApproval = model('JournalApproval', journalApprovalSchema)
export const RevenueSchedule = model('RevenueSchedule', revenueScheduleSchema)
export const RevenueRecognition = model('RevenueRecognition', revenueRecognitionSchema)
export const CloseRun = model('CloseRun', closeRunSchema)
export const PeriodReconciliation = model('PeriodReconciliation', periodReconciliationSchema)
export const FixedAsset = model('FixedAsset', fixedAssetSchema)
export const DepreciationRun = model('DepreciationRun', depreciationRunSchema)
export const FinanceAgreement = model('FinanceAgreement', financeAgreementSchema)
export const FinancePayment = model('FinancePayment', financePaymentSchema)
export const InvestorInterest = model('InvestorInterest', investorInterestSchema)
export const RecurringJournalTemplate = model('RecurringJournalTemplate', recurringJournalTemplateSchema)
