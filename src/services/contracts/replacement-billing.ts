/**
 * Authoritative rental allocation for mid-contract vehicle replacement.
 * Recalculate uses a pricing-segment schedule, never an already cumulative total.
 */
import {
  addMoney,
  allocateMoneyByDays,
  compareMoney,
  isZeroMoney,
  normalizeMoney,
  percentOfMoney,
  subtractMoney,
} from '../../utils/money.js'
import { periodUnits, type RentalPeriod } from './contract-pricing.js'
import {
  periodAmountForDays as centralPeriodAmountForDays,
  rentalDurationDays,
  resolveCustomPeriodDays,
  resolveRentalPeriod,
} from '../pricing/rental-pricing.service.js'

export const REPLACEMENT_BILLING_METHODS = {
  ADJUST_AMOUNT: 'adjust_amount',
  ADDITIONAL_AMOUNT: 'additional_amount',
  RECALCULATE: 'recalculate',
} as const

export type ReplacementBillingMethod =
  (typeof REPLACEMENT_BILLING_METHODS)[keyof typeof REPLACEMENT_BILLING_METHODS]

export type AdditionalCalcType = 'fixed' | 'daily' | 'weekly' | 'monthly'

export type RentalPricingSegment = {
  startsAt: Date
  endsAt: Date
  unitRate: string
  rentalPeriod: RentalPeriod
  customPeriodDays?: number
  /** Agreed segment total when the original window used an override/discount. */
  agreedAmount?: string
  source: 'original' | 'extension' | 'replacement'
}

export type ReplacementBillingInput = {
  billingMethod: ReplacementBillingMethod
  contractStartsAt: Date
  contractEndsAt: Date
  occurredAt: Date
  originalRentalAmount: string
  originalUnitRate: string
  rentalPeriod: RentalPeriod
  replacementUnitRate?: string
  additionalCalcType?: AdditionalCalcType
  additionalAmount?: string
  addVat?: boolean
  amountContainsVat?: boolean
  taxRatePercent?: string
  customPeriodDays?: number
  /** Current base-rental obligation from unique pricing events. */
  currentRentalObligation?: string
  segments?: RentalPricingSegment[]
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
  rentalDelta: string
  vatOnDelta: string
  newInvoiceAmount: string
  needsSupplementalInvoice: boolean
  needsCreditNote: boolean
  rentalPeriod: RentalPeriod
  originalUnitRate: string
  replacementUnitRate: string
  elapsedRentalAmount: string
  remainingRentalAmount: string
  taxRatePercent: string
}

export function chargeableDaysBetween(startsAt: Date, endsAt: Date): number {
  return rentalDurationDays(startsAt, endsAt)
}

function resolveTaxRate(input: ReplacementBillingInput): string {
  if (input.amountContainsVat || input.addVat) {
    return normalizeMoney(input.taxRatePercent || '0.00')
  }
  return '0.00'
}

function vatOnExclusive(net: string, ratePercent: string): string {
  if (isZeroMoney(net) || isZeroMoney(ratePercent)) return '0.00'
  return percentOfMoney(net, ratePercent)
}

export function periodAmountForDays(
  unitAmount: string,
  calendarDays: number,
  period: RentalPeriod,
  customPeriodDays = 1,
): string {
  return centralPeriodAmountForDays(unitAmount, calendarDays, period, customPeriodDays)
}

export function segmentDays(segment: Pick<RentalPricingSegment, 'startsAt' | 'endsAt'>): number {
  return chargeableDaysBetween(segment.startsAt, segment.endsAt)
}

export function segmentAmount(segment: RentalPricingSegment): string {
  const days = segmentDays(segment)
  if (days <= 0) return '0.00'
  if (segment.agreedAmount && !isZeroMoney(segment.agreedAmount)) {
    return normalizeMoney(segment.agreedAmount)
  }
  return periodAmountForDays(
    segment.unitRate,
    days,
    segment.rentalPeriod,
    segment.customPeriodDays ?? 1,
  )
}

