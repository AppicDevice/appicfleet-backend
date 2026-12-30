/**
 * Pure tax-classification rules. A missing code is never inferred from a 5% amount.
 */
import { TAX_PRICING_MODES, TAX_TREATMENTS, type TaxPricingMode, type TaxTreatment } from '../../constants/tax.js'
import { addMoney, compareMoney, normalizeMoney } from '../../utils/money.js'

export const MISSING_TAX_CODE = 'UNCODED'

export type IssuedTaxSnapshot = {
  taxCode: string
  taxCodeId?: string
  taxCodeName?: string
  taxDescription?: string
  taxTreatment: string
  taxRatePercent: string
  pricingMode: string
  taxableAmount: string
  taxAmount: string
  grossAmount: string
  taxRuleVersion?: string
}

export function normalizeTaxCode(value?: string | null): string | undefined {
  const code = value?.trim().toUpperCase()
  return code ? code : undefined
}

/** Display helper. Missing codes stay UNCODED; they are never rewritten to STANDARD. */
export function displayTaxCode(value?: string | null): string {
  return normalizeTaxCode(value) ?? MISSING_TAX_CODE
}

export function taxCodeFromRate(_ratePercent?: string | null): undefined {
  return undefined
}

export function requireIssuedTaxCode(value?: string | null): string {
  const code = normalizeTaxCode(value)
  if (!code) {
    throw new Error('Tax classification is missing. Select a configured tax code before issuing this document.')
  }
  if (code === MISSING_TAX_CODE) {
    throw new Error('Tax classification is missing. UNCODED is not a valid issued tax code.')
  }
  return code
}

export function requireIssuedTaxTreatment(value?: string | null): string {
  const treatment = value?.trim().toUpperCase()
  if (!treatment) {
    throw new Error('Tax treatment is missing. Resolve the tax code before issuing this document.')
  }
  return treatment
}

export function issuedSnapshotFromLine(line: {
  taxCode?: string | null
  taxCodeId?: string | null
  taxCodeName?: string | null
  taxDescription?: string | null
  taxTreatment?: string | null
  taxRatePercent: string
  pricingMode?: string | null
  taxableAmount: string
  taxAmount: string
  lineTotal?: string
  grossAmount?: string
  taxRuleVersion?: string | null
}): IssuedTaxSnapshot {
  return {
    taxCode: requireIssuedTaxCode(line.taxCode),
    taxCodeId: line.taxCodeId ?? undefined,
    taxCodeName: line.taxCodeName ?? undefined,
    taxDescription: line.taxDescription ?? undefined,
    taxTreatment: requireIssuedTaxTreatment(line.taxTreatment),
    taxRatePercent: normalizeMoney(line.taxRatePercent),
    pricingMode: (line.pricingMode ?? TAX_PRICING_MODES.EXCLUSIVE).toUpperCase(),
    taxableAmount: normalizeMoney(line.taxableAmount),
    taxAmount: normalizeMoney(line.taxAmount),
    grossAmount: normalizeMoney(line.grossAmount ?? line.lineTotal ?? '0.00'),
    taxRuleVersion: line.taxRuleVersion ?? undefined,
  }
}

export function taxTotalsAreConsistent(taxableAmount: string, taxAmount: string, totalAmount: string): boolean {
  return compareMoney(addMoney(normalizeMoney(taxableAmount), normalizeMoney(taxAmount)), normalizeMoney(totalAmount)) === 0
}

export function isZeroTaxTreatment(treatment?: string | null): boolean {
  const value = treatment?.trim().toUpperCase()
  return (
    value === TAX_TREATMENTS.ZERO_RATED ||
    value === TAX_TREATMENTS.EXEMPT ||
    value === TAX_TREATMENTS.OUT_OF_SCOPE
  )
}

export function defaultPricingMode(value?: string | null): TaxPricingMode {
  return value?.trim().toUpperCase() === TAX_PRICING_MODES.INCLUSIVE
    ? TAX_PRICING_MODES.INCLUSIVE
    : TAX_PRICING_MODES.EXCLUSIVE
}

export function asTaxTreatment(value?: string | null): TaxTreatment | undefined {
  const treatment = value?.trim().toUpperCase()
  if (!treatment) return undefined
  return Object.values(TAX_TREATMENTS).includes(treatment as TaxTreatment)
    ? (treatment as TaxTreatment)
    : undefined
}

export function taxRuleVersionOf(taxCodeId: string, rateId: string, effectiveFrom: Date): string {
  return `${taxCodeId}:${rateId}:${effectiveFrom.toISOString()}`
}

export function taxCodesDisagree(left?: string | null, right?: string | null): boolean {
  return displayTaxCode(left) !== displayTaxCode(right)
}
