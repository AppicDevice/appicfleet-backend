/**
 * Contract pricing facade. All formulas live in the central rental pricing service.
 * Number helpers remain for existing contract/AI callers; money math is decimal-safe.
 */
import {
  applyVatToAmount,
  extensionRentalAmount as extensionRentalAmountMoney,
  periodDayBasis as periodDayBasisCore,
  periodUnits as periodUnitsCore,
  resolveCustomPeriodDays,
  resolveRentalPeriod,
  type RentalPeriod,
} from '../pricing/rental-pricing.service.js'
import { addMoney, multiplyMoney, normalizeMoney } from '../../utils/money.js'

export type { RentalPeriod }
export {
  periodAmountForDays,
  rentalDurationDays,
  resolveRentalPeriod,
} from '../pricing/rental-pricing.service.js'

export const VAT_RATE = 0.05
/** Extract VAT from a VAT-inclusive (gross) amount: amount × 5/105. */
export const VAT_PORTION = 5 / 105

export const toNumber = (value: string): number => {
  const parsed = Number.parseFloat(value)
  return Number.isFinite(parsed) ? parsed : 0
}

export const money = (value: number): string => (Math.round(value * 100) / 100).toFixed(2)

function moneyString(value: number | string): string {
  if (typeof value === 'string') return normalizeMoney(value)
  return money(value)
}

/** How many billing units (days / weeks / months / years) a rental of `days` covers. */
export function periodUnits(days: number, period: RentalPeriod, customPeriodDays = 1): number {
  return periodUnitsCore(days, resolveRentalPeriod(period), resolveCustomPeriodDays(customPeriodDays))
}

/** Day divisor for pro-rata extensions (weekly ÷7, monthly ÷30, yearly ÷365). */
export function periodDayBasis(period: RentalPeriod, customPeriodDays = 1): number {
  return periodDayBasisCore(resolveRentalPeriod(period), resolveCustomPeriodDays(customPeriodDays))
}

/**
 * Extension rental from a period unit price × calendar days.
 * Daily: unit × days. Other periods: pro-rate across the billing basis.
 */
export function extensionRentalAmount(
  unitAmount: string,
  calendarDays: number,
  period: RentalPeriod,
  customPeriodDays = 1,
): string {
  return extensionRentalAmountMoney(
    unitAmount,
    calendarDays,
    resolveRentalPeriod(period),
    customPeriodDays,
  )
}

type VatFlags = {
  addVat: boolean
  amountContainsVat: boolean
}

export function applyVat(
  amount: number,
  { addVat, amountContainsVat }: VatFlags,
  taxRatePercent = '0.00',
) {
  const priced = applyVatToAmount(moneyString(amount), { addVat, amountContainsVat }, taxRatePercent)
  return {
    net: Number(priced.net),
    vat: Number(priced.vat),
    total: Number(priced.total),
  }
}

type PricingInput = {
  rate: number
  units: number
  amountOverride: string
  addVat: boolean
  amountContainsVat: boolean
  taxRatePercent?: string
}

export function computePricing({
  rate,
  units,
  amountOverride,
  addVat,
  amountContainsVat,
  taxRatePercent,
}: PricingInput) {
  const quantity = Math.max(0, Math.trunc(units))
  const baseRental = Number(multiplyMoney(moneyString(rate), quantity))
  const override = amountOverride.trim()
  const amount = override === '' ? baseRental : Number(normalizeMoney(override) || '0')
  const priced = applyVat(amount, { addVat, amountContainsVat }, taxRatePercent)
  return { baseRental, amount, ...priced }
}

type ContractTotalsInput = PricingInput & {
  extrasTotal?: number
}

export function computeContractTotals({
  rate,
  units,
  amountOverride,
  extrasTotal = 0,
  addVat,
  amountContainsVat,
  taxRatePercent,
}: ContractTotalsInput) {
  const quantity = Math.max(0, Math.trunc(units))
  const baseRental = Number(multiplyMoney(moneyString(rate), quantity))
  const override = amountOverride.trim()
  const rentalAmount = override === '' ? baseRental : Number(normalizeMoney(override) || '0')
  const extras = Number.isFinite(extrasTotal) ? Math.max(0, extrasTotal) : 0
  const taxableBase = Number(addMoney(money(rentalAmount), money(extras)))
  const priced = applyVat(taxableBase, { addVat, amountContainsVat }, taxRatePercent)
  return {
    baseRental,
    rentalAmount,
    extrasTotal: extras,
    taxableBase,
    ...priced,
  }
}
