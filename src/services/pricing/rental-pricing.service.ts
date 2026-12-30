/**
 * Central rental pricing engine for contracts, invoices, extensions, replacements and settlement.
 * Distinguishes the rental RATE from its BILLING UNIT so a monthly 15000 is never billed as 15000 × 30 days.
 *
 * Partial-period policy:
 * - Organization setting Apply prorated rental? No (default): original rental / recurring
 *   add-ons bill whole units, rounding leftover days up (weekly ÷7, monthly ÷30, yearly ÷365).
 * - Yes: one-day price = period rate ÷ basis, then × calendar days, half-up to cents.
 * - Extensions and remaining-day replacement slices always pro-rate the period rate by calendar days.
 */
import { TAX_PRICING_MODES, type TaxPricingMode } from '../../constants/tax.js'
import { splitInclusive } from '../tax/tax-calc.js'
import {
  addMoney,
  compareMoney,
  isZeroMoney,
  multiplyMoney,
  normalizeMoney,
  percentOfMoney,
  prorateMoneyByCount,
  subtractMoney,
} from '../../utils/money.js'

export const RENTAL_PERIODS = ['daily', 'weekly', 'monthly', 'yearly', 'custom'] as const
export type RentalPeriod = (typeof RENTAL_PERIODS)[number]

export const PARTIAL_PERIOD_POLICIES = {
  /** Original contract window: leftover days bill as a full extra unit. */
  CEIL_UNITS: 'ceil_units',
  /** Extension / remaining replacement days: period rate ÷ basis × calendar days. */
  PRO_RATA: 'pro_rata',
} as const
export type PartialPeriodPolicy = (typeof PARTIAL_PERIOD_POLICIES)[keyof typeof PARTIAL_PERIOD_POLICIES]

export const DEFAULT_VAT_RATE = '5.00'
const MS_PER_DAY = 24 * 60 * 60 * 1000

export type VatFlags = {
  addVat: boolean
  amountContainsVat: boolean
}

export type RentalCalculationInput = {
  startsAt: Date
  endsAt: Date
  billingFrequency: RentalPeriod | string
  unitPrice: string
  customPeriodDays?: number
  partialPeriodPolicy?: PartialPeriodPolicy
  discountAmount?: string
  extrasTotal?: string
  addVat?: boolean
  amountContainsVat?: boolean
  taxRatePercent?: string
  amountOverride?: string
}

export type RentalCalculation = {
  startsAt: Date
  endsAt: Date
  billingFrequency: RentalPeriod
  customPeriodDays: number
  unitPrice: string
  rentalDays: number
  billableQuantity: number
  partialPeriodPolicy: PartialPeriodPolicy
  rentalAmount: string
  extrasTotal: string
  discountAmount: string
  taxableAmount: string
  vatRatePercent: string
  vatAmount: string
  netAmount: string
  totalAmount: string
  pricingMode: TaxPricingMode
  addVat: boolean
  amountContainsVat: boolean
}

export function isRentalPeriod(value: unknown): value is RentalPeriod {
  return typeof value === 'string' && (RENTAL_PERIODS as readonly string[]).includes(value)
}

export function resolveRentalPeriod(value: unknown, fallback: RentalPeriod = 'daily'): RentalPeriod {
  const raw = String(value ?? '')
    .trim()
    .toLowerCase()
  if (raw === 'week' || raw === 'weeks') return 'weekly'
  if (raw === 'month' || raw === 'months') return 'monthly'
  if (raw === 'year' || raw === 'years' || raw === 'annual' || raw === 'annually') return 'yearly'
  if (isRentalPeriod(raw)) return raw
  return fallback
}

export function resolveCustomPeriodDays(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Number.parseInt(String(value ?? ''), 10)
  if (!Number.isInteger(parsed) || parsed < 1) return 1
  return parsed
}

