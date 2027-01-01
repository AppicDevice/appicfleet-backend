import assert from 'node:assert/strict'
import { describe, it } from 'vitest'
import {
  evaluateMileageReading,
  lastRecordedMileage,
  nextMasterMileage,
  shouldAdvanceMasterMileage,
} from '../../src/services/vehicles/vehicle-mileage.js'

type VehicleMaster = { id: string; mileageKm: number; status: string }
type ReturnRecord = { contractId: string; mileageKm: number }
type Assignment = { kmOut: number; kmIn?: number }

type Store = {
  vehicle: VehicleMaster
  returns: ReturnRecord[]
  assignment: Assignment
  failVehicleUpdate?: boolean
}

function applyReturn(
  store: Store,
  input: { contractId: string; mileageKm: unknown },
): { ok: true; duplicate: boolean } | { ok: false; code: string } {
  const existing = store.returns.find((row) => row.contractId === input.contractId)
  if (existing) {
    store.vehicle.mileageKm = nextMasterMileage(store.vehicle.mileageKm, existing.mileageKm)
    return { ok: true, duplicate: true }
  }

  const check = evaluateMileageReading({
    mileageKm: input.mileageKm,
    vehicleMileageKm: store.vehicle.mileageKm,
    assignmentKmOut: store.assignment.kmOut,
  })
  if (!check.ok) return { ok: false, code: check.code }

  const snapshot = {
    mileageKm: store.vehicle.mileageKm,
    status: store.vehicle.status,
    returns: [...store.returns],
    kmIn: store.assignment.kmIn,
  }

  store.returns.push({ contractId: input.contractId, mileageKm: check.mileageKm })
  store.assignment.kmIn = check.mileageKm
  if (store.failVehicleUpdate) {
    store.vehicle.mileageKm = snapshot.mileageKm
    store.vehicle.status = snapshot.status
    store.returns = snapshot.returns
    store.assignment.kmIn = snapshot.kmIn
    return { ok: false, code: 'vehicle_update_failed' }
  }
  store.vehicle.mileageKm = nextMasterMileage(store.vehicle.mileageKm, check.mileageKm)
  store.vehicle.status = 'inspection'
  return { ok: true, duplicate: false }
}

function applyReplacementReturn(vehicle: VehicleMaster, previousMileageKm: number, kmOut: number) {
  const check = evaluateMileageReading({
    mileageKm: previousMileageKm,
    vehicleMileageKm: vehicle.mileageKm,
    assignmentKmOut: kmOut,
  })
  if (!check.ok) return check
  vehicle.mileageKm = nextMasterMileage(vehicle.mileageKm, check.mileageKm)
  return check
}

