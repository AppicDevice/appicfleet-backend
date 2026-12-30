import { Schema, model } from 'mongoose'
import {
  ADJUSTMENT_ALLOCATION_STATUSES,
  ADJUSTMENT_APPROVAL_STATUSES,
  ADJUSTMENT_ASP_STATUSES,
  ADJUSTMENT_DIRECTIONS,
  ADJUSTMENT_POSTING_STATUSES,
  ADJUSTMENT_SOURCE_MODULES,
  ADJUSTMENT_SOURCE_TYPES,
  ADJUSTMENT_STATUSES,
  ADJUSTMENT_TAX_STATUSES,
  ADJUSTMENT_TYPES,
  SUPPLIER_ACK_STATUSES,
} from '../constants/financial-adjustments.js'

const money = { type: String, required: true, trim: true, maxlength: 20 }
const optionalMoney = { type: String, trim: true, maxlength: 20 }

const financialAdjustmentSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    legalEntityId: { type: Schema.Types.ObjectId, ref: 'LegalEntity', required: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    adjustmentNumber: { type: String, trim: true, maxlength: 32 },
    adjustmentType: { type: String, required: true, enum: Object.values(ADJUSTMENT_TYPES) },
    adjustmentDirection: { type: String, required: true, enum: Object.values(ADJUSTMENT_DIRECTIONS) },
    sourceModule: { type: String, required: true, enum: Object.values(ADJUSTMENT_SOURCE_MODULES) },
    sourceType: { type: String, required: true, enum: Object.values(ADJUSTMENT_SOURCE_TYPES) },
    sourceId: { type: String, required: true, trim: true, maxlength: 64 },
    originalDocumentType: { type: String, trim: true, maxlength: 32 },
    originalDocumentId: { type: Schema.Types.ObjectId },
    originalDocumentNumber: { type: String, trim: true, maxlength: 32 },
    issuedDocumentType: { type: String, trim: true, maxlength: 32 },
    issuedDocumentId: { type: Schema.Types.ObjectId },
    issuedDocumentNumber: { type: String, trim: true, maxlength: 32 },
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer' },
    customerDisplayName: { type: String, trim: true, maxlength: 200 },
    supplierId: { type: Schema.Types.ObjectId, ref: 'Vendor' },
    supplierDisplayName: { type: String, trim: true, maxlength: 200 },
    contractId: { type: Schema.Types.ObjectId, ref: 'Contract' },
    vehicleId: { type: Schema.Types.ObjectId, ref: 'Vehicle' },
    investorId: { type: Schema.Types.ObjectId },
    currency: { type: String, required: true, trim: true, uppercase: true, maxlength: 3 },
    exchangeRate: { type: String, trim: true, maxlength: 20, default: '1.00' },
    functionalCurrency: { type: String, trim: true, uppercase: true, maxlength: 3 },
    adjustmentReasonId: { type: Schema.Types.ObjectId, ref: 'AdjustmentReason' },
    adjustmentReasonCode: { type: String, trim: true, uppercase: true, maxlength: 64 },
    adjustmentDescription: { type: String, required: true, trim: true, maxlength: 2000 },
    subtotal: money,
    discountAmount: { ...money, default: '0.00' },
    taxableAmount: money,
    vatAmount: money,
    totalAmount: money,
    allocatedAmount: { ...money, default: '0.00' },
    remainingAmount: money,
    issueDate: { type: Date },
    accountingDate: { type: Date },
    status: { type: String, required: true, enum: Object.values(ADJUSTMENT_STATUSES) },
    approvalStatus: {
      type: String,
      required: true,
      enum: Object.values(ADJUSTMENT_APPROVAL_STATUSES),
      default: ADJUSTMENT_APPROVAL_STATUSES.PENDING,
    },
    postingStatus: {
      type: String,
      required: true,
      enum: Object.values(ADJUSTMENT_POSTING_STATUSES),
      default: ADJUSTMENT_POSTING_STATUSES.UNPOSTED,
    },
    taxStatus: {
      type: String,
      required: true,
      enum: Object.values(ADJUSTMENT_TAX_STATUSES),
      default: ADJUSTMENT_TAX_STATUSES.NOT_ASSESSED,
    },
    aspStatus: {
      type: String,
      required: true,
      enum: Object.values(ADJUSTMENT_ASP_STATUSES),
      default: ADJUSTMENT_ASP_STATUSES.NOT_REQUIRED,
    },
    allocationStatus: {
      type: String,
      required: true,
      enum: Object.values(ADJUSTMENT_ALLOCATION_STATUSES),
      default: ADJUSTMENT_ALLOCATION_STATUSES.UNALLOCATED,
    },
    supplierAcknowledgementStatus: {
      type: String,
      enum: Object.values(SUPPLIER_ACK_STATUSES),
      default: SUPPLIER_ACK_STATUSES.NOT_REQUESTED,
    },
    vatDeadlineAt: { type: Date },
    vatDeadlineTriggered: { type: Boolean, default: false },
    notes: { type: String, trim: true, maxlength: 2000 },
    idempotencyKey: { type: String, trim: true, maxlength: 128 },
    accountingJournalId: { type: Schema.Types.ObjectId, ref: 'JournalEntry' },
    refundId: { type: Schema.Types.ObjectId, ref: 'Refund' },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    issuedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    postedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    issuedAt: { type: Date },
    postedAt: { type: Date },
    cancelledAt: { type: Date },
    cancelledBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true, collection: 'financial_adjustments' },
)
financialAdjustmentSchema.index(
  { organizationId: 1, legalEntityId: 1, adjustmentNumber: 1 },
  { unique: true, partialFilterExpression: { adjustmentNumber: { $type: 'string' } } },
)
financialAdjustmentSchema.index(
  { organizationId: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } },
)
financialAdjustmentSchema.index(
  { organizationId: 1, sourceType: 1, sourceId: 1, adjustmentType: 1 },
  {
    unique: true,
    partialFilterExpression: {
      sourceType: { $ne: 'MANUAL_FINANCE' },
      status: { $nin: ['CANCELLED', 'REJECTED'] },
    },
  },
)
financialAdjustmentSchema.index({ organizationId: 1, branchId: 1, status: 1, createdAt: -1 })
financialAdjustmentSchema.index({ organizationId: 1, customerId: 1, createdAt: -1 })
financialAdjustmentSchema.index({ organizationId: 1, originalDocumentId: 1, status: 1 })

