import assert from 'node:assert/strict'
import { describe, it } from 'vitest'
import { CONTRACT_TYPES } from '../../src/constants/contracts.js'
import { CUSTOMER_TYPES } from '../../src/constants/customers.js'
import {
  applyCanonicalContractPricing,
  calculateContractRental,
} from '../../src/services/pricing/rental-pricing.service.js'
import {
  buildContractDetails,
  confirmPendingOcr,
  customerSearchTerm,
  mapAssistantDraftToCreateBody,
  missingFieldsOf,
  normalizeAssistantType,
  previewAssistantPricing,
  sanitizeModelTrustFlags,
  toContractType,
} from '../../src/services/ai/contract-assistant/contract-assistant.mapping.js'
import type { ContractAssistantDraft } from '../../src/services/ai/contract-assistant/contract-assistant.types.js'

const start = '2026-01-01T10:00:00.000Z'
const end = '2026-01-04T10:00:00.000Z'

function completeDraft(overrides: Partial<ContractAssistantDraft> = {}): ContractAssistantDraft {
  return {
    type: 'b2c',
    emirate: 'Dubai',
    customerId: '64b0f0f0f0f0f0f0f0f0f0f0',
    customerName: 'Ahmed Ali',
    customerPhone: '+971501234567',
    customerVerified: true,
    vehicleId: '64b0f0f0f0f0f0f0f0f0f0f1',
    vehiclePlate: 'D 12345',
    vehicleVerified: true,
    driverName: 'Ahmed Ali',
    driverConfirmed: true,
    hirerActingAsDriver: true,
    startsAt: start,
    endsAt: end,
    rentalPeriod: 'daily',
    dailyRate: '180.00',
    discount: '20.00',
    discountConfirmed: true,
    vatMode: 'add',
    wantAddons: false,
    addonsConfirmed: true,
    selectedAddons: [],
    advanceMethod: 'Cash',
    advanceType: 'full',
    paymentConfirmed: true,
    ...overrides,
  }
}

