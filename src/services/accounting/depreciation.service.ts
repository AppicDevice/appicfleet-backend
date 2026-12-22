import {
  ACCOUNT_ROLES,
  DEFAULT_CURRENCY,
  DEPRECIATION_METHODS,
  FIXED_ASSET_STATUSES,
  JOURNAL_TYPES,
  SOURCE_MODULES,
  type DepreciationMethod,
} from '../../constants/accounting.js'
import { PERMISSIONS } from '../../constants/permissions.js'
import { toPublicEnum } from '../../constants/vehicles.js'
import { findMappedAccountId } from '../../repositories/accounting/accounting.repository.js'
import { findVehicleById } from '../../repositories/vehicles/vehicle.repository.js'
import { assertVehicleCanBeDepreciated } from '../vehicles/ownership-links.js'
import {
  findDepreciationRun,
  findFixedAssetById,
  insertDepreciationRun,
  insertFixedAsset,
  listDepreciationRuns,
  listFixedAssets,
  updateFixedAsset,
} from '../../repositories/accounting/depreciation.repository.js'
import type { AccessContext, RequestMeta } from '../../types/access.js'
import {
  addMoney,
  allocateMoneyByDays,
  compareMoney,
  normalizeMoney,
  percentOfMoney,
  subtractMoney,
} from '../../utils/money.js'
import { conflict, invalidField, notFound } from '../../utils/httpErrors.js'
import { resolvePagination, toPaginated } from '../../utils/pagination.js'
import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES, recordAuditEvent } from '../audit/audit.service.js'
import { assertPermission, hasBranchAccess } from '../authorization/authorization.service.js'
import { resolveAccountingOrganization } from './accounting-access.js'
import { createJournalDraft, postJournal } from './posting.service.js'

