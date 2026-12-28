import {
  ADDON_CATEGORIES,
  ADDON_CHARGE_TYPES,
  ADDON_LIABILITY_KINDS,
  DEFAULT_ADDON_SEEDS,
  type AddonCategory,
  type AddonChargeType,
  type AddonLiabilityKind,
} from '../../constants/addons.js'
import { ENTITY_STATUSES } from '../../constants/roles.js'
import {
  countAddonsInOrganization,
  createAddon,
  findAddonById,
  insertAddonSeeds,
  listAddonCodes,
  listAddons,
  updateAddon,
  type AddonRecord,
} from '../../repositories/addons/addon.repository.js'
import { findOrganizationById } from '../../repositories/organizations/organization.repository.js'
import type { AccessContext } from '../../types/access.js'
import {
  invalidField,
  notFound,
  toEntityStatus,
  toPublicEntityStatus,
} from '../../utils/httpErrors.js'
import { resolvePagination, toPaginated } from '../../utils/pagination.js'
import { toPublicEnum } from '../../constants/vehicles.js'
import type {
  CreateAddonBody,
  ListAddonsQuery,
  UpdateAddonBody,
} from '../../validations/addon.validation.js'
import {
  assertOrganizationWideAccess,
  hasOrganizationAccess,
  resolveOrganizationScope,
} from '../authorization/authorization.service.js'

export type AddonResource = {
  id: string
  organizationId: string
  code: string
  name: string
  nameAr?: string
  category: 'extra' | 'protection'
  chargeType: 'none' | 'fixed' | 'per_unit' | 'address_fee'
  liabilityKind: 'none' | 'waiver' | 'security_deposit'
  includesProtection: boolean
  defaultFee?: number
  dailyFee?: number
  weeklyFee?: number
  monthlyFee?: number
  vehicleTypes: string[]
  showOnContract: boolean
  sortOrder: number
  isSystem: boolean
  status: 'active' | 'inactive'
  createdAt: string
  updatedAt: string
}

function toResource(addon: AddonRecord): AddonResource {
  const dailyFee = addon.dailyFee ?? addon.defaultFee
  return {
    id: addon.id,
    organizationId: addon.organizationId,
    code: addon.code,
    name: addon.name,
    nameAr: addon.nameAr,
    category: toPublicEnum(addon.category) as AddonResource['category'],
    chargeType: toPublicEnum(addon.chargeType) as AddonResource['chargeType'],
    liabilityKind: toPublicEnum(addon.liabilityKind) as AddonResource['liabilityKind'],
    includesProtection: addon.includesProtection,
    defaultFee: dailyFee,
    dailyFee,
    weeklyFee: addon.weeklyFee,
    monthlyFee: addon.monthlyFee,
    vehicleTypes: addon.vehicleTypes,
    showOnContract: addon.showOnContract,
    sortOrder: addon.sortOrder,
    isSystem: addon.isSystem,
    status: toPublicEntityStatus(addon.status),
    createdAt: addon.createdAt.toISOString(),
    updatedAt: addon.updatedAt.toISOString(),
  }
}

async function ensureDefaultCatalog(organizationId: string): Promise<void> {
  const total = await countAddonsInOrganization(organizationId)
  if (total > 0) return
  await insertAddonSeeds(organizationId, DEFAULT_ADDON_SEEDS)
}

async function loadAccessible(ctx: AccessContext, id: string): Promise<AddonRecord> {
  const addon = await findAddonById(id)
  if (!addon || !hasOrganizationAccess(ctx, addon.organizationId)) {
    throw notFound('Add-on was not found.')
  }
  return addon
}

function normalizeCategory(value: string | undefined): AddonCategory | undefined {
  if (!value) return undefined
  const upper = value.toUpperCase()
  if (upper === ADDON_CATEGORIES.EXTRA || upper === ADDON_CATEGORIES.PROTECTION) return upper
  return undefined
}