/** Day divisor for pro-rata billing of a period rate. */
export function periodDayBasis(period: RentalPeriod, customPeriodDays = 1): number {
  if (period === 'weekly') return 7
  if (period === 'monthly') return 30
  if (period === 'yearly') return 365
  if (period === 'custom') return Math.max(1, customPeriodDays)
  return 1
}

/**
 * Chargeable calendar days for a half-open [startsAt, endsAt) window.
 * Matches existing contract / booking ceil-day counting.
 */
export function rentalDurationDays(startsAt: Date, endsAt: Date): number {
  const span = endsAt.getTime() - startsAt.getTime()
  if (!Number.isFinite(span) || span <= 0) return 0
  return Math.max(1, Math.ceil(span / MS_PER_DAY))
}

/** Whole billing units for an original rental window (ceil leftover days). */
export function periodUnits(
  days: number,
  period: RentalPeriod,
  customPeriodDays = 1,
): number {
  if (days <= 0) return 0
  if (period === 'daily') return days
  return Math.ceil(days / periodDayBasis(period, customPeriodDays))
}

export function rateTypeForPeriod(period: RentalPeriod): 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY' | 'CUSTOM' {
  if (period === 'weekly') return 'WEEKLY'
  if (period === 'monthly') return 'MONTHLY'
  if (period === 'yearly') return 'YEARLY'
  if (period === 'custom') return 'CUSTOM'
  return 'DAILY'
}

function moneyFromUnknown(value: unknown, fallback = '0.00'): string {
  if (value == null) return fallback
  const text = String(value).trim().replace(/,/g, '')
  if (!text) return fallback
  if (!/^-?\d+(\.\d+)?$/.test(text)) return fallback
  return normalizeMoney(text)
}

function flagOf(value: unknown): boolean {
  return value === true || value === 'true' || value === 1 || value === '1'
}

export function applyProratedRentalFromDetails(details: Record<string, unknown> | undefined): boolean {
  const source = details ?? {}
  return flagOf(source.applyProratedRental) || source.partialPeriodPolicy === PARTIAL_PERIOD_POLICIES.PRO_RATA
}

export function partialPeriodPolicyFromFlag(applyProratedRental: boolean): PartialPeriodPolicy {
  return applyProratedRental ? PARTIAL_PERIOD_POLICIES.PRO_RATA : PARTIAL_PERIOD_POLICIES.CEIL_UNITS
}

/**
 * Period rate × calendar days using the prorated policy.
 * Daily: unit × days. Other periods: half-up(rate × days / basis).
 * Example: weekly 960 for 10 days → 1371.43.
 */
export function periodAmountForDays(
  unitAmount: string,
  calendarDays: number,
  period: RentalPeriod,
  customPeriodDays = 1,
): string {
  const days = Math.max(0, calendarDays)
  const unit = moneyFromUnknown(unitAmount)
  if (days === 0 || isZeroMoney(unit)) return '0.00'
  if (period === 'daily') return multiplyMoney(unit, days)
  return prorateMoneyByCount(unit, days, periodDayBasis(period, customPeriodDays))
}

/** Recurring period fee for an original rental window. */
export function periodFeeForWindow(
  unitAmount: string,
  calendarDays: number,
  period: RentalPeriod,
  policy: PartialPeriodPolicy,
  customPeriodDays = 1,
): string {
  const days = Math.max(0, calendarDays)
  const unit = moneyFromUnknown(unitAmount)
  if (days <= 0 || isZeroMoney(unit)) return '0.00'
  if (policy === PARTIAL_PERIOD_POLICIES.PRO_RATA) {
    return periodAmountForDays(unit, days, period, customPeriodDays)
  }
  const units = Math.max(1, periodUnits(days, period, customPeriodDays) || 1)
  return multiplyMoney(unit, units)
}

