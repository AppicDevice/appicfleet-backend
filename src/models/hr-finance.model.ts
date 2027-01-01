import { Schema, model } from 'mongoose'
import {
  ADVANCE_KINDS,
  COMMISSION_BASES,
  COMMISSION_STATUSES,
  COMMISSION_TIER_MODES,
  ENCASHMENT_STATUSES,
  RECOVERY_LEDGER_KINDS,
  RECOVERY_SOURCE_TYPES,
  RECOVERY_STATUSES,
  SETTLEMENT_REASONS,
  SETTLEMENT_STATUSES,
} from '../constants/hr-finance.js'

const money = { type: String, required: true, trim: true, maxlength: 20 }

const commissionPlanSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    legalEntityId: { type: Schema.Types.ObjectId, ref: 'LegalEntity' },
    code: { type: String, required: true, trim: true, uppercase: true, maxlength: 32 },
    name: { type: String, required: true, trim: true, maxlength: 200 },
    basis: { type: String, required: true, enum: Object.values(COMMISSION_BASES) },
    ratePercent: { type: String, trim: true, maxlength: 20 },
    fixedAmount: { type: String, trim: true, maxlength: 20 },
    targetAmount: { type: String, trim: true, maxlength: 20 },
    tierMode: {
      type: String,
      enum: Object.values(COMMISSION_TIER_MODES),
      default: COMMISSION_TIER_MODES.WHOLE_AMOUNT,
    },
    tiers: {
      type: [
        {
          fromAmount: { type: String, required: true },
          toAmount: { type: String },
          ratePercent: { type: String, required: true },
        },
      ],
      default: [],
    },
    currency: { type: String, required: true, uppercase: true, maxlength: 3, default: 'AED' },
    status: { type: String, required: true, default: 'ACTIVE' },
    effectiveFrom: { type: Date, required: true },
    effectiveTo: { type: Date },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true, collection: 'commission_plans' },
)
commissionPlanSchema.index({ organizationId: 1, code: 1 }, { unique: true })

const commissionAssignmentSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    legalEntityId: { type: Schema.Types.ObjectId, ref: 'LegalEntity', required: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    employeeId: { type: Schema.Types.ObjectId, ref: 'Employee', required: true },
    commissionPlanId: { type: Schema.Types.ObjectId, ref: 'CommissionPlan', required: true },
    effectiveFrom: { type: Date, required: true },
    effectiveTo: { type: Date },
    status: { type: String, required: true, default: 'ACTIVE' },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true, collection: 'employee_commission_assignments' },
)
commissionAssignmentSchema.index({ organizationId: 1, employeeId: 1, status: 1, effectiveFrom: -1 })

const attributionSplitSchema = new Schema(
  {
    employeeId: { type: Schema.Types.ObjectId, ref: 'Employee', required: true },
    sharePercent: { type: String, required: true, trim: true, maxlength: 20 },
  },
  { _id: false },
)

const commissionAttributionSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    contractId: { type: Schema.Types.ObjectId, ref: 'Contract', required: true },
    splits: { type: [attributionSplitSchema], required: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true, collection: 'commission_attributions' },
)
commissionAttributionSchema.index({ organizationId: 1, contractId: 1 }, { unique: true })

const commissionEntrySchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    legalEntityId: { type: Schema.Types.ObjectId, ref: 'LegalEntity', required: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    employeeId: { type: Schema.Types.ObjectId, ref: 'Employee', required: true },
    commissionPlanId: { type: Schema.Types.ObjectId, ref: 'CommissionPlan' },
    payrollPeriodId: { type: Schema.Types.ObjectId, ref: 'PayrollPeriod' },
    payrollRunId: { type: Schema.Types.ObjectId, ref: 'PayrollRun' },
    basis: { type: String, required: true, enum: Object.values(COMMISSION_BASES) },
    sourceType: { type: String, required: true, trim: true, maxlength: 40 },
    sourceId: { type: String, required: true, trim: true, maxlength: 64 },
    sourceDocumentNumber: { type: String, trim: true, maxlength: 40 },
    contractId: { type: Schema.Types.ObjectId, ref: 'Contract' },
    eligibleAmount: money,
    sharePercent: { type: String, required: true, trim: true, maxlength: 20, default: '100.00' },
    amount: money,
    currency: { type: String, required: true, uppercase: true, maxlength: 3 },
    status: { type: String, required: true, enum: Object.values(COMMISSION_STATUSES) },
    idempotencyKey: { type: String, required: true, trim: true, maxlength: 200 },
    notes: { type: String, trim: true, maxlength: 2000 },
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    approvedAt: { type: Date },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true, collection: 'commission_entries' },
)
commissionEntrySchema.index({ organizationId: 1, idempotencyKey: 1 }, { unique: true })
commissionEntrySchema.index({ organizationId: 1, employeeId: 1, status: 1, createdAt: -1 })
commissionEntrySchema.index({ organizationId: 1, payrollPeriodId: 1, status: 1 })

const recoverySchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    legalEntityId: { type: Schema.Types.ObjectId, ref: 'LegalEntity', required: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    employeeId: { type: Schema.Types.ObjectId, ref: 'Employee', required: true },
    recoveryNumber: { type: String, required: true, trim: true, maxlength: 32 },
    sourceType: { type: String, required: true, enum: Object.values(RECOVERY_SOURCE_TYPES) },
    sourceId: { type: String, required: true, trim: true, maxlength: 64 },
    sourceReference: { type: String, trim: true, maxlength: 120 },
    vehicleId: { type: Schema.Types.ObjectId, ref: 'Vehicle' },
    originalAmount: money,
    approvedAmount: { type: String, trim: true, maxlength: 20, default: '0.00' },
    disputedAmount: { type: String, trim: true, maxlength: 20, default: '0.00' },
    recoveredAmount: { type: String, trim: true, maxlength: 20, default: '0.00' },
    remainingAmount: money,
    installmentAmount: money,
    currency: { type: String, required: true, uppercase: true, maxlength: 3 },
    status: { type: String, required: true, enum: Object.values(RECOVERY_STATUSES) },
    evidenceNote: { type: String, trim: true, maxlength: 2000 },
    employeeAcknowledged: { type: Boolean, default: false },
    deductionLimitPercent: { type: String, trim: true, maxlength: 20 },
    processedPayrollKeys: { type: [String], default: [] },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    approvedAt: { type: Date },
  },
  { timestamps: true, collection: 'employee_recoveries' },
)
recoverySchema.index({ organizationId: 1, recoveryNumber: 1 }, { unique: true })
recoverySchema.index(
  { organizationId: 1, sourceType: 1, sourceId: 1, employeeId: 1 },
  { unique: true },
)
recoverySchema.index({ organizationId: 1, employeeId: 1, status: 1 })

const recoveryLedgerSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    recoveryId: { type: Schema.Types.ObjectId, ref: 'EmployeeRecovery', required: true },
    employeeId: { type: Schema.Types.ObjectId, ref: 'Employee', required: true },
    kind: { type: String, required: true, enum: Object.values(RECOVERY_LEDGER_KINDS) },
    amount: money,
    remainingAfter: money,
    idempotencyKey: { type: String, required: true, trim: true, maxlength: 160 },
    note: { type: String, trim: true, maxlength: 500 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true, collection: 'employee_recovery_ledger' },
)
recoveryLedgerSchema.index({ organizationId: 1, idempotencyKey: 1 }, { unique: true })
recoveryLedgerSchema.index({ recoveryId: 1, createdAt: 1 })

const encashmentSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    legalEntityId: { type: Schema.Types.ObjectId, ref: 'LegalEntity', required: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    employeeId: { type: Schema.Types.ObjectId, ref: 'Employee', required: true },
    leaveTypeId: { type: Schema.Types.ObjectId, ref: 'LeaveType', required: true },
    leaveBalanceId: { type: Schema.Types.ObjectId, ref: 'EmployeeLeaveBalance', required: true },
    payrollPeriodId: { type: Schema.Types.ObjectId, ref: 'PayrollPeriod' },
    days: { type: String, required: true, trim: true, maxlength: 12 },
    dailyRate: money,
    amount: money,
    currency: { type: String, required: true, uppercase: true, maxlength: 3 },
    status: { type: String, required: true, enum: Object.values(ENCASHMENT_STATUSES) },
    idempotencyKey: { type: String, required: true, trim: true, maxlength: 160 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    approvedAt: { type: Date },
  },
  { timestamps: true, collection: 'leave_encashments' },
)
encashmentSchema.index({ organizationId: 1, idempotencyKey: 1 }, { unique: true })
encashmentSchema.index({ organizationId: 1, employeeId: 1, status: 1 })

const settlementSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    legalEntityId: { type: Schema.Types.ObjectId, ref: 'LegalEntity', required: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    employeeId: { type: Schema.Types.ObjectId, ref: 'Employee', required: true },
    settlementNumber: { type: String, required: true, trim: true, maxlength: 32 },
    reason: { type: String, required: true, enum: Object.values(SETTLEMENT_REASONS) },
    lastWorkingDate: { type: Date, required: true },
    noticeDays: { type: Number, min: 0, default: 0 },
    outstandingSalary: money,
    eligibleCommission: money,
    approvedReimbursements: money,
    leaveEncashment: money,
    gratuityAmount: money,
    outstandingAdvances: money,
    authorizedRecoveries: money,
    netPayable: money,
    currency: { type: String, required: true, uppercase: true, maxlength: 3 },
    assetClearance: { type: Boolean, default: false },
    cashierClearance: { type: Boolean, default: false },
    notes: { type: String, trim: true, maxlength: 2000 },
    status: { type: String, required: true, enum: Object.values(SETTLEMENT_STATUSES) },
    payrollAlreadySettled: { type: Boolean, default: false },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    approvedAt: { type: Date },
    hrApprovedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    hrApprovedAt: { type: Date },
    legalApprovedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    legalApprovedAt: { type: Date },
  },
  { timestamps: true, collection: 'employee_final_settlements' },
)
settlementSchema.index({ organizationId: 1, settlementNumber: 1 }, { unique: true })
settlementSchema.index(
  { organizationId: 1, employeeId: 1 },
  {
    unique: true,
    partialFilterExpression: {
      status: { $in: ['DRAFT', 'PENDING_APPROVAL', 'HR_APPROVED', 'APPROVED', 'POSTED', 'PAID'] },
    },
  },
)

const payrollInputLockSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    legalEntityId: { type: Schema.Types.ObjectId, ref: 'LegalEntity', required: true },
    periodStart: { type: String, required: true, trim: true, maxlength: 10 },
    periodEnd: { type: String, required: true, trim: true, maxlength: 10 },
    locked: { type: Boolean, required: true, default: true },
    lockedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    lockedAt: { type: Date, required: true },
  },
  { timestamps: true, collection: 'payroll_input_locks' },
)
payrollInputLockSchema.index(
  { organizationId: 1, legalEntityId: 1, periodStart: 1, periodEnd: 1 },
  { unique: true },
)

const hrFinanceCounterSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    name: { type: String, required: true, trim: true, maxlength: 64 },
    seq: { type: Number, required: true, default: 0 },
  },
  { timestamps: true, collection: 'hr_finance_counters' },
)
hrFinanceCounterSchema.index({ organizationId: 1, name: 1 }, { unique: true })

export const CommissionPlanModel = model('CommissionPlan', commissionPlanSchema)
export const EmployeeCommissionAssignmentModel = model(
  'EmployeeCommissionAssignment',
  commissionAssignmentSchema,
)
export const CommissionAttributionModel = model('CommissionAttribution', commissionAttributionSchema)
export const CommissionEntryModel = model('CommissionEntry', commissionEntrySchema)
export const EmployeeRecoveryModel = model('EmployeeRecovery', recoverySchema)
export const EmployeeRecoveryLedgerModel = model('EmployeeRecoveryLedger', recoveryLedgerSchema)
export const LeaveEncashmentModel = model('LeaveEncashment', encashmentSchema)
export const EmployeeFinalSettlementModel = model('EmployeeFinalSettlement', settlementSchema)
export const PayrollInputLockModel = model('PayrollInputLock', payrollInputLockSchema)
export const HrFinanceCounterModel = model('HrFinanceCounter', hrFinanceCounterSchema)

export { ADVANCE_KINDS }