function normalizeChargeType(value: string | undefined): AddonChargeType | undefined {
  if (!value) return undefined
  const upper = value.toUpperCase()
  if (
    upper === ADDON_CHARGE_TYPES.NONE ||
    upper === ADDON_CHARGE_TYPES.FIXED ||
    upper === ADDON_CHARGE_TYPES.PER_UNIT ||
    upper === ADDON_CHARGE_TYPES.ADDRESS_FEE
  ) {
    return upper
  }
  return undefined
}

function addonCodeBase(name: string, nameAr?: string): string {
  const slug = (value: string) =>
    value
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 32)

  const fromName = slug(name)
  if (fromName.length >= 2) return fromName
  const fromArabic = nameAr ? slug(nameAr) : ''
  if (fromArabic.length >= 2) return fromArabic
  return 'ADDON'
}

async function nextAddonCode(organizationId: string, name: string, nameAr?: string): Promise<string> {
  const base = addonCodeBase(name, nameAr)
  const taken = new Set((await listAddonCodes(organizationId)).map((code) => code.toUpperCase()))
  if (!taken.has(base)) return base
  for (let index = 2; index < 1000; index += 1) {
    const suffix = `_${index}`
    const candidate = `${base.slice(0, Math.max(1, 32 - suffix.length))}${suffix}`
    if (!taken.has(candidate)) return candidate
  }
  throw invalidField('name', 'Could not generate a unique add-on code.')
}

function normalizeLiabilityKind(value: string | undefined): AddonLiabilityKind | undefined {
  if (!value) return undefined
  const upper = value.toUpperCase()
  if (
    upper === ADDON_LIABILITY_KINDS.NONE ||
    upper === ADDON_LIABILITY_KINDS.WAIVER ||
    upper === ADDON_LIABILITY_KINDS.SECURITY_DEPOSIT
  ) {
    return upper
  }
  return undefined
}

export async function listAddonDirectory(ctx: AccessContext, query: ListAddonsQuery) {
  const organizationId = resolveOrganizationScope(ctx, query.organizationId)
  await ensureDefaultCatalog(organizationId)
  const pagination = resolvePagination(query)
  const result = await listAddons({
    organizationId,
    skip: pagination.skip,
    take: pagination.take,
    search: query.search?.trim() ? query.search.trim() : undefined,
    status: query.status ? toEntityStatus(query.status) : undefined,
    category: normalizeCategory(query.category),
    showOnContract: query.showOnContract,
  })
  return toPaginated(result.items.map(toResource), pagination.page, pagination.limit, result.total)
}

export async function getAddon(ctx: AccessContext, id: string): Promise<AddonResource> {
  return toResource(await loadAccessible(ctx, id))
}

