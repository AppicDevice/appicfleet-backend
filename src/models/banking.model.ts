import { Schema, model } from 'mongoose'
import {
  BANK_ACCOUNT_STATUSES,
  BANK_CHEQUE_STATUSES,
  BANK_LINE_MATCH_STATUSES,
  BANK_MATCH_TARGET_TYPES,
  BANK_STATEMENT_STATUSES,
  BANK_TRANSFER_STATUSES,
} from '../constants/banking.js'

const money = { type: String, required: true, trim: true, maxlength: 20 }

/** D046 — operating bank account linked to a postable GL cash/bank account. */
const bankAccountSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    legalEntityId: { type: Schema.Types.ObjectId, ref: 'LegalEntity', required: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    name: { type: String, required: true, trim: true, maxlength: 200 },
    accountNumber: { type: String, required: true, trim: true, maxlength: 64 },
    bankName: { type: String, required: true, trim: true, maxlength: 200 },
    currency: { type: String, required: true, uppercase: true, maxlength: 3 },
    glAccountId: { type: Schema.Types.ObjectId, ref: 'GlAccount', required: true },
    iban: { type: String, trim: true, maxlength: 64 },
    swiftCode: { type: String, trim: true, maxlength: 32 },
    openingBalance: money,
    status: {
      type: String,
      required: true,
      enum: Object.values(BANK_ACCOUNT_STATUSES),
      default: BANK_ACCOUNT_STATUSES.ACTIVE,
    },
    notes: { type: String, trim: true, maxlength: 2000 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true, collection: 'bank_accounts' },
)

bankAccountSchema.index({ organizationId: 1, accountNumber: 1 }, { unique: true })
bankAccountSchema.index({ organizationId: 1, legalEntityId: 1, status: 1 })
bankAccountSchema.index({ organizationId: 1, glAccountId: 1 }, { unique: true })

const bankStatementSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    legalEntityId: { type: Schema.Types.ObjectId, ref: 'LegalEntity', required: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    bankAccountId: { type: Schema.Types.ObjectId, ref: 'BankAccount', required: true },
    statementDate: { type: Date, required: true },
    periodStart: { type: Date, required: true },
    periodEnd: { type: Date, required: true },
    openingBalance: money,
    closingBalance: money,
    currency: { type: String, required: true, uppercase: true, maxlength: 3 },
    status: {
      type: String,
      required: true,
      enum: Object.values(BANK_STATEMENT_STATUSES),
      default: BANK_STATEMENT_STATUSES.IMPORTED,
    },
    externalReference: { type: String, trim: true, maxlength: 120 },
    lineCount: { type: Number, required: true, min: 0, default: 0 },
    matchedCount: { type: Number, required: true, min: 0, default: 0 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true, collection: 'bank_statements' },
)

bankStatementSchema.index({ organizationId: 1, bankAccountId: 1, statementDate: -1 })
bankStatementSchema.index(
  { organizationId: 1, bankAccountId: 1, externalReference: 1 },
  { unique: true, partialFilterExpression: { externalReference: { $type: 'string' } } },
)

const bankStatementLineSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    statementId: { type: Schema.Types.ObjectId, ref: 'BankStatement', required: true },
    bankAccountId: { type: Schema.Types.ObjectId, ref: 'BankAccount', required: true },
    lineDate: { type: Date, required: true },
    description: { type: String, required: true, trim: true, maxlength: 500 },
    /** Signed amount: positive = credit to bank, negative = debit from bank. */
    amount: money,
    reference: { type: String, trim: true, maxlength: 120 },
    counterparty: { type: String, trim: true, maxlength: 200 },
    bankTransactionId: { type: String, trim: true, maxlength: 120 },
    matchStatus: {
      type: String,
      required: true,
      enum: Object.values(BANK_LINE_MATCH_STATUSES),
      default: BANK_LINE_MATCH_STATUSES.UNMATCHED,
    },
    ignoreReason: { type: String, trim: true, maxlength: 500 },
    unmatchedBucket: { type: String, trim: true, maxlength: 40 },
    sortOrder: { type: Number, required: true, min: 0, default: 0 },
  },
  { timestamps: true, collection: 'bank_statement_lines' },
)

