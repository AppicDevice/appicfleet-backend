export const VAT_RATE = 0.05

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

type PricingInput = {
  rate: number
  units: number
  /** Manual amount typed by staff. Empty string means "use rate × units". */
  amountOverride: string
  addVat: boolean
  /** Kept for callers; unused — VAT is always amount × 5/105 added on top. */
  amountContainsVat: boolean
}

/**
 * When Add VAT is on: keep rental amount as-is, VAT = amount × 5/105,
 * total = rental + VAT.
 */
export function computePricing({ rate, units, amountOverride, addVat }: PricingInput) {
  const baseRental = rate * units
  const amount = amountOverride.trim() === '' ? baseRental : toNumber(amountOverride)

  if (!addVat) return { baseRental, amount, net: amount, vat: 0, total: amount }

  const vat = amount * (5 / 105)
  return { baseRental, amount, net: amount, vat, total: amount + vat }
}
