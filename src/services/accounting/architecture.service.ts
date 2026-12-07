import {
  ARCHITECTURE_ACTIONS,
  LEDGER_STATUSES,
  type LedgerStatus,
} from '../../constants/accounting.js'
import { PERMISSIONS } from '../../constants/permissions.js'
import { toPublicEnum } from '../../constants/vehicles.js'
import {
  findActiveBranchDimension,
  findLedgerById,
  findLedgerByLegalEntity,
  insertLedger,
  listBranchDimensions,
  listLedgers,
  sumPostedTotalsByBranch,
  updateLedger,
  upsertBranchDimension,
  type AccountingLedgerRecord,
} from '../../repositories/accounting/architecture.repository.js'
import { findBranchById, listBranches } from '../../repositories/branches/branch.repository.js'
import { findLegalEntityById } from '../../repositories/legal-entities/legal-entity.repository.js'
import type { AccessContext, RequestMeta } from '../../types/access.js'
import { addMoney, compareMoney } from '../../utils/money.js'
import { conflict, forbiddenError, invalidField, notFound } from '../../utils/httpErrors.js'
import { resolvePagination, toPaginated } from '../../utils/pagination.js'
import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES, recordAuditEvent } from '../audit/audit.service.js'
import {
  assertPermission,
  hasBranchAccess,
  hasOrganizationAccess,
} from '../authorization/authorization.service.js'
import {
  canAccessAccountingScope,
  resolveAccountingOrganization,
} from './accounting-access.js'
import { hasVehicleLegalEntityScope } from '../vehicles/vehicle-access.js'

function toLedgerResource(ledger: AccountingLedgerRecord) {
  return {
    id: ledger.id,
    organizationId: ledger.organizationId,
    legalEntityId: ledger.legalEntityId,
    code: ledger.code,
    name: ledger.name,
    baseCurrency: ledger.baseCurrency,
    status: toPublicEnum(ledger.status),
    branchDimensionEnabled: ledger.branchDimensionEnabled,
    consolidationEnabled: ledger.consolidationEnabled,
    version: ledger.version,
    createdAt: ledger.createdAt.toISOString(),
    updatedAt: ledger.updatedAt.toISOString(),
  }
}

async function assertEntityAccess(ctx: AccessContext, organizationId: string, legalEntityId: string) {
  if (!hasOrganizationAccess(ctx, organizationId)) throw forbiddenError('Organization access denied.')
  if (!hasVehicleLegalEntityScope(ctx, legalEntityId, organizationId)) {
    throw forbiddenError('Legal entity access denied.')
  }
  const entity = await findLegalEntityById(legalEntityId)
  if (!entity || entity.organizationId !== organizationId) {
    throw notFound('Legal entity was not found.')
  }
  return entity
}

async function loadAccessibleLedger(ctx: AccessContext, ledgerId: string) {
  const ledger = await findLedgerById(ledgerId)
  if (
    !ledger ||
    !canAccessAccountingScope(ctx, {
      organizationId: ledger.organizationId,
      legalEntityId: ledger.legalEntityId,
    })
  ) {
    throw notFound('Ledger was not found.')
  }
  return ledger
}

async function buildLedgerDetail(ctx: AccessContext, ledger: AccountingLedgerRecord) {
  const [entity, dimensions, branchTotals, branches] = await Promise.all([
    findLegalEntityById(ledger.legalEntityId),
    listBranchDimensions(ledger.id),
    sumPostedTotalsByBranch(ledger.organizationId, ledger.legalEntityId),
    listBranches({
      organizationId: ledger.organizationId,
      legalEntityId: ledger.legalEntityId,
      skip: 0,
      take: 200,
    }),
  ])

  const totalsByBranch = new Map(branchTotals.map((row) => [row.branchId, row]))
  let entityDebit = '0.00'
  let entityCredit = '0.00'
  for (const row of branchTotals) {
    entityDebit = addMoney(entityDebit, row.totalDebit)
    entityCredit = addMoney(entityCredit, row.totalCredit)
  }

  const dimensionByBranch = new Map(dimensions.map((row) => [row.branchId, row]))
  const branchRows = branches.items
    .filter((branch) => hasBranchAccess(ctx, branch.id, ledger.organizationId))
    .map((branch) => {
      const dimension = dimensionByBranch.get(branch.id)
      const totals = totalsByBranch.get(branch.id) ?? { totalDebit: '0.00', totalCredit: '0.00' }
      return {
        branchId: branch.id,
        branchName: branch.name,
        branchCode: branch.code,
        dimensionId: dimension?.id,
        isActive: dimension?.isActive ?? false,
        includeInConsolidation: dimension?.includeInConsolidation ?? false,
        postedDebit: totals.totalDebit,
        postedCredit: totals.totalCredit,
      }
    })

  const consolidatedDebit = branchRows
    .filter((row) => row.isActive && row.includeInConsolidation)
    .reduce((sum, row) => addMoney(sum, row.postedDebit), '0.00')
  const consolidatedCredit = branchRows
    .filter((row) => row.isActive && row.includeInConsolidation)
    .reduce((sum, row) => addMoney(sum, row.postedCredit), '0.00')

  return {
    ...toLedgerResource(ledger),
    legalEntityName: entity?.displayName ?? entity?.legalName,
    legalEntityCountry: entity?.country,
    branches: branchRows,
    reconciliation: {
      entityPostedDebit: entityDebit,
      entityPostedCredit: entityCredit,
      consolidatedPostedDebit: consolidatedDebit,
      consolidatedPostedCredit: consolidatedCredit,
      balanced: compareMoney(entityDebit, entityCredit) === 0,
      consolidatesToEntity:
        compareMoney(consolidatedDebit, entityDebit) === 0 &&
        compareMoney(consolidatedCredit, entityCredit) === 0,
    },
  }
}

