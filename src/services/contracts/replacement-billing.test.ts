import { describe, expect, it } from 'vitest'
import {
  buildRentalPricingSegments,
  quoteReplacementBilling,
  REPLACEMENT_BILLING_METHODS,
  sumSegmentAmounts,
} from './replacement-billing.js'

describe('quoteReplacementBilling', () => {
  const daily = {
    contractStartsAt: new Date('2026-12-01T10:00:00.000Z'),
    contractEndsAt: new Date('2026-12-11T10:00:00.000Z'),
    occurredAt: new Date('2026-12-05T10:00:00.000Z'),
    originalRentalAmount: '1000.00',
    originalUnitRate: '100.00',
    rentalPeriod: 'daily' as const,
    replacementUnitRate: '150.00',
    addVat: true,
  }

  it('AFV2-002 recalculates 10 days at 100 then remaining 6 days at 150', () => {
    const segments = buildRentalPricingSegments({
      contractStartsAt: daily.contractStartsAt,
      originalEndsAt: daily.contractEndsAt,
      originalUnitRate: '100.00',
      originalAgreedAmount: '1000.00',
      rentalPeriod: 'daily',
    })
    const quote = quoteReplacementBilling({
      ...daily,
      billingMethod: REPLACEMENT_BILLING_METHODS.RECALCULATE,
      currentRentalObligation: '1000.00',
      segments,
    })
    expect(quote.previousChargeableDays).toBe(4)
    expect(quote.remainingChargeableDays).toBe(6)
    expect(quote.elapsedRentalAmount).toBe('400.00')
    expect(quote.remainingRentalAmount).toBe('900.00')
    expect(quote.revisedContractRental).toBe('1300.00')
    expect(quote.additionalRentalAmount).toBe('300.00')
    expect(quote.vatOnDelta).toBe('15.00')
    expect(quote.newInvoiceAmount).toBe('315.00')
    expect(quote.needsSupplementalInvoice).toBe(true)
  })

  it('adjust_amount keeps the agreed rental unchanged', () => {
    const quote = quoteReplacementBilling({
      ...daily,
      billingMethod: REPLACEMENT_BILLING_METHODS.ADJUST_AMOUNT,
    })
    expect(quote.revisedContractRental).toBe('1000.00')
    expect(quote.additionalRentalAmount).toBe('0.00')
    expect(quote.needsSupplementalInvoice).toBe(false)
    expect(quote.previousVehicleAllocation).toBe('400.00')
    expect(quote.replacementVehicleAllocation).toBe('600.00')
  })

  it('additional_amount invoices only the explicit extra', () => {
    const quote = quoteReplacementBilling({
      ...daily,
      billingMethod: REPLACEMENT_BILLING_METHODS.ADDITIONAL_AMOUNT,
      additionalCalcType: 'fixed',
      additionalAmount: '80.00',
    })
    expect(quote.revisedContractRental).toBe('1080.00')
    expect(quote.additionalRentalAmount).toBe('80.00')
    expect(quote.vatOnDelta).toBe('4.00')
    expect(quote.newInvoiceAmount).toBe('84.00')
  })

  it('recalculate credits a cheaper replacement', () => {
    const segments = buildRentalPricingSegments({
      contractStartsAt: daily.contractStartsAt,
      originalEndsAt: daily.contractEndsAt,
      originalUnitRate: '100.00',
      originalAgreedAmount: '1000.00',
      rentalPeriod: 'daily',
    })
    const quote = quoteReplacementBilling({
      ...daily,
      billingMethod: REPLACEMENT_BILLING_METHODS.RECALCULATE,
      replacementUnitRate: '80.00',
      currentRentalObligation: '1000.00',
      segments,
    })
    expect(quote.revisedContractRental).toBe('880.00')
    expect(quote.creditAmount).toBe('120.00')
    expect(quote.needsCreditNote).toBe(true)
    expect(quote.needsSupplementalInvoice).toBe(false)
  })

  it('equal-rate recalculate creates no delta', () => {
    const segments = buildRentalPricingSegments({
      contractStartsAt: daily.contractStartsAt,
      originalEndsAt: daily.contractEndsAt,
      originalUnitRate: '100.00',
      originalAgreedAmount: '1000.00',
      rentalPeriod: 'daily',
    })
    const quote = quoteReplacementBilling({
      ...daily,
      billingMethod: REPLACEMENT_BILLING_METHODS.RECALCULATE,
      replacementUnitRate: '100.00',
      currentRentalObligation: '1000.00',
      segments,
    })
    expect(quote.rentalDelta).toBe('0.00')
    expect(quote.needsSupplementalInvoice).toBe(false)
    expect(quote.needsCreditNote).toBe(false)
  })

  it('A to B to C keeps each elapsed rate and prices only the remaining slice', () => {
    const afterB = buildRentalPricingSegments({
      contractStartsAt: daily.contractStartsAt,
      originalEndsAt: daily.contractEndsAt,
      originalUnitRate: '100.00',
      originalAgreedAmount: '1000.00',
      rentalPeriod: 'daily',
      replacements: [
        {
          occurredAt: daily.occurredAt,
          billingMethod: 'recalculate',
          replacementUnitRate: '150.00',
        },
      ],
    })
    expect(sumSegmentAmounts(afterB)).toBe('1300.00')
    const quote = quoteReplacementBilling({
      ...daily,
      occurredAt: new Date('2026-12-07T10:00:00.000Z'),
      billingMethod: REPLACEMENT_BILLING_METHODS.RECALCULATE,
      replacementUnitRate: '200.00',
      originalRentalAmount: '1300.00',
      currentRentalObligation: '1300.00',
      segments: afterB,
    })
    expect(quote.elapsedRentalAmount).toBe('700.00')
    expect(quote.remainingRentalAmount).toBe('800.00')
    expect(quote.revisedContractRental).toBe('1500.00')
    expect(quote.additionalRentalAmount).toBe('200.00')
  })

  it('recalculates remaining days after an extension without using a cumulative snapshot', () => {
    const segments = buildRentalPricingSegments({
      contractStartsAt: daily.contractStartsAt,
      originalEndsAt: daily.contractEndsAt,
      originalUnitRate: '100.00',
      originalAgreedAmount: '1000.00',
      rentalPeriod: 'daily',
      extensions: [
        {
          startsAt: daily.contractEndsAt,
          endsAt: new Date('2026-12-13T10:00:00.000Z'),
          unitAmount: '100.00',
          rentalPeriod: 'daily',
        },
      ],
    })
    expect(sumSegmentAmounts(segments)).toBe('1200.00')
    const quote = quoteReplacementBilling({
      ...daily,
      contractEndsAt: new Date('2026-12-13T10:00:00.000Z'),
      billingMethod: REPLACEMENT_BILLING_METHODS.RECALCULATE,
      originalRentalAmount: '1200.00',
      currentRentalObligation: '1200.00',
      segments,
    })
    expect(quote.elapsedRentalAmount).toBe('400.00')
    expect(quote.remainingChargeableDays).toBe(8)
    expect(quote.remainingRentalAmount).toBe('1200.00')
    expect(quote.revisedContractRental).toBe('1600.00')
    expect(quote.additionalRentalAmount).toBe('400.00')
  })
})

describe('legacy monthly quoteReplacementBilling', () => {
  const base = {
    contractStartsAt: new Date('2026-11-17T10:00:00.000Z'),
    contractEndsAt: new Date('2026-12-17T10:00:00.000Z'),
    occurredAt: new Date('2026-11-21T10:00:00.000Z'),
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
  })
})