export function sumSegmentAmounts(segments: readonly RentalPricingSegment[]): string {
  return segments.reduce((sum, segment) => addMoney(sum, segmentAmount(segment)), '0.00')
}

function sliceAmount(segment: RentalPricingSegment, days: number, takeDays: number): string {
  if (takeDays <= 0 || days <= 0) return '0.00'
  if (takeDays >= days) return segmentAmount(segment)
  if (segment.agreedAmount && !isZeroMoney(segment.agreedAmount)) {
    return allocateMoneyByDays(normalizeMoney(segment.agreedAmount), days, takeDays)
  }
  return periodAmountForDays(
    segment.unitRate,
    takeDays,
    segment.rentalPeriod,
    segment.customPeriodDays ?? 1,
  )
}

/** Split each segment at `occurredAt` and keep historical rates on the elapsed side. */
export function splitSegmentsAt(
  segments: readonly RentalPricingSegment[],
  occurredAt: Date,
): { elapsed: RentalPricingSegment[]; remaining: RentalPricingSegment[] } {
  const elapsed: RentalPricingSegment[] = []
  const remaining: RentalPricingSegment[] = []
  for (const segment of segments) {
    if (segment.endsAt.getTime() <= occurredAt.getTime()) {
      elapsed.push(segment)
      continue
    }
    if (segment.startsAt.getTime() >= occurredAt.getTime()) {
      remaining.push(segment)
      continue
    }
    const elapsedDays = chargeableDaysBetween(segment.startsAt, occurredAt)
    const totalDays = segmentDays(segment)
    const remainingDays = Math.max(0, totalDays - elapsedDays)
    elapsed.push({
      ...segment,
      endsAt: occurredAt,
      agreedAmount: sliceAmount(segment, totalDays, elapsedDays),
    })
    if (remainingDays > 0) {
      remaining.push({
        ...segment,
        startsAt: occurredAt,
        agreedAmount: sliceAmount(segment, totalDays, remainingDays),
      })
    }
  }
  return { elapsed, remaining }
}

function applyRateFrom(
  segments: readonly RentalPricingSegment[],
  occurredAt: Date,
  unitRate: string,
  rentalPeriod: RentalPeriod,
  customPeriodDays: number,
): RentalPricingSegment[] {
  const { elapsed, remaining } = splitSegmentsAt(segments, occurredAt)
  return [
    ...elapsed,
    ...remaining.map((segment) => ({
      ...segment,
      unitRate,
      rentalPeriod,
      customPeriodDays,
      agreedAmount: undefined,
      source: 'replacement' as const,
    })),
  ]
}

/**
 * Replay original window, later extensions, and previous recalculate events
 * in time order so each rate change applies only to the then-remaining period.
 */
