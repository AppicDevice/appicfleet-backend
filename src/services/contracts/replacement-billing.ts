/**
 * Authoritative rental allocation for mid-contract vehicle replacement.
 * Frontend preview mirrors this; never trust client totals for charging.
 */
import {
  addMoney,
  allocateMoneyByDays,
  compareMoney,
  isZeroMoney,
  multiplyMoney,
  normalizeMoney,
  percentOfMoney,
  subtractMoney,
} from '../../utils/money.js'
import { periodDayBasis, periodUnits, type RentalPeriod } from './contract-pricing.js'

export const REPLACEMENT_BILLING_METHODS = {
  ADJUST_AMOUNT: 'adjust_amount',
  ADDITIONAL_AMOUNT: 'additional_amount',
  RECALCULATE: 'recalculate',
} as const

export type ReplacementBillingMethod =
  (typeof REPLACEMENT_BILLING_METHODS)[keyof typeof REPLACEMENT_BILLING_METHODS]

export type AdditionalCalcType = 'fixed' | 'daily' | 'weekly' | 'monthly'

export type ReplacementBillingInput = {
  billingMethod: ReplacementBillingMethod
  /** Contract / assignment window. */
  contractStartsAt: Date
  contractEndsAt: Date
  /** Instant the previous vehicle closes and replacement starts. */
  occurredAt: Date
  /** Original contract rental total (grand / override / rate×units). */
  originalRentalAmount: string
  /** Period unit rate on the contract (dailyRate in details). */
  originalUnitRate: string
  rentalPeriod: RentalPeriod
  /** Replacement vehicle period unit rate (required for recalculate; optional otherwise). */
  replacementUnitRate?: string
  /** Additional-amount mode. */
  additionalCalcType?: AdditionalCalcType
  /** Fixed additional amount, or period rate when calc type is daily/weekly/monthly. */
  additionalAmount?: string
  addVat?: boolean
  amountContainsVat?: boolean
  taxRatePercent?: string
}

export type ReplacementBillingQuote = {
  billingMethod: ReplacementBillingMethod
  totalChargeableDays: number
  previousChargeableDays: number
  remainingChargeableDays: number
  previousUnits: number
  remainingUnits: number
  originalRentalAmount: string
  previousVehicleAllocation: string
  replacementVehicleAllocation: string
  revisedContractRental: string
  additionalRentalAmount: string
  creditAmount: string
  /** Signed delta vs original rental (positive = extra charge, negative = credit). */
  rentalDelta: string
  vatOnDelta: string
  newInvoiceAmount: string
  needsSupplementalInvoice: boolean
  needsCreditNote: boolean
  rentalPeriod: RentalPeriod
  originalUnitRate: string
  replacementUnitRate: string
}

const MS_PER_DAY = 24 * 60 * 60 * 1000

export function chargeableDaysBetween(startsAt: Date, endsAt: Date): number {
  const span = endsAt.getTime() - startsAt.getTime()
  if (span <= 0) return 0
  return Math.max(1, Math.ceil(span / MS_PER_DAY))
}

function resolveTaxRate(input: ReplacementBillingInput): string {
  if (input.amountContainsVat || input.addVat) {
    return normalizeMoney(input.taxRatePercent || '5.00')
  }
  return '0.00'
}

function vatOnExclusive(net: string, ratePercent: string): string {
  if (isZeroMoney(net) || isZeroMoney(ratePercent)) return '0.00'
  return percentOfMoney(net, ratePercent)
}

/** Period fee × calendar days (monthly ÷30, weekly ÷7, daily × days). */
export function periodAmountForDays(
  unitAmount: string,
  calendarDays: number,
  period: RentalPeriod,
): string {
  const days = Math.max(0, calendarDays)
  if (days === 0 || isZeroMoney(unitAmount)) return '0.00'
  const unit = normalizeMoney(unitAmount)
  if (period === 'daily') return multiplyMoney(unit, days)
  return allocateMoneyByDays(unit, periodDayBasis(period), days)
}

/**
 * Build the replacement rental quote. Allocations always reconcile:
 * adjust_amount → previous + replacement = original (exact cents).
 */