/** Existing extension helper: always at least 1 calendar day. */
export function extensionRentalAmount(
  unitAmount: string,
  calendarDays: number,
  period: RentalPeriod,
  customPeriodDays = 1,
): string {
  return periodAmountForDays(unitAmount, Math.max(1, calendarDays), period, customPeriodDays)
}

export function applyVatToAmount(
  amount: string,
  flags: VatFlags,
  taxRatePercent = '0.00',
): { net: string; vat: string; total: string; taxableAmount: string; pricingMode: TaxPricingMode } {
  const base = moneyFromUnknown(amount)
  const rate = moneyFromUnknown(taxRatePercent, '0.00')
  if (flags.amountContainsVat) {
    const split = splitInclusive(base, rate)
    return {
      net: split.taxableAmount,
      vat: split.taxAmount,
      total: base,
      taxableAmount: split.taxableAmount,
      pricingMode: TAX_PRICING_MODES.INCLUSIVE,
    }
  }
  if (!flags.addVat || isZeroMoney(rate)) {
    return {
      net: base,
      vat: '0.00',
      total: base,
      taxableAmount: base,
      pricingMode: TAX_PRICING_MODES.EXCLUSIVE,
    }
  }
  const vat = percentOfMoney(base, rate)
  return {
    net: base,
    vat,
    total: addMoney(base, vat),
    taxableAmount: base,
    pricingMode: TAX_PRICING_MODES.EXCLUSIVE,
  }
}

function rentalAmountForPolicy(input: {
  unitPrice: string
  rentalDays: number
  period: RentalPeriod
  customPeriodDays: number
  policy: PartialPeriodPolicy
}): { billableQuantity: number; rentalAmount: string } {
  const days = Math.max(0, input.rentalDays)
  const unit = moneyFromUnknown(input.unitPrice)
  if (days <= 0 || isZeroMoney(unit)) {
    return { billableQuantity: 0, rentalAmount: '0.00' }
  }
  if (input.policy === PARTIAL_PERIOD_POLICIES.PRO_RATA) {
    return {
      billableQuantity: days,
      rentalAmount: periodAmountForDays(unit, days, input.period, input.customPeriodDays),
    }
  }
  const units = Math.max(1, periodUnits(days, input.period, input.customPeriodDays) || 1)
  return {
    billableQuantity: units,
    rentalAmount: multiplyMoney(unit, units),
  }
}