bankStatementLineSchema.index({ statementId: 1, sortOrder: 1 })
bankStatementLineSchema.index({ organizationId: 1, bankAccountId: 1, matchStatus: 1, lineDate: -1 })

/**
 * D046 — internal bank transfer.
 * Must never credit revenue: only moves between bank GL asset accounts.
 */
const bankTransferSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    legalEntityId: { type: Schema.Types.ObjectId, ref: 'LegalEntity', required: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    transferNumber: { type: String, required: true, trim: true, maxlength: 40 },
    fromBankAccountId: { type: Schema.Types.ObjectId, ref: 'BankAccount', required: true },
    toBankAccountId: { type: Schema.Types.ObjectId, ref: 'BankAccount', required: true },
    amount: money,
    currency: { type: String, required: true, uppercase: true, maxlength: 3 },
    transferDate: { type: Date, required: true },
    description: { type: String, trim: true, maxlength: 500 },
    status: {
      type: String,
      required: true,
      enum: Object.values(BANK_TRANSFER_STATUSES),
      default: BANK_TRANSFER_STATUSES.DRAFT,
    },
    /** Marker: transfers are balance-sheet only and must not create revenue. */
    createsRevenue: { type: Boolean, required: true, default: false },
    journalId: { type: Schema.Types.ObjectId, ref: 'Journal' },
    sourceIdempotencyKey: { type: String, trim: true, maxlength: 120 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true, collection: 'bank_transfers' },
)

bankTransferSchema.index({ organizationId: 1, transferNumber: 1 }, { unique: true })
bankTransferSchema.index({ organizationId: 1, status: 1, transferDate: -1 })
bankTransferSchema.index(
  { organizationId: 1, sourceIdempotencyKey: 1 },
  { unique: true, partialFilterExpression: { sourceIdempotencyKey: { $type: 'string' } } },
)

const bankChequeSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    legalEntityId: { type: Schema.Types.ObjectId, ref: 'LegalEntity', required: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    bankAccountId: { type: Schema.Types.ObjectId, ref: 'BankAccount', required: true },
    chequeNumber: { type: String, required: true, trim: true, maxlength: 40 },
    payee: { type: String, required: true, trim: true, maxlength: 200 },
    amount: money,
    currency: { type: String, required: true, uppercase: true, maxlength: 3 },
    issueDate: { type: Date, required: true },
    clearDate: { type: Date },
    status: {
      type: String,
      required: true,
      enum: Object.values(BANK_CHEQUE_STATUSES),
      default: BANK_CHEQUE_STATUSES.ISSUED,
    },
    memo: { type: String, trim: true, maxlength: 500 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true, collection: 'bank_cheques' },
)

bankChequeSchema.index({ organizationId: 1, bankAccountId: 1, chequeNumber: 1 }, { unique: true })
bankChequeSchema.index({ organizationId: 1, status: 1, issueDate: -1 })

const bankMatchSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    statementLineId: { type: Schema.Types.ObjectId, ref: 'BankStatementLine', required: true },
    bankAccountId: { type: Schema.Types.ObjectId, ref: 'BankAccount', required: true },
    targetType: {
      type: String,
      required: true,
      enum: Object.values(BANK_MATCH_TARGET_TYPES),
    },
    targetId: { type: String, required: true, trim: true, maxlength: 64 },
    amount: money,
    matchedAt: { type: Date, required: true },
    matchedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    notes: { type: String, trim: true, maxlength: 500 },
  },
  { timestamps: true, collection: 'bank_matches' },
)

bankMatchSchema.index({ statementLineId: 1 }, { unique: true })
bankMatchSchema.index({ organizationId: 1, bankAccountId: 1, matchedAt: -1 })

export const BankAccount = model('BankAccount', bankAccountSchema)
export const BankStatement = model('BankStatement', bankStatementSchema)
export const BankStatementLine = model('BankStatementLine', bankStatementLineSchema)
export const BankTransfer = model('BankTransfer', bankTransferSchema)
export const BankCheque = model('BankCheque', bankChequeSchema)
export const BankMatch = model('BankMatch', bankMatchSchema)