export function quoteReplacementBilling(input: ReplacementBillingInput): ReplacementBillingQuote {
  const method = input.billingMethod
  const period = input.rentalPeriod
  const original = normalizeMoney(input.originalRentalAmount)
  const originalRate = normalizeMoney(input.originalUnitRate || '0')
  const replacementRate = normalizeMoney(
    input.replacementUnitRate || input.originalUnitRate || '0',
  )

  const totalDays = chargeableDaysBetween(input.contractStartsAt, input.contractEndsAt)
  const previousDays = Math.min(
    totalDays,
    chargeableDaysBetween(input.contractStartsAt, input.occurredAt),
  )
  const remainingDays = Math.max(0, totalDays - previousDays)
  const previousUnits = Math.max(0, periodUnits(previousDays, period))
  const remainingUnits = Math.max(0, periodUnits(remainingDays, period))
  const taxRate = resolveTaxRate(input)

  let previousAllocation = '0.00'
  let replacementAllocation = '0.00'
  let revised = original
  let additional = '0.00'
  let credit = '0.00'
  let rentalDelta = '0.00'
  let needsSupplemental = false
  let needsCredit = false

  if (method === REPLACEMENT_BILLING_METHODS.ADJUST_AMOUNT) {
    // Internal split of original rental — no customer charge.
    previousAllocation =
      totalDays > 0 ? allocateMoneyByDays(original, totalDays, previousDays) : '0.00'
    replacementAllocation = subtractMoney(original, previousAllocation, true)
    revised = original
    rentalDelta = '0.00'
  } else if (method === REPLACEMENT_BILLING_METHODS.ADDITIONAL_AMOUNT) {
    previousAllocation =
      totalDays > 0 ? allocateMoneyByDays(original, totalDays, previousDays) : '0.00'
    replacementAllocation = subtractMoney(original, previousAllocation, true)

    const calc = input.additionalCalcType ?? 'fixed'
    const raw = normalizeMoney(input.additionalAmount || '0')
    if (calc === 'fixed') {
      additional = raw
    } else {
      const ratePeriod: RentalPeriod =
        calc === 'weekly' ? 'weekly' : calc === 'monthly' ? 'monthly' : 'daily'
      additional = periodAmountForDays(raw, remainingDays, ratePeriod)
    }
    revised = addMoney(original, additional)
    rentalDelta = additional
    needsSupplemental = !isZeroMoney(additional)
  } else {
    // Recalculate: previous at original rate, remaining at replacement rate.
    previousAllocation =
      totalDays > 0 && !isZeroMoney(original)
        ? allocateMoneyByDays(original, totalDays, previousDays)
        : periodAmountForDays(originalRate, previousDays, period)
    replacementAllocation = periodAmountForDays(replacementRate, remainingDays, period)
    revised = addMoney(previousAllocation, replacementAllocation)
    const cmp = compareMoney(revised, original)
    if (cmp > 0) {
      additional = subtractMoney(revised, original)
      rentalDelta = additional
      needsSupplemental = !isZeroMoney(additional)
    } else if (cmp < 0) {
      credit = subtractMoney(original, revised)
      rentalDelta = `-${credit}`
      needsCredit = !isZeroMoney(credit)
    } else {
      rentalDelta = '0.00'
    }
  }

  const absDelta =
    rentalDelta.startsWith('-') ? normalizeMoney(rentalDelta.slice(1)) : normalizeMoney(rentalDelta)
  const vatOnDelta =
    input.amountContainsVat
      ? '0.00' // inclusive handling deferred to invoice layer
      : vatOnExclusive(absDelta, taxRate)
  const newInvoiceAmount =
    needsSupplemental && !input.amountContainsVat
      ? addMoney(absDelta, vatOnDelta)
      : needsSupplemental
        ? absDelta
        : '0.00'

  return {
    billingMethod: method,
    totalChargeableDays: totalDays,
    previousChargeableDays: previousDays,
    remainingChargeableDays: remainingDays,
    previousUnits,
    remainingUnits,
    originalRentalAmount: original,
    previousVehicleAllocation: previousAllocation,
    replacementVehicleAllocation: replacementAllocation,
    revisedContractRental: revised,
    additionalRentalAmount: additional,
    creditAmount: credit,
    rentalDelta,
    vatOnDelta,
    newInvoiceAmount,
    needsSupplementalInvoice: needsSupplemental,
    needsCreditNote: needsCredit,
    rentalPeriod: period,
    originalUnitRate: originalRate,
    replacementUnitRate: replacementRate,
  }
}

/** Resolve original rental snapshot from contract details + window. */
export function resolveOriginalRentalAmount(details: Record<string, unknown>, fallbackDays: number): string {
  const override =
    typeof details.amountOverride === 'string' ? details.amountOverride.replace(/,/g, '').trim() : ''
  if (/^-?\d+(\.\d+)?$/.test(override) && !isZeroMoney(override)) {
    return normalizeMoney(override)
  }
  const grand =
    typeof details.grandTotal === 'string' ? details.grandTotal.replace(/,/g, '').trim() : ''
  // Prefer net rental if we can; grand includes VAT/extras — use amount or rate×units.
  const amount =
    typeof details.amount === 'string' ? details.amount.replace(/,/g, '').trim() : ''
  if (/^-?\d+(\.\d+)?$/.test(amount) && !isZeroMoney(amount)) {
    return normalizeMoney(amount)
  }
  const net =
    typeof details.netAmount === 'string' ? details.netAmount.replace(/,/g, '').trim() : ''
  if (/^-?\d+(\.\d+)?$/.test(net) && !isZeroMoney(net)) {
    return normalizeMoney(net)
  }
  const rate = normalizeMoney(String(details.dailyRate ?? '0'))
  const periodRaw = String(details.rentalPeriod ?? 'daily').toLowerCase()
  const period: RentalPeriod =
    periodRaw === 'weekly' || periodRaw === 'monthly' ? periodRaw : 'daily'
  if (!isZeroMoney(rate)) {
    return periodAmountForDays(rate, Math.max(1, fallbackDays), period)
  }
  if (/^-?\d+(\.\d+)?$/.test(grand)) return normalizeMoney(grand)
  return '0.00'
}
