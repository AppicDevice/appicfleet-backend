import type { ClientSession, FilterQuery } from 'mongoose'
import { ASSIGNMENT_STATUSES, TURNAROUND_BUFFER_MS, type AssignmentStatus } from '../../constants/vehicles.js'
import { rethrowDatabaseError } from '../../exceptions/mongooseError.js'
import type { IVehicleAssignment } from '../../interfaces/vehicle.interface.js'
import { Contract } from '../../models/contract.model.js'
import { VehicleAssignment } from '../../models/vehicle-assignment.model.js'
import { assignmentBlocksAvailability } from '../../services/contracts/contract-rules.js'
import { toObjectId } from '../object-id.js'

export type VehicleAssignmentRecord = {
  id: string
  vehicleId: string
  organizationId: string
  branchId: string
  startsAt: Date
  endsAt: Date
  reason: string
  status: AssignmentStatus
  createdBy: string
  createdAt: Date
  updatedAt: Date
  plannedEndsAt?: Date
  closedAt?: Date
  contractId?: string
  assignmentType?: string
  sourceAssignmentId?: string
  vehiclePlate?: string
  kmOut?: number
  kmIn?: number
  fuelOut?: number
  fuelIn?: number
  inspectionNotes?: string
  condition?: string
  damageNotes?: string
  handoverAt?: Date
  returnAt?: Date
  approvedBy?: string
  dailyRate?: string
  rateAmount?: string
  ratePeriod?: string
  rentalPeriod?: string
  rentalAmount?: string
  currency?: string
  replacementId?: string
}

type PersistableAssignment = {
  _id: { toString(): string }
  vehicleId: { toString(): string }
  organizationId: { toString(): string }
  branchId: { toString(): string }
  startsAt: Date
  endsAt: Date
  reason: string
  status: string
  createdBy: { toString(): string }
  createdAt: Date
  updatedAt: Date
  plannedEndsAt?: Date
  closedAt?: Date
  contractId?: { toString(): string }
  assignmentType?: string
  sourceAssignmentId?: { toString(): string }
  vehiclePlate?: string
  kmOut?: number
  kmIn?: number
  fuelOut?: number
  fuelIn?: number
  inspectionNotes?: string
  condition?: string
  damageNotes?: string
  handoverAt?: Date
  returnAt?: Date
  approvedBy?: { toString(): string }
  dailyRate?: string
  rateAmount?: string
  ratePeriod?: string
  rentalPeriod?: string
  rentalAmount?: string
  currency?: string
  replacementId?: { toString(): string }
}

async function keepBlockingAssignments(rows: VehicleAssignmentRecord[]): Promise<VehicleAssignmentRecord[]> {
  const contractIds = [...new Set(rows.map((row) => row.contractId).filter((id): id is string => Boolean(id)))]
  if (contractIds.length === 0) return rows
  const contracts = await Contract.find({ _id: { $in: contractIds.map((id) => toObjectId(id)).filter(Boolean) } })
    .select({ status: 1, deletedAt: 1 })
    .lean()
  const byId = new Map(
    contracts.map((contract) => [
      contract._id.toString(),
      { status: String(contract.status), deletedAt: (contract.deletedAt as Date | null | undefined) ?? null },
    ]),
  )
  return rows.filter((row) => assignmentBlocksAvailability(row.contractId ? byId.get(row.contractId) : null))
}

/** Expand the candidate window so the query returns rows that collide after the turnaround buffer. */
export function bufferedAssignmentOverlapFilter(startsAt: Date, endsAt: Date, now = new Date()) {
  return {
    startsAt: { $lt: new Date(endsAt.getTime() + TURNAROUND_BUFFER_MS) },
    $or: [
      { endsAt: { $gt: new Date(startsAt.getTime() - TURNAROUND_BUFFER_MS) } },
      { endsAt: { $lte: now } },
    ],
  }
}

