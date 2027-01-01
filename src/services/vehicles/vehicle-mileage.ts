/**
 * Shared odometer rules for handover, return, replacement, and inspection.
 * Vehicle.mileageKm is the master reading. History stays on inspections,
 * assignments, and contract return records.
 */

export type MileageCheck =
  | { ok: true; mileageKm: number; floor: number | undefined }
  | { ok: false; code: 'missing' | 'invalid' | 'decrease'; floor?: number }

export function lastRecordedMileage(
  ...readings: Array<number | null | undefined>
): number | undefined {
  const values = readings.filter(
    (value): value is number => typeof value === 'number' && Number.isFinite(value),
  )
  if (values.length === 0) return undefined
  return Math.max(...values)
}

export function parseMileageKm(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0) return value
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value)
    if (Number.isInteger(parsed) && parsed >= 0) return parsed
  }
  return undefined
}

export function evaluateMileageReading(input: {
  mileageKm: unknown
  vehicleMileageKm?: number | null
  assignmentKmOut?: number | null
  handoverMileageKm?: number | null
}): MileageCheck {
  if (input.mileageKm === undefined || input.mileageKm === null || input.mileageKm === '') {
    return { ok: false, code: 'missing' }
  }
  const mileageKm = parseMileageKm(input.mileageKm)
  if (mileageKm === undefined) return { ok: false, code: 'invalid' }
  const floor = lastRecordedMileage(
    input.vehicleMileageKm,
    input.assignmentKmOut,
    input.handoverMileageKm,
  )
  if (floor != null && mileageKm < floor) {
    return { ok: false, code: 'decrease', floor }
  }
  return { ok: true, mileageKm, floor }
}

/** Master mileage never decreases. A lower concurrent reading is ignored. */
export function nextMasterMileage(currentKm: number, readingKm: number): number {
  return Math.max(currentKm, readingKm)
}

export function shouldAdvanceMasterMileage(currentKm: number, readingKm: number): boolean {
  return readingKm > currentKm
}

export function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 11000
  )
}