/** GET /accounting/architecture — entity ledgers with branch dimensions. */
export async function listAccountingArchitecture(ctx: AccessContext, query: Record<string, unknown>) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_VIEW)
  const organizationId = resolveAccountingOrganization(ctx, query.organizationId as string | undefined)
  const pagination = resolvePagination(query)
  const page = await listLedgers({
    organizationId,
    search: typeof query.search === 'string' ? query.search : undefined,
    status: typeof query.status === 'string' ? (query.status.toUpperCase() as LedgerStatus) : undefined,
    legalEntityId: typeof query.legalEntityId === 'string' ? query.legalEntityId : undefined,
    skip: pagination.skip,
    take: pagination.take,
  })

  const items = []
  for (const ledger of page.items) {
    if (
      !canAccessAccountingScope(ctx, {
        organizationId: ledger.organizationId,
        legalEntityId: ledger.legalEntityId,
      })
    ) {
      continue
    }
    items.push(await buildLedgerDetail(ctx, ledger))
  }

  return toPaginated(items, pagination.page, pagination.limit, page.total)
}

async function provisionLedger(
  ctx: AccessContext,
  body: {
    organizationId?: string
    legalEntityId: string
    code?: string
    name?: string
    consolidationEnabled?: boolean
    syncBranches?: boolean
  },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_MANAGE_ACCOUNTS)
  if (!body.legalEntityId) throw invalidField('legalEntityId', 'legalEntityId is required.')
  const organizationId = resolveAccountingOrganization(ctx, body.organizationId)
  const entity = await assertEntityAccess(ctx, organizationId, body.legalEntityId)

  const existing = await findLedgerByLegalEntity(organizationId, entity.id)
  if (existing) {
    if (body.syncBranches !== false) {
      await syncEntityBranches(ctx, existing, meta)
    }
    return buildLedgerDetail(ctx, existing)
  }

  const code = (body.code?.trim() || `LED-${entity.id.slice(-6).toUpperCase()}`).toUpperCase()
  const name = body.name?.trim() || `${entity.displayName || entity.legalName} Ledger`
  const ledger = await insertLedger({
    organizationId,
    legalEntityId: entity.id,
    code,
    name,
    baseCurrency: entity.defaultCurrency || 'AED',
    status: LEDGER_STATUSES.ACTIVE,
    branchDimensionEnabled: true,
    consolidationEnabled: Boolean(body.consolidationEnabled),
    createdBy: ctx.userId,
  })

  await syncEntityBranches(ctx, ledger, meta)
  await recordAuditEvent({
    action: AUDIT_ACTIONS.LEDGER_PROVISION,
    entityType: AUDIT_ENTITY_TYPES.ACCOUNTING_LEDGER,
    entityId: ledger.id,
    actorUserId: ctx.userId,
    organizationId,
    metadata: { legalEntityId: entity.id, code: ledger.code },
    meta,
  })
  return buildLedgerDetail(ctx, ledger)
}