function toRecord(doc: PersistableAssignment): VehicleAssignmentRecord {
  return {
    id: doc._id.toString(),
    vehicleId: doc.vehicleId.toString(),
    organizationId: doc.organizationId.toString(),
    branchId: doc.branchId.toString(),
    startsAt: doc.startsAt,
    endsAt: doc.endsAt,
    reason: doc.reason,
    status: doc.status as AssignmentStatus,
    createdBy: doc.createdBy.toString(),
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
    plannedEndsAt: doc.plannedEndsAt,
    closedAt: doc.closedAt,
    contractId: doc.contractId?.toString(),
    assignmentType: doc.assignmentType,
    sourceAssignmentId: doc.sourceAssignmentId?.toString(),
    vehiclePlate: doc.vehiclePlate,
    kmOut: doc.kmOut,
    kmIn: doc.kmIn,
    fuelOut: doc.fuelOut,
    fuelIn: doc.fuelIn,
    inspectionNotes: doc.inspectionNotes,
    condition: doc.condition,
    damageNotes: doc.damageNotes,
    handoverAt: doc.handoverAt,
    returnAt: doc.returnAt,
    approvedBy: doc.approvedBy?.toString(),
    dailyRate: doc.dailyRate,
    rateAmount: doc.rateAmount,
    ratePeriod: doc.ratePeriod,
    rentalPeriod: doc.rentalPeriod,
    rentalAmount: doc.rentalAmount,
    currency: doc.currency,
    replacementId: doc.replacementId?.toString(),
  }
}

/**
 * ACTIVE assignments whose window overlaps [startsAt, endsAt): existing.startsAt < endsAt AND
 * existing.endsAt > startsAt (same rule as `intervalsOverlap`).
 */
/**
 * Half-open coverage: assignment matches when startsAt <= instant < endsAt.
 * Used for fine/toll event-time responsibility (never current vehicle customer).
 */
/**
 * D039 — custody at occurrence time.
 * Includes RELEASED windows so post-close fines/tolls still map to the renter who
 * held the vehicle at eventAt, never the vehicle's current holder.
 */
export async function findAssignmentsCoveringInstant(
  vehicleId: string,
  organizationId: string,
  instant: Date,
): Promise<VehicleAssignmentRecord[]> {
  const vehicleObjectId = toObjectId(vehicleId)
  const orgId = toObjectId(organizationId)
  if (!vehicleObjectId || !orgId) return []
  const docs = await VehicleAssignment.find({
    vehicleId: vehicleObjectId,
    organizationId: orgId,
    status: { $in: [ASSIGNMENT_STATUSES.ACTIVE, ASSIGNMENT_STATUSES.RELEASED] },
    startsAt: { $lte: instant },
    endsAt: { $gt: instant },
  })
    .sort({ startsAt: 1, _id: 1 })
    .lean()
  return docs.map(toRecord)
}

export async function findActiveAssignmentsOverlapping(
  vehicleId: string,
  organizationId: string,
  startsAt: Date,
  endsAt: Date,
): Promise<VehicleAssignmentRecord[]> {
  const vehicleObjectId = toObjectId(vehicleId)
  const orgId = toObjectId(organizationId)
  if (!vehicleObjectId || !orgId) return []
  const docs = await VehicleAssignment.find({
    vehicleId: vehicleObjectId,
    organizationId: orgId,
    status: ASSIGNMENT_STATUSES.ACTIVE,
    ...bufferedAssignmentOverlapFilter(startsAt, endsAt),
  })
    .sort({ startsAt: 1 })
    .lean()
  return keepBlockingAssignments(docs.map(toRecord))
}

/** Vehicle ids that already have an ACTIVE assignment overlapping the window. */
export async function findBusyVehicleIdsForWindow(
  organizationId: string,
  startsAt: Date,
  endsAt: Date,
): Promise<string[]> {
  const orgId = toObjectId(organizationId)
  if (!orgId) return []
  const docs = await VehicleAssignment.find({
    organizationId: orgId,
    status: ASSIGNMENT_STATUSES.ACTIVE,
    ...bufferedAssignmentOverlapFilter(startsAt, endsAt),
  }).lean()
  const blocking = await keepBlockingAssignments(docs.map(toRecord))
  return [...new Set(blocking.map((row) => row.vehicleId))]
}

