/**
 * Period-based add-on pricing: each catalog item can carry daily / weekly / monthly rates.
 * The contract rental period selects which rate applies.
 */

export type AddonRentalPeriod = 'daily' | 'weekly' | 'monthly' | 'yearly' | 'custom'

export type AddonPeriodFees = {
  dailyFee?: number | null
  weeklyFee?: number | null
  monthlyFee?: number | null
  /** Legacy single fee — treated as daily when period rates are missing. */
  defaultFee?: number | null
}

function positiveFee(value: number | null | undefined): number | undefined {
  if (value == null) return undefined
  const amount = Number(value)
  return Number.isFinite(amount) && amount >= 0 ? amount : undefined
}

/** Resolve the unit fee for a rental period (with sensible fallbacks). */
export function resolveAddonFeeForPeriod(
  fees: AddonPeriodFees,
  period: AddonRentalPeriod | string | undefined,
): number | undefined {
  const daily = positiveFee(fees.dailyFee) ?? positiveFee(fees.defaultFee)
  const weekly = positiveFee(fees.weeklyFee) ?? daily
  const monthly = positiveFee(fees.monthlyFee) ?? weekly ?? daily
  const key = String(period || 'daily').trim().toLowerCase()
  if (key === 'yearly' || key === 'custom' || key === 'monthly') return monthly
  if (key === 'weekly') return weekly
  return daily
}

export function resolveAddonFeeString(
  fees: AddonPeriodFees,
  period: AddonRentalPeriod | string | undefined,
): string | undefined {
  const amount = resolveAddonFeeForPeriod(fees, period)
  return amount == null ? undefined : String(amount)
}
