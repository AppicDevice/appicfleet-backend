import assert from 'node:assert/strict'
import { describe, it } from 'vitest'
import { VEHICLE_STATUSES } from '../../src/constants/vehicles.js'
import {
  assignmentPdfReadings,
  resolvePreviousVehicleStatus,
  vehicleNeedsWorkshop,
} from '../../src/services/contracts/replacement-assignment.js'
import {
  quoteReplacementBilling,
  REPLACEMENT_BILLING_METHODS,
} from '../../src/services/contracts/replacement-billing.js'

describe('replacement previous vehicle status', () => {
  it('holds the original vehicle on a temporary swap', () => {
    assert.equal(
      resolvePreviousVehicleStatus({ replacementKind: 'TEMPORARY' }),
      VEHICLE_STATUSES.RESERVED,
    )
  })

  it('marks a healthy permanent swap available', () => {
    assert.equal(
      resolvePreviousVehicleStatus({ replacementKind: 'PERMANENT' }),
      VEHICLE_STATUSES.AVAILABLE,
    )
  })

  it('never marks a damaged vehicle available', () => {
    assert.equal(
      resolvePreviousVehicleStatus({
        replacementKind: 'PERMANENT',
        requested: 'available',
        damageNotes: 'Front bumper cracked',
      }),
      VEHICLE_STATUSES.INSPECTION,
    )
    assert.equal(
      vehicleNeedsWorkshop({ physicalStatus: 'DAMAGED' }),
      true,
    )
  })

  it('keeps a requested workshop status', () => {
    assert.equal(
      resolvePreviousVehicleStatus({
        replacementKind: 'TEMPORARY',
        requested: 'maintenance',
      }),
      VEHICLE_STATUSES.MAINTENANCE,
    )
  })
})

describe('replacement PDF assignment periods', () => {
  it('uses each assignment window instead of the original contract dates', () => {
    const original = assignmentPdfReadings({
      assignment: {
        startsAt: new Date('2026-12-01T08:00:00.000Z'),
        endsAt: new Date('2026-12-16T14:40:00.000Z'),
        kmOut: 12000,
        kmIn: 12480,
        fuelOut: 80,
        fuelIn: 40,
      },
      fallbackOutAt: new Date('2026-12-01T08:00:00.000Z'),
      fallbackInAt: new Date('2026-12-31T08:00:00.000Z'),
    })
    const replacement = assignmentPdfReadings({
      assignment: {
        startsAt: new Date('2026-12-16T14:40:00.000Z'),
        endsAt: new Date('2026-12-31T08:00:00.000Z'),
        kmOut: 5400,
        fuelOut: 70,
      },
      fallbackOutAt: new Date('2026-12-01T08:00:00.000Z'),
      fallbackInAt: new Date('2026-12-31T08:00:00.000Z'),
    })

    assert.equal(original.inAt.toISOString(), '2026-12-16T14:40:00.000Z')
    assert.equal(replacement.outAt.toISOString(), '2026-12-16T14:40:00.000Z')
    assert.notEqual(original.outAt.toISOString(), replacement.outAt.toISOString())
    assert.equal(original.kmIn, '12480')
    assert.equal(replacement.kmOut, '5400')
    assert.equal(original.fuelIn, '40')
    assert.equal(replacement.fuelOut, '70')
  })
})

describe('replacement billing methods', () => {
  const base = {
    contractStartsAt: new Date('2026-12-01T08:00:00.000Z'),
    contractEndsAt: new Date('2026-12-31T08:00:00.000Z'),
    occurredAt: new Date('2026-12-16T14:40:00.000Z'),
    originalRentalAmount: '3000.00',
    originalUnitRate: '100.00',
    rentalPeriod: 'daily' as const,
  }

  it('temporary same-price replacement does not create a rental invoice', () => {
    const quote = quoteReplacementBilling({
      ...base,
      billingMethod: REPLACEMENT_BILLING_METHODS.ADJUST_AMOUNT,
      replacementUnitRate: '100.00',
    })
    assert.equal(quote.needsSupplementalInvoice, false)
    assert.equal(quote.additionalRentalAmount, '0.00')
    assert.equal(quote.revisedContractRental, '3000.00')
  })

  it('higher-price recalculation needs a supplemental invoice', () => {
    const quote = quoteReplacementBilling({
      ...base,
      billingMethod: REPLACEMENT_BILLING_METHODS.RECALCULATE,
      replacementUnitRate: '150.00',
    })
    assert.equal(quote.needsSupplementalInvoice, true)
    assert.ok(Number(quote.additionalRentalAmount) > 0)
  })

  it('lower-price recalculation needs a credit', () => {
    const quote = quoteReplacementBilling({
      ...base,
      billingMethod: REPLACEMENT_BILLING_METHODS.RECALCULATE,
      replacementUnitRate: '50.00',
    })
    assert.equal(quote.needsCreditNote, true)
    assert.ok(Number(quote.creditAmount) > 0)
  })
})
