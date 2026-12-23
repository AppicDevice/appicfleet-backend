import assert from 'node:assert/strict'
import { describe, it } from 'vitest'
import { calculateInvoice } from '../../src/services/finance/invoice-calc.js'
import { quoteReplacementBilling, REPLACEMENT_BILLING_METHODS } from '../../src/services/contracts/replacement-billing.js'
import {
  applyCanonicalContractPricing,
  calculateContractRental,
  calculateRental,
  extrasTotalFromDetails,
  extensionRentalAmount,
  invoiceLineAmountsFromCharge,
  PARTIAL_PERIOD_POLICIES,
  periodFeeForWindow,
} from '../../src/services/pricing/rental-pricing.service.js'
import { prorateMoneyByCount } from '../../src/utils/money.js'

const start = new Date('2026-01-01T10:00:00.000Z')

function endAfterDays(days: number): Date {
  return new Date(start.getTime() + days * 24 * 60 * 60 * 1000)
}

describe('central rental pricing', () => {
  it('bills AED 15,000 monthly for one 30-day month as 15000, not 15000 × 30', () => {
    const calc = calculateRental({
      startsAt: start,
      endsAt: endAfterDays(30),
      billingFrequency: 'monthly',
      unitPrice: '15000.00',
      addVat: true,
    })
    assert.equal(calc.rentalDays, 30)
    assert.equal(calc.billableQuantity, 1)
    assert.equal(calc.unitPrice, '15000.00')
    assert.equal(calc.rentalAmount, '15000.00')
    assert.equal(calc.vatAmount, '750.00')
    assert.equal(calc.totalAmount, '15750.00')
    assert.notEqual(calc.rentalAmount, '450000.00')
  })

  it('bills AED 500 daily for 10 days', () => {
    const calc = calculateRental({
      startsAt: start,
      endsAt: endAfterDays(10),
      billingFrequency: 'daily',
      unitPrice: '500.00',
      addVat: true,
    })
    assert.equal(calc.billableQuantity, 10)
    assert.equal(calc.rentalAmount, '5000.00')
    assert.equal(calc.vatAmount, '250.00')
    assert.equal(calc.totalAmount, '5250.00')
  })

  it('bills AED 960 weekly for 14 days as two weekly units', () => {
    const calc = calculateRental({
      startsAt: start,
      endsAt: endAfterDays(14),
      billingFrequency: 'weekly',
      unitPrice: '960.00',
      addVat: false,
    })
    assert.equal(calc.billableQuantity, 2)
    assert.equal(calc.rentalAmount, '1920.00')
    assert.equal(calc.totalAmount, '1920.00')
  })

  it('applies the approved ceil-units policy to a partial monthly rental', () => {
    const calc = calculateRental({
      startsAt: start,
      endsAt: endAfterDays(10),
      billingFrequency: 'monthly',
      unitPrice: '15000.00',
      addVat: true,
    })
    assert.equal(calc.partialPeriodPolicy, PARTIAL_PERIOD_POLICIES.CEIL_UNITS)
    assert.equal(calc.billableQuantity, 1)
    assert.equal(calc.rentalAmount, '15000.00')
  })

  it('bills leftover weekly days as a second week when prorated rental is off', () => {
    const calc = calculateRental({
      startsAt: start,
      endsAt: endAfterDays(10),
      billingFrequency: 'weekly',
      unitPrice: '960.00',
      addVat: false,
    })
    assert.equal(calc.billableQuantity, 2)
    assert.equal(calc.rentalAmount, '1920.00')
  })

  it('prorates weekly 960 for 10 days to 1371.43', () => {
    assert.equal(prorateMoneyByCount('960.00', 10, 7), '1371.43')
    const calc = calculateRental({
      startsAt: start,
      endsAt: endAfterDays(10),
      billingFrequency: 'weekly',
      unitPrice: '960.00',
      partialPeriodPolicy: PARTIAL_PERIOD_POLICIES.PRO_RATA,
      addVat: false,
    })
    assert.equal(calc.billableQuantity, 10)
    assert.equal(calc.rentalAmount, '1371.43')
    assert.equal(extensionRentalAmount('960.00', 10, 'weekly'), '1371.43')
  })

  it('prorates monthly 15000 for 10 days to 5000', () => {
    const calc = calculateRental({
      startsAt: start,
      endsAt: endAfterDays(10),
      billingFrequency: 'monthly',
      unitPrice: '15000.00',
      partialPeriodPolicy: PARTIAL_PERIOD_POLICIES.PRO_RATA,
      addVat: false,
    })
    assert.equal(calc.rentalAmount, '5000.00')
  })

  it('keeps a 30-day monthly rental at 15000 in both billing modes', () => {
    const ceil = calculateRental({
      startsAt: start,
      endsAt: endAfterDays(30),
      billingFrequency: 'monthly',
      unitPrice: '15000.00',
    })
    const prorated = calculateRental({
      startsAt: start,
      endsAt: endAfterDays(30),
      billingFrequency: 'monthly',
      unitPrice: '15000.00',
      partialPeriodPolicy: PARTIAL_PERIOD_POLICIES.PRO_RATA,
    })
    assert.equal(ceil.rentalAmount, '15000.00')
    assert.equal(prorated.rentalAmount, '15000.00')
  })

  it('keeps a 14-day weekly rental at 1920 in both billing modes', () => {
    const ceil = calculateRental({
      startsAt: start,
      endsAt: endAfterDays(14),
      billingFrequency: 'weekly',
      unitPrice: '960.00',
    })
    const prorated = calculateRental({
      startsAt: start,
      endsAt: endAfterDays(14),
      billingFrequency: 'weekly',
      unitPrice: '960.00',
      partialPeriodPolicy: PARTIAL_PERIOD_POLICIES.PRO_RATA,
    })
    assert.equal(ceil.rentalAmount, '1920.00')
    assert.equal(prorated.rentalAmount, '1920.00')
  })

  it('bills yearly leftover days as a full year unless prorated rental is on', () => {
    const ceil = calculateRental({
      startsAt: start,
      endsAt: endAfterDays(40),
      billingFrequency: 'yearly',
      unitPrice: '36500.00',
    })
    const prorated = calculateRental({
      startsAt: start,
      endsAt: endAfterDays(40),
      billingFrequency: 'yearly',
      unitPrice: '36500.00',
      partialPeriodPolicy: PARTIAL_PERIOD_POLICIES.PRO_RATA,
    })
    assert.equal(ceil.rentalAmount, '36500.00')
    assert.equal(prorated.rentalAmount, '4000.00')
  })

  it('reads the snapshotted applyProratedRental flag from contract details', () => {
    const calc = calculateContractRental(
      {
        rentalPeriod: 'weekly',
        dailyRate: '960.00',
        applyProratedRental: true,
      },
      start,
      endAfterDays(10),
      '0.00',
    )
    assert.equal(calc.rentalAmount, '1371.43')
    const snapshotted = applyCanonicalContractPricing(
      { rentalPeriod: 'weekly', dailyRate: '960.00' },
      start,
      endAfterDays(10),
      true,
    )
    assert.equal(snapshotted.applyProratedRental, true)
    assert.equal(snapshotted.netAmount, '1371.43')
  })

  it('prorates recurring add-ons with the same policy as the rental', () => {
    const details = {
      rentalPeriod: 'weekly',
      insurance: true,
      insuranceFee: '70.00',
      applyProratedRental: true,
    }
    assert.equal(
      extrasTotalFromDetails(details, 10, {
        rentalDays: 10,
        period: 'weekly',
        policy: PARTIAL_PERIOD_POLICIES.PRO_RATA,
      }),
      periodFeeForWindow('70.00', 10, 'weekly', PARTIAL_PERIOD_POLICIES.PRO_RATA),
    )
    assert.equal(periodFeeForWindow('70.00', 10, 'weekly', PARTIAL_PERIOD_POLICIES.CEIL_UNITS), '140.00')
  })

  it('extracts VAT from a VAT-inclusive monthly rental', () => {
    const calc = calculateRental({
      startsAt: start,
      endsAt: endAfterDays(30),
      billingFrequency: 'monthly',
      unitPrice: '15000.00',
      addVat: true,
      amountContainsVat: true,
    })
    assert.equal(calc.rentalAmount, '15000.00')
    assert.equal(calc.totalAmount, '15000.00')
    assert.equal(calc.vatAmount, '714.29')
    assert.equal(calc.netAmount, '14285.71')
    assert.equal(calc.pricingMode, 'INCLUSIVE')
  })

  it('adds VAT on a VAT-exclusive monthly rental', () => {
    const calc = calculateRental({
      startsAt: start,
      endsAt: endAfterDays(30),
      billingFrequency: 'monthly',
      unitPrice: '15000.00',
      addVat: true,
      amountContainsVat: false,
    })
    assert.equal(calc.taxableAmount, '15000.00')
    assert.equal(calc.vatAmount, '750.00')
    assert.equal(calc.totalAmount, '15750.00')
    assert.equal(calc.pricingMode, 'EXCLUSIVE')
  })

  it('applies discounts and add-ons before VAT', () => {
    const calc = calculateRental({
      startsAt: start,
      endsAt: endAfterDays(30),
      billingFrequency: 'monthly',
      unitPrice: '15000.00',
      extrasTotal: '500.00',
      discountAmount: '200.00',
      addVat: true,
    })
    assert.equal(calc.rentalAmount, '15000.00')
    assert.equal(calc.extrasTotal, '500.00')
    assert.equal(calc.discountAmount, '200.00')
    assert.equal(calc.taxableAmount, '15300.00')
    assert.equal(calc.vatAmount, '765.00')
    assert.equal(calc.totalAmount, '16065.00')
  })

  it('pro-rates a 10-day monthly extension instead of billing a second full month', () => {
    const amount = extensionRentalAmount('15000.00', 10, 'monthly')
    assert.equal(amount, '5000.00')
    const calc = calculateRental({
      startsAt: start,
      endsAt: endAfterDays(10),
      billingFrequency: 'monthly',
      unitPrice: '15000.00',
      partialPeriodPolicy: PARTIAL_PERIOD_POLICIES.PRO_RATA,
      addVat: true,
    })
    assert.equal(calc.rentalAmount, '5000.00')
    assert.equal(calc.vatAmount, '250.00')
  })

  it('bills a yearly rate by yearly units, not by calendar days', () => {
    const calc = calculateRental({
      startsAt: start,
      endsAt: endAfterDays(365),
      billingFrequency: 'yearly',
      unitPrice: '120000.00',
      addVat: false,
    })
    assert.equal(calc.billableQuantity, 1)
    assert.equal(calc.rentalAmount, '120000.00')
  })

  it('does not turn a monthly charge stored with calendar-day quantity into rate × days', () => {
    const billed = invoiceLineAmountsFromCharge({
      kind: 'RENTAL',
      rateType: 'MONTHLY',
      unitAmount: '15000.00',
      quantityDays: 30,
      totalAmount: '15000.00',
    })
    assert.equal(billed.quantity, 1)
    assert.equal(billed.unitPrice, '15000.00')
    const invoice = calculateInvoice(
      [
        {
          description: 'rental charge',
          quantity: billed.quantity,
          unitPrice: billed.unitPrice,
          taxRatePercent: '5.00',
        },
      ],
      '5.00',
    )
    assert.equal(invoice.subtotal, '15000.00')
    assert.equal(invoice.taxAmount, '750.00')
    assert.equal(invoice.totalAmount, '15750.00')
  })

  it('keeps a VAT-exclusive replacement charge at the entered net amount', () => {
    const billed = invoiceLineAmountsFromCharge({
      kind: 'VEHICLE_ADJUSTMENT',
      rateType: 'DAILY',
      unitAmount: '100.00',
      quantityDays: 1,
      totalAmount: '100.00',
      taxAmount: '5.00',
    })
    assert.equal(billed.quantity, 1)
    assert.equal(billed.unitPrice, '100.00')
    const invoice = calculateInvoice(
      [
        {
          description: 'replacement additional rental',
          quantity: billed.quantity,
          unitPrice: billed.unitPrice,
          taxRatePercent: '5.00',
        },
      ],
      '5.00',
    )
    assert.equal(invoice.subtotal, '100.00')
    assert.equal(invoice.taxAmount, '5.00')
    assert.equal(invoice.totalAmount, '105.00')
  })

  it('still recovers net from a VAT-inclusive protection charge total', () => {
    const billed = invoiceLineAmountsFromCharge({
      kind: 'PROTECTION',
      rateType: 'DAILY',
      unitAmount: '100.00',
      quantityDays: 1,
      totalAmount: '105.00',
      taxAmount: '5.00',
    })
    assert.equal(billed.quantity, 1)
    assert.equal(billed.unitPrice, '100.00')
  })
})

describe('replacement billing', () => {
  it('recalculates remaining monthly days at the replacement rate', () => {
    const quote = quoteReplacementBilling({
      billingMethod: REPLACEMENT_BILLING_METHODS.RECALCULATE,
      contractStartsAt: start,
      contractEndsAt: endAfterDays(30),
      occurredAt: endAfterDays(10),
      originalRentalAmount: '15000.00',
      originalUnitRate: '15000.00',
      rentalPeriod: 'monthly',
      replacementUnitRate: '18000.00',
      addVat: true,
    })
    assert.equal(quote.previousChargeableDays, 10)
    assert.equal(quote.remainingChargeableDays, 20)
    assert.equal(quote.replacementVehicleAllocation, '12000.00')
    assert.equal(quote.needsSupplementalInvoice, true)
  })
})