export async function addAddon(
  ctx: AccessContext,
  input: CreateAddonBody,
): Promise<AddonResource> {
  const organizationId = resolveOrganizationScope(ctx, input.organizationId)
  assertOrganizationWideAccess(ctx, organizationId)

  const organization = await findOrganizationById(organizationId)
  if (!organization) throw invalidField('organizationId', 'Organization was not found')
  if (organization.status !== ENTITY_STATUSES.ACTIVE) {
    throw invalidField('organizationId', 'Organization is not active')
  }

  await ensureDefaultCatalog(organizationId)

  const category = normalizeCategory(input.category)
  if (!category) throw invalidField('category', 'Choose a valid category.')

  const chargeType =
    normalizeChargeType(input.chargeType) ||
    (category === ADDON_CATEGORIES.PROTECTION
      ? ADDON_CHARGE_TYPES.FIXED
      : ADDON_CHARGE_TYPES.FIXED)

  if (
    category === ADDON_CATEGORIES.PROTECTION &&
    chargeType !== ADDON_CHARGE_TYPES.NONE &&
    chargeType !== ADDON_CHARGE_TYPES.FIXED
  ) {
    throw invalidField('chargeType', 'Protection plans use none or a fixed waiver fee.')
  }

  const liabilityKind =
    normalizeLiabilityKind(input.liabilityKind) ||
    (category === ADDON_CATEGORIES.PROTECTION
      ? ADDON_LIABILITY_KINDS.WAIVER
      : ADDON_LIABILITY_KINDS.NONE)

  // D035 — waiver fees must never be classified as security deposits.
  if (
    liabilityKind === ADDON_LIABILITY_KINDS.SECURITY_DEPOSIT &&
    category === ADDON_CATEGORIES.PROTECTION
  ) {
    throw invalidField('liabilityKind', 'Protection waiver fees are not refundable deposits.')
  }

  const payload = {
    organizationId,
    name: input.name,
    nameAr: input.nameAr,
    category,
    chargeType,
    liabilityKind,
    includesProtection:
      category === ADDON_CATEGORIES.EXTRA ? Boolean(input.includesProtection) : false,
    dailyFee: input.dailyFee ?? input.defaultFee,
    weeklyFee: input.weeklyFee,
    monthlyFee: input.monthlyFee,
    defaultFee: input.dailyFee ?? input.defaultFee,
    vehicleTypes: input.vehicleTypes,
    showOnContract: input.showOnContract ?? true,
    sortOrder: input.sortOrder ?? 200,
    isSystem: false,
    status: input.status ? toEntityStatus(input.status) : ENTITY_STATUSES.ACTIVE,
  }

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const code = await nextAddonCode(organizationId, input.name, input.nameAr)
    try {
      return toResource(await createAddon({ ...payload, code }))
    } catch (error) {
      const duplicate =
        (error as { code?: string }).code === 'CONFLICT' || (error as { code?: number }).code === 11000
      if (!duplicate || attempt === 4) {
        if (duplicate) throw invalidField('name', 'Could not generate a unique add-on code.')
        throw error
      }
    }
  }

  throw invalidField('name', 'Could not generate a unique add-on code.')
}

export async function changeAddon(
  ctx: AccessContext,
  id: string,
  input: UpdateAddonBody,
): Promise<AddonResource> {
  const existing = await loadAccessible(ctx, id)
  assertOrganizationWideAccess(ctx, existing.organizationId)

  const category = normalizeCategory(input.category) ?? existing.category
  const chargeType = normalizeChargeType(input.chargeType) ?? existing.chargeType
  const liabilityKind = normalizeLiabilityKind(input.liabilityKind) ?? existing.liabilityKind

  if (
    category === ADDON_CATEGORIES.PROTECTION &&
    chargeType !== ADDON_CHARGE_TYPES.NONE &&
    chargeType !== ADDON_CHARGE_TYPES.FIXED
  ) {
    throw invalidField('chargeType', 'Protection plans use none or a fixed waiver fee.')
  }
  if (
    liabilityKind === ADDON_LIABILITY_KINDS.SECURITY_DEPOSIT &&
    category === ADDON_CATEGORIES.PROTECTION
  ) {
    throw invalidField('liabilityKind', 'Protection waiver fees are not refundable deposits.')
  }

  if (existing.isSystem && input.category && category !== existing.category) {
    throw invalidField('category', 'System add-ons keep their category.')
  }

  const updated = await updateAddon(id, existing.organizationId, {
    name: input.name,
    nameAr: input.nameAr,
    category: existing.isSystem ? undefined : input.category ? category : undefined,
    chargeType: input.chargeType ? chargeType : undefined,
    liabilityKind: input.liabilityKind ? liabilityKind : undefined,
    includesProtection:
      category === ADDON_CATEGORIES.EXTRA ? input.includesProtection : false,
    dailyFee: input.dailyFee !== undefined ? input.dailyFee : input.defaultFee,
    weeklyFee: input.weeklyFee,
    monthlyFee: input.monthlyFee,
    defaultFee:
      input.dailyFee !== undefined
        ? input.dailyFee
        : input.defaultFee !== undefined
          ? input.defaultFee
          : undefined,
    vehicleTypes: input.vehicleTypes,
    showOnContract: input.showOnContract,
    sortOrder: input.sortOrder,
    status: input.status ? toEntityStatus(input.status) : undefined,
  })
  if (!updated) throw notFound('Add-on was not found.')
  return toResource(updated)
}
