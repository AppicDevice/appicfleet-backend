import { PHYSICAL_STATUSES, VEHICLE_STATUSES, type VehicleStatus } from '../../constants/vehicles.js'

export const PREVIOUS_VEHICLE_STATUSES = [
  'available',
  'reserved',
  'maintenance',
  'inspection',
  'out_of_service',
] as const
export type PreviousVehicleStatusChoice = (typeof PREVIOUS_VEHICLE_STATUSES)[number]

const CHOICE_TO_STATUS: Record<PreviousVehicleStatusChoice, VehicleStatus> = {
  available: VEHICLE_STATUSES.AVAILABLE,
  reserved: VEHICLE_STATUSES.RESERVED,
  maintenance: VEHICLE_STATUSES.MAINTENANCE,
  inspection: VEHICLE_STATUSES.INSPECTION,
  out_of_service: VEHICLE_STATUSES.OUT_OF_SERVICE,
}

export function vehicleNeedsWorkshop(input: {
  physicalStatus?: string | null
  preparationRequired?: boolean | null
  damageNotes?: string | null
}): boolean {
  const physical = String(input.physicalStatus ?? '').toUpperCase()
  return (
    Boolean(input.damageNotes?.trim()) ||
    Boolean(input.preparationRequired) ||
    physical === PHYSICAL_STATUSES.DAMAGED ||
    physical === PHYSICAL_STATUSES.NEEDS_PREP ||
    physical === PHYSICAL_STATUSES.IN_INSPECTION
  )
}

/**
 * Previous-vehicle status after a swap.
 * Temporary replacements hold the original vehicle unless it needs the workshop.
 * Damaged or unprepared vehicles are never marked Available automatically.
 */
export function resolvePreviousVehicleStatus(input: {
  replacementKind: 'TEMPORARY' | 'PERMANENT'
  requested?: string | null
  physicalStatus?: string | null
  preparationRequired?: boolean | null
  damageNotes?: string | null
}): VehicleStatus {
  const workshop = vehicleNeedsWorkshop(input)
  const requested = String(input.requested ?? '')
    .trim()
    .toLowerCase() as PreviousVehicleStatusChoice | ''
  if (requested && requested in CHOICE_TO_STATUS) {
    const chosen = CHOICE_TO_STATUS[requested]
    if (chosen === VEHICLE_STATUSES.AVAILABLE && workshop) return VEHICLE_STATUSES.INSPECTION
    return chosen
  }
  if (workshop) return VEHICLE_STATUSES.INSPECTION
  return input.replacementKind === 'TEMPORARY' ? VEHICLE_STATUSES.RESERVED : VEHICLE_STATUSES.AVAILABLE
}

export type AssignmentPeriodSource = {
  startsAt: Date
  endsAt: Date
  kmOut?: number | null
  kmIn?: number | null
  fuelOut?: number | null
  fuelIn?: number | null
}

export function assignmentPdfReadings(input: {
  assignment?: AssignmentPeriodSource | null
  fallbackOutAt: Date
  fallbackInAt: Date
  fallbackKmOut?: string
  fallbackKmIn?: string
  fallbackFuelOut?: string
  fallbackFuelIn?: string
}) {
  const assignment = input.assignment
  return {
    outAt: assignment?.startsAt ?? input.fallbackOutAt,
    inAt: assignment?.endsAt ?? input.fallbackInAt,
    kmOut: assignment?.kmOut != null ? String(assignment.kmOut) : input.fallbackKmOut,
    kmIn: assignment?.kmIn != null ? String(assignment.kmIn) : input.fallbackKmIn,
    fuelOut: assignment?.fuelOut != null ? String(assignment.fuelOut) : input.fallbackFuelOut,
    fuelIn: assignment?.fuelIn != null ? String(assignment.fuelIn) : input.fallbackFuelIn,
  }
}
