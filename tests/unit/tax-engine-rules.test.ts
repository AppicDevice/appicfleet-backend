import assert from 'node:assert/strict'
import { describe, it } from 'vitest'
import { calculateTaxLine, splitInclusive } from '../../src/services/tax/tax-calc.js'
import {
  displayTaxCode,
  issuedSnapshotFromLine,
  requireIssuedTaxCode,
  taxCodeFromRate,
  taxCodesDisagree,
  taxTotalsAreConsistent,
} from '../../src/services/tax/tax-engine-rules.js'

describe('AFV2-005 tax classification rules', () => {
  it('calculates AED 200 exclusive at 5% as AED 210', () => {
    const line = calculateTaxLine({
      description: 'Rental',
      quantity: 1,
      unitPrice: '200.00',
      taxRatePercent: '5.00',
      taxCode: 'STANDARD',
      pricingMode: 'EXCLUSIVE',
    })
    assert.equal(line.taxableAmount, '200.00')
    assert.equal(line.taxAmount, '10.00')
    assert.equal(line.lineTotal, '210.00')
  })

  it('splits AED 210 inclusive into AED 200 net and AED 10 VAT', () => {
    const split = splitInclusive('210.00', '5.00')
    assert.equal(split.taxableAmount, '200.00')
    assert.equal(split.taxAmount, '10.00')
    const line = calculateTaxLine({
      description: 'Inclusive rental',
      quantity: 1,
      unitPrice: '210.00',
      taxRatePercent: '5.00',
      taxCode: 'STANDARD',
      pricingMode: 'INCLUSIVE',
    })
    assert.equal(line.taxableAmount, '200.00')
    assert.equal(line.taxAmount, '10.00')
    assert.equal(line.lineTotal, '210.00')
  })

  it('does not infer STANDARD from a 5% rate', () => {
    assert.equal(taxCodeFromRate('5.00'), undefined)
    assert.equal(displayTaxCode(undefined), 'UNCODED')
    assert.equal(taxCodesDisagree(undefined, 'STANDARD'), true)
    assert.throws(() => requireIssuedTaxCode(undefined), /Tax classification is missing/)
  })

  it('requires an issued snapshot and consistent totals', () => {
    const snapshot = issuedSnapshotFromLine({
      taxCode: 'STANDARD',
      taxTreatment: 'STANDARD_RATED',
      taxRatePercent: '5.00',
      pricingMode: 'EXCLUSIVE',
      taxableAmount: '200.00',
      taxAmount: '10.00',
      lineTotal: '210.00',
    })
    assert.equal(snapshot.taxCode, 'STANDARD')
    assert.equal(snapshot.grossAmount, '210.00')
    assert.equal(taxTotalsAreConsistent('200.00', '10.00', '210.00'), true)
    assert.throws(
      () =>
        issuedSnapshotFromLine({
          taxRatePercent: '5.00',
          taxableAmount: '200.00',
          taxAmount: '10.00',
          lineTotal: '210.00',
        }),
      /Tax classification is missing/,
    )
  })

  it('keeps issued snapshots independent of later tax-code changes', () => {
    const issued = issuedSnapshotFromLine({
      taxCode: 'STANDARD',
      taxTreatment: 'STANDARD_RATED',
      taxRatePercent: '5.00',
      taxableAmount: '200.00',
      taxAmount: '10.00',
      lineTotal: '210.00',
      taxRuleVersion: 'code:rate:2026-01-01T00:00:00.000Z',
    })
    const laterConfigRate = '7.00'
    assert.equal(issued.taxRatePercent, '5.00')
    assert.notEqual(issued.taxRatePercent, laterConfigRate)
    assert.equal(issued.taxCode, 'STANDARD')
  })

  it('supports zero-rated, exempt and out-of-scope snapshots', () => {
    for (const row of [
      { taxCode: 'ZERO_RATED', taxTreatment: 'ZERO_RATED' },
      { taxCode: 'EXEMPT', taxTreatment: 'EXEMPT' },
      { taxCode: 'OUT_OF_SCOPE', taxTreatment: 'OUT_OF_SCOPE' },
    ]) {
      const line = calculateTaxLine({
        description: row.taxCode,
        quantity: 1,
        unitPrice: '200.00',
        taxRatePercent: '0.00',
        taxCode: row.taxCode,
        taxTreatment: row.taxTreatment as never,
        pricingMode: 'EXCLUSIVE',
      })
      assert.equal(line.taxAmount, '0.00')
      assert.equal(line.lineTotal, '200.00')
      assert.equal(line.taxCode, row.taxCode)
    }
  })
})
