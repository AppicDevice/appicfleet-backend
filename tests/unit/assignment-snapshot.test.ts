import assert from 'node:assert/strict'
import { describe, it } from 'vitest'
import { ASSIGNMENT_STATUSES } from '../../src/constants/vehicles.js'
import {
  assignmentCalendarStatus,
  replacementAssignmentAmounts,
  resolveAssignmentCalendarPricing,
  snapshotFromContractDetails,
} from '../../src/services/contracts/assignment-snapshot.js'
import { formatFleetDate, formatFleetTime } from '../../src/services/vehicles/fleet-timezone.js'

describe('assignment pricing snapshots', () => {
  it('freezes the original daily rate from contract details', () => {
    const snapshot = snapshotFromContractDetails({
      dailyRate: '150.00',
      rentalPeriod: 'daily',
      netAmount: '1500.00',
      grandTotal: '1575.00',
      currency: 'AED',
    })
    assert.equal(snapshot.dailyRate, '150.00')
    assert.equal(snapshot.rentalAmount, '1500.00')
  })

  it('keeps each of four consecutive replacements on its own rate and allocation', () => {
    const original = snapshotFromContractDetails({
      dailyRate: '100.00',
      rentalPeriod: 'daily',
      netAmount: '1000.00',
    })
    const hops = [
      { originalUnitRate: '100.00', replacementUnitRate: '120.00', previousVehicleAllocation: '200.00', replacementVehicleAllocation: '960.00' },
      { originalUnitRate: '120.00', replacementUnitRate: '90.00', previousVehicleAllocation: '240.00', replacementVehicleAllocation: '540.00' },
      { originalUnitRate: '90.00', replacementUnitRate: '110.00', previousVehicleAllocation: '180.00', replacementVehicleAllocation: '440.00' },
      { originalUnitRate: '110.00', replacementUnitRate: '130.00', previousVehicleAllocation: '220.00', replacementVehicleAllocation: '260.00' },
    ]

    const history = [
      { id: 'a0', status: ASSIGNMENT_STATUSES.RELEASED, ...original },
    ]
    for (const [index, hop] of hops.entries()) {
      const amounts = replacementAssignmentAmounts({ billingMethod: 'recalculate', ...hop })
      history[history.length - 1] = {
        ...history[history.length - 1]!,
        dailyRate: amounts.previous.dailyRate,
        rentalAmount: amounts.previous.rentalAmount,
        status: ASSIGNMENT_STATUSES.RELEASED,
      }
      history.push({
        id: `a${index + 1}`,
        status: index === hops.length - 1 ? ASSIGNMENT_STATUSES.ACTIVE : ASSIGNMENT_STATUSES.RELEASED,
        dailyRate: amounts.next.dailyRate,
        rateAmount: amounts.next.rateAmount,
        rentalAmount: amounts.next.rentalAmount,
        rentalPeriod: 'daily',
      })
    }

    const liveContract = { dailyRate: '130.00', grandTotal: '2500.00', rentalPeriod: 'daily' }
    const originalEvent = resolveAssignmentCalendarPricing({
      assignmentId: 'a0',
      assignment: history[0]!,
      contractDetails: liveContract,
      allowLiveContractPricing: false,
    })
    assert.equal(originalEvent.dailyRate, '100.00')
    assert.equal(originalEvent.totalAmount, '200.00')

    const secondEvent = resolveAssignmentCalendarPricing({
      assignmentId: 'a2',
      assignment: history[2]!,
      contractDetails: liveContract,
      allowLiveContractPricing: false,
    })
    assert.equal(secondEvent.dailyRate, '90.00')
    assert.equal(secondEvent.totalAmount, '180.00')

    const currentEvent = resolveAssignmentCalendarPricing({
      assignmentId: 'a4',
      assignment: history[4]!,
      contractDetails: liveContract,
      allowLiveContractPricing: true,
    })
    assert.equal(currentEvent.dailyRate, '130.00')
    assert.equal(currentEvent.totalAmount, '260.00')
    assert.notEqual(originalEvent.totalAmount, liveContract.grandTotal)
  })

  it('does not read a replaced assignment price from the latest contract rate', () => {
    const pricing = resolveAssignmentCalendarPricing({
      assignmentId: 'prev',
      assignment: { status: ASSIGNMENT_STATUSES.RELEASED },
      replacement: {
        previousAssignmentId: 'prev',
        replacementAssignmentId: 'next',
        billingSnapshot: {
          originalUnitRate: '100.00',
          replacementUnitRate: '180.00',
          previousVehicleAllocation: '300.00',
          replacementVehicleAllocation: '900.00',
        },
      },
      contractDetails: { dailyRate: '180.00', grandTotal: '1890.00' },
      allowLiveContractPricing: false,
    })
    assert.equal(pricing.dailyRate, '100.00')
    assert.equal(pricing.totalAmount, '300.00')
  })

  it('shows released assignments with their own status', () => {
    assert.equal(
      assignmentCalendarStatus({ assignmentStatus: ASSIGNMENT_STATUSES.RELEASED, contractStatus: 'ACTIVE' }),
      'released',
    )
    assert.equal(
      assignmentCalendarStatus({ assignmentStatus: ASSIGNMENT_STATUSES.ACTIVE, contractStatus: 'ACTIVE' }),
      'active',
    )
  })
})

describe('fleet timezone display', () => {
  it('formats the same UTC instant as Dubai local time for calendar and PDFs', () => {
    const instant = '2026-12-16T14:40:00.000Z'
    assert.equal(formatFleetDate(instant, 'Asia/Dubai'), '2026-12-16')
    assert.equal(formatFleetTime(instant, 'Asia/Dubai'), '18:40')
  })
})