export function calculateRental(input: RentalCalculationInput): RentalCalculation {
  if (!(input.startsAt instanceof Date) || Number.isNaN(input.startsAt.getTime())) {
    throw new Error('Start date and time are required.')
  }
  if (!(input.endsAt instanceof Date) || Number.isNaN(input.endsAt.getTime())) {
    throw new Error('End date and time are required.')
  }
  if (input.endsAt.getTime() <= input.startsAt.getTime()) {
    throw new Error('Return must be after pickup.')
  }

  const billingFrequency = resolveRentalPeriod(input.billingFrequency)
  const customPeriodDays = resolveCustomPeriodDays(input.customPeriodDays)
  if (billingFrequency === 'custom' && customPeriodDays < 1) {
    throw new Error('Custom rental period days must be a positive integer.')
  }

  const unitPrice = moneyFromUnknown(input.unitPrice)
  if (compareMoney(unitPrice, '0.00') < 0) {
    throw new Error('Rental rate cannot be negative.')
  }

  const rentalDays = rentalDurationDays(input.startsAt, input.endsAt)
  if (rentalDays < 1) throw new Error('Rental duration is invalid.')

  const policy = input.partialPeriodPolicy ?? PARTIAL_PERIOD_POLICIES.CEIL_UNITS
  const priced = rentalAmountForPolicy({
    unitPrice,
    rentalDays,
    period: billingFrequency,
    customPeriodDays,
    policy,
  })

  const overrideRaw = typeof input.amountOverride === 'string' ? input.amountOverride.trim() : ''
  const rentalAmount =
    overrideRaw !== '' ? moneyFromUnknown(overrideRaw) : priced.rentalAmount
  if (compareMoney(rentalAmount, '0.00') < 0) {
    throw new Error('Rental amount cannot be negative.')
  }

  const extrasTotal = moneyFromUnknown(input.extrasTotal ?? '0.00')
  const discountAmount = moneyFromUnknown(input.discountAmount ?? '0.00')
  let packageAmount = addMoney(rentalAmount, extrasTotal)
  if (compareMoney(discountAmount, '0.00') > 0) {
    packageAmount =
      compareMoney(discountAmount, packageAmount) >= 0
        ? '0.00'
        : subtractMoney(packageAmount, discountAmount)
  }

  const flags: VatFlags = {
    addVat: input.addVat === true,
    amountContainsVat: input.amountContainsVat === true,
  }
  const taxRatePercent =
    flags.addVat || flags.amountContainsVat
      ? moneyFromUnknown(input.taxRatePercent, '0.00')
      : '0.00'
  const vat = applyVatToAmount(packageAmount, flags, taxRatePercent)

  return {
    startsAt: input.startsAt,
    endsAt: input.endsAt,
    billingFrequency,
    customPeriodDays,
    unitPrice,
    rentalDays,
    billableQuantity: priced.billableQuantity,
    partialPeriodPolicy: policy,
    rentalAmount,
    extrasTotal,
    discountAmount,
    taxableAmount: vat.taxableAmount,
    vatRatePercent: taxRatePercent,
    vatAmount: vat.vat,
    netAmount: vat.net,
    totalAmount: vat.total,
    pricingMode: vat.pricingMode,
    addVat: flags.addVat,
    amountContainsVat: flags.amountContainsVat,
  }
}

export function extrasTotalFromDetails(
  details: Record<string, unknown>,
  billableQuantity: number,
  options?: {
    rentalDays?: number
    period?: RentalPeriod
    customPeriodDays?: number
    policy?: PartialPeriodPolicy
  },
): string {
  const units = Math.max(1, billableQuantity || 1)
  const days = Math.max(1, options?.rentalDays || units)
  const period = options?.period ?? resolveRentalPeriod(details.rentalPeriod)
  const customPeriodDays = options?.customPeriodDays ?? resolveCustomPeriodDays(details.customPeriodDays)
  const policy = options?.policy ?? partialPeriodPolicyFromFlag(applyProratedRentalFromDetails(details))
  let extras = '0.00'
  const add = (amount: string) => {
    extras = addMoney(extras, amount)
  }
  const periodFee = (fee: string, qty = 1) =>
    multiplyMoney(periodFeeForWindow(fee, days, period, policy, customPeriodDays), qty)

  if (flagOf(details.deliver)) add(moneyFromUnknown(details.deliveryFee))
  add(moneyFromUnknown(details.pickupCharge))
  add(moneyFromUnknown(details.dropOffCharge))

  if (flagOf(details.babySeats) || moneyFromUnknown(details.babySeatFee) !== '0.00') {
    const unit = moneyFromUnknown(details.babySeatFee)
    const count = Math.max(1, Number.parseInt(String(details.babySeatCount || '1'), 10) || 1)
    add(periodFee(unit, count))
  }
  if (flagOf(details.insurance)) {
    add(periodFee(moneyFromUnknown(details.insuranceFee)))
  }

  const protection = Array.isArray(details.protection) ? details.protection : []
  const protectionFees =
    details.protectionFees && typeof details.protectionFees === 'object'
      ? (details.protectionFees as Record<string, unknown>)
      : {}
  for (const code of protection) {
    const fee = moneyFromUnknown(protectionFees[String(code)] ?? protectionFees[String(code).toLowerCase()])
    add(periodFee(fee))
  }

  const customAddons =
    details.customAddons && typeof details.customAddons === 'object'
      ? (details.customAddons as Record<string, { enabled?: boolean; fee?: string; qty?: string; oneTime?: boolean }>)
      : {}
  for (const row of Object.values(customAddons)) {
    if (!row?.enabled) continue
    const fee = moneyFromUnknown(row.fee)
    const qty = Math.max(1, Number.parseInt(row.qty || '1', 10) || 1)
    if (row.oneTime) add(multiplyMoney(fee, qty))
    else add(periodFee(fee, qty))
  }

  if (flagOf(details.cardooRent)) {
    add(moneyFromUnknown(details.cardooAmount) !== '0.00'
      ? moneyFromUnknown(details.cardooAmount)
      : moneyFromUnknown(details.cardooFee))
  }
  add(moneyFromUnknown(details.additionalDriverCharge) !== '0.00'
    ? moneyFromUnknown(details.additionalDriverCharge)
    : moneyFromUnknown(details.addDriverFee))

  return extras
}

