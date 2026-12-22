import {
  DEPRECIATION_RUN_STATUSES,
  FIXED_ASSET_STATUSES,
  type DepreciationMethod,
  type FixedAssetStatus,
} from '../../constants/accounting.js'
import { DepreciationRun, FixedAsset } from '../../models/accounting.model.js'
import { toObjectId } from '../object-id.js'

type Lean = { _id: { toString(): string }; [key: string]: unknown }

function sid(value: unknown): string {
  return value && typeof value === 'object' && 'toString' in value ? String(value) : String(value ?? '')
}

function toAsset(doc: Lean) {
  return {
    id: doc._id.toString(),
    organizationId: sid(doc.organizationId),
    legalEntityId: sid(doc.legalEntityId),
    branchId: sid(doc.branchId),
    vehicleId: doc.vehicleId ? sid(doc.vehicleId) : undefined,
    assetNumber: String(doc.assetNumber),
    name: String(doc.name),
    method: doc.method as DepreciationMethod,
    cost: String(doc.cost),
    residualValue: String(doc.residualValue),
    usefulLifeMonths: Number(doc.usefulLifeMonths),
    decliningRatePercent: doc.decliningRatePercent ? String(doc.decliningRatePercent) : undefined,
    availableForUseDate: doc.availableForUseDate as Date,
    accumulatedDepreciation: String(doc.accumulatedDepreciation ?? '0.00'),
    currency: String(doc.currency),
    status: doc.status as FixedAssetStatus,
    createdBy: sid(doc.createdBy),
    updatedBy: doc.updatedBy ? sid(doc.updatedBy) : undefined,
    createdAt: doc.createdAt as Date,
    updatedAt: doc.updatedAt as Date,
  }
}
export type FixedAssetRecord = ReturnType<typeof toAsset>

function toRun(doc: Lean) {
  return {
    id: doc._id.toString(),
    organizationId: sid(doc.organizationId),
    assetId: sid(doc.assetId),
    periodKey: String(doc.periodKey),
    periodStart: doc.periodStart as Date,
    periodEnd: doc.periodEnd as Date,
    amount: String(doc.amount),
    bookValueAfter: String(doc.bookValueAfter),
    journalId: doc.journalId ? sid(doc.journalId) : undefined,
    status: String(doc.status),
    createdBy: sid(doc.createdBy),
    createdAt: doc.createdAt as Date,
  }
}
export type DepreciationRunRecord = ReturnType<typeof toRun>

export async function insertFixedAsset(
  input: Omit<FixedAssetRecord, 'id' | 'createdAt' | 'updatedAt' | 'accumulatedDepreciation' | 'status'> & {
    accumulatedDepreciation?: string
    status?: FixedAssetStatus
  },
) {
  const doc = await FixedAsset.create({
    ...input,
    accumulatedDepreciation: input.accumulatedDepreciation ?? '0.00',
    status: input.status ?? FIXED_ASSET_STATUSES.DRAFT,
    organizationId: toObjectId(input.organizationId),
    legalEntityId: toObjectId(input.legalEntityId),
    branchId: toObjectId(input.branchId),
    vehicleId: input.vehicleId ? toObjectId(input.vehicleId) : undefined,
    createdBy: toObjectId(input.createdBy),
  })
  return toAsset(doc.toObject() as Lean)
}

export async function findFixedAssetById(id: string) {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const doc = await FixedAsset.findById(objectId).lean()
  return doc ? toAsset(doc as Lean) : null
}

export async function findFixedAssetByVehicleId(organizationId: string, vehicleId: string) {
  const orgId = toObjectId(organizationId)
  const vehId = toObjectId(vehicleId)
  if (!orgId || !vehId) return null
  const doc = await FixedAsset.findOne({ organizationId: orgId, vehicleId: vehId })
    .sort({ createdAt: -1 })
    .lean()
  return doc ? toAsset(doc as Lean) : null
}

export async function listFixedAssets(input: {
  organizationId: string
  legalEntityId?: string
  skip: number
  take: number
}) {
  const orgId = toObjectId(input.organizationId)
  if (!orgId) return { items: [], total: 0 }
  const filter: Record<string, unknown> = { organizationId: orgId }
  if (input.legalEntityId) filter.legalEntityId = toObjectId(input.legalEntityId)
  const [items, total] = await Promise.all([
    FixedAsset.find(filter).sort({ createdAt: -1 }).skip(input.skip).limit(input.take).lean(),
    FixedAsset.countDocuments(filter),
  ])
  return { items: items.map((doc) => toAsset(doc as Lean)), total }
}

export async function updateFixedAsset(
  id: string,
  patch: Partial<{
    name: string
    residualValue: string
    usefulLifeMonths: number
    decliningRatePercent: string
    accumulatedDepreciation: string
    status: FixedAssetStatus
    updatedBy: string
  }>,
) {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const doc = await FixedAsset.findByIdAndUpdate(
    objectId,
    {
      $set: {
        ...patch,
        updatedBy: patch.updatedBy ? toObjectId(patch.updatedBy) : undefined,
      },
    },
    { new: true },
  ).lean()
  return doc ? toAsset(doc as Lean) : null
}

export async function findDepreciationRun(assetId: string, periodKey: string) {
  const doc = await DepreciationRun.findOne({
    assetId: toObjectId(assetId),
    periodKey,
  }).lean()
  return doc ? toRun(doc as Lean) : null
}

export async function listDepreciationRuns(assetId: string) {
  const items = await DepreciationRun.find({ assetId: toObjectId(assetId) })
    .sort({ periodStart: -1 })
    .lean()
  return items.map((doc) => toRun(doc as Lean))
}

export async function insertDepreciationRun(
  input: Omit<DepreciationRunRecord, 'id' | 'createdAt' | 'status'> & { status?: string },
) {
  const doc = await DepreciationRun.create({
    ...input,
    status: input.status ?? DEPRECIATION_RUN_STATUSES.POSTED,
    organizationId: toObjectId(input.organizationId),
    assetId: toObjectId(input.assetId),
    journalId: input.journalId ? toObjectId(input.journalId) : undefined,
    createdBy: toObjectId(input.createdBy),
  })
  return toRun(doc.toObject() as Lean)
}
