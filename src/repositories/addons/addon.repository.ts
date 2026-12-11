import type { FilterQuery } from 'mongoose'
import type { AddonCategory, AddonChargeType, AddonLiabilityKind } from '../../constants/addons.js'
import { ADDON_LIABILITY_KINDS } from '../../constants/addons.js'
import { ENTITY_STATUSES, type EntityStatus } from '../../constants/roles.js'
import { rethrowDatabaseError } from '../../exceptions/mongooseError.js'
import type { IContractAddon } from '../../interfaces/addon.interface.js'
import { ContractAddon } from '../../models/addon.model.js'
import { escapeRegex, omitUndefined, toObjectId } from '../object-id.js'

export type AddonRecord = {
  id: string
  organizationId: string
  code: string
  name: string
  nameAr?: string
  category: AddonCategory
  chargeType: AddonChargeType
  liabilityKind: AddonLiabilityKind
  includesProtection: boolean
  defaultFee?: number
  vehicleTypes: string[]
  showOnContract: boolean
  sortOrder: number
  isSystem: boolean
  status: EntityStatus
  createdAt: Date
  updatedAt: Date
}

type Persistable = {
  _id: { toString(): string }
  organizationId: { toString(): string }
  code: string
  name: string
  nameAr?: string | null
  category: string
  chargeType: string
  liabilityKind?: string | null
  includesProtection: boolean
  defaultFee?: number | null
  vehicleTypes?: string[] | null
  showOnContract: boolean
  sortOrder: number
  isSystem: boolean
  status: string
  createdAt: Date
  updatedAt: Date
}

function normalizeVehicleTypes(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const next: string[] = []
  for (const row of value) {
    if (typeof row !== 'string') continue
    const name = row.trim()
    if (!name) continue
    const key = name.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    next.push(name)
  }
  return next
}

function toLiabilityKind(value: string | null | undefined, category: string): AddonLiabilityKind {
  const upper = String(value ?? '').toUpperCase()
  if (
    upper === ADDON_LIABILITY_KINDS.WAIVER ||
    upper === ADDON_LIABILITY_KINDS.SECURITY_DEPOSIT ||
    upper === ADDON_LIABILITY_KINDS.NONE
  ) {
    return upper
  }
  return category === 'PROTECTION' ? ADDON_LIABILITY_KINDS.WAIVER : ADDON_LIABILITY_KINDS.NONE
}

function toRecord(doc: Persistable): AddonRecord {
  return {
    id: doc._id.toString(),
    organizationId: doc.organizationId.toString(),
    code: doc.code,
    name: doc.name,
    nameAr: doc.nameAr?.trim() || undefined,
    category: doc.category as AddonCategory,
    chargeType: doc.chargeType as AddonChargeType,
    liabilityKind: toLiabilityKind(doc.liabilityKind, doc.category),
    includesProtection: Boolean(doc.includesProtection),
    defaultFee: doc.defaultFee == null ? undefined : doc.defaultFee,
    vehicleTypes: normalizeVehicleTypes(doc.vehicleTypes),
    showOnContract: Boolean(doc.showOnContract),
    sortOrder: doc.sortOrder,
    isSystem: Boolean(doc.isSystem),
    status: doc.status === ENTITY_STATUSES.ACTIVE ? ENTITY_STATUSES.ACTIVE : ENTITY_STATUSES.INACTIVE,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  }
}

export async function findAddonById(id: string): Promise<AddonRecord | null> {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const doc = await ContractAddon.findById(objectId).lean()
  return doc ? toRecord(doc) : null
}

export async function countAddonsInOrganization(organizationId: string): Promise<number> {
  const orgId = toObjectId(organizationId)
  if (!orgId) return 0
  return ContractAddon.countDocuments({ organizationId: orgId })
}

export async function listAddons(input: {
  organizationId: string
  skip: number
  take: number
  search?: string
  status?: EntityStatus
  category?: AddonCategory
  showOnContract?: boolean
}): Promise<{ items: AddonRecord[]; total: number }> {
  const organizationId = toObjectId(input.organizationId)
  if (!organizationId) return { items: [], total: 0 }

  const filter: FilterQuery<IContractAddon> = { organizationId }
  if (input.status) filter.status = input.status
  if (input.category) filter.category = input.category
  if (input.showOnContract !== undefined) filter.showOnContract = input.showOnContract
  if (input.search) {
    const pattern = escapeRegex(input.search.trim())
    filter.$or = [
      { name: { $regex: pattern, $options: 'i' } },
      { nameAr: { $regex: pattern, $options: 'i' } },
      { code: { $regex: pattern, $options: 'i' } },
    ]
  }

  const [docs, total] = await Promise.all([
    ContractAddon.find(filter)
      .sort({ sortOrder: 1, name: 1 })
      .skip(input.skip)
      .limit(input.take)
      .lean(),
    ContractAddon.countDocuments(filter),
  ])
  return { items: docs.map(toRecord), total }
}