async function syncEntityBranches(
  ctx: AccessContext,
  ledger: AccountingLedgerRecord,
  meta: RequestMeta,
) {
  const branches = await listBranches({
    organizationId: ledger.organizationId,
    legalEntityId: ledger.legalEntityId,
    skip: 0,
    take: 500,
  })
  for (const branch of branches.items) {
    if (branch.status !== 'ACTIVE') continue
    await upsertBranchDimension({
      organizationId: ledger.organizationId,
      ledgerId: ledger.id,
      legalEntityId: ledger.legalEntityId,
      branchId: branch.id,
      isActive: true,
      includeInConsolidation: true,
      actorUserId: ctx.userId,
    })
  }
  await recordAuditEvent({
    action: AUDIT_ACTIONS.LEDGER_BRANCH_DIMENSION,
    entityType: AUDIT_ENTITY_TYPES.ACCOUNTING_LEDGER,
    entityId: ledger.id,
    actorUserId: ctx.userId,
    organizationId: ledger.organizationId,
    metadata: { synced: branches.items.length },
    meta,
  })
}

async function updateLedgerAction(
  ctx: AccessContext,
  body: {
    ledgerId: string
    expectedVersion?: number
    name?: string
    status?: string
    consolidationEnabled?: boolean
    branchDimensionEnabled?: boolean
  },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_MANAGE_ACCOUNTS)
  if (!body.ledgerId) throw invalidField('ledgerId', 'ledgerId is required.')
  const existing = await loadAccessibleLedger(ctx, body.ledgerId)
  if (body.expectedVersion !== undefined && body.expectedVersion !== existing.version) {
    throw conflict('Ledger was changed by another user. Refresh and try again.')
  }
  const status = body.status ? (body.status.toUpperCase() as LedgerStatus) : undefined
  if (status && !(Object.values(LEDGER_STATUSES) as string[]).includes(status)) {
    throw invalidField('status', 'Unsupported ledger status.')
  }
  const updated = await updateLedger(
    existing.id,
    {
      name: body.name?.trim(),
      status,
      consolidationEnabled: body.consolidationEnabled,
      branchDimensionEnabled: body.branchDimensionEnabled,
      updatedBy: ctx.userId,
    },
    body.expectedVersion,
  )
  if (!updated) throw conflict('Ledger was changed by another user. Refresh and try again.')
  await recordAuditEvent({
    action: AUDIT_ACTIONS.LEDGER_UPDATE,
    entityType: AUDIT_ENTITY_TYPES.ACCOUNTING_LEDGER,
    entityId: updated.id,
    actorUserId: ctx.userId,
    organizationId: updated.organizationId,
    metadata: { version: updated.version, status: updated.status },
    meta,
  })
  return buildLedgerDetail(ctx, updated)
}

async function setBranchDimensionAction(
  ctx: AccessContext,
  body: {
    ledgerId: string
    branchId: string
    isActive: boolean
    includeInConsolidation?: boolean
  },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_MANAGE_ACCOUNTS)
  if (!body.ledgerId) throw invalidField('ledgerId', 'ledgerId is required.')
  if (!body.branchId) throw invalidField('branchId', 'branchId is required.')
  const ledger = await loadAccessibleLedger(ctx, body.ledgerId)
  if (!ledger.branchDimensionEnabled) {
    throw invalidField('branchId', 'Branch dimensions are disabled on this ledger.')
  }
  const branch = await findBranchById(body.branchId)
  if (!branch || branch.organizationId !== ledger.organizationId) {
    throw notFound('Branch was not found.')
  }
  if (branch.legalEntityId !== ledger.legalEntityId) {
    throw invalidField('branchId', 'Branch belongs to a different legal entity. Cross-entity posting is rejected.')
  }
  if (!hasBranchAccess(ctx, branch.id, ledger.organizationId)) {
    throw forbiddenError('Branch access denied.')
  }

  const dimension = await upsertBranchDimension({
    organizationId: ledger.organizationId,
    ledgerId: ledger.id,
    legalEntityId: ledger.legalEntityId,
    branchId: branch.id,
    isActive: body.isActive,
    includeInConsolidation: body.includeInConsolidation ?? true,
    actorUserId: ctx.userId,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.LEDGER_BRANCH_DIMENSION,
    entityType: AUDIT_ENTITY_TYPES.ACCOUNTING_LEDGER,
    entityId: ledger.id,
    actorUserId: ctx.userId,
    organizationId: ledger.organizationId,
    metadata: {
      branchId: branch.id,
      isActive: dimension.isActive,
      includeInConsolidation: dimension.includeInConsolidation,
    },
    meta,
  })
  return buildLedgerDetail(ctx, ledger)
}

