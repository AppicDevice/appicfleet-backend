import {
  ASSIGNMENT_STATUSES,
  COMPLIANCE_STATES,
  PHYSICAL_STATUSES,
  TURNAROUND_BUFFER_MS,
  VEHICLE_STATUSES,
  type AssignmentStatus,
  type VehicleStatus,
} from '../../constants/vehicles.js'
import { intervalsOverlap } from './intervals.js'
import { isNonOperationalStatus } from './status-rules.js'

export type AssignmentWindow = {
  startsAt: Date
  endsAt: Date
  status: AssignmentStatus
}

export type CandidateWindow = { startsAt: Date; endsAt: Date }

export type VehicleRentability = {
  status: VehicleStatus
  physicalStatus?: string | null
  preparationRequired?: boolean | null
  complianceState?: string | null
}

export type AssignmentDecision<T extends AssignmentWindow> =
  | { accepted: true; conflicts: [] }
  | { accepted: false; conflicts: T[] }

function addMs(date: Date, ms: number): Date {
  return new Date(date.getTime() + ms)
}

/**
 * Effective hold end for an ACTIVE assignment.
 * Overdue open rentals stay blocked through `now`, then the turnaround buffer is added.
 */
export function assignmentBlockingEnd(window: AssignmentWindow, now = new Date()): Date {
  const planned = window.endsAt.getTime()
  const overdue = planned <= now.getTime()
  const heldUntil = overdue ? Math.max(planned, now.getTime()) : planned
  return addMs(new Date(heldUntil), TURNAROUND_BUFFER_MS)
}

/**
 * An ACTIVE window holds the vehicle until it is released.
 * Half-open actual datetimes are used, then each side is extended by the turnaround buffer
 * so a 10:00–17:00 rental conflicts with a 16:00–20:00 rental, and a pickup at 17:00
 * is rejected until 18:00.
 */
export function assignmentWindowBlocks(
  window: AssignmentWindow,
  candidate: CandidateWindow,
  now = new Date(),
): boolean {
  if (window.status !== ASSIGNMENT_STATUSES.ACTIVE) return false
  const held = {
    starts: window.startsAt,
    ends: assignmentBlockingEnd(window, now),
  }
  const requested = {
    starts: candidate.startsAt,
    ends: addMs(candidate.endsAt, TURNAROUND_BUFFER_MS),
  }
  if (intervalsOverlap(held, requested)) return true
  return window.endsAt.getTime() <= now.getTime() && window.startsAt.getTime() < requested.ends.getTime()
}

/**
 * Pure race-protection rule: a candidate window is accepted only when no ACTIVE existing
 * window conflicts with it, including the turnaround buffer. Released windows never block.
 * Called while holding the vehicle lock.
 */
export function decideAssignment<T extends AssignmentWindow>(
  existing: readonly T[],
  candidate: CandidateWindow,
  now = new Date(),
): AssignmentDecision<T> {
  const conflicts = existing.filter((window) => assignmentWindowBlocks(window, candidate, now))
  return conflicts.length === 0 ? { accepted: true, conflicts: [] } : { accepted: false, conflicts }
}

export const AVAILABILITY_REASONS = {
  INACTIVE: 'vehicle_inactive',
  OUT_OF_SERVICE: 'vehicle_out_of_service',
  MAINTENANCE: 'vehicle_maintenance',
  INSPECTION: 'vehicle_inspection',
  ACCIDENT: 'vehicle_accident',
  SOLD: 'vehicle_sold',
  ASSIGNMENT_OVERLAP: 'assignment_overlap',
  DAMAGE: 'vehicle_damage',
  PREPARATION: 'vehicle_preparation',
  COMPLIANCE: 'vehicle_compliance',
  WORK_ORDER: 'vehicle_work_order',
} as const
export type AvailabilityReason = (typeof AVAILABILITY_REASONS)[keyof typeof AVAILABILITY_REASONS]

const STATUS_REASON: Partial<Record<VehicleStatus, AvailabilityReason>> = {
  [VEHICLE_STATUSES.INACTIVE]: AVAILABILITY_REASONS.INACTIVE,
  [VEHICLE_STATUSES.OUT_OF_SERVICE]: AVAILABILITY_REASONS.OUT_OF_SERVICE,
  [VEHICLE_STATUSES.MAINTENANCE]: AVAILABILITY_REASONS.MAINTENANCE,
  [VEHICLE_STATUSES.INSPECTION]: AVAILABILITY_REASONS.INSPECTION,
  [VEHICLE_STATUSES.ACCIDENT]: AVAILABILITY_REASONS.ACCIDENT,
  [VEHICLE_STATUSES.SOLD]: AVAILABILITY_REASONS.SOLD,
}

export type AvailabilityDecision<T extends AssignmentWindow> = {
  available: boolean
  reasons: AvailabilityReason[]
  conflicts: T[]
}

/** Status, damage, prep, and expired compliance restrictions that block any new assignment. */
export function vehicleRentabilityReasons(vehicle: VehicleRentability): AvailabilityReason[] {
  const reasons: AvailabilityReason[] = []
  if (isNonOperationalStatus(vehicle.status)) {
    const reason = STATUS_REASON[vehicle.status]
    if (reason) reasons.push(reason)
  }
  const physical = String(vehicle.physicalStatus ?? '').toUpperCase()
  if (physical === PHYSICAL_STATUSES.DAMAGED) reasons.push(AVAILABILITY_REASONS.DAMAGE)
  if (vehicle.preparationRequired || physical === PHYSICAL_STATUSES.NEEDS_PREP) {
    reasons.push(AVAILABILITY_REASONS.PREPARATION)
  }
  if (physical === PHYSICAL_STATUSES.IN_INSPECTION && !reasons.includes(AVAILABILITY_REASONS.INSPECTION)) {
    reasons.push(AVAILABILITY_REASONS.INSPECTION)
  }
  if (String(vehicle.complianceState ?? '').toLowerCase() === COMPLIANCE_STATES.EXPIRED) {
    reasons.push(AVAILABILITY_REASONS.COMPLIANCE)
  }
  return reasons
}

/**
 * Availability for a window:
 * - non-operational statuses, damage, prep, and expired compliance always block;
 * - reserved / rented do NOT block by themselves: only overlapping ACTIVE assignment windows do,
 *   including the turnaround buffer and overdue open rentals.
 */
export function decideAvailability<T extends AssignmentWindow>(
  status: VehicleStatus,
  existing: readonly T[],
  window: CandidateWindow,
  vehicle?: VehicleRentability,
  now = new Date(),
): AvailabilityDecision<T> {
  const reasons = vehicleRentabilityReasons({ ...(vehicle ?? {}), status })
  const decision = decideAssignment(existing, window, now)
  if (!decision.accepted) reasons.push(AVAILABILITY_REASONS.ASSIGNMENT_OVERLAP)
  return { available: reasons.length === 0, reasons, conflicts: decision.conflicts }
}
