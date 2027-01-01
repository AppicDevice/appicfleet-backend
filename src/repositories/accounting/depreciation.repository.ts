import {
  DEPRECIATION_RUN_STATUSES,
  FIXED_ASSET_CATEGORIES,
  FIXED_ASSET_STATUSES,
  type DepreciationMethod,
  type FixedAssetCategory,
  type FixedAssetHistoryAction,
  type FixedAssetStatus,
} from '../../constants/accounting.js'
import { DepreciationRun, FixedAsset } from '../../models/accounting.model.js'
import { toObjectId } from '../object-id.js'

type Lean = { _id: { toString(): string }; [key: string]: unknown }

function sid(value: unknown): string {
  return value && typeof value === 'object' && 'toString' in value ? String(value) : String(value ?? '')
}

function moneyOr(value: unknown, fallback: string) {
  return value === undefined || value === null || value === '' ? fallback : String(value)
}

function toHistory(rows: unknown) {
  if (!Array.isArray(rows)) return []
  return rows.map((row) => {
    const item = row as Record<string, unknown>
    return {
      at: (item.at as Date) ?? new Date(0),
      action: String(item.action) as FixedAssetHistoryAction,
      actorUserId: item.actorUserId ? sid(item.actorUserId) : undefined,
      detail: item.detail,
    }
  })
}

function toAsset(doc: Lean) {
  const cost = String(doc.cost)
  return {
    id: doc._id.toString(),
    organizationId: sid(doc.organizationId),
    legalEntityId: sid(doc.legalEntityId),
    branchId: sid(doc.branchId),
    vehicleId: doc.vehicleId ? sid(doc.vehicleId) : undefined,
    assetNumber: String(doc.assetNumber),
    name: String(doc.name),
    category: (doc.category as FixedAssetCategory) ?? (doc.vehicleId ? FIXED_ASSET_CATEGORIES.VEHICLE : FIXED_ASSET_CATEGORIES.EQUIPMENT),
    purchaseDate: (doc.purchaseDate as Date | undefined) ?? (doc.availableForUseDate as Date),
    supplierId: doc.supplierId ? sid(doc.supplierId) : undefined,
    supplierName: doc.supplierName ? String(doc.supplierName) : undefined,
    purchaseInvoice: doc.purchaseInvoice ? String(doc.purchaseInvoice) : undefined,
    acquisitionCost: moneyOr(doc.acquisitionCost, cost),
    recoverableVat: moneyOr(doc.recoverableVat, '0.00'),
    capitalizedCost: moneyOr(doc.capitalizedCost, cost),
    location: doc.location ? String(doc.location) : undefined,
    method: doc.method as DepreciationMethod,
    taxDepreciationMethod: doc.taxDepreciationMethod ? String(doc.taxDepreciationMethod) : undefined,
    cost,
    residualValue: String(doc.residualValue),
    usefulLifeMonths: Number(doc.usefulLifeMonths),
    decliningRatePercent: doc.decliningRatePercent ? String(doc.decliningRatePercent) : undefined,
    availableForUseDate: doc.availableForUseDate as Date,
    accumulatedDepreciation: String(doc.accumulatedDepreciation ?? '0.00'),
    accumulatedImpairment: String(doc.accumulatedImpairment ?? '0.00'),
    currency: String(doc.currency),
    status: doc.status as FixedAssetStatus,
    history: toHistory(doc.history),
    createdBy: sid(doc.createdBy),
    updatedBy: doc.updatedBy ? sid(doc.updatedBy) : undefined,
    createdAt: doc.createdAt as Date,
    updatedAt: doc.updatedAt as Date,
  }
}
export type FixedAssetRecord = ReturnType<typeof toAsset>
export type FixedAssetHistoryEntry = FixedAssetRecord['history'][number]