/** Busy vehicle ids among a candidate set, using the same buffer and lifecycle rules. */
export async function findBusyVehicleIdsAmong(
  organizationId: string,
  vehicleIds: readonly string[],
  startsAt: Date,
  endsAt: Date,
): Promise<Set<string>> {
  const orgId = toObjectId(organizationId)
  const ids = vehicleIds.map((id) => toObjectId(id)).filter(Boolean)
  if (!orgId || ids.length === 0) return new Set()
  const docs = await VehicleAssignment.find({
    organizationId: orgId,
    vehicleId: { $in: ids },
    status: ASSIGNMENT_STATUSES.ACTIVE,
    ...bufferedAssignmentOverlapFilter(startsAt, endsAt),
  }).lean()
  const blocking = await keepBlockingAssignments(docs.map(toRecord))
  return new Set(blocking.map((row) => row.vehicleId))
}

export async function insertVehicleAssignment(input: {
  vehicleId: string
  organizationId: string
  branchId: string
  startsAt: Date
  endsAt: Date
  reason: string
  createdBy: string
  contractId?: string
  assignmentType?: string
  sourceAssignmentId?: string
  vehiclePlate?: string
  kmOut?: number
  fuelOut?: number
  inspectionNotes?: string
  condition?: string
  handoverAt?: Date
  approvedBy?: string
  dailyRate?: string
  rateAmount?: string
  ratePeriod?: string
  rentalPeriod?: string
  rentalAmount?: string
  currency?: string
  replacementId?: string
}): Promise<VehicleAssignmentRecord> {
  try {
    const doc = await VehicleAssignment.create({
      vehicleId: toObjectId(input.vehicleId),
      organizationId: toObjectId(input.organizationId),
      branchId: toObjectId(input.branchId),
      startsAt: input.startsAt,
      endsAt: input.endsAt,
      plannedEndsAt: input.endsAt,
      reason: input.reason,
      createdBy: toObjectId(input.createdBy),
      status: ASSIGNMENT_STATUSES.ACTIVE,
      contractId: input.contractId ? toObjectId(input.contractId) : undefined,
      assignmentType: input.assignmentType,
      sourceAssignmentId: input.sourceAssignmentId ? toObjectId(input.sourceAssignmentId) : undefined,
      vehiclePlate: input.vehiclePlate,
      kmOut: input.kmOut,
      fuelOut: input.fuelOut,
      inspectionNotes: input.inspectionNotes,
      condition: input.condition,
      handoverAt: input.handoverAt ?? input.startsAt,
      approvedBy: input.approvedBy ? toObjectId(input.approvedBy) : undefined,
      dailyRate: input.dailyRate,
      rateAmount: input.rateAmount ?? input.dailyRate,
      ratePeriod: input.ratePeriod,
      rentalPeriod: input.rentalPeriod ?? input.ratePeriod,
      rentalAmount: input.rentalAmount,
      currency: input.currency,
      replacementId: input.replacementId ? toObjectId(input.replacementId) : undefined,
    })
    return toRecord(doc)
  } catch (error) {
    rethrowDatabaseError(error, 'The assignment could not be saved.')
  }
}

