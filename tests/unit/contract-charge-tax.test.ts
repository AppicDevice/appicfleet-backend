import assert from 'node:assert/strict'
import { describe, it } from 'vitest'
import { CHARGE_KINDS } from '../../src/constants/contracts.js'
import { contractChargeTaxAmounts } from '../../src/services/contracts/contract-charges.service.js'
import { chargeAmountsFromStoredCharge } from '../../src/services/contracts/contract-financial-summary.js'
import { vatFlagsFromMode } from '../../src/services/ai/contract-assistant/contract-assistant.mapping.js'
import { calculateContractRental } from '../../src/services/pricing/rental-pricing.service.js'

const start = new Date('2026-12-24T06:00:00.000Z')
const end = new Date('2026-12-27T06:00:00.000Z')

describe('contract charge VAT', () => {
  it('keeps addon totals exclusive of VAT when the contract VAT rate is zero', () => {
    assert.deepEqual(contractChargeTaxAmounts('12.00', '0.00', false), {
      taxAmount: '0.00',
      totalAmount: '12.00',
    })
    assert.deepEqual(contractChargeTaxAmounts('10.00', '0.00', false), {
      taxAmount: '0.00',
      totalAmount: '10.00',
    })
  })

  it('adds 5% VAT on exclusive addon amounts', () => {
    assert.deepEqual(contractChargeTaxAmounts('12.00', '5.00', false), {
      taxAmount: '0.60',
      totalAmount: '12.60',
    })
    assert.deepEqual(contractChargeTaxAmounts('10.00', '5.00', false), {
      taxAmount: '0.50',
      totalAmount: '10.50',
    })
  })

  it('extracts inclusive VAT without increasing the addon total', () => {
    const taxed = contractChargeTaxAmounts('12.00', '5.00', true)
    assert.equal(taxed.totalAmount, '12.00')
    assert.equal(taxed.taxAmount, '0.57')
  })

  it('does not invent VAT on an addon stored with tax zero', () => {
    assert.deepEqual(
      chargeAmountsFromStoredCharge({
        kind: CHARGE_KINDS.ADDON,
        unitAmount: '12.00',
        quantityDays: 1,
        totalAmount: '12.00',
        taxAmount: '0.00',
      }),
      { net: '12.00', vat: '0.00', gross: '12.00' },
    )
  })

  it('maps assistant VAT modes onto the same contract flags used by invoices', () => {
    assert.deepEqual(vatFlagsFromMode('none'), { addVat: false, amountContainsVat: false })
    assert.deepEqual(vatFlagsFromMode('add'), { addVat: true, amountContainsVat: false })
    assert.deepEqual(vatFlagsFromMode('included'), { addVat: true, amountContainsVat: true })
  })

  it('applies package VAT to rental plus addons when the contract adds VAT', () => {
    const calc = calculateContractRental(
      {
        rentalPeriod: 'daily',
        dailyRate: '185.00',
        deliver: true,
        deliveryFee: '12.00',
        additionalDriverCharge: '10.00',
        addVat: true,
        amountContainsVat: false,
      },
      start,
      end,
    )
    assert.equal(calc.rentalAmount, '555.00')
    assert.equal(calc.extrasTotal, '22.00')
    assert.equal(calc.netAmount, '577.00')
    assert.equal(calc.vatAmount, '28.85')
    assert.equal(calc.totalAmount, '605.85')
  })

  it('keeps package VAT at zero when the contract does not add VAT', () => {
    const calc = calculateContractRental(
      {
        rentalPeriod: 'daily',
        dailyRate: '185.00',
        deliver: true,
        deliveryFee: '12.00',
        additionalDriverCharge: '10.00',
        addVat: false,
        amountContainsVat: false,
      },
      start,
      end,
    )
    assert.equal(calc.netAmount, '577.00')
    assert.equal(calc.vatAmount, '0.00')
    assert.equal(calc.totalAmount, '577.00')
  })
})
