import type { FilterQuery } from 'mongoose'
import { rethrowDatabaseError } from '../../exceptions/mongooseError.js'
import { RtaSnapshot } from '../../models/rta-snapshot.model.js'
import { toObjectId } from '../object-id.js'

export type RtaSnapshotRecord = {
  id: string
  organizationId: string
  client_id: string
  traffic_file_no: string
  total_tickets: number
  total_amount: string
  fines: Record<string, unknown>[]
  createdAt: Date
  updatedAt: Date
}

type Lean = {
  _id: { toString(): string }
  organizationId: { toString(): string }
  client_id: string
  traffic_file_no: string
  total_tickets: number
  total_amount: string
  fines?: Record<string, unknown>[]
  createdAt: Date
  updatedAt: Date
}

function toRecord(doc: Lean): RtaSnapshotRecord {
  return {
    id: doc._id.toString(),
    organizationId: doc.organizationId.toString(),
    client_id: doc.client_id,
    traffic_file_no: doc.traffic_file_no,
    total_tickets: doc.total_tickets,
    total_amount: doc.total_amount,
    fines: doc.fines ?? [],
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  }
}

export async function insertRtaSnapshot(input: {
  organizationId: string
  client_id: string
  traffic_file_no: string
  total_tickets: number
  total_amount: string
  fines: Record<string, unknown>[]
}): Promise<RtaSnapshotRecord> {
  const organizationId = toObjectId(input.organizationId)
  if (!organizationId) throw new Error('organizationId is required')
  try {
    const doc = await RtaSnapshot.create({ ...input, organizationId })
    return toRecord(doc.toObject() as Lean)
  } catch (error) {
    rethrowDatabaseError(error, 'RTA data could not be saved.')
  }
}

export async function findRtaSnapshotById(
  organizationId: string,
  id: string,
): Promise<RtaSnapshotRecord | null> {
  const orgId = toObjectId(organizationId)
  const snapshotId = toObjectId(id)
  if (!orgId || !snapshotId) return null
  const doc = await RtaSnapshot.findOne({ _id: snapshotId, organizationId: orgId }).lean()
  return doc ? toRecord(doc as Lean) : null
}

export async function findLatestRtaSnapshotByClientId(clientId: string): Promise<RtaSnapshotRecord | null> {
  const doc = await RtaSnapshot.findOne({ client_id: clientId }).sort({ createdAt: -1, _id: -1 }).lean()
  return doc ? toRecord(doc as Lean) : null
}

export async function findLatestRtaSnapshot(organizationId: string): Promise<RtaSnapshotRecord | null> {
  const orgId = toObjectId(organizationId)
  if (!orgId) return null
  const doc = await RtaSnapshot.findOne({ organizationId: orgId }).sort({ createdAt: -1, _id: -1 }).lean()
  return doc ? toRecord(doc as Lean) : null
}

export async function listRtaSnapshots(input: {
  organizationId: string
  skip: number
  take: number
  from?: Date
  to?: Date
}): Promise<{ items: RtaSnapshotRecord[]; total: number }> {
  const orgId = toObjectId(input.organizationId)
  if (!orgId) return { items: [], total: 0 }
  const filter: FilterQuery<typeof RtaSnapshot> = { organizationId: orgId }
  if (input.from || input.to) {
    filter.createdAt = {
      ...(input.from ? { $gte: input.from } : {}),
      ...(input.to ? { $lte: input.to } : {}),
    }
  }
  const [docs, total] = await Promise.all([
    RtaSnapshot.find(filter).sort({ createdAt: -1, _id: -1 }).skip(input.skip).limit(input.take).lean(),
    RtaSnapshot.countDocuments(filter),
  ])
  return { items: docs.map((doc) => toRecord(doc as Lean)), total }
}