/** Writes assignment pricing once. Existing snapshot rates stay frozen. */
export async function updateAssignmentSnapshot(input: {
  assignmentId: string
  organizationId: string
  patch: {
    dailyRate?: string
    rateAmount?: string
    ratePeriod?: string
    rentalPeriod?: string
    rentalAmount?: string
    currency?: string
    replacementId?: string
  }
  overwriteRate?: boolean
}): Promise<VehicleAssignmentRecord | null> {
  const id = toObjectId(input.assignmentId)
  const organizationId = toObjectId(input.organizationId)
  if (!id || !organizationId) return null
  const current = await VehicleAssignment.findOne({ _id: id, organizationId }).lean()
  if (!current) return null
  const set: Record<string, unknown> = {}
  const freezeRate = !input.overwriteRate && Boolean(current.dailyRate || current.rateAmount)
  if (!freezeRate) {
    if (input.patch.dailyRate) set.dailyRate = input.patch.dailyRate
    if (input.patch.rateAmount || input.patch.dailyRate) set.rateAmount = input.patch.rateAmount ?? input.patch.dailyRate
    if (input.patch.ratePeriod) set.ratePeriod = input.patch.ratePeriod
    if (input.patch.rentalPeriod || input.patch.ratePeriod) {
      set.rentalPeriod = input.patch.rentalPeriod ?? input.patch.ratePeriod
    }
  }
  if (input.patch.rentalAmount) set.rentalAmount = input.patch.rentalAmount
  if (input.patch.currency) set.currency = input.patch.currency
  if (input.patch.replacementId) set.replacementId = toObjectId(input.patch.replacementId)
  if (Object.keys(set).length === 0) return toRecord(current as PersistableAssignment)
  const doc = await VehicleAssignment.findOneAndUpdate({ _id: id, organizationId }, { $set: set }, { new: true }).lean()
  return doc ? toRecord(doc as PersistableAssignment) : null
}

export async function updateAssignmentCustody(input: {
  assignmentId: string
  organizationId: string
  patch: {
    kmOut?: number
    kmIn?: number
    fuelOut?: number
    fuelIn?: number
    inspectionNotes?: string
    condition?: string
    damageNotes?: string
    handoverAt?: Date
    returnAt?: Date
    approvedBy?: string
    status?: AssignmentStatus
  }
  session?: ClientSession | null
}): Promise<VehicleAssignmentRecord | null> {
  const id = toObjectId(input.assignmentId)
  const organizationId = toObjectId(input.organizationId)
  if (!id || !organizationId) return null
  const patch = Object.fromEntries(
    Object.entries(input.patch).filter(([, value]) => value !== undefined),
  ) as typeof input.patch
  const query = VehicleAssignment.findOneAndUpdate(
    { _id: id, organizationId },
    {
      $set: {
        ...patch,
        ...(patch.approvedBy ? { approvedBy: toObjectId(patch.approvedBy) } : {}),
      },
    },
    { new: true, ...(input.session ? { session: input.session } : {}) },
  )
  const doc = await query.lean()
  return doc ? toRecord(doc) : null
}

/** Compare-and-set the effective end. Returns null when the window changed underneath us. */
export async function moveAssignmentEnd(input: {
  assignmentId: string
  vehicleId: string
  organizationId: string
  expectedEndsAt: Date
  endsAt: Date
}): Promise<VehicleAssignmentRecord | null> {
  const id = toObjectId(input.assignmentId)
  const vehicleId = toObjectId(input.vehicleId)
  const organizationId = toObjectId(input.organizationId)
  if (!id || !vehicleId || !organizationId) return null
  const shortening = input.endsAt.getTime() < input.expectedEndsAt.getTime()
  const doc = await VehicleAssignment.findOneAndUpdate(
    {
      _id: id,
      vehicleId,
      organizationId,
      status: ASSIGNMENT_STATUSES.ACTIVE,
      endsAt: input.expectedEndsAt,
    },
    {
      $set: {
        endsAt: input.endsAt,
        ...(shortening ? { closedAt: input.endsAt } : {}),
      },
    },
    { new: true },
  ).lean()
  return doc ? toRecord(doc) : null
}

/** Attaches a contract to an existing window. A window already owned by another contract is left alone. */
export async function linkAssignmentToContract(
  assignmentId: string,
  organizationId: string,
  contractId: string,
): Promise<VehicleAssignmentRecord | null> {
  const id = toObjectId(assignmentId)
  const orgId = toObjectId(organizationId)
  const contractObjectId = toObjectId(contractId)
  if (!id || !orgId || !contractObjectId) return null
  const doc = await VehicleAssignment.findOneAndUpdate(
    {
      _id: id,
      organizationId: orgId,
      $or: [{ contractId: { $exists: false } }, { contractId: null }, { contractId: contractObjectId }],
    },
    { $set: { contractId: contractObjectId, assignmentType: 'CONTRACT' } },
    { new: true },
  ).lean()
  return doc ? toRecord(doc) : null
}

