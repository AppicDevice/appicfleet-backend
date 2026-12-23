import assert from 'node:assert/strict'
import { describe, it } from 'vitest'
import {
  assignmentPdfHandoverFallbacks,
  missingAssignmentHandoverPatch,
  originalContractAssignment,
  originalHandoverFromDetails,
  withOriginalHandoverAliases,
} from '../../src/services/contracts/assignment-handover.js'

describe('original assignment handover', () => {
  it('reads KM-out and fuel-out from contract creation fields', () => {
    const handover = originalHandoverFromDetails(
      { mileage: '18420', fuel: '75', vehicleCondition: 'Good', handoverNotes: 'Scratch on rear bumper' },
      { startsAt: new Date('2026-12-01T08:00:00.000Z') },
    )
    assert.equal(handover.kmOut, 18420)
    assert.equal(handover.fuelOut, 75)
    assert.equal(handover.condition, 'Good')
    assert.equal(handover.inspectionNotes, 'Scratch on rear bumper')
    assert.equal(handover.handoverAt?.toISOString(), '2026-12-01T08:00:00.000Z')
  })

  it('keeps zero readings and aliases form keys for PDFs', () => {
    const aliased = withOriginalHandoverAliases({ mileage: '0', fuel: '0', dailyRate: '100.00' })
    assert.equal(aliased?.kmOut, '0')
    assert.equal(aliased?.fuelPercent, '0')
    assert.equal(aliased?.dailyRate, '100.00')
  })

  it('fills only missing original handover fields', () => {
    const patch = missingAssignmentHandoverPatch(
      { kmOut: 12000, fuelOut: undefined, inspectionNotes: 'Recorded at pickup' },
      { kmOut: 99999, fuelOut: 80, inspectionNotes: 'Do not overwrite' },
    )
    assert.equal(patch.kmOut, undefined)
    assert.equal(patch.fuelOut, 80)
    assert.equal(patch.inspectionNotes, undefined)
  })

  it('keeps original handover independent across four consecutive replacements', () => {
    const original = {
      id: 'a0',
      assignmentType: 'CONTRACT',
      startsAt: new Date('2026-12-01T08:00:00.000Z'),
      kmOut: 18420,
      fuelOut: 75,
      kmIn: 18900,
      fuelIn: 40,
    }
    const hops = [
      { id: 'a1', kmOut: 5400, fuelOut: 70, kmIn: 5610, fuelIn: 45, previousKmIn: 18900, previousFuelIn: 40 },
      { id: 'a2', kmOut: 2100, fuelOut: 90, kmIn: 2280, fuelIn: 50, previousKmIn: 5610, previousFuelIn: 45 },
      { id: 'a3', kmOut: 8800, fuelOut: 60, kmIn: 9010, fuelIn: 35, previousKmIn: 2280, previousFuelIn: 50 },
      { id: 'a4', kmOut: 3300, fuelOut: 85, kmIn: undefined, fuelIn: undefined, previousKmIn: 9010, previousFuelIn: 35 },
    ]
    const history = [
      original,
      ...hops.map((hop, index) => ({
        id: hop.id,
        assignmentType: 'REPLACEMENT',
        startsAt: new Date(`2026-12-${String(5 + index * 3).padStart(2, '0')}T10:00:00.000Z`),
        kmOut: hop.kmOut,
        fuelOut: hop.fuelOut,
        kmIn: hop.kmIn,
        fuelIn: hop.fuelIn,
      })),
    ]

    const first = originalContractAssignment(history)
    assert.equal(first?.id, 'a0')
    assert.equal(first?.kmOut, 18420)
    assert.equal(first?.fuelOut, 75)
    assert.equal(first?.kmIn, 18900)
    assert.equal(first?.fuelIn, 40)

    hops.forEach((hop, index) => {
      const previous = history[index]!
      const current = history[index + 1]!
      assert.equal(previous.kmIn, hop.previousKmIn)
      assert.equal(previous.fuelIn, hop.previousFuelIn)
      assert.equal(current.kmOut, hop.kmOut)
      assert.equal(current.fuelOut, hop.fuelOut)
      assert.notEqual(current.kmOut, first?.kmOut)
    })

    const pdf = assignmentPdfHandoverFallbacks({
      assignment: first,
      details: { mileage: '1', fuel: '1' },
      allowOriginalDetails: true,
    })
    assert.equal(pdf.kmOut, '18420')
    assert.equal(pdf.fuelOut, '75')
  })
})
