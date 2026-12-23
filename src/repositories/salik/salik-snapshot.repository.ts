import type { FilterQuery } from 'mongoose'
import { rethrowDatabaseError } from '../../exceptions/mongooseError.js'
import { SalikSnapshot } from '../../models/salik-snapshot.model.js'
import { toObjectId } from '../object-id.js'

export type SalikSnapshotRecord = {
  id: string
  organizationId: string
  client_id: string
  account_name: string
  available_balance: string
  last_updated: string
  toll_trips: Record<string, unknown>[]
  parking: Record<string, unknown>[]
  parking_pending_amount: string
  createdAt: Date
  updatedAt: Date
}

type Lean = {
  _id: { toString(): string }
  organizationId: { toString(): string }
  client_id: string
  account_name: string
  available_balance: string
  last_updated: string
  toll_trips?: Record<string, unknown>[]
  parking?: Record<string, unknown>[]
  parking_pending_amount: string
  createdAt: Date
  updatedAt: Date
}

function toRecord(doc: Lean): SalikSnapshotRecord {
  return {
    id: doc._id.toString(),
    organizationId: doc.organizationId.toString(),
    client_id: doc.client_id,
    account_name: doc.account_name,
    available_balance: doc.available_balance,
    last_updated: doc.last_updated,
    toll_trips: doc.toll_trips ?? [],
    parking: doc.parking ?? [],
    parking_pending_amount: doc.parking_pending_amount,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  }
}

export async function insertSalikSnapshot(input: {
  organizationId: string
  client_id: string
  account_name: string
  available_balance: string
  last_updated: string
  toll_trips: Record<string, unknown>[]
  parking: Record<string, unknown>[]
  parking_pending_amount: string
}): Promise<SalikSnapshotRecord> {
  const organizationId = toObjectId(input.organizationId)
  if (!organizationId) throw new Error('organizationId is required')
  try {
    const doc = await SalikSnapshot.create({ ...input, organizationId })
    return toRecord(doc.toObject() as Lean)
  } catch (error) {
    rethrowDatabaseError(error, 'Salik data could not be saved.')
  }
}

export async function findSalikSnapshotById(
  organizationId: string,
  id: string,
): Promise<SalikSnapshotRecord | null> {
  const orgId = toObjectId(organizationId)
  const snapshotId = toObjectId(id)
  if (!orgId || !snapshotId) return null
  const doc = await SalikSnapshot.findOne({ _id: snapshotId, organizationId: orgId }).lean()
  return doc ? toRecord(doc as Lean) : null
}

export async function findLatestSalikSnapshotByClientId(clientId: string): Promise<SalikSnapshotRecord | null> {
  const doc = await SalikSnapshot.findOne({ client_id: clientId }).sort({ createdAt: -1, _id: -1 }).lean()
  return doc ? toRecord(doc as Lean) : null
}

export async function findLatestSalikSnapshot(organizationId: string): Promise<SalikSnapshotRecord | null> {
  const orgId = toObjectId(organizationId)
  if (!orgId) return null
  const doc = await SalikSnapshot.findOne({ organizationId: orgId }).sort({ createdAt: -1, _id: -1 }).lean()
  return doc ? toRecord(doc as Lean) : null
}

export async function listSalikSnapshots(input: {
  organizationId: string
  skip: number
  take: number
  from?: Date
  to?: Date
}): Promise<{ items: SalikSnapshotRecord[]; total: number }> {
  const orgId = toObjectId(input.organizationId)
  if (!orgId) return { items: [], total: 0 }
  const filter: FilterQuery<typeof SalikSnapshot> = { organizationId: orgId }
  if (input.from || input.to) {
    filter.createdAt = {
      ...(input.from ? { $gte: input.from } : {}),
      ...(input.to ? { $lte: input.to } : {}),
    }
  }
  const [docs, total] = await Promise.all([
    SalikSnapshot.find(filter).sort({ createdAt: -1, _id: -1 }).skip(input.skip).limit(input.take).lean(),
    SalikSnapshot.countDocuments(filter),
  ])
  return { items: docs.map((doc) => toRecord(doc as Lean)), total }
}