const financialAdjustmentLineSchema = new Schema(
  {
    adjustmentId: { type: Schema.Types.ObjectId, ref: 'FinancialAdjustment', required: true },
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    originalInvoiceLineId: { type: Schema.Types.ObjectId, ref: 'InvoiceLine' },
    description: { type: String, required: true, trim: true, maxlength: 500 },
    itemType: { type: String, trim: true, maxlength: 32 },
    itemReferenceId: { type: String, trim: true, maxlength: 64 },
    quantity: { type: Number, required: true, min: 1 },
    unitPrice: money,
    originalLineAmount: optionalMoney,
    previouslyCreditedAmount: { ...optionalMoney, default: '0.00' },
    currentCreditAmount: optionalMoney,
    discountAmount: { ...money, default: '0.00' },
    taxableAmount: money,
    vatRate: { ...money, default: '0.00' },
    vatCategory: { type: String, trim: true, maxlength: 64 },
    vatAmount: money,
    totalAmount: money,
    taxCode: { type: String, trim: true, uppercase: true, maxlength: 32 },
    taxTreatment: { type: String, trim: true, uppercase: true, maxlength: 32 },
    pricingMode: { type: String, trim: true, uppercase: true, maxlength: 16, default: 'EXCLUSIVE' },
    revenueAccountId: { type: Schema.Types.ObjectId },
    expenseAccountId: { type: Schema.Types.ObjectId },
    taxAccountId: { type: Schema.Types.ObjectId },
    vehicleId: { type: Schema.Types.ObjectId, ref: 'Vehicle' },
    contractId: { type: Schema.Types.ObjectId, ref: 'Contract' },
    sortOrder: { type: Number, required: true, min: 0 },
  },
  { timestamps: { createdAt: true, updatedAt: false }, collection: 'financial_adjustment_lines' },
)
financialAdjustmentLineSchema.index({ adjustmentId: 1, sortOrder: 1 })
financialAdjustmentLineSchema.index({ organizationId: 1, originalInvoiceLineId: 1 })

const adjustmentApprovalSchema = new Schema(
  {
    adjustmentId: { type: Schema.Types.ObjectId, ref: 'FinancialAdjustment', required: true },
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    approvalLevel: { type: Number, required: true, min: 1 },
    assignedUserId: { type: Schema.Types.ObjectId, ref: 'User' },
    approverRole: { type: String, trim: true, maxlength: 64 },
    approvalStatus: { type: String, required: true, enum: Object.values(ADJUSTMENT_APPROVAL_STATUSES) },
    action: { type: String, trim: true, maxlength: 32 },
    comments: { type: String, trim: true, maxlength: 2000 },
    approvedAt: { type: Date },
    rejectedAt: { type: Date },
    actorUserId: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true, collection: 'adjustment_approvals' },
)
adjustmentApprovalSchema.index({ adjustmentId: 1, approvalLevel: 1, createdAt: 1 })

const adjustmentAllocationSchema = new Schema(
  {
    adjustmentId: { type: Schema.Types.ObjectId, ref: 'FinancialAdjustment', required: true },
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    targetDocumentType: { type: String, required: true, trim: true, maxlength: 32 },
    targetDocumentId: { type: Schema.Types.ObjectId, required: true },
    allocatedAmount: money,
    allocationDate: { type: Date, required: true },
    allocationStatus: { type: String, required: true, maxlength: 32, default: 'POSTED' },
    allocatedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false }, collection: 'adjustment_allocations' },
)
adjustmentAllocationSchema.index({ adjustmentId: 1, createdAt: 1 })
adjustmentAllocationSchema.index({ organizationId: 1, targetDocumentType: 1, targetDocumentId: 1 })

const adjustmentReasonSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    code: { type: String, required: true, trim: true, uppercase: true, maxlength: 64 },
    name: { type: String, required: true, trim: true, maxlength: 200 },
    nameAr: { type: String, trim: true, maxlength: 200 },
    requiresApproval: { type: Boolean, default: true },
    applicableTypes: { type: [String], default: [] },
    isActive: { type: Boolean, default: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true, collection: 'adjustment_reasons' },
)
adjustmentReasonSchema.index({ organizationId: 1, code: 1 }, { unique: true })

const adjustmentApprovalRuleSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    legalEntityId: { type: Schema.Types.ObjectId, ref: 'LegalEntity' },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch' },
    documentType: { type: String, trim: true, maxlength: 64 },
    sourceModule: { type: String, trim: true, maxlength: 32 },
    reasonCode: { type: String, trim: true, maxlength: 64 },
    minAmount: { type: String, trim: true, maxlength: 20, default: '0.00' },
    maxAmount: { type: String, trim: true, maxlength: 20 },
    approvalLevels: { type: Number, required: true, min: 1, default: 1 },
    requireSegregationOfDuties: { type: Boolean, default: true },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true, collection: 'adjustment_approval_rules' },
)
adjustmentApprovalRuleSchema.index({ organizationId: 1, isActive: 1 })

const customerCreditBalanceSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    legalEntityId: { type: Schema.Types.ObjectId, ref: 'LegalEntity', required: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
    currency: { type: String, required: true, trim: true, uppercase: true, maxlength: 3 },
    availableAmount: { ...money, default: '0.00' },
    reservedAmount: { ...money, default: '0.00' },
  },
  { timestamps: true, collection: 'customer_credit_balances' },
)
customerCreditBalanceSchema.index(
  { organizationId: 1, legalEntityId: 1, customerId: 1, currency: 1 },
  { unique: true },
)

const customerCreditMovementSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
    legalEntityId: { type: Schema.Types.ObjectId, ref: 'LegalEntity', required: true },
    currency: { type: String, required: true, maxlength: 3 },
    kind: { type: String, required: true, maxlength: 32 },
    amount: money,
    adjustmentId: { type: Schema.Types.ObjectId, ref: 'FinancialAdjustment' },
    invoiceId: { type: Schema.Types.ObjectId, ref: 'Invoice' },
    refundId: { type: Schema.Types.ObjectId },
    sourceId: { type: String, trim: true, maxlength: 64 },
    actorUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false }, collection: 'customer_credit_movements' },
)
customerCreditMovementSchema.index({ organizationId: 1, customerId: 1, createdAt: -1 })
customerCreditMovementSchema.index(
  { organizationId: 1, kind: 1, sourceId: 1 },
  { unique: true, partialFilterExpression: { sourceId: { $type: 'string' } } },
)

const supplierAdjustmentSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    legalEntityId: { type: Schema.Types.ObjectId, ref: 'LegalEntity', required: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    adjustmentId: { type: Schema.Types.ObjectId, ref: 'FinancialAdjustment', required: true },
    documentKind: { type: String, required: true, enum: ['SUPPLIER_DEBIT_REQUEST', 'SUPPLIER_CREDIT_NOTE'] },
    supplierId: { type: Schema.Types.ObjectId, required: true },
    supplierDisplayName: { type: String, required: true, trim: true, maxlength: 200 },
    originalBillId: { type: Schema.Types.ObjectId },
    originalBillNumber: { type: String, trim: true, maxlength: 32 },
    purchaseOrderId: { type: Schema.Types.ObjectId },
    goodsReceiptId: { type: Schema.Types.ObjectId },
    expenseId: { type: Schema.Types.ObjectId },
    supplierDocumentNumber: { type: String, trim: true, maxlength: 64 },
    acknowledgementStatus: {
      type: String,
      required: true,
      enum: Object.values(SUPPLIER_ACK_STATUSES),
      default: SUPPLIER_ACK_STATUSES.PENDING,
    },
    subtotal: money,
    vatAmount: money,
    totalAmount: money,
    currency: { type: String, required: true, maxlength: 3 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true, collection: 'supplier_adjustments' },
)
supplierAdjustmentSchema.index({ organizationId: 1, adjustmentId: 1 }, { unique: true })
supplierAdjustmentSchema.index({ organizationId: 1, supplierId: 1, createdAt: -1 })

export const FinancialAdjustment = model('FinancialAdjustment', financialAdjustmentSchema)
export const FinancialAdjustmentLine = model('FinancialAdjustmentLine', financialAdjustmentLineSchema)
export const AdjustmentApproval = model('AdjustmentApproval', adjustmentApprovalSchema)
export const AdjustmentAllocation = model('AdjustmentAllocation', adjustmentAllocationSchema)
export const AdjustmentReason = model('AdjustmentReason', adjustmentReasonSchema)
export const AdjustmentApprovalRule = model('AdjustmentApprovalRule', adjustmentApprovalRuleSchema)
export const CustomerCreditBalance = model('CustomerCreditBalance', customerCreditBalanceSchema)
export const CustomerCreditMovement = model('CustomerCreditMovement', customerCreditMovementSchema)
export const SupplierAdjustment = model('SupplierAdjustment', supplierAdjustmentSchema)
