import { describe, expect, it } from 'vitest'
import {
  quoteReplacementBilling,
  REPLACEMENT_BILLING_METHODS,
} from './replacement-billing.js'

describe('quoteReplacementBilling', () => {
  const base = {
    contractStartsAt: new Date('2026-11-17T10:00:00.000Z'),
    contractEndsAt: new Date('2026-12-17T10:00:00.000Z'),
    occurredAt: new Date('2026-11-21T10:00:00.000Z'), // 4 days used
    originalRentalAmount: '1000.00',
    originalUnitRate: '1000.00',
    rentalPeriod: 'monthly' as const,
    replacementUnitRate: '1500.00',
  }

  it('adjust_amount splits 1000 across 4 + 26 days exactly', () => {
    const quote = quoteReplacementBilling({
      ...base,
      billingMethod: REPLACEMENT_BILLING_METHODS.ADJUST_AMOUNT,
    })
    expect(quote.previousChargeableDays).toBe(4)
    expect(quote.remainingChargeableDays).toBe(26)
    expect(quote.previousVehicleAllocation).toBe('133.36')
    expect(quote.replacementVehicleAllocation).toBe('866.64')
    expect(quote.revisedContractRental).toBe('1000.00')
    expect(quote.additionalRentalAmount).toBe('0.00')
    expect(quote.needsSupplementalInvoice).toBe(false)
  })

  it('additional_amount keeps original and adds fixed extra', () => {
    const quote = quoteReplacementBilling({
      ...base,
      billingMethod: REPLACEMENT_BILLING_METHODS.ADDITIONAL_AMOUNT,
      additionalCalcType: 'fixed',
      additionalAmount: '1500.00',
    })
    expect(quote.revisedContractRental).toBe('2500.00')
    expect(quote.additionalRentalAmount).toBe('1500.00')
    expect(quote.needsSupplementalInvoice).toBe(true)
  })

  it('recalculate upgrades remaining days at new monthly rate', () => {
    const quote = quoteReplacementBilling({
      ...base,
      billingMethod: REPLACEMENT_BILLING_METHODS.RECALCULATE,
    })
    // previous = allocate 1000/30*4; remaining = allocate 1500/30*26
    expect(quote.previousVehicleAllocation).toBe('133.36')
    expect(quote.replacementVehicleAllocation).toBe('1300.00')
    expect(quote.revisedContractRental).toBe('1433.36')
    expect(quote.additionalRentalAmount).toBe('433.36')
    expect(quote.needsSupplementalInvoice).toBe(true)
  })

  it('recalculate issues credit when revised is lower', () => {
    const quote = quoteReplacementBilling({
      ...base,
      billingMethod: REPLACEMENT_BILLING_METHODS.RECALCULATE,
      replacementUnitRate: '500.00',
    })
    expect(quote.needsCreditNote).toBe(true)
    expect(Number(quote.creditAmount)).toBeGreaterThan(0)
    expect(quote.needsSupplementalInvoice).toBe(false)
  })
})