export async function createAddon(input: {
  organizationId: string
  code: string
  name: string
  nameAr?: string
  category: AddonCategory
  chargeType: AddonChargeType
  liabilityKind?: AddonLiabilityKind
  includesProtection?: boolean
  defaultFee?: number
  vehicleTypes?: string[]
  showOnContract?: boolean
  sortOrder?: number
  isSystem?: boolean
  status?: EntityStatus
}): Promise<AddonRecord> {
  try {
    const liabilityKind =
      input.liabilityKind ??
      (input.category === 'PROTECTION' ? ADDON_LIABILITY_KINDS.WAIVER : ADDON_LIABILITY_KINDS.NONE)
    const vehicleTypes = normalizeVehicleTypes(input.vehicleTypes)
    const doc = await ContractAddon.create({
      organizationId: toObjectId(input.organizationId),
      code: input.code.trim().toUpperCase(),
      name: input.name.trim(),
      nameAr: input.nameAr?.trim() || undefined,
      category: input.category,
      chargeType: input.chargeType,
      liabilityKind,
      includesProtection: Boolean(input.includesProtection),
      defaultFee: input.defaultFee,
      ...(vehicleTypes.length ? { vehicleTypes } : {}),
      showOnContract: input.showOnContract ?? true,
      sortOrder: input.sortOrder ?? 100,
      isSystem: Boolean(input.isSystem),
      status: input.status ?? ENTITY_STATUSES.ACTIVE,
    })
    return toRecord(doc.toObject())
  } catch (error) {
    rethrowDatabaseError(error, 'An add-on with this code already exists.')
  }
}

export async function updateAddon(
  id: string,
  organizationId: string,
  patch: {
    name?: string
    nameAr?: string | null
    category?: AddonCategory
    chargeType?: AddonChargeType
    liabilityKind?: AddonLiabilityKind
    includesProtection?: boolean
    defaultFee?: number | null
    vehicleTypes?: string[] | null
    showOnContract?: boolean
    sortOrder?: number
    status?: EntityStatus
  },
): Promise<AddonRecord | null> {
  const objectId = toObjectId(id)
  const orgId = toObjectId(organizationId)
  if (!objectId || !orgId) return null
  try {
    const vehicleTypes =
      patch.vehicleTypes === undefined
        ? undefined
        : patch.vehicleTypes === null
          ? []
          : normalizeVehicleTypes(patch.vehicleTypes)
    const unsetVehicleTypes = vehicleTypes !== undefined && vehicleTypes.length === 0
    const doc = await ContractAddon.findOneAndUpdate(
      { _id: objectId, organizationId: orgId },
      {
        $set: omitUndefined({
          name: patch.name?.trim(),
          nameAr: patch.nameAr === null ? undefined : patch.nameAr?.trim(),
          category: patch.category,
          chargeType: patch.chargeType,
          liabilityKind: patch.liabilityKind,
          includesProtection: patch.includesProtection,
          defaultFee: patch.defaultFee === null ? undefined : patch.defaultFee,
          vehicleTypes: unsetVehicleTypes ? undefined : vehicleTypes,
          showOnContract: patch.showOnContract,
          sortOrder: patch.sortOrder,
          status: patch.status,
        }),
        ...(patch.nameAr === null || patch.defaultFee === null || unsetVehicleTypes
          ? {
              $unset: {
                ...(patch.nameAr === null ? { nameAr: 1 } : {}),
                ...(patch.defaultFee === null ? { defaultFee: 1 } : {}),
                ...(unsetVehicleTypes ? { vehicleTypes: 1 } : {}),
              },
            }
          : {}),
      },
      { new: true },
    ).lean()
    return doc ? toRecord(doc) : null
  } catch (error) {
    rethrowDatabaseError(error, 'An add-on with this code already exists.')
  }
}

export async function insertAddonSeeds(
  organizationId: string,
  seeds: readonly {
    code: string
    name: string
    nameAr: string
    category: AddonCategory
    chargeType: AddonChargeType
    liabilityKind: AddonLiabilityKind
    includesProtection: boolean
    showOnContract: boolean
    sortOrder: number
    isSystem: boolean
  }[],
): Promise<void> {
  const orgId = toObjectId(organizationId)
  if (!orgId || seeds.length === 0) return
  try {
    await ContractAddon.insertMany(
      seeds.map((seed) => ({
        organizationId: orgId,
        code: seed.code,
        name: seed.name,
        nameAr: seed.nameAr,
        category: seed.category,
        chargeType: seed.chargeType,
        liabilityKind: seed.liabilityKind,
        includesProtection: seed.includesProtection,
        showOnContract: seed.showOnContract,
        sortOrder: seed.sortOrder,
        isSystem: seed.isSystem,
        status: ENTITY_STATUSES.ACTIVE,
      })),
      { ordered: false },
    )
  } catch (error) {
    // Duplicate key from a race is fine — catalog already exists.
    const code = (error as { code?: number }).code
    if (code !== 11000) rethrowDatabaseError(error, 'An add-on with this code already exists.')
  }
}