export async function deleteAssignmentsForContract(contractId: string, organizationId: string) {
  const id = toObjectId(contractId)
  const orgId = toObjectId(organizationId)
  if (!id || !orgId) return
  await VehicleAssignment.deleteMany({ contractId: id, organizationId: orgId })
}

export async function listAssignmentsForContract(
  contractId: string,
  organizationId: string,
): Promise<VehicleAssignmentRecord[]> {
  const id = toObjectId(contractId)
  const orgId = toObjectId(organizationId)
  if (!id || !orgId) return []
  const docs = await VehicleAssignment.find({ contractId: id, organizationId: orgId })
    .sort({ startsAt: 1, _id: 1 })
    .lean()
  return docs.map(toRecord)
}

export async function listVehicleAssignments(input: {
  vehicleId: string
  organizationId: string
  skip: number
  take: number
  status?: AssignmentStatus
}): Promise<{ items: VehicleAssignmentRecord[]; total: number }> {
  const vehicleId = toObjectId(input.vehicleId)
  const organizationId = toObjectId(input.organizationId)
  if (!vehicleId || !organizationId) return { items: [], total: 0 }

  const filter: FilterQuery<IVehicleAssignment> = { vehicleId, organizationId }
  if (input.status) filter.status = input.status

  const [items, total] = await Promise.all([
    VehicleAssignment.find(filter)
      .sort({ startsAt: -1, _id: -1 })
      .skip(input.skip)
      .limit(input.take)
      .lean(),
    VehicleAssignment.countDocuments(filter),
  ])
  return { items: items.map(toRecord), total }
}

export async function findVehicleAssignment(
  vehicleId: string,
  organizationId: string,
  assignmentId: string,
): Promise<VehicleAssignmentRecord | null> {
  const vehicleObjectId = toObjectId(vehicleId)
  const orgId = toObjectId(organizationId)
  const id = toObjectId(assignmentId)
  if (!vehicleObjectId || !orgId || !id) return null
  const doc = await VehicleAssignment.findOne({
    _id: id,
    vehicleId: vehicleObjectId,
    organizationId: orgId,
  }).lean()
  return doc ? toRecord(doc) : null
}

/** Compare-and-set: returns null when missing or already released. */
export async function releaseVehicleAssignment(
  vehicleId: string,
  organizationId: string,
  assignmentId: string,
): Promise<VehicleAssignmentRecord | null> {
  const vehicleObjectId = toObjectId(vehicleId)
  const orgId = toObjectId(organizationId)
  const id = toObjectId(assignmentId)
  if (!vehicleObjectId || !orgId || !id) return null
  const doc = await VehicleAssignment.findOneAndUpdate(
    {
      _id: id,
      vehicleId: vehicleObjectId,
      organizationId: orgId,
      status: ASSIGNMENT_STATUSES.ACTIVE,
    },
    { $set: { status: ASSIGNMENT_STATUSES.RELEASED } },
    { new: true },
  ).lean()
  return doc ? toRecord(doc) : null
}

export async function suspendVehicleAssignment(
  vehicleId: string,
  organizationId: string,
  assignmentId: string,
): Promise<VehicleAssignmentRecord | null> {
  const vehicleObjectId = toObjectId(vehicleId)
  const orgId = toObjectId(organizationId)
  const id = toObjectId(assignmentId)
  if (!vehicleObjectId || !orgId || !id) return null
  const doc = await VehicleAssignment.findOneAndUpdate(
    {
      _id: id,
      vehicleId: vehicleObjectId,
      organizationId: orgId,
      status: ASSIGNMENT_STATUSES.ACTIVE,
    },
    { $set: { status: ASSIGNMENT_STATUSES.SUSPENDED } },
    { new: true },
  ).lean()
  return doc ? toRecord(doc) : null
}
