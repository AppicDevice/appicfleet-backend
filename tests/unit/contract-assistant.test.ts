import assert from 'node:assert/strict'
import { describe, it } from 'vitest'
import { CONTRACT_TYPES } from '../../src/constants/contracts.js'
import { CUSTOMER_TYPES } from '../../src/constants/customers.js'
import {
  applyCanonicalContractPricing,
  calculateContractRental,
} from '../../src/services/pricing/rental-pricing.service.js'
import {
  applyCustomerRecordToDraft,
  applyDriverConversation,
  buildContractDetails,
  confirmPendingOcr,
  customerSearchTerm,
  extractPlateCandidate,
  mapAssistantDraftToCreateBody,
  missingFieldsOf,
  normalizeAssistantInstant,
  normalizeAssistantType,
  keepConfirmedRentalWindow,
  parseNaturalRentalWindow,
  preserveProvidedFacts,
  rentalWindowIsComplete,
  previewAssistantPricing,
  sanitizeCustomerPhone,
  sanitizeModelTrustFlags,
  serializeAssistantDraft,
  toContractType,
} from '../../src/services/ai/contract-assistant/contract-assistant.mapping.js'
import { reclockWallTime } from '../../src/services/vehicles/fleet-timezone.js'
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
    identityNumber: '784-1990-1234567-1',
    licenseNumber: 'DXB-123456',
    timezone: 'Asia/Dubai',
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

  it('prefers a CUS- reference over a previously captured customer name', () => {
    assert.equal(customerSearchTerm({ customerName: 'Ahmed Ali' }, 'CUS-0011'), 'CUS-0011')
    assert.equal(customerSearchTerm({ customerName: 'Ahmed Ali' }, 'Search CUS-0011 please'), 'CUS-0011')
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

  it('never maps a customer reference number into the phone field', () => {
    assert.equal(sanitizeCustomerPhone('CUS-0008'), undefined)
    const mapped = applyCustomerRecordToDraft(
      { customerPhone: 'CUS-0008' },
      {
        id: '64b0f0f0f0f0f0f0f0f0f0f0',
        customerNumber: 'CUS-0008',
        displayName: 'Ahmed Ali',
        email: 'ahmed@example.com',
        address: { line1: 'Sheikh Zayed Road', city: 'Dubai', country: 'UAE' },
        vatNumber: '100000000000003',
      },
    )
    assert.equal(mapped.customerNumber, 'CUS-0008')
    assert.equal(mapped.customerName, 'Ahmed Ali')
    assert.equal(mapped.customerPhone, undefined)
    assert.equal(mapped.customerEmail, 'ahmed@example.com')
    assert.equal(mapped.billingAddress, 'Sheikh Zayed Road, Dubai, UAE')
    const details = buildContractDetails({
      ...completeDraft({ customerPhone: 'CUS-0008', customerNumber: 'CUS-0008' }),
    })
    assert.equal(details.custMobile, undefined)
    assert.equal(details.customerNumber, 'CUS-0008')
  })

  it('keeps already provided facts unless the user is correcting them', () => {
    const prior = completeDraft({ customerVerified: true })
    const preserved = preserveProvidedFacts(
      prior,
      { ...prior, customerPhone: 'CUS-0008', dailyRate: '999.00', vehiclePlate: 'D 12345' },
      'D 12345',
      ['vehicle'],
    )
    assert.equal(preserved.customerPhone, '+971501234567')
    assert.equal(preserved.dailyRate, '180.00')
    const corrected = preserveProvidedFacts(
      prior,
      { ...prior, dailyRate: '200.00' },
      'Please change the rate to 200',
      [],
    )
    assert.equal(corrected.dailyRate, '200.00')
  })

  it('treats invalid dates and non-positive rates as missing', () => {
    const missing = missingFieldsOf(
      completeDraft({
        startsAt: 'not-a-date',
        endsAt: start,
        dailyRate: '0',
      }),
    )
    assert.ok(missing.includes('startsAt'))
    assert.ok(missing.includes('rate'))
  })

  it('does not treat rental times as a vehicle plate', () => {
    assert.equal(extractPlateCandidate('December 23 at 10 AM, to December 27 at 10 AM.'), undefined)
    assert.equal(extractPlateCandidate('Use vehicle DEV-A1-001 · Toyota Corolla'), 'DEV-A1-001')
  })

  it('asks for the other driver name after staff choose a different driver', () => {
    const chosen = applyDriverConversation(
      completeDraft({ driverName: 'Ahmed Ali', driverConfirmed: false, hirerActingAsDriver: true }),
      'Different driver',
    )
    assert.equal(chosen.hirerActingAsDriver, false)
    assert.equal(chosen.driverName, undefined)
    assert.equal(chosen.driverConfirmed, false)
    assert.ok(missingFieldsOf(chosen).includes('driver'))
    const named = applyDriverConversation(chosen, 'Sara Khan +971509998887')
    assert.equal(named.driverName, 'Sara Khan')
    assert.equal(named.driverConfirmed, true)
    assert.equal(missingFieldsOf(named).includes('driver'), false)
    assert.equal(missingFieldsOf(named).includes('license'), false)
  })

  it('requires identity, licence, and a delivery driver when those details are missing', () => {
    const missing = missingFieldsOf(
      completeDraft({
        identityNumber: undefined,
        licenseNumber: undefined,
        wantAddons: true,
        addonsConfirmed: true,
        selectedAddons: [{ code: 'DELIVER', name: 'Delivery', fee: '40.00', qty: '1' }],
      }),
    )
    assert.ok(missing.includes('identity'))
    assert.ok(missing.includes('license'))
    assert.ok(missing.includes('deliveryDriver'))
  })

  it('parses pickup and return from one day-first reply', () => {
    const window = parseNaturalRentalWindow(
      '17 Dec 2026, 10PM to 20 Dec 2026, 10PM',
      new Date('2026-12-01T00:00:00.000Z'),
      'Asia/Dubai',
    )
    assert.equal(window.startsAt, '2026-12-17T18:00:00.000Z')
    assert.equal(window.endsAt, '2026-12-20T18:00:00.000Z')
  })

  it('parses 10PM pickup and return and keeps that window on the next turn', () => {
    const window = parseNaturalRentalWindow(
      '30 Dec 2026, 10PM to 31 Dec 2026, 10PM.',
      new Date('2026-12-01T00:00:00.000Z'),
      'Asia/Dubai',
    )
    assert.equal(window.startsAt, '2026-12-30T18:00:00.000Z')
    assert.equal(window.endsAt, '2026-12-31T18:00:00.000Z')
    const kept = keepConfirmedRentalWindow(
      { startsAt: window.startsAt, endsAt: window.endsAt },
      {},
      'Daily',
      new Date('2026-12-01T00:00:00.000Z'),
      'Asia/Dubai',
    )
    assert.equal(kept.startsAt, '2026-12-30T18:00:00.000Z')
    assert.equal(kept.endsAt, '2026-12-31T18:00:00.000Z')
    assert.equal(rentalWindowIsComplete(kept.startsAt, kept.endsAt), true)
  })

  it('parses picker date-times as Dubai wall clocks', () => {
    const window = parseNaturalRentalWindow(
      'Pickup 2026-12-30 22:00, return 2026-12-31 22:00 (Asia/Dubai)',
      new Date('2026-12-01T00:00:00.000Z'),
      'Asia/Dubai',
    )
    assert.equal(window.startsAt, '2026-12-30T18:00:00.000Z')
    assert.equal(window.endsAt, '2026-12-31T18:00:00.000Z')
  })

  it('keeps Dubai pickup times stable across extraction and persisted instants', () => {
    const extracted = normalizeAssistantInstant('2026-12-24T10:00', 'Asia/Dubai', {
      reinterpretUtcClockAsLocal: true,
    })
    assert.equal(extracted, '2026-12-24T06:00:00.000Z')
    const modelZulu = normalizeAssistantInstant('2026-12-24T10:00:00.000Z', 'Asia/Dubai', {
      reinterpretUtcClockAsLocal: true,
    })
    assert.equal(modelZulu, '2026-12-24T06:00:00.000Z')
    const persisted = normalizeAssistantInstant('2026-12-24T06:00:00.000Z', 'Asia/Dubai')
    assert.equal(persisted, '2026-12-24T06:00:00.000Z')
  })

  it('treats a fully confirmed draft as complete', () => {
    assert.deepEqual(missingFieldsOf(completeDraft()), [])
  })

  it('keeps customer and vehicle identifiers on their own records', () => {
    const mapped = serializeAssistantDraft({
      customerId: '64b0f0f0f0f0f0f0f0f0f0f0',
      customerName: 'Ahmed Ali',
      vehicleId: '64b0f0f0f0f0f0f0f0f0f0f0',
      vehiclePlate: 'CUS-1001',
      vehicleName: 'CUS-1001',
      vehicleYear: 2024 as unknown as string,
    })
    assert.equal(mapped.customerId, '64b0f0f0f0f0f0f0f0f0f0f0')
    assert.equal(mapped.vehicleId, undefined)
    assert.equal(mapped.vehiclePlate, undefined)
    assert.equal(mapped.vehicleVerified, false)
    assert.equal(mapped.vehicleYear, undefined)
  })

  it('serializes a confirmed vehicle draft with plate and year strings', () => {
    const mapped = serializeAssistantDraft({
      customerId: '64b0f0f0f0f0f0f0f0f0f0f0',
      vehicleId: '64b0f0f0f0f0f0f0f0f0f0f1',
      vehiclePlate: 'QAV 31127',
      vehicleYear: 2024 as unknown as string,
      vehicleVerified: true,
    })
    assert.equal(mapped.vehicleId, '64b0f0f0f0f0f0f0f0f0f0f1')
    assert.equal(mapped.vehiclePlate, 'QAV 31127')
    assert.equal(mapped.vehicleYear, '2024')
    assert.equal(mapped.vehicleVerified, true)
  })

  it('does not throw when vehicle confirmation reclocks an invalid instant', () => {
    assert.equal(reclockWallTime('not-a-date', 'Asia/Dubai', 'Asia/Dubai'), 'not-a-date')
  })
})