export function vatFlagsFromDetails(details: Record<string, unknown>): VatFlags {
  const amountContainsVat = flagOf(details.amountContainsVat)
  const addVat = !amountContainsVat && flagOf(details.addVat)
  return { addVat: addVat || amountContainsVat, amountContainsVat }
}

export function calculateContractRental(
  details: Record<string, unknown> | undefined,
  startsAt: Date,
  endsAt: Date,
  extrasTotal?: string,
): RentalCalculation {
  const source = details ?? {}
  const period = resolveRentalPeriod(source.rentalPeriod)
  const customPeriodDays = resolveCustomPeriodDays(source.customPeriodDays)
  const flags = vatFlagsFromDetails(source)
  const rentalDays = Math.max(1, rentalDurationDays(startsAt, endsAt) || 1)
  const policy = partialPeriodPolicyFromFlag(applyProratedRentalFromDetails(source))
  const units = Math.max(1, periodUnits(rentalDays, period, customPeriodDays) || 1)
  const override = typeof source.amountOverride === 'string' ? source.amountOverride.trim() : ''
  const packageNet = moneyFromUnknown(source.netAmount)
  // Ignore an override that was stored as the package net (rental + add-ons).
  const amountOverride = override !== '' && moneyFromUnknown(override) !== packageNet ? override : ''
  return calculateRental({
    startsAt,
    endsAt,
    billingFrequency: period,
    unitPrice: moneyFromUnknown(source.dailyRate ?? source.unitAmount),
    customPeriodDays,
    partialPeriodPolicy: policy,
    discountAmount: moneyFromUnknown(source.discount),
    extrasTotal:
      extrasTotal ??
      extrasTotalFromDetails(source, units, {
        rentalDays,
        period,
        customPeriodDays,
        policy,
      }),
    addVat: flags.addVat,
    amountContainsVat: flags.amountContainsVat,
    amountOverride,
    taxRatePercent:
      typeof source.taxRatePercent === 'string' && source.taxRatePercent.trim()
        ? source.taxRatePercent
        : undefined,
  })
}

/**
 * Overwrite derived contract money fields from the central calculator.
 * Client-submitted totals are ignored.
 */
export function applyCanonicalContractPricing(
  details: Record<string, unknown> | undefined,
  startsAt: Date,
  endsAt: Date,
  applyProratedRental?: boolean,
): Record<string, unknown> {
  const next = { ...(details ?? {}) }
  if (typeof applyProratedRental === 'boolean') {
    next.applyProratedRental = applyProratedRental
    next.partialPeriodPolicy = partialPeriodPolicyFromFlag(applyProratedRental)
  }
  const rateRaw = next.dailyRate ?? next.unitAmount
  if (rateRaw == null || String(rateRaw).trim() === '') return next

  const calc = calculateContractRental(next, startsAt, endsAt)
  next.rentalPeriod = calc.billingFrequency
  if (calc.billingFrequency === 'custom') next.customPeriodDays = String(calc.customPeriodDays)
  next.rentalDays = calc.rentalDays
  next.rentalUnits = calc.billableQuantity
  next.dailyRate = calc.unitPrice
  next.netAmount = calc.netAmount
  next.vatAmount = calc.vatAmount
  next.grandTotal = calc.totalAmount
  next.taxableAmount = calc.taxableAmount
  next.billingFrequency = calc.billingFrequency
  next.partialPeriodPolicy = calc.partialPeriodPolicy
  next.applyProratedRental = calc.partialPeriodPolicy === PARTIAL_PERIOD_POLICIES.PRO_RATA
  return next
}