describe('AI contract assistant mapping', () => {
  it('keeps draft B2C and draft B2B as assistant contract types', () => {
    assert.equal(normalizeAssistantType('draft_b2c'), 'draft_b2c')
    assert.equal(normalizeAssistantType('draft_b2b'), 'draft_b2b')
    assert.equal(toContractType('draft_b2c'), CONTRACT_TYPES.DRAFT_B2C)
    assert.equal(toContractType('draft_b2b'), CONTRACT_TYPES.DRAFT_B2B)
    assert.equal(toContractType('b2b'), CONTRACT_TYPES.B2B)
  })

  it('does not search customers until a name, phone, or query is present', () => {
    assert.equal(customerSearchTerm({}, 'Dubai'), undefined)
    assert.equal(customerSearchTerm({}, 'Ahmed'), 'Ahmed')
    assert.equal(customerSearchTerm({ customerPhone: '+971501234567' }, 'Dubai'), '+971501234567')
  })

  it('requires customer and vehicle verification plus driver, discount, and payment', () => {
    const missing = missingFieldsOf({
      type: 'b2c',
      emirate: 'Dubai',
      customerId: '64b0f0f0f0f0f0f0f0f0f0f0',
      vehicleId: '64b0f0f0f0f0f0f0f0f0f0f1',
      startsAt: start,
      endsAt: end,
      rentalPeriod: 'daily',
      dailyRate: '180.00',
      vatMode: 'add',
      wantAddons: false,
      addonsConfirmed: true,
    })
    assert.ok(missing.includes('customer'))
    assert.ok(missing.includes('vehicle'))
    assert.ok(missing.includes('driver'))
    assert.ok(missing.includes('discount'))
    assert.ok(missing.includes('payment'))
  })

  it('keeps OCR values untrusted until confirmation', () => {
    const pending = completeDraft({
      identityNumber: undefined,
      ocrPending: {
        kind: 'identity',
        identityDocumentType: 'emirates_id',
        identityNumber: '784-1990-1234567-1',
        fullName: 'Ahmed Ali',
      },
      ocrConfirmed: false,
    })
    assert.ok(missingFieldsOf(pending).includes('ocr'))
    const confirmed = confirmPendingOcr(pending)
    assert.equal(confirmed.identityNumber, '784-1990-1234567-1')
    assert.equal(confirmed.ocrPending, undefined)
    assert.equal(missingFieldsOf(confirmed).includes('ocr'), false)
  })

  it('does not let the model invent identity or licence numbers', () => {
    const prior = completeDraft({ identityNumber: undefined, licenseNumber: undefined })
    const sanitized = sanitizeModelTrustFlags(prior, {
      identityNumber: '784-0000-0000000-0',
      licenseNumber: 'FAKE123',
      customerVerified: true,
      ocrConfirmed: true,
    })
    assert.equal(sanitized.identityNumber, undefined)
    assert.equal(sanitized.licenseNumber, undefined)
    assert.equal(sanitized.customerVerified, undefined)
    assert.equal(sanitized.ocrConfirmed, undefined)
  })

  it('omits calculated totals so createDraft owns pricing', () => {
    const details = buildContractDetails(completeDraft())
    assert.equal(details.dailyRate, '180.00')
    assert.equal(details.discount, '20.00')
    assert.equal(details.addVat, true)
    assert.equal(details.grandTotal, undefined)
    assert.equal(details.netAmount, undefined)
    assert.equal(details.vatAmount, undefined)
  })

  it('produces the same canonical money as a manual contract with identical inputs', () => {
    const draft = completeDraft()
    const assistantDetails = buildContractDetails(draft)
    const manualDetails = {
      rentalPeriod: 'daily',
      dailyRate: '180.00',
      discount: '20.00',
      addVat: true,
      amountContainsVat: false,
      emirate: 'Dubai',
    }
    const startsAt = new Date(start)
    const endsAt = new Date(end)
    const assistantCanonical = applyCanonicalContractPricing(assistantDetails, startsAt, endsAt, false)
    const manualCanonical = applyCanonicalContractPricing(manualDetails, startsAt, endsAt, false)
    const assistantCalc = calculateContractRental(assistantCanonical, startsAt, endsAt)
    const manualCalc = calculateContractRental(manualCanonical, startsAt, endsAt)
    assert.equal(assistantCalc.rentalAmount, manualCalc.rentalAmount)
    assert.equal(assistantCalc.discountAmount, '20.00')
    assert.equal(assistantCalc.vatAmount, manualCalc.vatAmount)
    assert.equal(assistantCalc.totalAmount, manualCalc.totalAmount)
    const preview = previewAssistantPricing(draft, false)
    assert.equal(preview?.grandTotal, manualCalc.totalAmount)
    assert.equal(preview?.discount, '20.00')
  })

  it('maps a B2B new customer as corporate and keeps the shared create body shape', () => {
    const body = mapAssistantDraftToCreateBody({
      organizationId: '64b0f0f0f0f0f0f0f0f0f0aa',
      branchId: '64b0f0f0f0f0f0f0f0f0f0bb',
      terms: 'Draft',
      draft: completeDraft({
        type: 'b2b',
        customerId: undefined,
        createNewCustomer: true,
        companyName: 'Gulf Logistics LLC',
        customerName: 'Gulf Logistics LLC',
      }),
    })
    assert.equal(body.type, CONTRACT_TYPES.B2B)
    assert.equal(body.customerId, undefined)
    assert.equal((body.newCustomer as { type: string }).type, CUSTOMER_TYPES.CORPORATE)
    assert.equal(
      ((body.newCustomer as { corporate: { legalName: string } }).corporate.legalName),
      'Gulf Logistics LLC',
    )
    assert.equal(body.details.grandTotal, undefined)
  })

  it('maps system extras, protection, and custom add-ons onto the same details shape as the manual form', () => {
    const details = buildContractDetails(
      completeDraft({
        wantAddons: true,
        addonsConfirmed: true,
        selectedAddons: [
          { code: 'DELIVER', name: 'Deliver', fee: '40.00', qty: '1' },
          { code: 'BABY_SEATS', name: 'Baby seats', fee: '15.00', qty: '2' },
          { code: 'INSURANCE', name: 'Insurance', fee: '25.00', qty: '1' },
          { code: 'CDW', name: 'CDW', fee: '30.00', qty: '1' },
          { code: 'WIFI', name: 'WiFi', fee: '10.00', qty: '1' },
        ],
      }),
      [
        { code: 'DELIVER', category: 'EXTRA', chargeType: 'ADDRESS_FEE' },
        { code: 'BABY_SEATS', category: 'EXTRA', chargeType: 'PER_UNIT' },
        { code: 'INSURANCE', category: 'EXTRA', chargeType: 'FIXED' },
        { code: 'CDW', category: 'PROTECTION', chargeType: 'FIXED' },
        { code: 'WIFI', category: 'EXTRA', chargeType: 'FIXED' },
      ],
    )
    assert.equal(details.deliver, true)
    assert.equal(details.deliveryFee, '40.00')
    assert.equal(details.babySeats, true)
    assert.equal(details.babySeatCount, '2')
    assert.equal(details.insurance, true)
    assert.deepEqual(details.protection, ['CDW'])
    assert.equal((details.protectionFees as Record<string, string>).CDW, '30.00')
    assert.equal((details.customAddons as Record<string, { fee: string }>).WIFI.fee, '10.00')
    assert.equal((details.customAddons as Record<string, unknown>).CDW, undefined)
  })
})
