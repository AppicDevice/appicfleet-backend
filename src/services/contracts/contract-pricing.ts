export const VAT_RATE = 0.05
/** VAT portion of an amount everywhere: amount × 5/105. */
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

type PricingInput = {
  rate: number
  units: number
  /** Manual amount typed by staff. Empty string means "use rate × units". */
  amountOverride: string
  addVat: boolean
  /** When true, `amount` is VAT-inclusive (gross). Independent of addVat. */
  amountContainsVat: boolean
}

/**
 * VAT is always amount × 5/105.
 * Including VAT: amount is gross; net = amount − vat; total = amount.
 * Add VAT (and not including): total = amount + vat.
 * Neither: net = total = amount, vat = 0.
 */
export function computePricing({
  rate,
  units,
  amountOverride,
  addVat,
  amountContainsVat,
}: PricingInput) {
  const baseRental = rate * units
  const amount = amountOverride.trim() === '' ? baseRental : toNumber(amountOverride)

  if (amountContainsVat) {
    const vat = amount * VAT_PORTION
    return { baseRental, amount, net: amount - vat, vat, total: amount }
  }

  if (!addVat) return { baseRental, amount, net: amount, vat: 0, total: amount }

  const vat = amount * VAT_PORTION
  return { baseRental, amount, net: amount, vat, total: amount + vat }
}