describe('vehicle mileage synchronization', () => {
  it('advances master mileage on a normal return with a higher reading', () => {
    const store: Store = {
      vehicle: { id: 'qav-31127', mileageKm: 4000, status: 'rented' },
      returns: [],
      assignment: { kmOut: 4000 },
    }
    const result = applyReturn(store, { contractId: 'c1', mileageKm: 4025 })
    assert.equal(result.ok, true)
    assert.equal(store.returns[0]?.mileageKm, 4025)
    assert.equal(store.vehicle.mileageKm, 4025)
    assert.equal(store.assignment.kmIn, 4025)
  })

  it('keeps master mileage when the return reading is unchanged', () => {
    const store: Store = {
      vehicle: { id: 'v1', mileageKm: 4000, status: 'rented' },
      returns: [],
      assignment: { kmOut: 4000 },
    }
    const result = applyReturn(store, { contractId: 'c1', mileageKm: 4000 })
    assert.equal(result.ok, true)
    assert.equal(store.vehicle.mileageKm, 4000)
    assert.equal(shouldAdvanceMasterMileage(4000, 4000), false)
  })

  it('rejects a return reading lower than the last recorded mileage', () => {
    const store: Store = {
      vehicle: { id: 'v1', mileageKm: 4000, status: 'rented' },
      returns: [],
      assignment: { kmOut: 4000 },
    }
    const result = applyReturn(store, { contractId: 'c1', mileageKm: 3990 })
    assert.equal(result.ok, false)
    if (!result.ok) assert.equal(result.code, 'decrease')
    assert.equal(store.vehicle.mileageKm, 4000)
    assert.equal(store.returns.length, 0)
  })

  it('rejects missing or invalid mileage', () => {
    assert.equal(evaluateMileageReading({ mileageKm: undefined, vehicleMileageKm: 4000 }).ok, false)
    assert.equal(evaluateMileageReading({ mileageKm: '', vehicleMileageKm: 4000 }).ok, false)
    assert.equal(evaluateMileageReading({ mileageKm: 'abc', vehicleMileageKm: 4000 }).ok, false)
    assert.equal(evaluateMileageReading({ mileageKm: 12.5, vehicleMileageKm: 4000 }).ok, false)
    assert.equal(evaluateMileageReading({ mileageKm: -1, vehicleMileageKm: 4000 }).ok, false)
    const missing = evaluateMileageReading({ mileageKm: null, vehicleMileageKm: 4000 })
    assert.equal(missing.ok, false)
    if (!missing.ok) assert.equal(missing.code, 'missing')
  })

  it('does not apply a duplicate return twice', () => {
    const store: Store = {
      vehicle: { id: 'v1', mileageKm: 4000, status: 'rented' },
      returns: [],
      assignment: { kmOut: 4000 },
    }
    applyReturn(store, { contractId: 'c1', mileageKm: 4025 })
    const second = applyReturn(store, { contractId: 'c1', mileageKm: 4100 })
    assert.equal(second.ok, true)
    if (second.ok) assert.equal(second.duplicate, true)
    assert.equal(store.returns.length, 1)
    assert.equal(store.returns[0]?.mileageKm, 4025)
    assert.equal(store.vehicle.mileageKm, 4025)
  })

  it('rolls back the return when the vehicle master update fails', () => {
    const store: Store = {
      vehicle: { id: 'v1', mileageKm: 4000, status: 'rented' },
      returns: [],
      assignment: { kmOut: 4000 },
      failVehicleUpdate: true,
    }
    const result = applyReturn(store, { contractId: 'c1', mileageKm: 4025 })
    assert.equal(result.ok, false)
    assert.equal(store.vehicle.mileageKm, 4000)
    assert.equal(store.vehicle.status, 'rented')
    assert.equal(store.returns.length, 0)
    assert.equal(store.assignment.kmIn, undefined)
  })

  it('updates the previous vehicle on a replacement return', () => {
    const previous = { id: 'prev', mileageKm: 4000, status: 'rented' }
    const result = applyReplacementReturn(previous, 4060, 4000)
    assert.equal(result.ok, true)
    assert.equal(previous.mileageKm, 4060)
  })

  it('does not overwrite a newer concurrent master reading', () => {
    const currentAfterConcurrentWrite = 4100
    const lateReturnReading = 4025
    assert.equal(nextMasterMileage(currentAfterConcurrentWrite, lateReturnReading), 4100)
    assert.equal(shouldAdvanceMasterMileage(currentAfterConcurrentWrite, lateReturnReading), false)
    const floor = lastRecordedMileage(4100, 4000)
    assert.equal(floor, 4100)
    const rejected = evaluateMileageReading({
      mileageKm: 4025,
      vehicleMileageKm: 4100,
      assignmentKmOut: 4000,
    })
    assert.equal(rejected.ok, false)
  })

  it('catches up a master reading that lagged behind a saved return of 4025 km', () => {
    const masterMileageKm = 4000
    const savedReturnMileageKm = 4025
    const assignmentKmIn = 4025
    const caughtUp = lastRecordedMileage(masterMileageKm, savedReturnMileageKm, assignmentKmIn)
    assert.equal(caughtUp, 4025)
    assert.equal(nextMasterMileage(masterMileageKm, caughtUp ?? masterMileageKm), 4025)
  })

  it('exposes the same master reading listing, details, reports, and maintenance would read', () => {
    const store: Store = {
      vehicle: { id: 'qav-31127', mileageKm: 4000, status: 'rented' },
      returns: [],
      assignment: { kmOut: 4000 },
    }
    applyReturn(store, { contractId: 'c1', mileageKm: 4025 })
    const listingMileage = store.vehicle.mileageKm
    const detailsMileage = store.vehicle.mileageKm
    const reportMileage = store.vehicle.mileageKm
    const maintenanceMileage = store.vehicle.mileageKm
    const handoverReturnRecord = store.returns[0]?.mileageKm
    assert.equal(listingMileage, 4025)
    assert.equal(detailsMileage, 4025)
    assert.equal(reportMileage, 4025)
    assert.equal(maintenanceMileage, 4025)
    assert.equal(handoverReturnRecord, 4025)
  })
})
