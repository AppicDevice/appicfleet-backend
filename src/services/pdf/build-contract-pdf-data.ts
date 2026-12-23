import { toPublicEnum } from '../../constants/vehicles.js'
import type { ContractDamageRecord } from '../../repositories/contracts/contract-damage.repository.js'
import type { ContractRecord } from '../../repositories/contracts/contract.repository.js'
import type { VehicleRecord } from '../../repositories/vehicles/vehicle.repository.js'
import { findVehicleById } from '../../repositories/vehicles/vehicle.repository.js'
import {
  assignmentPdfHandoverFallbacks,
  originalContractAssignment,
} from '../contracts/assignment-handover.js'
import { FLEET_DEFAULT_TIMEZONE } from '../../constants/vehicles.js'
import { formatFleetDate, formatFleetTime } from '../vehicles/fleet-timezone.js'
import type {
  ContractPdfDamage,
  ContractPdfVehicle,
  ContractPdfVehicleSection,
} from './contract-pdf.js'

function textOf(value: unknown): string | undefined {
  if (value == null) return undefined
  const text = String(value).trim()
  return text || undefined
}

function titleCase(value?: string): string | undefined {
  if (!value) return undefined
  return value
    .split(/[_\s]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(' ')
}

function moneyDate(value?: Date | string | null, timeZone = FLEET_DEFAULT_TIMEZONE): string | undefined {
  return formatFleetDate(value, timeZone)
}

function moneyTime(value?: Date | string | null, timeZone = FLEET_DEFAULT_TIMEZONE): string | undefined {
  return formatFleetTime(value, timeZone)
}

export function mapContractPdfDamage(damage: ContractDamageRecord): ContractPdfDamage {
  // DB stores UPPERCASE enums; PDF hotspots / direction filters need lowercase keys.
  const directionKey = toPublicEnum(String(damage.direction || '').trim())
  const partKey = toPublicEnum(String(damage.partType || '').trim())
  return {
    direction: titleCase(directionKey) ?? directionKey,
    directionKey,
    partType: titleCase(partKey.replace(/_/g, ' ')) ?? partKey.replace(/_/g, ' '),
    partKey,
    description: String(damage.description || '').trim(),
  }
}

export type ContractPdfVehicleContext = {
  details: Record<string, unknown>
  fuelPercent?: string
  outAt?: Date | string | null
  inAt?: Date | string | null
  kmOut?: string
  kmIn?: string
  fuelIn?: string
  givenBy?: string
  receivedBy?: string
  timeZone?: string
}

export function buildContractPdfVehicle(
  row: VehicleRecord | null | undefined,
  context: ContractPdfVehicleContext,
  fallback?: { plate?: string | null; name?: string | null; vin?: string | null },
): ContractPdfVehicle {
  return {
    label: row ? `${row.make} ${row.model}` : fallback?.name || undefined,
    plate: (row?.plateNumber ?? fallback?.plate) || undefined,
    vin: (row?.vin ?? fallback?.vin) || undefined,
    make: row?.make,
    model: row?.model,
    year: row?.year != null ? String(row.year) : undefined,
    color: row?.color,
    category: row?.category ? titleCase(toPublicEnum(row.category)) : undefined,
    transmission: row?.transmission ? titleCase(toPublicEnum(row.transmission)) : undefined,
    fuelType: row?.fuelType ? titleCase(toPublicEnum(row.fuelType)) : undefined,
    mileageKm: row?.mileageKm != null ? String(row.mileageKm) : undefined,
    mulkiyaNumber: row?.mulkiyaNumber,
    kmLimit: textOf(context.details.dailyKmLimit) || textOf(context.details.kmLimit),
    fuelPercent: context.fuelPercent,
    outDate: moneyDate(context.outAt, context.timeZone),
    outTime: moneyTime(context.outAt, context.timeZone),
    kmOut: context.kmOut,
    givenBy: context.givenBy,
    inDate: moneyDate(context.inAt, context.timeZone),
    inTime: moneyTime(context.inAt, context.timeZone),
    kmIn: context.kmIn,
    fuelIn: context.fuelIn,
    receivedBy: context.receivedBy,
  }
}

type ReplacementLean = {
  previousVehicleId?: { toString(): string } | string
  replacementVehicleId?: { toString(): string } | string
  previousAssignmentId?: { toString(): string } | string
  replacementAssignmentId?: { toString(): string } | string
  previousPlate?: string
  replacementPlate?: string
  occurredAt?: Date | string
  previousMileageKm?: number
  previousFuelPercent?: number
  newMileageKm?: number
  mileageKm?: number
  newFuelPercent?: number
  previousDamageNotes?: string
}

type AssignmentLean = {
  id: string
  vehicleId: string
  startsAt: Date
  endsAt: Date
  assignmentType?: string
  kmOut?: number
  kmIn?: number
  fuelOut?: number
  fuelIn?: number
}

function asDate(value?: Date | string | null): Date | undefined {
  if (!value) return undefined
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(date.getTime()) ? undefined : date
}

/**
 * Builds the dual-vehicle blocks for a replacement PDF using each assignment's
 * actual window, KM, and fuel — never the original contract dates for both cars.
 */
export async function buildReplacementVehicleSections(input: {
  contract: ContractRecord
  currentVehicle: VehicleRecord | null
  replacements: readonly ReplacementLean[]
  assignments?: readonly AssignmentLean[]
  damages: readonly ContractDamageRecord[]
  context: ContractPdfVehicleContext
}): Promise<ContractPdfVehicleSection[]> {
  const { contract, currentVehicle, replacements, damages, context } = input
  if (replacements.length === 0) return []

  const latest = replacements[replacements.length - 1]!
  const previousId = String(latest.previousVehicleId ?? '')
  const previous = previousId
    ? await findVehicleById(previousId, { includeDeleted: true })
    : null
  const previousDamages = previousId
    ? damages.filter((damage) => damage.vehicleId === previousId).map(mapContractPdfDamage)
    : []

  const currentId = String(latest.replacementVehicleId ?? contract.currentVehicleId ?? '')
  const replacementVehicle =
    currentVehicle && currentVehicle.id === currentId
      ? currentVehicle
      : currentId
        ? await findVehicleById(currentId, { includeDeleted: true })
        : currentVehicle
  const currentDamages = damages
    .filter((damage) => !damage.vehicleId || damage.vehicleId === currentId)
    .map(mapContractPdfDamage)

  const previousPlate = String(latest.previousPlate || previous?.plateNumber || '—')
  const currentPlate = String(
    replacementVehicle?.plateNumber ?? latest.replacementPlate ?? contract.currentPlate ?? '—',
  )
  const assignments = input.assignments ?? []
  const custody = (vehicleId: string) =>
    assignments.filter((row) => row.vehicleId === vehicleId && row.assignmentType !== 'HOLD')
  const previousAssignment =
    assignments.find((row) => row.id === String(latest.previousAssignmentId ?? '')) ??
    custody(previousId).at(-1)
  const currentAssignment =
    assignments.find((row) => row.id === String(latest.replacementAssignmentId ?? '')) ??
    custody(currentId).at(-1)
  const occurredAt = asDate(latest.occurredAt) ?? previousAssignment?.endsAt ?? context.inAt
  const originalAssignment = originalContractAssignment(assignments)
  const previousFallbacks = assignmentPdfHandoverFallbacks({
    assignment: previousAssignment,
    details: context.details,
    allowOriginalDetails: Boolean(originalAssignment && previousAssignment?.id === originalAssignment.id),
  })

  const previousContext: ContractPdfVehicleContext = {
    ...context,
    outAt: previousAssignment?.startsAt ?? context.outAt,
    inAt: previousAssignment?.endsAt ?? occurredAt,
    kmOut: previousFallbacks.kmOut ?? context.kmOut,
    kmIn:
      previousAssignment?.kmIn != null
        ? String(previousAssignment.kmIn)
        : latest.previousMileageKm != null
          ? String(latest.previousMileageKm)
          : context.kmIn,
    fuelPercent: previousFallbacks.fuelOut ?? context.fuelPercent,
    fuelIn:
      previousAssignment?.fuelIn != null
        ? String(previousAssignment.fuelIn)
        : latest.previousFuelPercent != null
          ? String(latest.previousFuelPercent)
          : undefined,
  }
  const replacementKmOut = latest.newMileageKm ?? latest.mileageKm
  const currentContext: ContractPdfVehicleContext = {
    ...context,
    outAt: currentAssignment?.startsAt ?? occurredAt ?? context.outAt,
    inAt: currentAssignment?.endsAt ?? context.inAt,
    kmOut:
      currentAssignment?.kmOut != null
        ? String(currentAssignment.kmOut)
        : replacementKmOut != null
          ? String(replacementKmOut)
          : undefined,
    kmIn: currentAssignment?.kmIn != null ? String(currentAssignment.kmIn) : undefined,
    fuelPercent:
      currentAssignment?.fuelOut != null
        ? String(currentAssignment.fuelOut)
        : latest.newFuelPercent != null
          ? String(latest.newFuelPercent)
          : undefined,
    fuelIn: currentAssignment?.fuelIn != null ? String(currentAssignment.fuelIn) : undefined,
  }

  return [
    {
      title: `Replaced vehicle · ${previousPlate}`,
      titleEn: `Replaced vehicle · ${previousPlate}`,
      titleAr: `المركبة المستبدلة · ${previousPlate}`,
      vehicle: buildContractPdfVehicle(previous, previousContext, {
        plate: previousPlate,
        name: previous ? `${previous.make} ${previous.model}` : undefined,
      }),
      damages: previousDamages,
    },
    {
      title: `Current vehicle · ${currentPlate}`,
      titleEn: `Replacement vehicle · ${currentPlate}`,
      titleAr: `مركبة الاستبدال · ${currentPlate}`,
      vehicle: buildContractPdfVehicle(replacementVehicle, currentContext, {
        plate: currentPlate,
        name: replacementVehicle ? `${replacementVehicle.make} ${replacementVehicle.model}` : contract.currentVehicleName,
        vin: replacementVehicle?.vin ?? contract.currentVin,
      }),
      damages: currentDamages,
    },
  ]
}

export function replacementAgreementFilename(
  contractNumber: string,
  previousPlate?: string | null,
  replacementPlate?: string | null,
): string {
  const from = String(previousPlate || '').replace(/[^\w.-]+/g, '_').trim()
  const to = String(replacementPlate || '').replace(/[^\w.-]+/g, '_').trim()
  if (from && to) return `${contractNumber}-vehicle-replacement-${from}-to-${to}.pdf`
  return `${contractNumber}-vehicle-replacement.pdf`
}

export const AGREEMENT_HISTORY_REASON_REPLACED = 'vehicle_replaced'