export function buildRentalPricingSegments(input: {
  contractStartsAt: Date
  originalEndsAt: Date
  originalUnitRate: string
  originalAgreedAmount?: string
  rentalPeriod: RentalPeriod
  customPeriodDays?: number
  extensions?: Array<{
    startsAt: Date
    endsAt: Date
    unitAmount: string
    rentalPeriod?: string
  }>
  replacements?: Array<{
    occurredAt: Date
    billingMethod?: string
    replacementUnitRate?: string
  }>
}): RentalPricingSegment[] {
  const customPeriodDays = input.customPeriodDays ?? 1
  const events: Array<
    | { at: Date; kind: 'extension'; startsAt: Date; endsAt: Date; unitAmount: string; rentalPeriod: RentalPeriod }
    | { at: Date; kind: 'recalculate'; unitRate: string }
  > = []

  for (const extension of input.extensions ?? []) {
    events.push({
      at: extension.startsAt,
      kind: 'extension',
      startsAt: extension.startsAt,
      endsAt: extension.endsAt,
      unitAmount: normalizeMoney(extension.unitAmount || '0'),
      rentalPeriod: resolveRentalPeriod(extension.rentalPeriod ?? input.rentalPeriod),
    })
  }
  for (const replacement of input.replacements ?? []) {
    if (String(replacement.billingMethod ?? '') !== REPLACEMENT_BILLING_METHODS.RECALCULATE) continue
    const rate = normalizeMoney(replacement.replacementUnitRate || '0')
    if (isZeroMoney(rate)) continue
    events.push({ at: replacement.occurredAt, kind: 'recalculate', unitRate: rate })
  }
  events.sort((left, right) => left.at.getTime() - right.at.getTime())

  let segments: RentalPricingSegment[] = [
    {
      startsAt: input.contractStartsAt,
      endsAt: input.originalEndsAt,
      unitRate: normalizeMoney(input.originalUnitRate || '0'),
      rentalPeriod: input.rentalPeriod,
      customPeriodDays,
      agreedAmount: input.originalAgreedAmount,
      source: 'original',
    },
  ]

  for (const event of events) {
    if (event.kind === 'extension') {
      segments.push({
        startsAt: event.startsAt,
        endsAt: event.endsAt,
        unitRate: event.unitAmount,
        rentalPeriod: event.rentalPeriod,
        customPeriodDays,
        source: 'extension',
      })
      continue
    }
    segments = applyRateFrom(segments, event.at, event.unitRate, input.rentalPeriod, customPeriodDays)
  }
  return segments
}

function elapsedAndRemainingFromSegments(
  segments: readonly RentalPricingSegment[],
  occurredAt: Date,
  replacementRate: string,
  period: RentalPeriod,
  customPeriodDays: number,
): { elapsed: string; remaining: string; remainingDays: number; previousDays: number } {
  const { elapsed, remaining } = splitSegmentsAt(segments, occurredAt)
  const previousDays = elapsed.reduce((sum, segment) => sum + segmentDays(segment), 0)
  const remainingDays = remaining.reduce((sum, segment) => sum + segmentDays(segment), 0)
  return {
    elapsed: sumSegmentAmounts(elapsed),
    remaining: periodAmountForDays(replacementRate, remainingDays, period, customPeriodDays),
    remainingDays,
    previousDays,
  }
}

