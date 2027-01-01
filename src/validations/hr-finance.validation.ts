import { z } from 'zod'
import {
  COMMISSION_BASES,
  COMMISSION_TIER_MODES,
  RECOVERY_SOURCE_TYPES,
  SETTLEMENT_REASONS,
} from '../constants/hr-finance.js'
import { objectIdSchema, paginationQuerySchema } from './common.validation.js'
import { enumInput, instantSchema, moneySchema, optionalText } from './vehicle.validation.js'

export const listHrFinanceQuerySchema = paginationQuerySchema.extend({
  organizationId: objectIdSchema.optional(),
  employeeId: objectIdSchema.optional(),
  payrollPeriodId: objectIdSchema.optional(),
  status: z.string().trim().max(40).optional(),
})

export const createCommissionPlanBodySchema = z.object({
  organizationId: objectIdSchema.optional(),
  legalEntityId: objectIdSchema.optional(),
  code: z.string().trim().min(2).max(32),
  name: z.string().trim().min(2).max(200),
  basis: enumInput(Object.values(COMMISSION_BASES)),
  ratePercent: moneySchema.optional(),
  fixedAmount: moneySchema.optional(),
  targetAmount: moneySchema.optional(),
  tierMode: enumInput(Object.values(COMMISSION_TIER_MODES)).optional(),
  tiers: z
    .array(
      z.object({
        fromAmount: moneySchema,
        toAmount: moneySchema.optional(),
        ratePercent: moneySchema,
      }),
    )
    .max(20)
    .optional(),
  currency: z.string().trim().length(3).optional(),
  effectiveFrom: instantSchema.optional(),
})

export const settlementPreviewQuerySchema = z.object({
  organizationId: objectIdSchema.optional(),
  employeeId: objectIdSchema,
  payrollAlreadySettled: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .optional()
    .transform((value) => value === true || value === 'true'),
  lastWorkingDate: z.string().trim().max(40).optional(),
})

export const assignCommissionBodySchema = z.object({
  organizationId: objectIdSchema.optional(),
  employeeId: objectIdSchema,
  commissionPlanId: objectIdSchema,
  effectiveFrom: instantSchema.optional(),
})

export const attributionBodySchema = z.object({
  organizationId: objectIdSchema.optional(),
  contractId: objectIdSchema,
  splits: z
    .array(
      z.object({
        employeeId: objectIdSchema,
        sharePercent: moneySchema,
      }),
    )
    .min(1)
    .max(10),
})

export const generateCommissionBodySchema = z.object({
  organizationId: objectIdSchema.optional(),
  payrollPeriodId: objectIdSchema,
})

export const manualCommissionBodySchema = z.object({
  organizationId: objectIdSchema.optional(),
  employeeId: objectIdSchema,
  payrollPeriodId: objectIdSchema.optional(),
  amount: moneySchema,
  currency: z.string().trim().length(3).optional(),
  sourceId: optionalText(64),
  notes: optionalText(2000),
})

export const createRecoveryBodySchema = z.object({
  organizationId: objectIdSchema.optional(),
  employeeId: objectIdSchema,
  sourceType: enumInput(Object.values(RECOVERY_SOURCE_TYPES)),
  sourceId: z.string().trim().min(1).max(64),
  sourceReference: optionalText(120),
  vehicleId: objectIdSchema.optional(),
  originalAmount: moneySchema,
  installmentAmount: moneySchema.optional(),
  currency: z.string().trim().length(3).optional(),
  evidenceNote: optionalText(2000),
  employeeAcknowledged: z.boolean().optional(),
  deductionLimitPercent: moneySchema.optional(),
})

export const recoveryActionBodySchema = z.object({
  disputedAmount: moneySchema.optional(),
  approvedAmount: moneySchema.optional(),
  amount: moneySchema.optional(),
  note: optionalText(500),
  resolveDispute: z.boolean().optional(),
  employeeAcknowledged: z.boolean().optional(),
  reference: optionalText(80),
})

export const createEncashmentBodySchema = z.object({
  organizationId: objectIdSchema.optional(),
  employeeId: objectIdSchema,
  leaveTypeId: objectIdSchema,
  payrollPeriodId: objectIdSchema.optional(),
  periodYear: z.coerce.number().int().min(2000).max(2100).optional(),
  days: z.string().trim().min(1).max(12),
  dailyRate: moneySchema,
  currency: z.string().trim().length(3).optional(),
})

export const createSettlementBodySchema = z.object({
  organizationId: objectIdSchema.optional(),
  employeeId: objectIdSchema,
  reason: enumInput(Object.values(SETTLEMENT_REASONS)),
  lastWorkingDate: instantSchema,
  noticeDays: z.coerce.number().int().min(0).max(365).optional(),
  outstandingSalary: moneySchema.optional(),
  eligibleCommission: moneySchema.optional(),
  approvedReimbursements: moneySchema.optional(),
  leaveEncashment: moneySchema.optional(),
  gratuityAmount: moneySchema.optional(),
  outstandingAdvances: moneySchema.optional(),
  authorizedRecoveries: moneySchema.optional(),
  currency: z.string().trim().length(3).optional(),
  assetClearance: z.boolean().optional(),
  cashierClearance: z.boolean().optional(),
  payrollAlreadySettled: z.boolean().optional(),
  notes: optionalText(2000),
})

export const lockPayrollInputsBodySchema = z.object({
  organizationId: objectIdSchema.optional(),
  legalEntityId: objectIdSchema,
  periodStart: z.string().trim().min(10).max(10),
  periodEnd: z.string().trim().min(10).max(10),
})