function periodKeyFromDate(date: Date) {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`
}

function monthBounds(date: Date) {
  const periodStart = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1))
  const periodEnd = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0, 23, 59, 59))
  return { periodStart, periodEnd, periodKey: periodKeyFromDate(date) }
}

function bookValue(cost: string, accumulated: string) {
  return subtractMoney(cost, accumulated, true)
}

/**
 * Monthly depreciation amount. Straight-line uses useful life months (not a fixed 1824-day rule).
 * Declining balance applies rate to current book value, still floored by residual.
 */
export function computePeriodDepreciation(input: {
  cost: string
  residualValue: string
  accumulatedDepreciation: string
  usefulLifeMonths: number
  method: DepreciationMethod
  decliningRatePercent?: string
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
    const rate = input.decliningRatePercent ?? '20.00'
    raw = percentOfMoney(currentBook, rate)
  } else {
    const depreciable = subtractMoney(cost, residual, true)
    raw = allocateMoneyByDays(depreciable, input.usefulLifeMonths, 1)
  }

  const amount = compareMoney(raw, maxAllowed) > 0 ? maxAllowed : raw
  const after = subtractMoney(currentBook, amount, true)
  return { amount, bookValueBefore: currentBook, bookValueAfter: after, maxAllowed }
}

function toAssetResource(asset: NonNullable<Awaited<ReturnType<typeof findFixedAssetById>>>) {
  const bv = bookValue(asset.cost, asset.accumulatedDepreciation)
  return {
    id: asset.id,
    organizationId: asset.organizationId,
    legalEntityId: asset.legalEntityId,
    branchId: asset.branchId,
    vehicleId: asset.vehicleId,
    assetNumber: asset.assetNumber,
    name: asset.name,
    method: toPublicEnum(asset.method),
    cost: asset.cost,
    residualValue: asset.residualValue,
    usefulLifeMonths: asset.usefulLifeMonths,
    decliningRatePercent: asset.decliningRatePercent,
    availableForUseDate: asset.availableForUseDate.toISOString(),
    accumulatedDepreciation: asset.accumulatedDepreciation,
    bookValue: bv,
    currency: asset.currency,
    status: toPublicEnum(asset.status),
    createdAt: asset.createdAt.toISOString(),
    updatedAt: asset.updatedAt.toISOString(),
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
  return {
    ...toAssetResource(asset),
    runs: runs.map((run) => ({
      id: run.id,
      periodKey: run.periodKey,
      periodStart: run.periodStart.toISOString(),
      periodEnd: run.periodEnd.toISOString(),
      amount: run.amount,
      bookValueAfter: run.bookValueAfter,
      journalId: run.journalId,
      status: toPublicEnum(run.status),
      createdAt: run.createdAt.toISOString(),
    })),
  }
}

export async function createFixedAsset(
  ctx: AccessContext,
  body: {
    organizationId?: string
    legalEntityId: string
    branchId: string
    assetNumber: string
    name: string
    cost: string
    residualValue: string
    usefulLifeMonths: number
    method?: DepreciationMethod
    decliningRatePercent?: string
    availableForUseDate: Date
    vehicleId?: string
    currency?: string
    activate?: boolean
  },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_MANAGE_ASSETS)
  const organizationId = resolveAccountingOrganization(ctx, body.organizationId)
  if (!hasBranchAccess(ctx, body.branchId, organizationId)) throw notFound('Branch was not found.')
  if (body.usefulLifeMonths < 1) throw invalidField('usefulLifeMonths', 'Useful life must be at least 1 month.')
  const cost = normalizeMoney(body.cost)
  const residual = normalizeMoney(body.residualValue)
  if (compareMoney(residual, cost) > 0) {
    throw invalidField('residualValue', 'Residual cannot exceed cost.')
  }
  if (body.vehicleId) {
    const vehicle = await findVehicleById(body.vehicleId)
    if (!vehicle || vehicle.organizationId !== organizationId) throw notFound('Vehicle was not found.')
    await assertVehicleCanBeDepreciated(vehicle)
  }

  const asset = await insertFixedAsset({
    organizationId,
    legalEntityId: body.legalEntityId,
    branchId: body.branchId,
    vehicleId: body.vehicleId,
    assetNumber: body.assetNumber.trim().toUpperCase(),
    name: body.name.trim(),
    method: body.method ?? DEPRECIATION_METHODS.STRAIGHT_LINE,
    cost,
    residualValue: residual,
    usefulLifeMonths: body.usefulLifeMonths,
    decliningRatePercent: body.decliningRatePercent
      ? normalizeMoney(body.decliningRatePercent)
      : undefined,
    availableForUseDate: body.availableForUseDate,
    currency: (body.currency ?? DEFAULT_CURRENCY).toUpperCase(),
    status: body.activate ? FIXED_ASSET_STATUSES.ACTIVE : FIXED_ASSET_STATUSES.DRAFT,
    createdBy: ctx.userId,
  })

  await recordAuditEvent({
    action: AUDIT_ACTIONS.FIXED_ASSET_CREATE,
    entityType: AUDIT_ENTITY_TYPES.FIXED_ASSET,
    entityId: asset.id,
    actorUserId: ctx.userId,
    organizationId,
    metadata: { cost, residual, usefulLifeMonths: body.usefulLifeMonths },
    meta,
  })
  return toAssetResource(asset)
}

export async function updateFixedAssetProspective(
  ctx: AccessContext,
  id: string,
  body: {
    residualValue?: string
    usefulLifeMonths?: number
    decliningRatePercent?: string
    name?: string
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
  if (compareMoney(residual, asset.cost) > 0) {
    throw invalidField('residualValue', 'Residual cannot exceed cost.')
  }
  const updated = await updateFixedAsset(id, {
    name: body.name?.trim(),
    residualValue: residual,
    usefulLifeMonths: body.usefulLifeMonths,
    decliningRatePercent: body.decliningRatePercent
      ? normalizeMoney(body.decliningRatePercent)
      : undefined,
    updatedBy: ctx.userId,
  })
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

export async function previewDepreciation(
  ctx: AccessContext,
  id: string,
  asOf: Date = new Date(),
) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_VIEW)
  const asset = await findFixedAssetById(id)
  if (!asset) throw notFound('Fixed asset was not found.')
  const bounds = monthBounds(asOf)
  const calc = computePeriodDepreciation({
    cost: asset.cost,
    residualValue: asset.residualValue,
    accumulatedDepreciation: asset.accumulatedDepreciation,
    usefulLifeMonths: asset.usefulLifeMonths,
    method: asset.method,
    decliningRatePercent: asset.decliningRatePercent,
  })
  return {
    ...calc,
    periodKey: bounds.periodKey,
    periodStart: bounds.periodStart.toISOString(),
    periodEnd: bounds.periodEnd.toISOString(),
    residualFloor: asset.residualValue,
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
  if (asset.status !== FIXED_ASSET_STATUSES.ACTIVE && asset.status !== FIXED_ASSET_STATUSES.DRAFT) {
    throw conflict('Asset cannot depreciate in its current status.')
  }
  const asOf = body.asOf ?? new Date()
  if (asOf < asset.availableForUseDate) {
    throw conflict('Cannot depreciate before the available-for-use date.')
  }
  const bounds = monthBounds(asOf)
  const existing = await findDepreciationRun(asset.id, bounds.periodKey)
  if (existing) throw conflict('Depreciation already posted for this period.')

  const preview = computePeriodDepreciation({
    cost: asset.cost,
    residualValue: asset.residualValue,
    accumulatedDepreciation: asset.accumulatedDepreciation,
    usefulLifeMonths: asset.usefulLifeMonths,
    method: asset.method,
    decliningRatePercent: asset.decliningRatePercent,
  })
  if (preview.amount === '0.00') {
    throw conflict('No depreciable amount remains above residual.')
  }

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
      sourceIdempotencyKey: `depr:${asset.id}:${bounds.periodKey}`,
      currency: asset.currency,
      lines: [
        {
          accountId: expenseId,
          debit: preview.amount,
          credit: '0.00',
          description: 'Depreciation expense',
        },
        {
          accountId: accumId,
          debit: '0.00',
          credit: preview.amount,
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
    bookValueAfter: preview.bookValueAfter,
    journalId,
    createdBy: ctx.userId,
  })
  await updateFixedAsset(asset.id, {
    accumulatedDepreciation: accumulated,
    status: fully ? FIXED_ASSET_STATUSES.FULLY_DEPRECIATED : FIXED_ASSET_STATUSES.ACTIVE,
    updatedBy: ctx.userId,
  })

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
