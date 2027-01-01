/**
 * Current-vehicle odometer and fuel for handover, return, replacement, and restore.
 * Original contract handover readings apply only while the original assignment is live.
 */

import { lastRecordedMileage, parseMileageKm } from '../vehicles/vehicle-mileage.js'

export type InspectionReading = {
  mileageKm?: number
  fuelPercent?: number
  occurredAt?: string
}

export function parseFiniteNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (!trimmed) return undefined
  const parsed = Number(trimmed)
  return Number.isFinite(parsed) ? parsed : undefined
}

export function parseFuelPercent(value: unknown): number | undefined {
  const parsed = parseFiniteNumber(value)
  if (parsed == null || !Number.isInteger(parsed) || parsed < 0 || parsed > 100) return undefined
  return parsed
}

export function latestInspectionReading(
  items: Array<Record<string, unknown>> | undefined,
): InspectionReading {
  for (const item of items ?? []) {
    const mileageKm = parseMileageKm(item.mileageKm) ?? parseFiniteNumber(item.mileageKm)
    const fuelPercent = parseFuelPercent(item.fuelPercent)
    if (mileageKm == null && fuelPercent == null) continue
    return {
      ...(mileageKm != null ? { mileageKm: Math.trunc(mileageKm) } : {}),
      ...(fuelPercent != null ? { fuelPercent } : {}),
      ...(typeof item.occurredAt === 'string' ? { occurredAt: item.occurredAt } : {}),
    }
  }
  return {}
}

export function resolveCurrentCustodyReadings(input: {
  vehicleMileageKm?: number | null
  assignmentKmOut?: number | null
  assignmentFuelOut?: number | null
  inspectionMileageKm?: number | null
  inspectionFuelPercent?: number | null
  originalHandoverMileageKm?: number | null
  originalHandoverFuelPercent?: number | null
  useOriginalHandover?: boolean
}): { mileageKm?: number; fuelPercent?: number } {
  const useOriginal = Boolean(input.useOriginalHandover)
  const mileageKm = lastRecordedMileage(
    parseMileageKm(input.vehicleMileageKm) ?? parseFiniteNumber(input.vehicleMileageKm),
    parseMileageKm(input.assignmentKmOut) ?? parseFiniteNumber(input.assignmentKmOut),
    parseMileageKm(input.inspectionMileageKm) ?? parseFiniteNumber(input.inspectionMileageKm),
    useOriginal
      ? (parseMileageKm(input.originalHandoverMileageKm) ??
          parseFiniteNumber(input.originalHandoverMileageKm))
      : undefined,
  )
  const assignmentFuel = parseFuelPercent(input.assignmentFuelOut)
  const inspectionFuel = parseFuelPercent(input.inspectionFuelPercent)
  const originalFuel = useOriginal ? parseFuelPercent(input.originalHandoverFuelPercent) : undefined
  const fuelPercent = assignmentFuel ?? inspectionFuel ?? originalFuel
  return {
    ...(mileageKm != null ? { mileageKm } : {}),
    ...(fuelPercent != null ? { fuelPercent } : {}),
  }
}

export function resolveHandoverPrefill(input: {
  vehicleMileageKm?: number | null
  assignmentKmOut?: number | null
  assignmentFuelOut?: number | null
  inspectionMileageKm?: number | null
  inspectionFuelPercent?: number | null
  originalHandoverMileageKm?: number | null
  originalHandoverFuelPercent?: number | null
  useOriginalHandover?: boolean
}): { mileageKm?: number; fuelPercent?: number } {
  const current = resolveCurrentCustodyReadings(input)
  const inspectionFuel = parseFuelPercent(input.inspectionFuelPercent)
  const assignmentFuel = parseFuelPercent(input.assignmentFuelOut)
  const originalFuel = input.useOriginalHandover
    ? parseFuelPercent(input.originalHandoverFuelPercent)
    : undefined
  const fuelPercent = inspectionFuel ?? assignmentFuel ?? originalFuel
  const vehicleMileage = parseMileageKm(input.vehicleMileageKm) ?? parseFiniteNumber(input.vehicleMileageKm)
  const inspectionMileage =
    parseMileageKm(input.inspectionMileageKm) ?? parseFiniteNumber(input.inspectionMileageKm)
  const recordedMileage = lastRecordedMileage(
    vehicleMileage != null && vehicleMileage > 0 ? vehicleMileage : undefined,
    inspectionMileage,
  )
  const mileageKm = recordedMileage ?? current.mileageKm
  return {
    ...(mileageKm != null ? { mileageKm } : {}),
    ...(fuelPercent != null ? { fuelPercent } : {}),
  }
}

export function resolveReturnPrefill(input: {
  vehicleMileageKm?: number | null
  assignmentKmOut?: number | null
  assignmentFuelOut?: number | null
  inspectionMileageKm?: number | null
  inspectionFuelPercent?: number | null
  originalHandoverMileageKm?: number | null
  originalHandoverFuelPercent?: number | null
  useOriginalHandover?: boolean
}): { mileageKm?: number; fuelPercent?: number } {
  return resolveCurrentCustodyReadings(input)
}
