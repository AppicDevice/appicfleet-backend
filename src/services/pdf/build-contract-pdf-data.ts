import { toPublicEnum } from '../../constants/vehicles.js'
import type { ContractDamageRecord } from '../../repositories/contracts/contract-damage.repository.js'
import type { ContractRecord } from '../../repositories/contracts/contract.repository.js'
import type { VehicleRecord } from '../../repositories/vehicles/vehicle.repository.js'
import { findVehicleById } from '../../repositories/vehicles/vehicle.repository.js'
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

function moneyDate(value?: Date | string | null): string | undefined {
  if (!value) return undefined
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return undefined
  return date.toISOString().slice(0, 10)
}

function moneyTime(value?: Date | string | null): string | undefined {
  if (!value) return undefined
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return undefined
  return date.toISOString().slice(11, 16)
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
  givenBy?: string
  receivedBy?: string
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
    outDate: moneyDate(context.outAt),
    outTime: moneyTime(context.outAt),
    kmOut: context.kmOut,
    givenBy: context.givenBy,
    inDate: moneyDate(context.inAt),
    inTime: moneyTime(context.inAt),
    kmIn: context.kmIn,
    receivedBy: context.receivedBy,
  }
}

type ReplacementLean = {
  previousVehicleId?: { toString(): string } | string
  previousPlate?: string
  replacementPlate?: string
}

/**
 * Builds the dual-vehicle blocks for a replacement PDF:
 * only the latest replaced vehicle + the current vehicle (never older history).
 */
export async function buildReplacementVehicleSections(input: {
  contract: ContractRecord
  currentVehicle: VehicleRecord | null
  replacements: readonly ReplacementLean[]
  damages: readonly ContractDamageRecord[]
  context: ContractPdfVehicleContext
}): Promise<ContractPdfVehicleSection[]> {
  const { contract, currentVehicle, replacements, damages, context } = input
  if (replacements.length === 0) return []

  // Always the most recent swap only — ignore earlier replacements.
  const latest = replacements[replacements.length - 1]!
  const previousId = String(latest.previousVehicleId ?? '')
  const previous = previousId
    ? await findVehicleById(previousId, { includeDeleted: true })
    : null
  const previousDamages = previousId
    ? damages.filter((damage) => damage.vehicleId === previousId).map(mapContractPdfDamage)
    : []

  const currentId = contract.currentVehicleId
  const currentDamages = damages
    .filter((damage) => !damage.vehicleId || damage.vehicleId === currentId)
    .map(mapContractPdfDamage)

  const previousPlate = String(latest.previousPlate || previous?.plateNumber || '—')
  const currentPlate = String(
    currentVehicle?.plateNumber ?? contract.currentPlate ?? '—',
  )

  return [
    {
      title: `Replaced vehicle · ${previousPlate}`,
      titleEn: `Replaced vehicle · ${previousPlate}`,
      titleAr: `المركبة المستبدلة · ${previousPlate}`,
      vehicle: buildContractPdfVehicle(previous, context, {
        plate: previousPlate,
        name: previous ? `${previous.make} ${previous.model}` : undefined,
      }),
      damages: previousDamages,
    },
    {
      title: `Current vehicle · ${currentPlate}`,
      titleEn: `Replacement vehicle · ${currentPlate}`,
      titleAr: `مركبة الاستبدال · ${currentPlate}`,
      vehicle: buildContractPdfVehicle(currentVehicle, context, {
        plate: contract.currentPlate,
        name: contract.currentVehicleName,
        vin: contract.currentVin,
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
