import {
  ACCOUNT_ROLES,
  DEFAULT_CURRENCY,
  DEPRECIATION_METHODS,
  FIXED_ASSET_CATEGORIES,
  FIXED_ASSET_CATEGORY_ASSET_ROLES,
  FIXED_ASSET_DISPOSAL_KINDS,
  FIXED_ASSET_HISTORY_ACTIONS,
  FIXED_ASSET_STATUSES,
  JOURNAL_TYPES,
  SOURCE_MODULES,
  type AccountRole,
  type DepreciationMethod,
  type FixedAssetCategory,
  type FixedAssetDisposalKind,
  type FixedAssetHistoryAction,
} from '../../constants/accounting.js'
import { PERMISSIONS } from '../../constants/permissions.js'
import { toPublicEnum } from '../../constants/vehicles.js'
import { findJournalBySourceKey, findMappedAccountId } from '../../repositories/accounting/accounting.repository.js'
import { findVendorById } from '../../repositories/procurement/procurement.repository.js'
import { findVehicleById } from '../../repositories/vehicles/vehicle.repository.js'
import { assertVehicleCanBeDepreciated } from '../vehicles/ownership-links.js'
import {
  findDepreciationRun,
  findFixedAssetById,
  findFixedAssetByVehicleId,
  insertDepreciationRun,
  insertFixedAsset,
  listDepreciationRuns,
  listFixedAssets,
  updateFixedAsset,
  type FixedAssetHistoryEntry,
  type FixedAssetRecord,
} from '../../repositories/accounting/depreciation.repository.js'
import type { AccessContext, RequestMeta } from '../../types/access.js'
import {
  addMoney,
  compareMoney,
  normalizeMoney,
  percentOfMoney,
  prorateMoney,
  prorateMoneyByCount,
  subtractMoney,
} from '../../utils/money.js'
import { conflict, invalidField, notFound } from '../../utils/httpErrors.js'
import { resolvePagination, toPaginated } from '../../utils/pagination.js'
import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES, recordAuditEvent } from '../audit/audit.service.js'
import { assertPermission, hasBranchAccess } from '../authorization/authorization.service.js'
import { resolveAccountingOrganization } from './accounting-access.js'
import { ensureOperationalAccountingReady } from './operational-readiness.service.js'
import { createJournalDraft, postJournal } from './posting.service.js'

