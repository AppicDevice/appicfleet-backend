import {
  INSPECTION_KINDS,
  INSPECTION_STATUSES,
  TURNAROUND_BUFFER_MINUTES,
  TURNAROUND_BUFFER_MS,
  toPublicEnum,
  type VehicleStatus,
} from '../../constants/vehicles.js'
import { WORK_ORDER_STATUSES } from '../../constants/procurement.js'
import { WorkOrder } from '../../models/procurement.model.js'
import { VehicleInspection } from '../../models/vehicle-fleet.model.js'
import { toObjectId } from '../../repositories/object-id.js'
import {
  findActiveAssignmentsOverlapping,
  findBusyVehicleIdsForWindow,
  type VehicleAssignmentRecord,
} from '../../repositories/vehicles/vehicle-assignment.repository.js'
import type { VehicleRecord } from '../../repositories/vehicles/vehicle.repository.js'
import { findBranchById } from '../../repositories/branches/branch.repository.js'
import { conflict } from '../../utils/httpErrors.js'
import {
  AVAILABILITY_REASONS,
  decideAssignment,
  vehicleRentabilityReasons,
  type AvailabilityReason,
  type CandidateWindow,
} from './availability-rules.js'
import { intervalsOverlap } from './intervals.js'
import { resolveFleetTimezone } from './fleet-timezone.js'

const BLOCKING_WORK_ORDER_STATUSES = [
  WORK_ORDER_STATUSES.APPROVED,
  WORK_ORDER_STATUSES.SCHEDULED,
  WORK_ORDER_STATUSES.IN_PROGRESS,
  WORK_ORDER_STATUSES.WAITING_FOR_PARTS,
] as const

const BLOCKING_INSPECTION_KINDS = [
  INSPECTION_KINDS.DAMAGE,
  INSPECTION_KINDS.PREP,
  INSPECTION_KINDS.RETURN,
] as const

export type AvailabilityConflict = {
  id: string
  startsAt: string
  endsAt: string
  kind?: string
}

export type VehicleAvailabilityResult = {
  available: boolean
  reasons: AvailabilityReason[]
  conflicts: AvailabilityConflict[]
  timezone: string
  turnaroundBufferMinutes: number
}

export type AvailabilityCheckOptions = {
  excludeAssignmentIds?: readonly string[]
  excludeContractId?: string
  now?: Date
  /** Booking holds follow the Vehicles-page Available status and only reject overlapping assignments. */
  assignmentOnly?: boolean
}

export type AvailabilityVehicle = Pick<
  VehicleRecord,
  | 'id'
  | 'organizationId'
  | 'branchId'
  | 'status'
  | 'physicalStatus'
  | 'preparationRequired'
  | 'complianceState'
>

function addMs(date: Date, ms: number): Date {
  return new Date(date.getTime() + ms)
}

function workOrderWindow(
  row: {
    downtimeStartsAt?: Date | null
    downtimeEndsAt?: Date | null
    startedAt?: Date | null
    scheduledAt?: Date | null
    completedAt?: Date | null
    status?: string
  },
  now: Date,
): CandidateWindow | null {
  const startsAt = row.downtimeStartsAt ?? row.startedAt ?? row.scheduledAt
  if (!startsAt) return null
  const open = row.status !== WORK_ORDER_STATUSES.COMPLETED && row.status !== WORK_ORDER_STATUSES.CANCELLED
  const endsAt = row.downtimeEndsAt ?? row.completedAt ?? (open ? addMs(now, 365 * 24 * 60 * 60 * 1000) : startsAt)
  if (!(startsAt < endsAt)) return { startsAt, endsAt: addMs(startsAt, 60 * 60 * 1000) }
  return { startsAt, endsAt }
}

async function vehicleTimezone(vehicle: AvailabilityVehicle): Promise<string> {
  const branch = await findBranchById(vehicle.branchId)
  return resolveFleetTimezone(branch?.timezone)
}

