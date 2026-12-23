/**
 * Assignment-level rental snapshots. Historical calendar rows read these values
 * instead of the latest contract pricing fields.
 */
import { ASSIGNMENT_STATUSES } from '../../constants/vehicles.js'
import { addMoney, isZeroMoney, normalizeMoney } from '../../utils/money.js'

export type AssignmentPricingSnapshot = {
  dailyRate?: string
  rateAmount?: string
  ratePeriod?: string
  rentalPeriod?: string
  rentalAmount?: string
  currency?: string
  replacementId?: string
}

export type AssignmentCalendarSource = {
  status?: string
  assignmentType?: string
  dailyRate?: string
  rateAmount?: string
  ratePeriod?: string
  rentalPeriod?: string
  rentalAmount?: string
  currency?: string
  replacementId?: string
}

export type ReplacementCalendarSource = {
  id?: string
  previousAssignmentId?: string
  replacementAssignmentId?: string
  billingSnapshot?: Record<string, unknown>
}

function textOf(value: unknown): string | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim().replace(/,/g, '')
  return trimmed || undefined
}

function moneyOf(value: unknown): string | undefined {
  const text = textOf(value)
  if (!text || !/^-?\d+(\.\d+)?$/.test(text)) return undefined
  return normalizeMoney(text)
}

export function ratePeriodOf(details: Record<string, unknown> | undefined): string {
  const raw = (textOf(details?.rentalPeriod) || textOf(details?.ratePeriod) || 'daily').toLowerCase()
  if (raw.includes('month')) return 'monthly'
  if (raw.includes('week')) return 'weekly'
  if (raw.includes('year')) return 'yearly'
  return 'daily'
}

export function snapshotFromContractDetails(
  details: Record<string, unknown> | undefined,
  extras?: {
    dailyRate?: string
    rentalAmount?: string
    replacementId?: string
    currency?: string
  },
): AssignmentPricingSnapshot {
  const source = details ?? {}
  const rate =
    moneyOf(extras?.dailyRate) ||
    moneyOf(source.dailyRate) ||
    moneyOf(source.rate) ||
    moneyOf(source.unitAmount)
  const rentalAmount =
    moneyOf(extras?.rentalAmount) ||
    moneyOf(source.amountOverride) ||
    moneyOf(source.rentalAmount) ||
    moneyOf(source.netAmount) ||
    moneyOf(source.amount)
  const period = ratePeriodOf(source)
  return {
    dailyRate: rate,
    rateAmount: rate,
    ratePeriod: period,
    rentalPeriod: period,
    rentalAmount,
    currency: extras?.currency || textOf(source.currency) || 'AED',
    replacementId: extras?.replacementId,
  }
}

export function replacementAssignmentAmounts(quote: {
  billingMethod?: string
  previousVehicleAllocation?: string
  replacementVehicleAllocation?: string
  additionalRentalAmount?: string
  originalUnitRate?: string
  replacementUnitRate?: string
}): {
  previous: AssignmentPricingSnapshot
  next: AssignmentPricingSnapshot
} {
  const previousRate = moneyOf(quote.originalUnitRate)
  const nextRate = moneyOf(quote.replacementUnitRate) || previousRate
  const previousAmount = moneyOf(quote.previousVehicleAllocation)
  let nextAmount = moneyOf(quote.replacementVehicleAllocation)
  const additional = moneyOf(quote.additionalRentalAmount)
  if (nextAmount && additional && !isZeroMoney(additional) && quote.billingMethod === 'additional_amount') {
    nextAmount = addMoney(nextAmount, additional)
  }
  return {
    previous: {
      dailyRate: previousRate,
      rateAmount: previousRate,
      rentalAmount: previousAmount,
    },
    next: {
      dailyRate: nextRate,
      rateAmount: nextRate,
      rentalAmount: nextAmount,
    },
  }
}