export function quoteReplacementBilling(input: ReplacementBillingInput): ReplacementBillingQuote {
  const method = input.billingMethod
  const period = input.rentalPeriod
  const customPeriodDays = input.customPeriodDays ?? 1
  const original = normalizeMoney(input.currentRentalObligation || input.originalRentalAmount)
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
  const previousUnits = Math.max(0, periodUnits(previousDays, period, customPeriodDays))
  const remainingUnits = Math.max(0, periodUnits(remainingDays, period, customPeriodDays))
  const taxRate = resolveTaxRate(input)

  let previousAllocation = '0.00'
  let replacementAllocation = '0.00'
  let revised = original
  let additional = '0.00'
  let credit = '0.00'
  let rentalDelta = '0.00'
  let needsSupplemental = false
  let needsCredit = false
  let elapsedRental = '0.00'
  let remainingRental = '0.00'

  if (method === REPLACEMENT_BILLING_METHODS.ADJUST_AMOUNT) {
    previousAllocation =
      totalDays > 0 ? allocateMoneyByDays(original, totalDays, previousDays) : '0.00'
    replacementAllocation = subtractMoney(original, previousAllocation, true)
    revised = original
    rentalDelta = '0.00'
    elapsedRental = previousAllocation
    remainingRental = replacementAllocation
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
      additional = periodAmountForDays(raw, remainingDays, ratePeriod, customPeriodDays)
    }
    revised = addMoney(original, additional)
    rentalDelta = additional
    needsSupplemental = !isZeroMoney(additional)
    elapsedRental = previousAllocation
    remainingRental = replacementAllocation
  } else if (input.segments?.length) {
    const sliced = elapsedAndRemainingFromSegments(
      input.segments,
      input.occurredAt,
      replacementRate,
      period,
      customPeriodDays,
    )
    elapsedRental = sliced.elapsed
    remainingRental = sliced.remaining
    previousAllocation = elapsedRental
    replacementAllocation = remainingRental
    revised = addMoney(elapsedRental, remainingRental)
    const baseline = normalizeMoney(input.currentRentalObligation || sumSegmentAmounts(input.segments))
    const cmp = compareMoney(revised, baseline)
    if (cmp > 0) {
      additional = subtractMoney(revised, baseline)
      rentalDelta = additional
      needsSupplemental = !isZeroMoney(additional)
    } else if (cmp < 0) {
      credit = subtractMoney(baseline, revised)
      rentalDelta = `-${credit}`
      needsCredit = !isZeroMoney(credit)
    }
  } else {
    previousAllocation = !isZeroMoney(originalRate)
      ? periodAmountForDays(originalRate, previousDays, period, customPeriodDays)
      : totalDays > 0 && !isZeroMoney(original)
        ? allocateMoneyByDays(original, totalDays, previousDays)
        : '0.00'
    replacementAllocation = periodAmountForDays(replacementRate, remainingDays, period, customPeriodDays)
    elapsedRental = previousAllocation
    remainingRental = replacementAllocation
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
    }
  }

  const absDelta =
    rentalDelta.startsWith('-') ? normalizeMoney(rentalDelta.slice(1)) : normalizeMoney(rentalDelta)
  const vatOnDelta =
    input.amountContainsVat
      ? '0.00'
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
    elapsedRentalAmount: elapsedRental,
    remainingRentalAmount: remainingRental,
    taxRatePercent: taxRate,
  }
}

/** Original agreed rental only. Never read cumulative net/grand totals. */
export function resolveOriginalRentalAmount(details: Record<string, unknown>, fallbackDays: number): string {
  const originalNet =
    typeof details.originalNetAmount === 'string' ? details.originalNetAmount.replace(/,/g, '').trim() : ''
  if (/^-?\d+(\.\d+)?$/.test(originalNet) && !isZeroMoney(originalNet)) {
    return normalizeMoney(originalNet)
  }
  const replacementAlreadyApplied =
    details.replacementBillingMethod != null ||
    details.replacementRevisedRental != null ||
    details.replacementChargeAmount != null
  const override =
    typeof details.amountOverride === 'string' ? details.amountOverride.replace(/,/g, '').trim() : ''
  if (!replacementAlreadyApplied && /^-?\d+(\.\d+)?$/.test(override) && !isZeroMoney(override)) {
    return normalizeMoney(override)
  }
  const amount =
    typeof details.amount === 'string' ? details.amount.replace(/,/g, '').trim() : ''
  if (/^-?\d+(\.\d+)?$/.test(amount) && !isZeroMoney(amount)) {
    return normalizeMoney(amount)
  }
  const rate = normalizeMoney(String(details.originalDailyRate ?? details.dailyRate ?? '0'))
  const period = resolveRentalPeriod(details.rentalPeriod)
  if (!isZeroMoney(rate)) {
    return periodAmountForDays(
      rate,
      Math.max(1, fallbackDays),
      period,
      resolveCustomPeriodDays(details.customPeriodDays),
    )
  }
  return '0.00'
}

export function originalUnitRateFromDetails(details: Record<string, unknown>): string {
  return normalizeMoney(String(details.originalDailyRate ?? details.dailyRate ?? '0'))
}

export function isReplacementAdditionalCharge(sourceId: string | undefined): boolean {
  return String(sourceId ?? '').includes(':additional')
}

export function isReplacementRecalculationCharge(sourceId: string | undefined): boolean {
  const source = String(sourceId ?? '')
  return source.includes(':rental') || source.includes(':credit') || source.includes(':unbilled-credit')
}