async function findBlockingWorkOrders(
  vehicle: AvailabilityVehicle,
  window: CandidateWindow,
  now: Date,
): Promise<AvailabilityConflict[]> {
  const vehicleId = toObjectId(vehicle.id)
  const organizationId = toObjectId(vehicle.organizationId)
  if (!vehicleId || !organizationId) return []
  const rows = await WorkOrder.find({
    organizationId,
    vehicleId,
    status: { $in: [...BLOCKING_WORK_ORDER_STATUSES] },
  })
    .select({
      downtimeStartsAt: 1,
      downtimeEndsAt: 1,
      startedAt: 1,
      scheduledAt: 1,
      completedAt: 1,
      status: 1,
    })
    .lean()

  const requested = {
    starts: window.startsAt,
    ends: addMs(window.endsAt, TURNAROUND_BUFFER_MS),
  }
  const conflicts: AvailabilityConflict[] = []
  for (const row of rows) {
    const hold = workOrderWindow(row, now)
    if (!hold) continue
    const blocked = { starts: hold.startsAt, ends: addMs(hold.endsAt, TURNAROUND_BUFFER_MS) }
    if (!intervalsOverlap(blocked, requested)) continue
    conflicts.push({
      id: String(row._id),
      startsAt: hold.startsAt.toISOString(),
      endsAt: hold.endsAt.toISOString(),
      kind: 'work_order',
    })
  }
  return conflicts
}

async function findBlockingInspections(vehicle: AvailabilityVehicle): Promise<AvailabilityConflict[]> {
  const vehicleId = toObjectId(vehicle.id)
  const organizationId = toObjectId(vehicle.organizationId)
  if (!vehicleId || !organizationId) return []
  const rows = await VehicleInspection.find({
    organizationId,
    vehicleId,
    status: { $in: [INSPECTION_STATUSES.OPEN, INSPECTION_STATUSES.DISPUTED] },
    kind: { $in: [...BLOCKING_INSPECTION_KINDS] },
  })
    .select({ occurredAt: 1, kind: 1 })
    .lean()
  return rows.map((row) => ({
    id: String(row._id),
    startsAt: (row.occurredAt as Date).toISOString(),
    endsAt: new Date().toISOString(),
    kind: String(row.kind).toLowerCase(),
  }))
}

function filterAssignments(
  rows: VehicleAssignmentRecord[],
  options?: AvailabilityCheckOptions,
): VehicleAssignmentRecord[] {
  const excludeIds = new Set(options?.excludeAssignmentIds ?? [])
  return rows.filter((row) => {
    if (excludeIds.has(row.id)) return false
    if (options?.excludeContractId && row.contractId === options.excludeContractId) return false
    return true
  })
}

/**
 * Central availability engine. Every booking, contract, replacement, and assignment write
 * must call this (or `assertVehicleAssignable`) rather than a private overlap query.
 */
export async function evaluateVehicleAvailability(
  vehicle: AvailabilityVehicle,
  window: CandidateWindow,
  options?: AvailabilityCheckOptions,
): Promise<VehicleAvailabilityResult> {
  const now = options?.now ?? new Date()
  const reasons = options?.assignmentOnly ? [] : vehicleRentabilityReasons(vehicle)
  const overlapping = filterAssignments(
    await findActiveAssignmentsOverlapping(vehicle.id, vehicle.organizationId, window.startsAt, window.endsAt),
    options,
  )
  const assignmentDecision = decideAssignment(overlapping, window, now)
  if (!assignmentDecision.accepted) reasons.push(AVAILABILITY_REASONS.ASSIGNMENT_OVERLAP)

  const [workOrders, inspections, timezone] = await Promise.all([
    options?.assignmentOnly ? Promise.resolve([]) : findBlockingWorkOrders(vehicle, window, now),
    options?.assignmentOnly ? Promise.resolve([]) : findBlockingInspections(vehicle),
    vehicleTimezone(vehicle),
  ])
  if (workOrders.length > 0) reasons.push(AVAILABILITY_REASONS.WORK_ORDER)
  if (inspections.length > 0 && !reasons.includes(AVAILABILITY_REASONS.INSPECTION)) {
    reasons.push(AVAILABILITY_REASONS.INSPECTION)
  }
  if (inspections.some((row) => row.kind === 'damage') && !reasons.includes(AVAILABILITY_REASONS.DAMAGE)) {
    reasons.push(AVAILABILITY_REASONS.DAMAGE)
  }

  const uniqueReasons = [...new Set(reasons)]
  return {
    available: uniqueReasons.length === 0,
    reasons: uniqueReasons,
    conflicts: [
      ...assignmentDecision.conflicts.map((entry) => ({
        id: entry.id,
        startsAt: entry.startsAt.toISOString(),
        endsAt: entry.endsAt.toISOString(),
        kind: 'assignment',
      })),
      ...workOrders,
      ...inspections,
    ],
    timezone,
    turnaroundBufferMinutes: TURNAROUND_BUFFER_MINUTES,
  }
}