function snapshotText(snapshot: Record<string, unknown> | undefined, key: string): string | undefined {
  return moneyOf(snapshot?.[key]) || textOf(snapshot?.[key])
}

/** Prefer the stored assignment snapshot. Reconstruct from replacement history only when missing. */
export function resolveAssignmentCalendarPricing(input: {
  assignmentId?: string
  assignment: AssignmentCalendarSource
  replacement?: ReplacementCalendarSource
  contractDetails?: Record<string, unknown>
  allowLiveContractPricing: boolean
}): {
  dailyRate?: string
  rateAmount?: string
  ratePeriod?: string
  rentalPeriod?: string
  totalAmount?: string
  currency?: string
} {
  const assignment = input.assignment
  const storedRate = moneyOf(assignment.dailyRate) || moneyOf(assignment.rateAmount)
  const storedAmount = moneyOf(assignment.rentalAmount)
  if (storedRate || storedAmount) {
    const period = assignment.ratePeriod || assignment.rentalPeriod || 'daily'
    return {
      dailyRate: storedRate,
      rateAmount: storedRate,
      ratePeriod: period,
      rentalPeriod: assignment.rentalPeriod || period,
      totalAmount: storedAmount,
      currency: assignment.currency || 'AED',
    }
  }

  const billing = input.replacement?.billingSnapshot
  const assignmentIsPrevious =
    Boolean(input.assignmentId) && input.replacement?.previousAssignmentId === input.assignmentId
  if (billing) {
    const rate = assignmentIsPrevious
      ? snapshotText(billing, 'originalUnitRate')
      : snapshotText(billing, 'replacementUnitRate') || snapshotText(billing, 'originalUnitRate')
    const amount = assignmentIsPrevious
      ? snapshotText(billing, 'previousVehicleAllocation')
      : snapshotText(billing, 'replacementVehicleAllocation')
    if (rate || amount) {
      return {
        dailyRate: rate,
        rateAmount: rate,
        ratePeriod: snapshotText(billing, 'rentalPeriod') || 'daily',
        rentalPeriod: snapshotText(billing, 'rentalPeriod') || 'daily',
        totalAmount: amount,
        currency: assignment.currency || textOf(input.contractDetails?.currency) || 'AED',
      }
    }
  }

  if (!input.allowLiveContractPricing) {
    return { currency: assignment.currency || 'AED' }
  }
  const live = snapshotFromContractDetails(input.contractDetails)
  return {
    dailyRate: live.dailyRate,
    rateAmount: live.rateAmount,
    ratePeriod: live.ratePeriod,
    rentalPeriod: live.rentalPeriod,
    totalAmount: live.rentalAmount,
    currency: live.currency,
  }
}

export function assignmentCalendarStatus(input: {
  assignmentStatus: string
  contractStatus?: string
}): string {
  const assignmentStatus = String(input.assignmentStatus || '').toUpperCase()
  if (assignmentStatus === ASSIGNMENT_STATUSES.RELEASED) return 'released'
  if (assignmentStatus === ASSIGNMENT_STATUSES.SUSPENDED) return 'suspended'
  return (input.contractStatus || assignmentStatus).toLowerCase()
}

export function assignmentCurrentlyInUse(assignmentStatus: string, contractOpen: boolean): boolean {
  return String(assignmentStatus).toUpperCase() === ASSIGNMENT_STATUSES.ACTIVE && contractOpen
}

export function matchReplacementForAssignment(
  assignmentId: string,
  replacements: readonly ReplacementCalendarSource[],
): ReplacementCalendarSource | undefined {
  return replacements.find(
    (row) => row.previousAssignmentId === assignmentId || row.replacementAssignmentId === assignmentId,
  )
}

export function assignmentWasReplaced(
  assignmentId: string,
  replacements: readonly ReplacementCalendarSource[],
): boolean {
  return replacements.some((row) => row.previousAssignmentId === assignmentId)
}