async function validateScopeAction(
  ctx: AccessContext,
  body: { organizationId?: string; legalEntityId: string; branchId: string },
) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_VIEW)
  if (!body.legalEntityId) throw invalidField('legalEntityId', 'legalEntityId is required.')
  if (!body.branchId) throw invalidField('branchId', 'branchId is required.')
  const organizationId = resolveAccountingOrganization(ctx, body.organizationId)
  await assertEntityAccess(ctx, organizationId, body.legalEntityId)
  const branch = await findBranchById(body.branchId)
  if (!branch || branch.organizationId !== organizationId) {
    throw notFound('Branch was not found.')
  }

  const crossEntity = branch.legalEntityId !== body.legalEntityId
  const ledger = await findLedgerByLegalEntity(organizationId, body.legalEntityId)
  const dimension =
    ledger && !crossEntity
      ? await findActiveBranchDimension(organizationId, body.legalEntityId, body.branchId)
      : null

  return {
    allowed: !crossEntity && Boolean(ledger) && ledger?.status === LEDGER_STATUSES.ACTIVE && Boolean(dimension),
    crossEntityRejected: crossEntity,
    ledgerMissing: !ledger,
    ledgerInactive: Boolean(ledger && ledger.status !== LEDGER_STATUSES.ACTIVE),
    branchDimensionMissing: !crossEntity && Boolean(ledger) && !dimension,
    legalEntityId: body.legalEntityId,
    branchLegalEntityId: branch.legalEntityId,
    ledgerId: ledger?.id,
  }
}

/** POST /accounting/architecture/actions/:action */
export async function runAccountingArchitectureAction(
  ctx: AccessContext,
  action: string,
  body: Record<string, unknown>,
  meta: RequestMeta,
) {
  switch (action) {
    case ARCHITECTURE_ACTIONS.PROVISION:
      return provisionLedger(
        ctx,
        {
          organizationId: body.organizationId as string | undefined,
          legalEntityId: String(body.legalEntityId ?? ''),
          code: body.code as string | undefined,
          name: body.name as string | undefined,
          consolidationEnabled: body.consolidationEnabled as boolean | undefined,
          syncBranches: body.syncBranches as boolean | undefined,
        },
        meta,
      )
    case ARCHITECTURE_ACTIONS.UPDATE:
      return updateLedgerAction(
        ctx,
        {
          ledgerId: String(body.ledgerId ?? ''),
          expectedVersion: body.expectedVersion as number | undefined,
          name: body.name as string | undefined,
          status: body.status as string | undefined,
          consolidationEnabled: body.consolidationEnabled as boolean | undefined,
          branchDimensionEnabled: body.branchDimensionEnabled as boolean | undefined,
        },
        meta,
      )
    case ARCHITECTURE_ACTIONS.SET_BRANCH_DIMENSION:
      return setBranchDimensionAction(
        ctx,
        {
          ledgerId: String(body.ledgerId ?? ''),
          branchId: String(body.branchId ?? ''),
          isActive: Boolean(body.isActive),
          includeInConsolidation: body.includeInConsolidation as boolean | undefined,
        },
        meta,
      )
    case ARCHITECTURE_ACTIONS.VALIDATE_SCOPE:
      return validateScopeAction(ctx, {
        organizationId: body.organizationId as string | undefined,
        legalEntityId: String(body.legalEntityId ?? ''),
        branchId: String(body.branchId ?? ''),
      })
    default:
      throw invalidField('action', 'Unsupported accounting architecture action.')
  }
}

/**
 * D001 posting guard: branch must belong to the journal legal entity, an active
 * ledger must exist, and the branch dimension must be enabled.
 */
export async function assertAccountingPostingScope(
  ctx: AccessContext,
  input: { organizationId: string; legalEntityId: string; branchId: string },
) {
  const branch = await findBranchById(input.branchId)
  if (!branch || branch.organizationId !== input.organizationId) {
    throw notFound('Branch was not found.')
  }
  if (branch.legalEntityId !== input.legalEntityId) {
    throw invalidField(
      'legalEntityId',
      'Cross-entity postings are rejected. Branch belongs to a different legal entity.',
    )
  }
  if (!hasBranchAccess(ctx, branch.id, input.organizationId)) {
    throw forbiddenError('Branch access denied.')
  }
  if (!hasVehicleLegalEntityScope(ctx, input.legalEntityId, input.organizationId)) {
    throw forbiddenError('Legal entity access denied.')
  }

  const ledger = await findLedgerByLegalEntity(input.organizationId, input.legalEntityId)
  if (!ledger || ledger.status !== LEDGER_STATUSES.ACTIVE) {
    throw invalidField(
      'legalEntityId',
      'No active ledger exists for this legal entity. Provision accounting architecture first.',
    )
  }
  if (ledger.branchDimensionEnabled) {
    const dimension = await findActiveBranchDimension(
      input.organizationId,
      input.legalEntityId,
      input.branchId,
    )
    if (!dimension) {
      throw invalidField(
        'branchId',
        'Branch is not an active dimension on this entity ledger.',
      )
    }
  }
  return ledger
}