function periodKeyFromDate(date: Date) {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`
}

function monthBounds(date: Date) {
  const periodStart = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1))
  const periodEnd = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0, 23, 59, 59))
  return { periodStart, periodEnd, periodKey: periodKeyFromDate(date) }
}

function addUtcMonths(date: Date, months: number) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, 1))
}

function periodIndexFromDates(availableForUseDate: Date, asOf: Date) {
  return (
    (asOf.getUTCFullYear() - availableForUseDate.getUTCFullYear()) * 12 +
    (asOf.getUTCMonth() - availableForUseDate.getUTCMonth())
  )
}

function bookValue(cost: string, accumulated: string) {
  return subtractMoney(cost, accumulated, true)
}

function depreciableBase(cost: string, residual: string) {
  return compareMoney(cost, residual) > 0 ? subtractMoney(cost, residual, true) : '0.00'
}

/** Annual = (cost − residual) / useful life years; monthly = annual / 12 when life is whole years. */
export function straightLineMonthlyAmount(cost: string, residualValue: string, usefulLifeMonths: number) {
  const depreciable = depreciableBase(normalizeMoney(cost), normalizeMoney(residualValue))
  if (depreciable === '0.00' || usefulLifeMonths < 1) return '0.00'
  if (usefulLifeMonths % 12 === 0) {
    const annual = prorateMoneyByCount(depreciable, 1, usefulLifeMonths / 12)
    return prorateMoneyByCount(annual, 1, 12)
  }
  return prorateMoneyByCount(depreciable, 1, usefulLifeMonths)
}

function straightLinePeriodAmount(
  cost: string,
  residualValue: string,
  usefulLifeMonths: number,
  periodIndex: number,
) {
  const depreciable = depreciableBase(normalizeMoney(cost), normalizeMoney(residualValue))
  if (depreciable === '0.00' || periodIndex < 0) return '0.00'
  const monthly = straightLineMonthlyAmount(cost, residualValue, usefulLifeMonths)
  let allocated = '0.00'
  const lastIndex = Math.max(usefulLifeMonths - 1, 0)
  const through = Math.min(periodIndex, lastIndex)
  for (let index = 0; index <= through; index += 1) {
    const remaining = subtractMoney(depreciable, allocated, true)
    if (compareMoney(remaining, '0.00') <= 0) return '0.00'
    const takeLast = index >= lastIndex || compareMoney(monthly, remaining) > 0
    const amount = takeLast ? remaining : monthly
    if (index === periodIndex || (periodIndex > lastIndex && index === lastIndex)) return amount
    allocated = addMoney(allocated, amount)
  }
  return periodIndex > lastIndex ? subtractMoney(depreciable, allocated, true) : '0.00'
}

/**
 * Monthly depreciation amount. Straight-line follows Annual = (cost − residual) / life, Monthly = Annual / 12.
 * Declining balance applies the annual rate / 12 to current book value, still floored by residual.
 */
export function computePeriodDepreciation(input: {
  cost: string
  residualValue: string
  accumulatedDepreciation: string
  accumulatedImpairment?: string
  usefulLifeMonths: number
  method: DepreciationMethod
  decliningRatePercent?: string
  periodIndex?: number
}) {
  const residual = normalizeMoney(input.residualValue)
  const accumulated = normalizeMoney(input.accumulatedDepreciation)
  const cost = normalizeMoney(input.cost)
  const currentBook = bookValue(cost, accumulated)
  const maxAllowed =
    compareMoney(currentBook, residual) > 0 ? subtractMoney(currentBook, residual, true) : '0.00'
  if (maxAllowed === '0.00') {
    return { amount: '0.00', bookValueBefore: currentBook, bookValueAfter: currentBook, maxAllowed }
  }

  let raw = '0.00'
  if (input.method === DEPRECIATION_METHODS.DECLINING_BALANCE) {
    const annualRate = input.decliningRatePercent ?? '20.00'
    const monthlyRate = prorateMoney(annualRate, '1.00', '12.00')
    raw = percentOfMoney(currentBook, monthlyRate)
  } else {
    raw = straightLinePeriodAmount(cost, residual, input.usefulLifeMonths, input.periodIndex ?? 0)
  }

  const amount = compareMoney(raw, maxAllowed) > 0 ? maxAllowed : raw
  const after = subtractMoney(currentBook, amount, true)
  return { amount, bookValueBefore: currentBook, bookValueAfter: after, maxAllowed }
}

function assetCost(asset: FixedAssetRecord) {
  return normalizeMoney(asset.capitalizedCost || asset.cost)
}

function assetCategory(asset: FixedAssetRecord): FixedAssetCategory {
  return asset.category ?? (asset.vehicleId ? FIXED_ASSET_CATEGORIES.VEHICLE : FIXED_ASSET_CATEGORIES.EQUIPMENT)
}

function categoryAssetRole(asset: FixedAssetRecord): AccountRole {
  return FIXED_ASSET_CATEGORY_ASSET_ROLES[assetCategory(asset)]
}

function historyEntry(
  action: FixedAssetHistoryAction,
  actorUserId: string,
  detail?: Record<string, unknown>,
): FixedAssetHistoryEntry {
  return { at: new Date(), action, actorUserId, detail }
}

function toAssetResource(asset: FixedAssetRecord) {
  const cost = assetCost(asset)
  const bv = bookValue(cost, asset.accumulatedDepreciation)
  return {
    id: asset.id,
    organizationId: asset.organizationId,
    legalEntityId: asset.legalEntityId,
    branchId: asset.branchId,
    vehicleId: asset.vehicleId,
    assetNumber: asset.assetNumber,
    name: asset.name,
    category: toPublicEnum(assetCategory(asset)),
    purchaseDate: asset.purchaseDate.toISOString(),
    supplierId: asset.supplierId,
    supplierName: asset.supplierName,
    purchaseInvoice: asset.purchaseInvoice,
    acquisitionCost: asset.acquisitionCost,
    recoverableVat: asset.recoverableVat,
    capitalizedCost: cost,
    location: asset.location,
    method: toPublicEnum(asset.method),
    taxDepreciationMethod: asset.taxDepreciationMethod,
    cost,
    residualValue: asset.residualValue,
    usefulLifeMonths: asset.usefulLifeMonths,
    decliningRatePercent: asset.decliningRatePercent,
    availableForUseDate: asset.availableForUseDate.toISOString(),
    accumulatedDepreciation: asset.accumulatedDepreciation,
    accumulatedImpairment: asset.accumulatedImpairment,
    bookValue: bv,
    netBookValue: bv,
    currency: asset.currency,
    status: toPublicEnum(asset.status),
    history: asset.history.map((row) => ({
      at: row.at.toISOString(),
      action: toPublicEnum(row.action),
      actorUserId: row.actorUserId,
      detail: row.detail,
    })),
    createdAt: asset.createdAt.toISOString(),
    updatedAt: asset.updatedAt.toISOString(),
  }
}

function toRunResource(run: Awaited<ReturnType<typeof listDepreciationRuns>>[number], cost: string) {
  const opening = run.openingBookValue ?? addMoney(run.bookValueAfter, run.amount)
  const accumulated =
    run.accumulatedDepreciation ?? subtractMoney(cost, run.bookValueAfter, true)
  return {
    id: run.id,
    periodKey: run.periodKey,
    periodStart: run.periodStart.toISOString(),
    periodEnd: run.periodEnd.toISOString(),
    openingNetBookValue: opening,
    amount: run.amount,
    accumulatedDepreciation: accumulated,
    bookValueAfter: run.bookValueAfter,
    closingNetBookValue: run.bookValueAfter,
    journalId: run.journalId,
    status: toPublicEnum(run.status),
    createdAt: run.createdAt.toISOString(),
  }
}

export async function listDepreciationAssets(ctx: AccessContext, query: Record<string, unknown>) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_VIEW)
  const organizationId = resolveAccountingOrganization(ctx, query.organizationId as string | undefined)
  const pagination = resolvePagination(query)
  const page = await listFixedAssets({
    organizationId,
    legalEntityId: query.legalEntityId as string | undefined,
    skip: pagination.skip,
    take: pagination.take,
  })
  return toPaginated(
    page.items.map((row) => toAssetResource(row)),
    pagination.page,
    pagination.limit,
    page.total,
  )
}

export async function getDepreciationAsset(ctx: AccessContext, id: string) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_VIEW)
  const asset = await findFixedAssetById(id)
  if (!asset) throw notFound('Fixed asset was not found.')
  const runs = await listDepreciationRuns(asset.id)
  const cost = assetCost(asset)
  return {
    ...toAssetResource(asset),
    runs: runs.map((run) => toRunResource(run, cost)),
    schedule: buildDepreciationSchedule(asset, runs),
  }
}

function buildDepreciationSchedule(
  asset: FixedAssetRecord,
  runs: Awaited<ReturnType<typeof listDepreciationRuns>>,
) {
  const cost = assetCost(asset)
  const byPeriod = new Map(runs.map((run) => [run.periodKey, run]))
  const rows = []
  let accumulated = '0.00'
  const start = asset.availableForUseDate
  for (let index = 0; index < asset.usefulLifeMonths; index += 1) {
    const periodDate = addUtcMonths(start, index)
    const bounds = monthBounds(periodDate)
    const posted = byPeriod.get(bounds.periodKey)
    const opening = bookValue(cost, accumulated)
    if (posted) {
      accumulated = posted.accumulatedDepreciation ?? addMoney(accumulated, posted.amount)
      rows.push({
        periodKey: bounds.periodKey,
        openingNetBookValue: posted.openingBookValue ?? opening,
        depreciationAmount: posted.amount,
        accumulatedDepreciation: accumulated,
        closingNetBookValue: posted.bookValueAfter,
        posted: true,
        journalId: posted.journalId,
      })
      continue
    }
    const calc = computePeriodDepreciation({
      cost,
      residualValue: asset.residualValue,
      accumulatedDepreciation: accumulated,
      usefulLifeMonths: asset.usefulLifeMonths,
      method: asset.method,
      decliningRatePercent: asset.decliningRatePercent,
      periodIndex: index,
    })
    accumulated = addMoney(accumulated, calc.amount)
    rows.push({
      periodKey: bounds.periodKey,
      openingNetBookValue: calc.bookValueBefore,
      depreciationAmount: calc.amount,
      accumulatedDepreciation: accumulated,
      closingNetBookValue: calc.bookValueAfter,
      posted: false,
    })
    if (calc.amount === '0.00') break
  }
  return rows
}

export async function getDepreciationSchedule(ctx: AccessContext, id: string) {
  const asset = await getDepreciationAsset(ctx, id)
  return { assetId: asset.id, assetNumber: asset.assetNumber, schedule: asset.schedule }
}

async function resolveSupplier(organizationId: string, supplierId?: string, supplierName?: string) {
  if (!supplierId) return { supplierId: undefined, supplierName: supplierName?.trim() }
  const vendor = await findVendorById(supplierId)
  if (!vendor || vendor.organizationId !== organizationId) throw notFound('Supplier was not found.')
  return { supplierId: vendor.id, supplierName: supplierName?.trim() || vendor.name }
}

function resolveCosts(body: {
  cost?: string
  acquisitionCost?: string
  recoverableVat?: string
  capitalizedCost?: string
}) {
  const recoverableVat = normalizeMoney(body.recoverableVat ?? '0.00')
  const acquisitionCost = normalizeMoney(body.acquisitionCost ?? body.cost ?? body.capitalizedCost ?? '0.00')
  if (compareMoney(recoverableVat, acquisitionCost) > 0) {
    throw invalidField('recoverableVat', 'Recoverable VAT cannot exceed acquisition cost.')
  }
  const capitalizedCost = normalizeMoney(
    body.capitalizedCost ?? body.cost ?? subtractMoney(acquisitionCost, recoverableVat, true),
  )
  if (compareMoney(capitalizedCost, '0.00') <= 0) {
    throw invalidField('capitalizedCost', 'Capitalized cost must be greater than zero.')
  }
  return { acquisitionCost, recoverableVat, capitalizedCost }
}

export async function createFixedAsset(
  ctx: AccessContext,
  body: {
    organizationId?: string
    legalEntityId: string
    branchId: string
    assetNumber: string
    name: string
    category?: FixedAssetCategory
    purchaseDate?: Date
    supplierId?: string
    supplierName?: string
    purchaseInvoice?: string
    acquisitionCost?: string
    recoverableVat?: string
    capitalizedCost?: string
    cost?: string
    residualValue: string
    usefulLifeMonths: number
    method?: DepreciationMethod
    taxDepreciationMethod?: string
    decliningRatePercent?: string
    availableForUseDate: Date
    vehicleId?: string
    location?: string
    currency?: string
    activate?: boolean
    fundingSource?: 'payable' | 'cash' | 'bank' | 'finance'
  },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_MANAGE_ASSETS)
  const organizationId = resolveAccountingOrganization(ctx, body.organizationId)
  if (!hasBranchAccess(ctx, body.branchId, organizationId)) throw notFound('Branch was not found.')
  if (body.usefulLifeMonths < 1) throw invalidField('usefulLifeMonths', 'Useful life must be at least 1 month.')
  const costs = resolveCosts(body)
  const residual = normalizeMoney(body.residualValue)
  if (compareMoney(residual, costs.capitalizedCost) > 0) {
    throw invalidField('residualValue', 'Residual cannot exceed capitalized cost.')
  }
  if (body.vehicleId) {
    const vehicle = await findVehicleById(body.vehicleId)
    if (!vehicle || vehicle.organizationId !== organizationId) throw notFound('Vehicle was not found.')
    await assertVehicleCanBeDepreciated(vehicle)
    const linked = await findFixedAssetByVehicleId(organizationId, body.vehicleId)
    if (linked) throw conflict('This vehicle is already linked to a fixed asset.')
  }
  const supplier = await resolveSupplier(organizationId, body.supplierId, body.supplierName)
  const category =
    body.category ?? (body.vehicleId ? FIXED_ASSET_CATEGORIES.VEHICLE : FIXED_ASSET_CATEGORIES.EQUIPMENT)

  const asset = await insertFixedAsset({
    organizationId,
    legalEntityId: body.legalEntityId,
    branchId: body.branchId,
    vehicleId: body.vehicleId,
    assetNumber: body.assetNumber.trim().toUpperCase(),
    name: body.name.trim(),
    category,
    purchaseDate: body.purchaseDate ?? body.availableForUseDate,
    supplierId: supplier.supplierId,
    supplierName: supplier.supplierName,
    purchaseInvoice: body.purchaseInvoice?.trim(),
    acquisitionCost: costs.acquisitionCost,
    recoverableVat: costs.recoverableVat,
    capitalizedCost: costs.capitalizedCost,
    location: body.location?.trim(),
    method: body.method ?? DEPRECIATION_METHODS.STRAIGHT_LINE,
    taxDepreciationMethod: body.taxDepreciationMethod?.trim(),
    cost: costs.capitalizedCost,
    residualValue: residual,
    usefulLifeMonths: body.usefulLifeMonths,
    decliningRatePercent: body.decliningRatePercent
      ? normalizeMoney(body.decliningRatePercent)
      : undefined,
    availableForUseDate: body.availableForUseDate,
    currency: (body.currency ?? DEFAULT_CURRENCY).toUpperCase(),
    status: FIXED_ASSET_STATUSES.DRAFT,
    history: [
      historyEntry(FIXED_ASSET_HISTORY_ACTIONS.ACQUIRED, ctx.userId, {
        acquisitionCost: costs.acquisitionCost,
        recoverableVat: costs.recoverableVat,
        capitalizedCost: costs.capitalizedCost,
      }),
    ],
    createdBy: ctx.userId,
  })

  await recordAuditEvent({
    action: AUDIT_ACTIONS.FIXED_ASSET_CREATE,
    entityType: AUDIT_ENTITY_TYPES.FIXED_ASSET,
    entityId: asset.id,
    actorUserId: ctx.userId,
    organizationId,
    metadata: { cost: costs.capitalizedCost, residual, usefulLifeMonths: body.usefulLifeMonths },
    meta,
  })
  if (body.activate) {
    return capitalizeFixedAssetRecord(ctx, asset.id, { fundingSource: body.fundingSource }, meta)
  }
  return toAssetResource(asset)
}

async function requireMappedRole(organizationId: string, legalEntityId: string, role: string) {
  const accountId = await findMappedAccountId(organizationId, legalEntityId, role as never)
  if (!accountId) throw conflict(`Account mapping for role ${role.toLowerCase()} is not configured.`)
  return accountId
}

async function postFixedAssetAcquisition(
  ctx: AccessContext,
  asset: FixedAssetRecord,
  fundingSource: 'payable' | 'cash' | 'bank' | 'finance',
  meta: RequestMeta,
) {
  const sourceKey = `vehicle.purchase:${asset.id}`
  const existing = await findJournalBySourceKey(asset.organizationId, sourceKey)
  if (existing) return existing
  await ensureOperationalAccountingReady({
    organizationId: asset.organizationId,
    legalEntityId: asset.legalEntityId,
    branchId: asset.branchId,
    accountingDate: asset.purchaseDate ?? asset.availableForUseDate,
    actorUserId: ctx.userId,
  })
  const assetAccount = await requireMappedRole(asset.organizationId, asset.legalEntityId, categoryAssetRole(asset))
  const creditRole =
    fundingSource === 'cash'
      ? ACCOUNT_ROLES.CASH
      : fundingSource === 'bank'
        ? ACCOUNT_ROLES.BANK
        : fundingSource === 'finance'
          ? ACCOUNT_ROLES.FINANCE_LIABILITY
          : ACCOUNT_ROLES.ACCOUNTS_PAYABLE
  const creditAccount = await requireMappedRole(asset.organizationId, asset.legalEntityId, creditRole)
  const capitalized = assetCost(asset)
  const vat = normalizeMoney(asset.recoverableVat ?? '0.00')
  const acquisition = normalizeMoney(asset.acquisitionCost || addMoney(capitalized, vat))
  const lines = [
    {
      accountId: assetAccount,
      debit: capitalized,
      credit: '0.00',
      vehicleId: asset.vehicleId,
      description: 'Fixed asset cost',
    },
  ]
  if (compareMoney(vat, '0.00') > 0) {
    const vatAccount = await requireMappedRole(asset.organizationId, asset.legalEntityId, ACCOUNT_ROLES.INPUT_VAT)
    lines.push({
      accountId: vatAccount,
      debit: vat,
      credit: '0.00',
      vehicleId: asset.vehicleId,
      description: 'Recoverable VAT',
    })
  }
  lines.push({
    accountId: creditAccount,
    debit: '0.00',
    credit: compareMoney(vat, '0.00') > 0 ? acquisition : capitalized,
    vehicleId: asset.vehicleId,
    description: 'Acquisition funding',
  })
  const draft = await createJournalDraft(
    ctx,
    {
      organizationId: asset.organizationId,
      legalEntityId: asset.legalEntityId,
      branchId: asset.branchId,
      journalType: JOURNAL_TYPES.PURCHASE,
      accountingDate: asset.purchaseDate ?? asset.availableForUseDate,
      description: `Asset acquisition ${asset.assetNumber}`,
      reference: asset.assetNumber,
      currency: asset.currency,
      sourceModule: SOURCE_MODULES.ACCOUNTING,
      sourceType: 'VEHICLE_PURCHASE',
      sourceId: asset.id,
      sourceIdempotencyKey: sourceKey,
      lines,
    },
    meta,
    { trustOperationalCaller: true },
  )
  if (String(draft.status).toUpperCase() === 'POSTED') return draft
  return postJournal(ctx, draft.id, meta, { bypassSensitivityGate: true, trustOperationalCaller: true })
}

async function capitalizeFixedAssetRecord(
  ctx: AccessContext,
  id: string,
  body: { fundingSource?: 'payable' | 'cash' | 'bank' | 'finance'; availableForUseDate?: Date },
  meta: RequestMeta,
) {
  const asset = await findFixedAssetById(id)
  if (!asset) throw notFound('Fixed asset was not found.')
  if (asset.status === FIXED_ASSET_STATUSES.DISPOSED) throw conflict('Disposed assets cannot be capitalized.')
  if (asset.status !== FIXED_ASSET_STATUSES.DRAFT) {
    const existing = await findJournalBySourceKey(asset.organizationId, `vehicle.purchase:${asset.id}`)
    if (existing) return toAssetResource(asset)
    throw conflict('Fixed asset is already capitalized.')
  }
  await postFixedAssetAcquisition(ctx, asset, body.fundingSource ?? 'payable', meta)
  const updated = await updateFixedAsset(
    asset.id,
    {
      status: FIXED_ASSET_STATUSES.ACTIVE,
      updatedBy: ctx.userId,
    },
    historyEntry(FIXED_ASSET_HISTORY_ACTIONS.CAPITALIZED, ctx.userId, {
      fundingSource: body.fundingSource ?? 'payable',
    }),
  )
  if (!updated) throw notFound('Fixed asset was not found.')
  await recordAuditEvent({
    action: AUDIT_ACTIONS.FIXED_ASSET_CREATE,
    entityType: AUDIT_ENTITY_TYPES.FIXED_ASSET,
    entityId: asset.id,
    actorUserId: ctx.userId,
    organizationId: asset.organizationId,
    metadata: { capitalized: true },
    meta,
  })
  return toAssetResource(updated)
}

export async function capitalizeFixedAsset(
  ctx: AccessContext,
  id: string,
  body: { fundingSource?: 'payable' | 'cash' | 'bank' | 'finance'; availableForUseDate?: Date },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_MANAGE_ASSETS)
  await capitalizeFixedAssetRecord(ctx, id, body, meta)
  return getDepreciationAsset(ctx, id)
}

export async function disposeFixedAsset(
  ctx: AccessContext,
  id: string,
  body: { kind?: FixedAssetDisposalKind; proceeds?: string; disposalDate?: Date; useBank?: boolean },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_MANAGE_ASSETS)
  const asset = await findFixedAssetById(id)
  if (!asset) throw notFound('Fixed asset was not found.')
  if (asset.status === FIXED_ASSET_STATUSES.DISPOSED) {
    throw conflict('Fixed asset is already disposed.')
  }
  if (asset.status === FIXED_ASSET_STATUSES.DRAFT) {
    throw conflict('Capitalize the asset before disposal.')
  }
  const kind = body.kind ?? (compareMoney(normalizeMoney(body.proceeds ?? '0.00'), '0.00') > 0
    ? FIXED_ASSET_DISPOSAL_KINDS.SALE
    : FIXED_ASSET_DISPOSAL_KINDS.DISPOSAL)
  const proceeds = kind === FIXED_ASSET_DISPOSAL_KINDS.WRITE_OFF ? '0.00' : normalizeMoney(body.proceeds ?? '0.00')
  const disposalDate = body.disposalDate ?? new Date()
  await ensureOperationalAccountingReady({
    organizationId: asset.organizationId,
    legalEntityId: asset.legalEntityId,
    branchId: asset.branchId,
    accountingDate: disposalDate,
    actorUserId: ctx.userId,
  })
  const assetAccount = await requireMappedRole(asset.organizationId, asset.legalEntityId, categoryAssetRole(asset))
  const accumAccount = await requireMappedRole(
    asset.organizationId,
    asset.legalEntityId,
    ACCOUNT_ROLES.ACCUMULATED_DEPRECIATION,
  )
  const cashAccount = await requireMappedRole(
    asset.organizationId,
    asset.legalEntityId,
    body.useBank ? ACCOUNT_ROLES.BANK : ACCOUNT_ROLES.CASH,
  )
  const cost = assetCost(asset)
  const book = bookValue(cost, asset.accumulatedDepreciation)
  const lines = [
    {
      accountId: accumAccount,
      debit: asset.accumulatedDepreciation,
      credit: '0.00',
      vehicleId: asset.vehicleId,
      description: 'Clear accumulated depreciation',
    },
    {
      accountId: assetAccount,
      debit: '0.00',
      credit: cost,
      vehicleId: asset.vehicleId,
      description: 'Remove asset cost',
    },
  ]
  if (compareMoney(proceeds, '0.00') > 0) {
    lines.unshift({
      accountId: cashAccount,
      debit: proceeds,
      credit: '0.00',
      vehicleId: asset.vehicleId,
      description: 'Disposal proceeds',
    })
  }
  if (compareMoney(proceeds, book) > 0) {
    const gain = await requireMappedRole(asset.organizationId, asset.legalEntityId, ACCOUNT_ROLES.GAIN_ON_DISPOSAL)
    lines.push({
      accountId: gain,
      debit: '0.00',
      credit: subtractMoney(proceeds, book),
      vehicleId: asset.vehicleId,
      description: 'Gain on disposal',
    })
  } else if (compareMoney(book, proceeds) > 0) {
    const loss = await requireMappedRole(asset.organizationId, asset.legalEntityId, ACCOUNT_ROLES.LOSS_ON_DISPOSAL)
    lines.push({
      accountId: loss,
      debit: subtractMoney(book, proceeds),
      credit: '0.00',
      vehicleId: asset.vehicleId,
      description: 'Loss on disposal',
    })
  }
  const draft = await createJournalDraft(
    ctx,
    {
      organizationId: asset.organizationId,
      legalEntityId: asset.legalEntityId,
      branchId: asset.branchId,
      journalType: JOURNAL_TYPES.SYSTEM,
      accountingDate: disposalDate,
      description: `Asset ${kind.toLowerCase()} ${asset.assetNumber}`,
      reference: asset.assetNumber,
      currency: asset.currency,
      sourceModule: SOURCE_MODULES.ACCOUNTING,
      sourceType: 'VEHICLE_DISPOSAL',
      sourceId: asset.id,
      sourceIdempotencyKey: `vehicle.disposal:${asset.id}`,
      lines: lines.filter((line) => compareMoney(line.debit, '0.00') > 0 || compareMoney(line.credit, '0.00') > 0),
    },
    meta,
    { trustOperationalCaller: true },
  )
  if (String(draft.status).toUpperCase() !== 'POSTED') {
    await postJournal(ctx, draft.id, meta, { bypassSensitivityGate: true, trustOperationalCaller: true })
  }
  const action =
    kind === FIXED_ASSET_DISPOSAL_KINDS.SALE
      ? FIXED_ASSET_HISTORY_ACTIONS.SOLD
      : kind === FIXED_ASSET_DISPOSAL_KINDS.WRITE_OFF
        ? FIXED_ASSET_HISTORY_ACTIONS.WRITTEN_OFF
        : FIXED_ASSET_HISTORY_ACTIONS.DISPOSED
  await updateFixedAsset(
    asset.id,
    {
      status: FIXED_ASSET_STATUSES.DISPOSED,
      updatedBy: ctx.userId,
    },
    historyEntry(action, ctx.userId, { proceeds, bookValue: book, kind }),
  )
  await recordAuditEvent({
    action: AUDIT_ACTIONS.FIXED_ASSET_CREATE,
    entityType: AUDIT_ENTITY_TYPES.FIXED_ASSET,
    entityId: asset.id,
    actorUserId: ctx.userId,
    organizationId: asset.organizationId,
    metadata: { disposed: true, proceeds, kind },
    meta,
  })
  return getDepreciationAsset(ctx, asset.id)
}

export async function transferFixedAsset(
  ctx: AccessContext,
  id: string,
  body: { branchId: string; location?: string },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_MANAGE_ASSETS)
  const asset = await findFixedAssetById(id)
  if (!asset) throw notFound('Fixed asset was not found.')
  if (asset.status === FIXED_ASSET_STATUSES.DISPOSED) throw conflict('Disposed assets cannot be transferred.')
  if (!hasBranchAccess(ctx, body.branchId, asset.organizationId)) throw notFound('Branch was not found.')
  await updateFixedAsset(
    asset.id,
    {
      branchId: body.branchId,
      location: body.location?.trim() ?? asset.location,
      updatedBy: ctx.userId,
    },
    historyEntry(FIXED_ASSET_HISTORY_ACTIONS.TRANSFERRED, ctx.userId, {
      fromBranchId: asset.branchId,
      toBranchId: body.branchId,
      location: body.location,
    }),
  )
  await recordAuditEvent({
    action: AUDIT_ACTIONS.FIXED_ASSET_CREATE,
    entityType: AUDIT_ENTITY_TYPES.FIXED_ASSET,
    entityId: asset.id,
    actorUserId: ctx.userId,
    organizationId: asset.organizationId,
    metadata: { transferred: true, branchId: body.branchId },
    meta,
  })
  return getDepreciationAsset(ctx, asset.id)
}

export async function revalueFixedAsset(
  ctx: AccessContext,
  id: string,
  body: { newCost: string; approved: true; revaluationDate?: Date },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_MANAGE_ASSETS)
  if (!body.approved) throw conflict('Revaluation requires approval.')
  const asset = await findFixedAssetById(id)
  if (!asset) throw notFound('Fixed asset was not found.')
  if (asset.status === FIXED_ASSET_STATUSES.DRAFT || asset.status === FIXED_ASSET_STATUSES.DISPOSED) {
    throw conflict('Only capitalized assets can be revalued.')
  }
  const newCost = normalizeMoney(body.newCost)
  const currentCost = assetCost(asset)
  if (compareMoney(newCost, asset.residualValue) < 0) {
    throw invalidField('newCost', 'Revalued cost cannot be below residual value.')
  }
  const delta = subtractMoney(newCost, currentCost, true)
  if (compareMoney(delta, '0.00') === 0) return getDepreciationAsset(ctx, asset.id)
  const revaluationDate = body.revaluationDate ?? new Date()
  await ensureOperationalAccountingReady({
    organizationId: asset.organizationId,
    legalEntityId: asset.legalEntityId,
    branchId: asset.branchId,
    accountingDate: revaluationDate,
    actorUserId: ctx.userId,
  })
  const assetAccount = await requireMappedRole(asset.organizationId, asset.legalEntityId, categoryAssetRole(asset))
  const surplus = await requireMappedRole(asset.organizationId, asset.legalEntityId, ACCOUNT_ROLES.REVALUATION_SURPLUS)
  const increase = compareMoney(delta, '0.00') > 0
  const amount = increase ? delta : subtractMoney(currentCost, newCost)
  const sourceKey = `asset.revalue:${asset.id}:${periodKeyFromDate(revaluationDate)}:${newCost}`
  const existing = await findJournalBySourceKey(asset.organizationId, sourceKey)
  if (!existing) {
    const draft = await createJournalDraft(
      ctx,
      {
        organizationId: asset.organizationId,
        legalEntityId: asset.legalEntityId,
        branchId: asset.branchId,
        journalType: JOURNAL_TYPES.ADJUSTMENT,
        accountingDate: revaluationDate,
        description: `Asset revaluation ${asset.assetNumber}`,
        reference: asset.assetNumber,
        currency: asset.currency,
        sourceModule: SOURCE_MODULES.ACCOUNTING,
        sourceType: 'ASSET_REVALUATION',
        sourceId: asset.id,
        sourceIdempotencyKey: sourceKey,
        lines: increase
          ? [
              { accountId: assetAccount, debit: amount, credit: '0.00', vehicleId: asset.vehicleId, description: 'Revaluation increase' },
              { accountId: surplus, debit: '0.00', credit: amount, vehicleId: asset.vehicleId, description: 'Revaluation surplus' },
            ]
          : [
              { accountId: surplus, debit: amount, credit: '0.00', vehicleId: asset.vehicleId, description: 'Revaluation decrease' },
              { accountId: assetAccount, debit: '0.00', credit: amount, vehicleId: asset.vehicleId, description: 'Revaluation decrease' },
            ],
      },
      meta,
      { trustOperationalCaller: true },
    )
    if (String(draft.status).toUpperCase() !== 'POSTED') {
      await postJournal(ctx, draft.id, meta, { bypassSensitivityGate: true, trustOperationalCaller: true })
    }
  }
  await updateFixedAsset(
    asset.id,
    { cost: newCost, capitalizedCost: newCost, updatedBy: ctx.userId },
    historyEntry(FIXED_ASSET_HISTORY_ACTIONS.REVALUED, ctx.userId, { from: currentCost, to: newCost }),
  )
  return getDepreciationAsset(ctx, asset.id)
}

export async function impairFixedAsset(
  ctx: AccessContext,
  id: string,
  body: { amount: string; impairmentDate?: Date },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_MANAGE_ASSETS)
  const asset = await findFixedAssetById(id)
  if (!asset) throw notFound('Fixed asset was not found.')
  if (asset.status === FIXED_ASSET_STATUSES.DRAFT || asset.status === FIXED_ASSET_STATUSES.DISPOSED) {
    throw conflict('Only capitalized assets can be impaired.')
  }
  const amount = normalizeMoney(body.amount)
  const book = bookValue(assetCost(asset), asset.accumulatedDepreciation)
  if (compareMoney(amount, '0.00') <= 0) throw invalidField('amount', 'Impairment amount must be greater than zero.')
  if (compareMoney(amount, book) > 0) throw invalidField('amount', 'Impairment cannot exceed net book value.')
  const impairmentDate = body.impairmentDate ?? new Date()
  await ensureOperationalAccountingReady({
    organizationId: asset.organizationId,
    legalEntityId: asset.legalEntityId,
    branchId: asset.branchId,
    accountingDate: impairmentDate,
    actorUserId: ctx.userId,
  })
  const expense = await requireMappedRole(asset.organizationId, asset.legalEntityId, ACCOUNT_ROLES.IMPAIRMENT_EXPENSE)
  const assetAccount = await requireMappedRole(asset.organizationId, asset.legalEntityId, categoryAssetRole(asset))
  const sourceKey = `asset.impair:${asset.id}:${impairmentDate.toISOString()}:${amount}`
  const existing = await findJournalBySourceKey(asset.organizationId, sourceKey)
  if (!existing) {
    const draft = await createJournalDraft(
      ctx,
      {
        organizationId: asset.organizationId,
        legalEntityId: asset.legalEntityId,
        branchId: asset.branchId,
        journalType: JOURNAL_TYPES.ADJUSTMENT,
        accountingDate: impairmentDate,
        description: `Asset impairment ${asset.assetNumber}`,
        reference: asset.assetNumber,
        currency: asset.currency,
        sourceModule: SOURCE_MODULES.ACCOUNTING,
        sourceType: 'ASSET_IMPAIRMENT',
        sourceId: asset.id,
        sourceIdempotencyKey: sourceKey,
        lines: [
          { accountId: expense, debit: amount, credit: '0.00', vehicleId: asset.vehicleId, description: 'Impairment expense' },
          { accountId: assetAccount, debit: '0.00', credit: amount, vehicleId: asset.vehicleId, description: 'Impairment of asset' },
        ],
      },
      meta,
      { trustOperationalCaller: true },
    )
    if (String(draft.status).toUpperCase() !== 'POSTED') {
      await postJournal(ctx, draft.id, meta, { bypassSensitivityGate: true, trustOperationalCaller: true })
    }
  }
  const nextImpairment = addMoney(asset.accumulatedImpairment, amount)
  const nextCost = subtractMoney(assetCost(asset), amount)
  await updateFixedAsset(
    asset.id,
    {
      cost: nextCost,
      capitalizedCost: nextCost,
      accumulatedImpairment: nextImpairment,
      updatedBy: ctx.userId,
    },
    historyEntry(FIXED_ASSET_HISTORY_ACTIONS.IMPAIRED, ctx.userId, { amount, bookValueBefore: book }),
  )
  return getDepreciationAsset(ctx, asset.id)
}

export async function updateFixedAssetProspective(
  ctx: AccessContext,
  id: string,
  body: {
    residualValue?: string
    usefulLifeMonths?: number
    decliningRatePercent?: string
    name?: string
    location?: string
    taxDepreciationMethod?: string
  },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_MANAGE_ASSETS)
  const asset = await findFixedAssetById(id)
  if (!asset) throw notFound('Fixed asset was not found.')
  if (asset.status === FIXED_ASSET_STATUSES.DISPOSED) {
    throw conflict('Disposed assets cannot be changed.')
  }
  const residual = body.residualValue ? normalizeMoney(body.residualValue) : asset.residualValue
  if (compareMoney(residual, assetCost(asset)) > 0) {
    throw invalidField('residualValue', 'Residual cannot exceed cost.')
  }
  const updated = await updateFixedAsset(
    id,
    {
      name: body.name?.trim(),
      residualValue: residual,
      usefulLifeMonths: body.usefulLifeMonths,
      decliningRatePercent: body.decliningRatePercent
        ? normalizeMoney(body.decliningRatePercent)
        : undefined,
      location: body.location?.trim(),
      taxDepreciationMethod: body.taxDepreciationMethod?.trim(),
      updatedBy: ctx.userId,
    },
    historyEntry(FIXED_ASSET_HISTORY_ACTIONS.UPDATED, ctx.userId, {
      prospective: true,
      residualValue: residual,
      usefulLifeMonths: body.usefulLifeMonths,
      taxDepreciationMethod: body.taxDepreciationMethod,
    }),
  )
  if (!updated) throw notFound('Fixed asset was not found.')
  await recordAuditEvent({
    action: AUDIT_ACTIONS.FIXED_ASSET_CREATE,
    entityType: AUDIT_ENTITY_TYPES.FIXED_ASSET,
    entityId: id,
    actorUserId: ctx.userId,
    organizationId: asset.organizationId,
    metadata: { prospective: true, residualValue: residual, usefulLifeMonths: body.usefulLifeMonths },
    meta,
  })
  return toAssetResource(updated)
}

function postedPreview(asset: FixedAssetRecord, run: NonNullable<Awaited<ReturnType<typeof findDepreciationRun>>>) {
  const cost = assetCost(asset)
  const opening = run.openingBookValue ?? addMoney(run.bookValueAfter, run.amount)
  return {
    amount: run.amount,
    bookValueBefore: opening,
    bookValueAfter: run.bookValueAfter,
    openingNetBookValue: opening,
    accumulatedDepreciation: run.accumulatedDepreciation ?? subtractMoney(cost, run.bookValueAfter, true),
    closingNetBookValue: run.bookValueAfter,
    maxAllowed: run.amount,
    alreadyPosted: true,
    journalCreated: false,
    journalId: run.journalId,
    periodKey: run.periodKey,
    periodStart: run.periodStart.toISOString(),
    periodEnd: run.periodEnd.toISOString(),
    residualFloor: asset.residualValue,
    previewOnly: true,
  }
}

export async function previewDepreciation(
  ctx: AccessContext,
  id: string,
  asOf: Date = new Date(),
) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_VIEW)
  const asset = await findFixedAssetById(id)
  if (!asset) throw notFound('Fixed asset was not found.')
  const bounds = monthBounds(asOf)
  const existing = await findDepreciationRun(asset.id, bounds.periodKey)
  if (existing) return postedPreview(asset, existing)

  const periodIndex = periodIndexFromDates(asset.availableForUseDate, asOf)
  const calc = computePeriodDepreciation({
    cost: assetCost(asset),
    residualValue: asset.residualValue,
    accumulatedDepreciation: asset.accumulatedDepreciation,
    accumulatedImpairment: asset.accumulatedImpairment,
    usefulLifeMonths: asset.usefulLifeMonths,
    method: asset.method,
    decliningRatePercent: asset.decliningRatePercent,
    periodIndex,
  })
  return {
    ...calc,
    openingNetBookValue: calc.bookValueBefore,
    accumulatedDepreciation: addMoney(asset.accumulatedDepreciation, calc.amount),
    closingNetBookValue: calc.bookValueAfter,
    alreadyPosted: false,
    journalCreated: false,
    periodKey: bounds.periodKey,
    periodStart: bounds.periodStart.toISOString(),
    periodEnd: bounds.periodEnd.toISOString(),
    residualFloor: asset.residualValue,
    previewOnly: true,
  }
}

export async function runDepreciation(
  ctx: AccessContext,
  id: string,
  body: { asOf?: Date; post?: boolean },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_MANAGE_ASSETS)
  const asset = await findFixedAssetById(id)
  if (!asset) throw notFound('Fixed asset was not found.')
  if (asset.status !== FIXED_ASSET_STATUSES.ACTIVE && asset.status !== FIXED_ASSET_STATUSES.FULLY_DEPRECIATED) {
    throw conflict('Capitalize the asset before posting depreciation.')
  }
  const asOf = body.asOf ?? new Date()
  if (asOf < asset.availableForUseDate) {
    throw conflict('Cannot depreciate before the available-for-use date.')
  }
  const bounds = monthBounds(asOf)
  const existing = await findDepreciationRun(asset.id, bounds.periodKey)
  if (existing) throw conflict('Depreciation already posted for this period.')
  const sourceKey = `depr:${asset.id}:${bounds.periodKey}`
  const existingJournal = await findJournalBySourceKey(asset.organizationId, sourceKey)
  if (existingJournal) throw conflict('Depreciation already posted for this period.')

  const periodIndex = periodIndexFromDates(asset.availableForUseDate, asOf)
  const preview = computePeriodDepreciation({
    cost: assetCost(asset),
    residualValue: asset.residualValue,
    accumulatedDepreciation: asset.accumulatedDepreciation,
    accumulatedImpairment: asset.accumulatedImpairment,
    usefulLifeMonths: asset.usefulLifeMonths,
    method: asset.method,
    decliningRatePercent: asset.decliningRatePercent,
    periodIndex,
  })
  if (preview.amount === '0.00') {
    throw conflict('No depreciable amount remains above residual.')
  }

  await ensureOperationalAccountingReady({
    organizationId: asset.organizationId,
    legalEntityId: asset.legalEntityId,
    branchId: asset.branchId,
    accountingDate: bounds.periodEnd,
    actorUserId: ctx.userId,
  })
  const expenseId = await findMappedAccountId(
    asset.organizationId,
    asset.legalEntityId,
    ACCOUNT_ROLES.DEPRECIATION_EXPENSE,
  )
  const accumId = await findMappedAccountId(
    asset.organizationId,
    asset.legalEntityId,
    ACCOUNT_ROLES.ACCUMULATED_DEPRECIATION,
  )
  if (!expenseId || !accumId) {
    throw conflict('Map DEPRECIATION_EXPENSE and ACCUMULATED_DEPRECIATION before running depreciation.')
  }

  const journal = await createJournalDraft(
    ctx,
    {
      organizationId: asset.organizationId,
      legalEntityId: asset.legalEntityId,
      branchId: asset.branchId,
      journalType: JOURNAL_TYPES.SYSTEM,
      accountingDate: bounds.periodEnd,
      description: `Depreciation ${asset.assetNumber} ${bounds.periodKey}`,
      sourceModule: SOURCE_MODULES.ACCOUNTING,
      sourceType: 'DEPRECIATION',
      sourceId: asset.id,
      sourceIdempotencyKey: sourceKey,
      currency: asset.currency,
      lines: [
        {
          accountId: expenseId,
          debit: preview.amount,
          credit: '0.00',
          vehicleId: asset.vehicleId,
          description: 'Depreciation expense',
        },
        {
          accountId: accumId,
          debit: '0.00',
          credit: preview.amount,
          vehicleId: asset.vehicleId,
          description: 'Accumulated depreciation',
        },
      ],
    },
    meta,
  )

  let journalId = journal.id
  if (body.post !== false) {
    const posted = await postJournal(ctx, journal.id, meta)
    journalId = posted.id
  }

  const accumulated = addMoney(asset.accumulatedDepreciation, preview.amount)
  const fully = compareMoney(preview.bookValueAfter, asset.residualValue) <= 0
  await insertDepreciationRun({
    organizationId: asset.organizationId,
    assetId: asset.id,
    periodKey: bounds.periodKey,
    periodStart: bounds.periodStart,
    periodEnd: bounds.periodEnd,
    amount: preview.amount,
    openingBookValue: preview.bookValueBefore,
    accumulatedDepreciation: accumulated,
    bookValueAfter: preview.bookValueAfter,
    journalId,
    createdBy: ctx.userId,
  })
  await updateFixedAsset(
    asset.id,
    {
      accumulatedDepreciation: accumulated,
      status: fully ? FIXED_ASSET_STATUSES.FULLY_DEPRECIATED : FIXED_ASSET_STATUSES.ACTIVE,
      updatedBy: ctx.userId,
    },
    historyEntry(FIXED_ASSET_HISTORY_ACTIONS.DEPRECIATED, ctx.userId, {
      amount: preview.amount,
      periodKey: bounds.periodKey,
      journalId,
    }),
  )

  await recordAuditEvent({
    action: AUDIT_ACTIONS.DEPRECIATION_RUN,
    entityType: AUDIT_ENTITY_TYPES.FIXED_ASSET,
    entityId: asset.id,
    actorUserId: ctx.userId,
    organizationId: asset.organizationId,
    metadata: { amount: preview.amount, periodKey: bounds.periodKey, journalId },
    meta,
  })

  return getDepreciationAsset(ctx, asset.id)
}

export async function capitalizeRecognizedVehicle(
  ctx: AccessContext,
  vehicle: {
    id: string
    organizationId: string
    legalEntityId: string
    branchId: string
    plateNumber: string
  },
  landedCost: string | undefined,
  meta: RequestMeta,
) {
  const full = await findVehicleById(vehicle.id)
  if (!full || full.organizationId !== vehicle.organizationId) return null
  if (!['COMPANY', 'FINANCED'].includes(full.ownershipType)) return null
  await assertVehicleCanBeDepreciated(full)

  const existing = await findFixedAssetByVehicleId(vehicle.organizationId, vehicle.id)
  if (existing) {
    if (existing.status === FIXED_ASSET_STATUSES.DRAFT) {
      await capitalizeFixedAssetRecord(ctx, existing.id, { fundingSource: 'payable' }, meta)
    } else {
      await postFixedAssetAcquisition(ctx, existing, 'payable', meta)
    }
    return existing
  }
  const cost = normalizeMoney(landedCost || full.ownership?.purchasePrice || '0.00')
  if (compareMoney(cost, '0.00') <= 0) return null
  const method =
    full.ownership?.depreciationMethod === DEPRECIATION_METHODS.DECLINING_BALANCE
      ? DEPRECIATION_METHODS.DECLINING_BALANCE
      : DEPRECIATION_METHODS.STRAIGHT_LINE
  const asset = await insertFixedAsset({
    organizationId: vehicle.organizationId,
    legalEntityId: vehicle.legalEntityId,
    branchId: vehicle.branchId,
    vehicleId: vehicle.id,
    assetNumber: `VEH-${vehicle.plateNumber}`.toUpperCase().slice(0, 40),
    name: `Vehicle ${vehicle.plateNumber}`,
    category: FIXED_ASSET_CATEGORIES.VEHICLE,
    purchaseDate: full.ownership?.purchaseDate ?? full.purchasedOn ?? new Date(),
    supplierName: full.ownership?.supplierName,
    acquisitionCost: cost,
    recoverableVat: '0.00',
    capitalizedCost: cost,
    method,
    cost,
    residualValue: full.ownership?.residualValue ? normalizeMoney(full.ownership.residualValue) : '0.00',
    usefulLifeMonths: full.ownership?.usefulLifeMonths ?? 60,
    decliningRatePercent: full.ownership?.decliningRatePercent,
    availableForUseDate: new Date(),
    currency: DEFAULT_CURRENCY,
    status: FIXED_ASSET_STATUSES.DRAFT,
    history: [historyEntry(FIXED_ASSET_HISTORY_ACTIONS.ACQUIRED, ctx.userId, { vehicleId: vehicle.id })],
    createdBy: ctx.userId,
  })
  await capitalizeFixedAssetRecord(ctx, asset.id, { fundingSource: 'payable' }, meta)
  return findFixedAssetById(asset.id)
}