export function availabilityConflictMessage(reasons: readonly AvailabilityReason[], status?: VehicleStatus): string {
  if (reasons.includes(AVAILABILITY_REASONS.ASSIGNMENT_OVERLAP)) {
    return 'That vehicle is no longer available for this period.'
  }
  if (reasons.includes(AVAILABILITY_REASONS.WORK_ORDER) || reasons.includes(AVAILABILITY_REASONS.MAINTENANCE)) {
    return 'The vehicle is blocked by maintenance for this period.'
  }
  if (reasons.includes(AVAILABILITY_REASONS.DAMAGE)) {
    return 'The vehicle is blocked by damage and cannot be assigned.'
  }
  if (reasons.includes(AVAILABILITY_REASONS.COMPLIANCE)) {
    return 'Expired required compliance blocks this vehicle.'
  }
  if (reasons.includes(AVAILABILITY_REASONS.PREPARATION) || reasons.includes(AVAILABILITY_REASONS.INSPECTION)) {
    return 'The vehicle is not ready after inspection or preparation.'
  }
  if (status) return `Vehicle is ${toPublicEnum(status)} and cannot be assigned.`
  return 'The vehicle is not available for this period.'
}

/** Throws 409 when the centralized engine rejects the window. Call under the vehicle lock for writes. */
export async function assertVehicleAssignable(
  vehicle: AvailabilityVehicle,
  window: CandidateWindow,
  options?: AvailabilityCheckOptions & { message?: string },
): Promise<VehicleAvailabilityResult> {
  const result = await evaluateVehicleAvailability(vehicle, window, options)
  if (!result.available) {
    throw conflict(options?.message ?? availabilityConflictMessage(result.reasons, vehicle.status))
  }
  return result
}

/** Vehicle ids that cannot take a new assignment in the window. */
export async function findUnavailableVehicleIds(
  organizationId: string,
  startsAt: Date,
  endsAt: Date,
  vehicleIds?: readonly string[],
): Promise<string[]> {
  if (vehicleIds && vehicleIds.length === 0) return []
  const now = new Date()
  const busy = new Set(await findBusyVehicleIdsForWindow(organizationId, startsAt, endsAt))
  const orgId = toObjectId(organizationId)
  if (!orgId) return [...busy]
  const vehicleFilter = vehicleIds?.length
    ? { $in: vehicleIds.map((id) => toObjectId(id)).filter(Boolean) }
    : undefined

  const [workOrders, inspections] = await Promise.all([
    WorkOrder.find({
      organizationId: orgId,
      ...(vehicleFilter ? { vehicleId: vehicleFilter } : {}),
      status: { $in: [...BLOCKING_WORK_ORDER_STATUSES] },
    })
      .select({
        vehicleId: 1,
        downtimeStartsAt: 1,
        downtimeEndsAt: 1,
        startedAt: 1,
        scheduledAt: 1,
        completedAt: 1,
        status: 1,
      })
      .lean(),
    VehicleInspection.find({
      organizationId: orgId,
      ...(vehicleFilter ? { vehicleId: vehicleFilter } : {}),
      status: { $in: [INSPECTION_STATUSES.OPEN, INSPECTION_STATUSES.DISPUTED] },
      kind: { $in: [...BLOCKING_INSPECTION_KINDS] },
    })
      .select({ vehicleId: 1 })
      .lean(),
  ])

  const requested = { starts: startsAt, ends: addMs(endsAt, TURNAROUND_BUFFER_MS) }
  for (const row of workOrders) {
    const hold = workOrderWindow(row, now)
    if (!hold) continue
    const blocked = { starts: hold.startsAt, ends: addMs(hold.endsAt, TURNAROUND_BUFFER_MS) }
    if (intervalsOverlap(blocked, requested)) busy.add(String(row.vehicleId))
  }
  for (const row of inspections) busy.add(String(row.vehicleId))
  return [...busy]
}