export function assertNonNegativeRate(rate: unknown, field = 'dailyRate'): string {
  const amount = moneyFromUnknown(rate)
  if (compareMoney(amount, '0.00') < 0) {
    throw new Error(`${field} cannot be negative.`)
  }
  return amount
}

/**
 * Invoice line for a stored contract charge.
 * Rental-like period rates are billed as quantity 1 × approved line amount so a monthly
 * unit price is never multiplied by calendar days.
 */
export function invoiceLineAmountsFromCharge(charge: {
  kind?: unknown
  unitAmount?: unknown
  quantityDays?: unknown
  totalAmount?: unknown
  rateType?: unknown
  taxAmount?: unknown
}): { quantity: number; unitPrice: string; lineAmount: string } {
  const unit = moneyFromUnknown(charge.unitAmount)
  const quantityRaw = Number(charge.quantityDays)
  const quantity = Number.isInteger(quantityRaw) && quantityRaw > 0 ? quantityRaw : 1
  const storedTotal = moneyFromUnknown(charge.totalAmount)
  const taxAmount = moneyFromUnknown(charge.taxAmount)
  const rateType = String(charge.rateType ?? '').toUpperCase()
  const kind = String(charge.kind ?? '').toUpperCase()
  const periodRate = rateType !== '' && rateType !== 'DAILY' && rateType !== 'EVENT' && rateType !== 'FIXED'

  let product = unit
  try {
    product = multiplyMoney(unit, quantity)
  } catch {
    product = unit
  }

  // Protection/addons/event charges store totalAmount as net + VAT.
  // Extensions and replacement adjustments store the VAT-exclusive amount and keep VAT beside it.
  // Subtract tax only when the stored total is a VAT-inclusive gross.
  const storedLooksExclusive =
    compareMoney(storedTotal, product) === 0 || compareMoney(storedTotal, unit) === 0
  const storedNet =
    taxAmount !== '0.00' &&
    compareMoney(storedTotal, taxAmount) >= 0 &&
    !storedLooksExclusive
      ? subtractMoney(storedTotal, taxAmount, true)
      : storedTotal

  if (kind === 'RENTAL' || kind === 'AMENDMENT' || periodRate) {
    const billed = storedNet !== '0.00' ? storedNet : product
    return { quantity: 1, unitPrice: billed, lineAmount: billed }
  }

  if (storedNet !== '0.00' && storedNet !== product) {
    return { quantity: 1, unitPrice: storedNet, lineAmount: storedNet }
  }

  return { quantity, unitPrice: unit, lineAmount: product }
}

export function invoiceTaxFromDetails(details: Record<string, unknown> | undefined): {
  taxRatePercent: string
  pricingMode: TaxPricingMode
} {
  const flags = vatFlagsFromDetails(details ?? {})
  const storedRate =
    typeof details?.taxRatePercent === 'string' && details.taxRatePercent.trim()
      ? details.taxRatePercent
      : '0.00'
  if (flags.amountContainsVat) {
    return { taxRatePercent: storedRate, pricingMode: TAX_PRICING_MODES.INCLUSIVE }
  }
  if (flags.addVat) {
    return { taxRatePercent: storedRate, pricingMode: TAX_PRICING_MODES.EXCLUSIVE }
  }
  return { taxRatePercent: '0.00', pricingMode: TAX_PRICING_MODES.EXCLUSIVE }
}
