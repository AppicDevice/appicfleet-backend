import assert from 'node:assert/strict'
import { describe, it } from 'vitest'
import {
  latestInspectionReading,
  parseFuelPercent,
  resolveHandoverPrefill,
  resolveReturnPrefill,
} from '../../src/services/contracts/custody-readings.js'

describe('custody readings', () => {
  it('ignores null inspection mileage and fuel instead of treating them as zero', () => {
    const reading = latestInspectionReading([
      { mileageKm: null, fuelPercent: null },
      { mileageKm: 18420, fuelPercent: 62 },
    ])
    assert.equal(reading.mileageKm, 18420)
    assert.equal(reading.fuelPercent, 62)
  })

  it('keeps a recorded zero fuel reading', () => {
    assert.equal(parseFuelPercent(0), 0)
    assert.equal(latestInspectionReading([{ mileageKm: 100, fuelPercent: 0 }]).fuelPercent, 0)
  })

  it('loads handover fuel from the current vehicle inspection', () => {
    const prefill = resolveHandoverPrefill({
      vehicleMileageKm: 22100,
      inspectionMileageKm: 22080,
      inspectionFuelPercent: 70,
      assignmentFuelOut: 50,
      originalHandoverFuelPercent: 75,
      useOriginalHandover: true,
    })
    assert.equal(prefill.mileageKm, 22100)
    assert.equal(prefill.fuelPercent, 70)
  })

  it('does not apply original handover readings after a replacement', () => {
    const prefill = resolveReturnPrefill({
      vehicleMileageKm: 9100,
      assignmentKmOut: 9050,
      assignmentFuelOut: 40,
      inspectionMileageKm: 9080,
      inspectionFuelPercent: 38,
      originalHandoverMileageKm: 18420,
      originalHandoverFuelPercent: 75,
      useOriginalHandover: false,
    })
    assert.equal(prefill.mileageKm, 9100)
    assert.equal(prefill.fuelPercent, 40)
  })

  it('leaves fuel empty when the current vehicle has no recorded fuel', () => {
    const prefill = resolveHandoverPrefill({
      vehicleMileageKm: 1200,
      useOriginalHandover: false,
      originalHandoverFuelPercent: 75,
    })
    assert.equal(prefill.mileageKm, 1200)
    assert.equal(prefill.fuelPercent, undefined)
  })
})
