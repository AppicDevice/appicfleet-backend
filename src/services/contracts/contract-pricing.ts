import { allocateMoneyByDays, multiplyMoney, normalizeMoney } from '../../utils/money.js'

export const VAT_RATE = 0.05
/** Extract VAT from a VAT-inclusive (gross) amount: amount × 5/105. */
export const VAT_PORTION = 5 / 105

export type RentalPeriod = 'daily' | 'weekly' | 'monthly'

export const toNumber = (value: string): number => {
  const parsed = Number.parseFloat(value)
  return Number.isFinite(parsed) ? parsed : 0
}

export const money = (value: number): string => (Math.round(value * 100) / 100).toFixed(2)

/** How many billing units (days / weeks / months) a rental of `days` covers. */
export function periodUnits(days: number, period: RentalPeriod): number {
  if (days <= 0) return 0
  if (period === 'weekly') return Math.ceil(days / 7)
  if (period === 'monthly') return Math.ceil(days / 30)
  return days
}

/** Day divisor for pro-rata extensions (weekly ÷7, monthly ÷30). */
export function periodDayBasis(period: RentalPeriod): number {
  if (period === 'weekly') return 7
  if (period === 'monthly') return 30
  return 1
}

/**
 * Extension rental from a period unit price × calendar days.
 * Daily: unit × days. Weekly/monthly: allocate unit across 7/30 days, then take `calendarDays`.
 */
export function extensionRentalAmount(
  unitAmount: string,
  calendarDays: number,
  period: RentalPeriod,
): string {
  const days = Math.max(1, calendarDays)
  const unit = normalizeMoney(unitAmount)
  if (period === 'daily') return multiplyMoney(unit, days)
  return allocateMoneyByDays(unit, periodDayBasis(period), days)
}

type VatFlags = {
  addVat: boolean
  /** When true, `amount` is VAT-inclusive (gross). */
  amountContainsVat: boolean
}

/**
 * Apply VAT to a taxable total (rental + add-ons).
 * Including VAT: vat = amount × 5/105; net = amount − vat; total = amount.
 * Add VAT: vat = amount × 5%; total = amount + vat.
 * Neither: vat = 0; net = total = amount.
 */
export function applyVat(amount: number, { addVat, amountContainsVat }: VatFlags) {
  const base = Number.isFinite(amount) ? amount : 0
  if (amountContainsVat) {
    const vat = base * VAT_PORTION
    return { net: base - vat, vat, total: base }
  }
  if (!addVat) return { net: base, vat: 0, total: base }
  const vat = base * VAT_RATE
  return { net: base, vat, total: base + vat }
}

type PricingInput = {
  rate: number
  units: number
  /** Manual amount typed by staff. Empty string means "use rate × units". */
  amountOverride: string
  addVat: boolean
  amountContainsVat: boolean
}

/** Rental-only pricing (no add-ons). Prefer `computeContractTotals` when extras exist. */
export function computePricing({
  rate,
  units,
  amountOverride,
  addVat,
  amountContainsVat,
}: PricingInput) {
  const baseRental = rate * units
  const amount = amountOverride.trim() === '' ? baseRental : toNumber(amountOverride)
  const priced = applyVat(amount, { addVat, amountContainsVat })
  return { baseRental, amount, ...priced }
}

type ContractTotalsInput = PricingInput & {
  extrasTotal?: number
}

/** Contract totals: VAT is calculated on (rental amount + extras). */
export function computeContractTotals({
  rate,
  units,
  amountOverride,
  extrasTotal = 0,
  addVat,
  amountContainsVat,
}: ContractTotalsInput) {
  const baseRental = rate * units
  const rentalAmount = amountOverride.trim() === '' ? baseRental : toNumber(amountOverride)
  const extras = Number.isFinite(extrasTotal) ? Math.max(0, extrasTotal) : 0
  const taxableBase = rentalAmount + extras
  const priced = applyVat(taxableBase, { addVat, amountContainsVat })
  return {
    baseRental,
    rentalAmount,
    extrasTotal: extras,
    taxableBase,
    ...priced,
  }
}