function toRun(doc: Lean) {
  return {
    id: doc._id.toString(),
    organizationId: sid(doc.organizationId),
    assetId: sid(doc.assetId),
    periodKey: String(doc.periodKey),
    periodStart: doc.periodStart as Date,
    periodEnd: doc.periodEnd as Date,
    amount: String(doc.amount),
    openingBookValue: doc.openingBookValue ? String(doc.openingBookValue) : undefined,
    accumulatedDepreciation: doc.accumulatedDepreciation ? String(doc.accumulatedDepreciation) : undefined,
    bookValueAfter: String(doc.bookValueAfter),
    journalId: doc.journalId ? sid(doc.journalId) : undefined,
    status: String(doc.status),
    createdBy: sid(doc.createdBy),
    createdAt: doc.createdAt as Date,
  }
}
export type DepreciationRunRecord = ReturnType<typeof toRun>

export async function insertFixedAsset(
  input: Omit<
    FixedAssetRecord,
    | 'id'
    | 'createdAt'
    | 'updatedAt'
    | 'accumulatedDepreciation'
    | 'accumulatedImpairment'
    | 'status'
    | 'history'
    | 'category'
    | 'purchaseDate'
    | 'acquisitionCost'
    | 'recoverableVat'
    | 'capitalizedCost'
  > & {
    accumulatedDepreciation?: string
    accumulatedImpairment?: string
    status?: FixedAssetStatus
    history?: FixedAssetHistoryEntry[]
    category?: FixedAssetCategory
    purchaseDate?: Date
    acquisitionCost?: string
    recoverableVat?: string
    capitalizedCost?: string
  },
) {
  const cost = input.capitalizedCost ?? input.cost
  const doc = await FixedAsset.create({
    ...input,
    cost,
    category: input.category ?? (input.vehicleId ? FIXED_ASSET_CATEGORIES.VEHICLE : FIXED_ASSET_CATEGORIES.EQUIPMENT),
    purchaseDate: input.purchaseDate ?? input.availableForUseDate,
    acquisitionCost: input.acquisitionCost ?? cost,
    recoverableVat: input.recoverableVat ?? '0.00',
    capitalizedCost: cost,
    accumulatedDepreciation: input.accumulatedDepreciation ?? '0.00',
    accumulatedImpairment: input.accumulatedImpairment ?? '0.00',
    status: input.status ?? FIXED_ASSET_STATUSES.DRAFT,
    history: (input.history ?? []).map((row) => ({
      ...row,
      actorUserId: row.actorUserId ? toObjectId(row.actorUserId) : undefined,
    })),
    organizationId: toObjectId(input.organizationId),
    legalEntityId: toObjectId(input.legalEntityId),
    branchId: toObjectId(input.branchId),
    vehicleId: input.vehicleId ? toObjectId(input.vehicleId) : undefined,
    supplierId: input.supplierId ? toObjectId(input.supplierId) : undefined,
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
    accumulatedImpairment: string
    cost: string
    capitalizedCost: string
    branchId: string
    location: string
    taxDepreciationMethod: string
    status: FixedAssetStatus
    updatedBy: string
  }>,
  history?: FixedAssetHistoryEntry,
) {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const $set: Record<string, unknown> = {
    ...patch,
    updatedBy: patch.updatedBy ? toObjectId(patch.updatedBy) : undefined,
  }
  if (patch.branchId) $set.branchId = toObjectId(patch.branchId)
  const update: Record<string, unknown> = { $set }
  if (history) {
    update.$push = {
      history: {
        ...history,
        actorUserId: history.actorUserId ? toObjectId(history.actorUserId) : undefined,
      },
    }
  }
  const doc = await FixedAsset.findByIdAndUpdate(objectId, update, { new: true }).lean()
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

export async function listAllFixedAssets(organizationId: string, legalEntityId?: string) {
  const orgId = toObjectId(organizationId)
  if (!orgId) return []
  const filter: Record<string, unknown> = { organizationId: orgId }
  if (legalEntityId) filter.legalEntityId = toObjectId(legalEntityId)
  const items = await FixedAsset.find(filter).lean()
  return items.map((doc) => toAsset(doc as Lean))
}

export async function listAllDepreciationRuns(organizationId: string) {
  const orgId = toObjectId(organizationId)
  if (!orgId) return []
  const items = await DepreciationRun.find({ organizationId: orgId }).lean()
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
