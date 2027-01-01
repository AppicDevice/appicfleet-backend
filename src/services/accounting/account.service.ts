import {
  ACCOUNT_ROLES,
  ACCOUNT_STATUSES,
  ACCOUNT_TYPES,
  CHART_ACTIONS,
  DEFAULT_CHART_SEED,
  type AccountRole,
  type AccountStatus,
  type AccountType,
  type ChartAction,
} from '../../constants/accounting.js'
import { PERMISSIONS } from '../../constants/permissions.js'
import {
  countChildAccounts,
  findAccountByCode,
  findAccountByNameAndType,
  findAccountByRole,
  findMappedAccountId,
  insertAccount,
  listAllAccounts,
  listChildAccountIds,
  updateAccount,
  upsertAccountMapping,
  type GlAccountRecord,
} from '../../repositories/accounting/accounting.repository.js'
import type { AccessContext, RequestMeta } from '../../types/access.js'
import { conflict, invalidField, notFound } from '../../utils/httpErrors.js'
import { resolvePagination, toPaginated } from '../../utils/pagination.js'
import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES, recordAuditEvent } from '../audit/audit.service.js'
import { assertPermission } from '../authorization/authorization.service.js'
import { normalBalanceForType, wouldCreateAccountCycle } from './accounting-rules.js'
import { loadAccessibleAccount, resolveAccountingOrganization } from './accounting-access.js'
import { toAccountResource } from './accounting.mapper.js'
import { ensureDefaultChartAccounts } from './chart-seed.service.js'
import { upsertMapping } from './settings.service.js'

async function enrichAccount(account: GlAccountRecord, childCounts?: Map<string, number>) {
  const childCount = childCounts?.get(account.id) ?? (await countChildAccounts(account.id))
  const isPostable = account.isPostable && childCount === 0
  return {
    ...toAccountResource(account),
    childCount,
    isPostable,
    canPost: account.status === ACCOUNT_STATUSES.ACTIVE && isPostable,
    isProtected: account.isSystem,
  }
}

export async function listAccountDirectory(ctx: AccessContext, query: Record<string, unknown>) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_VIEW)
  const organizationId = resolveAccountingOrganization(ctx, query.organizationId as string | undefined)
  const legalEntityId = query.legalEntityId ? String(query.legalEntityId) : undefined
  if (legalEntityId) {
    await ensureDefaultChartAccounts(organizationId, legalEntityId, ctx.userId)
  }
  const pagination = resolvePagination(query)
  const childCounts = await listChildAccountIds(organizationId)
  const search = query.search ? String(query.search).trim().toLowerCase() : ''
  const accountType = query.accountType ? (String(query.accountType).toUpperCase() as AccountType) : undefined
  const status = query.status ? (String(query.status).toUpperCase() as AccountStatus) : undefined
  const isActive = query.isActive === undefined ? undefined : String(query.isActive) === 'true'
  const branchId = query.branchId ? String(query.branchId) : undefined
  const filtered = (await listAllAccounts(organizationId)).filter((account) => {
    if (legalEntityId && account.legalEntityId && account.legalEntityId !== legalEntityId) return false
    if (branchId && account.branchId && account.branchId !== branchId) return false
    if (accountType && account.accountType !== accountType) return false
    if (status && account.status !== status) return false
    if (isActive !== undefined && account.isActive !== isActive) return false
    if (search && !account.code.toLowerCase().includes(search) && !account.name.toLowerCase().includes(search)) {
      return false
    }
    if (query.isPostable !== undefined) {
      const wanted = String(query.isPostable) === 'true'
      const childCount = childCounts.get(account.id) ?? 0
      const postable = account.isPostable && childCount === 0
      if (postable !== wanted) return false
    }
    return true
  })
  const sort = String(query.sort ?? 'code')
  const direction = String(query.order ?? 'asc') === 'desc' ? -1 : 1
  filtered.sort((left, right) => {
    const leftValue = sort === 'name' ? left.name : sort === 'accountType' ? left.accountType : left.code
    const rightValue = sort === 'name' ? right.name : sort === 'accountType' ? right.accountType : right.code
    return leftValue.localeCompare(rightValue) * direction
  })
  const pageItems = filtered.slice(pagination.skip, pagination.skip + pagination.take)
  const items = []
  for (const account of pageItems) {
    items.push(await enrichAccount(account, childCounts))
  }
  return toPaginated(items, pagination.page, pagination.limit, filtered.length)
}

export async function listAccountTree(ctx: AccessContext, organizationId?: string) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_VIEW)
  const orgId = resolveAccountingOrganization(ctx, organizationId)
  const accounts = await listAllAccounts(orgId)
  const childCounts = await listChildAccountIds(orgId)
  const items = []
  for (const account of accounts) {
    items.push(await enrichAccount(account, childCounts))
  }
  return items
}

export async function getAccount(ctx: AccessContext, id: string) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_VIEW)
  return enrichAccount(await loadAccessibleAccount(ctx, id))
}

async function markParentNonPostable(parentAccountId: string, actorUserId: string) {
  await updateAccount(parentAccountId, {
    isPostable: false,
    updatedBy: actorUserId,
  })
}

export async function createAccount(
  ctx: AccessContext,
  body: {
    organizationId?: string
    legalEntityId?: string
    branchId?: string
    code: string
    name: string
    accountType: string
    parentAccountId?: string
    description?: string
    systemRole?: string
    isSystem?: boolean
    isPostable?: boolean
    openingBalance?: string
  },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_MANAGE_ACCOUNTS)
  const organizationId = resolveAccountingOrganization(ctx, body.organizationId)
  if (!body.code?.trim()) throw invalidField('code', 'code is required.')
  if (!body.name?.trim()) throw invalidField('name', 'name is required.')
  if (!body.accountType?.trim()) throw invalidField('accountType', 'accountType is required.')
  const accountType = body.accountType.toUpperCase() as AccountType
  if (!(Object.values(ACCOUNT_TYPES) as string[]).includes(accountType)) {
    throw invalidField('accountType', 'Unsupported account type.')
  }
  const existing = await findAccountByCode(organizationId, body.code)
  if (existing) throw conflict('An account with this code already exists.')
  const matchingName = await findAccountByNameAndType(organizationId, body.name, accountType)
  if (matchingName) throw conflict('An account with this name and type already exists.')
  const openingBalance = body.openingBalance?.trim() || '0.00'
  const allowOpeningBalance =
    accountType === ACCOUNT_TYPES.ASSET ||
    accountType === ACCOUNT_TYPES.LIABILITY ||
    accountType === ACCOUNT_TYPES.EQUITY
  if (openingBalance !== '0.00' && !allowOpeningBalance) {
    throw invalidField('openingBalance', 'Opening balances are permitted only on balance-sheet accounts.')
  }

  // D002 hybrid: API-created accounts are custom unless seeded/system pipeline sets flags.
  const isSystem = false
  if (body.systemRole || body.isSystem) {
    throw invalidField('isSystem', 'System accounts are provisioned via chart seed only.')
  }

  if (body.parentAccountId) {
    const parent = await loadAccessibleAccount(ctx, body.parentAccountId)
    if (parent.organizationId !== organizationId) throw notFound('Parent account was not found.')
    if (parent.status !== ACCOUNT_STATUSES.ACTIVE) {
      throw invalidField('parentAccountId', 'Parent account is archived.')
    }
  }

  const account = await insertAccount({
    organizationId,
    legalEntityId: body.legalEntityId,
    branchId: body.branchId,
    code: body.code.trim().toUpperCase(),
    name: body.name.trim(),
    accountType,
    normalBalance: normalBalanceForType(accountType),
    parentAccountId: body.parentAccountId,
    description: body.description,
    isSystem,
    systemRole: undefined,
    isPostable: body.isPostable !== false,
    status: ACCOUNT_STATUSES.ACTIVE,
    isActive: true,
    openingBalance,
    allowOpeningBalance,
    createdBy: ctx.userId,
  })

  if (body.parentAccountId) {
    await markParentNonPostable(body.parentAccountId, ctx.userId)
  }

  await recordAuditEvent({
    action: AUDIT_ACTIONS.ACCOUNT_CREATE,
    entityType: AUDIT_ENTITY_TYPES.GL_ACCOUNT,
    entityId: account.id,
    actorUserId: ctx.userId,
    organizationId,
    metadata: { code: account.code, kind: 'custom' },
    meta,
  })
  return enrichAccount(account)
}

export async function updateAccountRecord(
  ctx: AccessContext,
  id: string,
  body: Partial<{
    name: string
    description: string
    parentAccountId: string | null
    isActive: boolean
    isPostable: boolean
    expectedVersion: number
  }>,
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_MANAGE_ACCOUNTS)
  const existing = await loadAccessibleAccount(ctx, id)
  if (body.expectedVersion !== undefined && body.expectedVersion !== existing.version) {
    throw conflict('Account was changed by another user. Refresh and try again.')
  }

  if (existing.isSystem) {
    // Protected system accounts: name/description/parent only; never code/type/role.
    if (body.isPostable === false && (await countChildAccounts(existing.id)) === 0) {
      throw invalidField('isPostable', 'Protected system leaf accounts must remain postable.')
    }
  }

  if (body.parentAccountId) {
    const all = await listAllAccounts(existing.organizationId)
    const parentById = new Map(all.map((row) => [row.id, row.parentAccountId]))
    if (wouldCreateAccountCycle(existing.id, body.parentAccountId, parentById)) {
      throw invalidField('parentAccountId', 'Parent account would create a circular hierarchy.')
    }
    const parent = await loadAccessibleAccount(ctx, body.parentAccountId)
    if (parent.status !== ACCOUNT_STATUSES.ACTIVE) {
      throw invalidField('parentAccountId', 'Parent account is archived.')
    }
  }

  const updated = await updateAccount(existing.id, {
    name: body.name?.trim(),
    description: body.description,
    parentAccountId: body.parentAccountId === undefined ? undefined : body.parentAccountId,
    isActive: body.isActive,
    isPostable: body.isPostable,
    updatedBy: ctx.userId,
  })
  if (!updated) throw conflict('Account could not be updated.')

  if (body.parentAccountId) {
    await markParentNonPostable(body.parentAccountId, ctx.userId)
  }

  await recordAuditEvent({
    action: body.isActive === false ? AUDIT_ACTIONS.ACCOUNT_DISABLE : AUDIT_ACTIONS.ACCOUNT_UPDATE,
    entityType: AUDIT_ENTITY_TYPES.GL_ACCOUNT,
    entityId: updated.id,
    actorUserId: ctx.userId,
    organizationId: updated.organizationId,
    metadata: { fields: Object.keys(body), isSystem: updated.isSystem },
    meta,
  })
  return enrichAccount(updated)
}

export async function archiveAccount(ctx: AccessContext, id: string, meta: RequestMeta, reason?: string) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_MANAGE_ACCOUNTS)
  const existing = await loadAccessibleAccount(ctx, id)
  if (existing.status === ACCOUNT_STATUSES.ARCHIVED) return enrichAccount(existing)
  const childCount = await countChildAccounts(existing.id)
  if (childCount > 0) {
    throw conflict('Archive child accounts before archiving a parent account.')
  }
  const updated = await updateAccount(existing.id, {
    status: ACCOUNT_STATUSES.ARCHIVED,
    isActive: false,
    updatedBy: ctx.userId,
  })
  if (!updated) throw conflict('Account could not be archived.')
  await recordAuditEvent({
    action: AUDIT_ACTIONS.ACCOUNT_DISABLE,
    entityType: AUDIT_ENTITY_TYPES.GL_ACCOUNT,
    entityId: updated.id,
    actorUserId: ctx.userId,
    organizationId: updated.organizationId,
    metadata: { reason, status: ACCOUNT_STATUSES.ARCHIVED },
    meta,
  })
  return enrichAccount(updated)
}

export async function deactivateAccount(ctx: AccessContext, id: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_MANAGE_ACCOUNTS)
  const existing = await loadAccessibleAccount(ctx, id)
  if (existing.status === ACCOUNT_STATUSES.INACTIVE) return enrichAccount(existing)
  if (existing.status === ACCOUNT_STATUSES.ARCHIVED) {
    throw conflict('Restore the archived account before changing its active status.')
  }
  const updated = await updateAccount(existing.id, {
    status: ACCOUNT_STATUSES.INACTIVE,
    isActive: false,
    updatedBy: ctx.userId,
  })
  if (!updated) throw conflict('Account could not be deactivated.')
  await recordAuditEvent({
    action: AUDIT_ACTIONS.ACCOUNT_DISABLE,
    entityType: AUDIT_ENTITY_TYPES.GL_ACCOUNT,
    entityId: updated.id,
    actorUserId: ctx.userId,
    organizationId: updated.organizationId,
    metadata: { status: ACCOUNT_STATUSES.INACTIVE },
    meta,
  })
  return enrichAccount(updated)
}

export async function activateAccount(ctx: AccessContext, id: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_MANAGE_ACCOUNTS)
  const existing = await loadAccessibleAccount(ctx, id)
  if (existing.status === ACCOUNT_STATUSES.ACTIVE) return enrichAccount(existing)
  if (existing.status === ACCOUNT_STATUSES.ARCHIVED) {
    return restoreAccount(ctx, id, meta)
  }
  const updated = await updateAccount(existing.id, {
    status: ACCOUNT_STATUSES.ACTIVE,
    isActive: true,
    updatedBy: ctx.userId,
  })
  if (!updated) throw conflict('Account could not be activated.')
  await recordAuditEvent({
    action: AUDIT_ACTIONS.ACCOUNT_UPDATE,
    entityType: AUDIT_ENTITY_TYPES.GL_ACCOUNT,
    entityId: updated.id,
    actorUserId: ctx.userId,
    organizationId: updated.organizationId,
    metadata: { status: ACCOUNT_STATUSES.ACTIVE },
    meta,
  })
  return enrichAccount(updated)
}

export async function restoreAccount(ctx: AccessContext, id: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_MANAGE_ACCOUNTS)
  const existing = await loadAccessibleAccount(ctx, id)
  if (existing.status === ACCOUNT_STATUSES.ACTIVE) return enrichAccount(existing)
  if (existing.parentAccountId) {
    const parent = await loadAccessibleAccount(ctx, existing.parentAccountId)
    if (parent.status !== ACCOUNT_STATUSES.ACTIVE) {
      throw conflict('Restore the parent account before restoring this account.')
    }
  }
  const updated = await updateAccount(existing.id, {
    status: ACCOUNT_STATUSES.ACTIVE,
    isActive: true,
    updatedBy: ctx.userId,
  })
  if (!updated) throw conflict('Account could not be restored.')
  await recordAuditEvent({
    action: AUDIT_ACTIONS.ACCOUNT_UPDATE,
    entityType: AUDIT_ENTITY_TYPES.GL_ACCOUNT,
    entityId: updated.id,
    actorUserId: ctx.userId,
    organizationId: updated.organizationId,
    metadata: { status: ACCOUNT_STATUSES.ACTIVE },
    meta,
  })
  return enrichAccount(updated)
}

/** Seeds default chart + role mappings for a legal entity. Idempotent by role, code, or name. */
export async function seedDefaultChart(
  ctx: AccessContext,
  body: { organizationId?: string; legalEntityId: string },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_MANAGE_ACCOUNTS)
  const organizationId = resolveAccountingOrganization(ctx, body.organizationId)
  const result = await ensureDefaultChartAccounts(organizationId, body.legalEntityId, ctx.userId)
  await recordAuditEvent({
    action: AUDIT_ACTIONS.CHART_SEED,
    entityType: AUDIT_ENTITY_TYPES.GL_ACCOUNT,
    actorUserId: ctx.userId,
    organizationId,
    metadata: { created: result.created, legalEntityId: body.legalEntityId },
    meta,
  })
  return result
}

const VAT_ROLE_SEEDS: Array<{ role: AccountRole; code: string }> = [
  { role: ACCOUNT_ROLES.OUTPUT_VAT, code: '2150' },
  { role: ACCOUNT_ROLES.INPUT_VAT, code: '1270' },
]

/**
 * Invoice posting needs an Output VAT account when the invoice has tax.
 * Existing charts may pre-date the VAT seed rows, so create and map them on demand.
 */
export async function ensureVatAccountsForLegalEntity(
  organizationId: string,
  legalEntityId: string,
  actorUserId: string,
) {
  for (const item of VAT_ROLE_SEEDS) {
    const mapped = await findMappedAccountId(organizationId, legalEntityId, item.role)
    if (mapped) continue
    const seed = DEFAULT_CHART_SEED.find((row) => row.role === item.role)
    if (!seed) continue
    let account =
      (await findAccountByRole(organizationId, item.role)) ??
      (await findAccountByCode(organizationId, seed.code))
    if (!account) {
      const parent = seed.parentCode ? await findAccountByCode(organizationId, seed.parentCode) : null
      try {
        account = await insertAccount({
          organizationId,
          legalEntityId,
          code: seed.code,
          name: seed.name,
          accountType: seed.accountType,
          normalBalance: normalBalanceForType(seed.accountType),
          parentAccountId: parent?.id,
          isSystem: true,
          systemRole: seed.role,
          isPostable: true,
          status: ACCOUNT_STATUSES.ACTIVE,
          isActive: true,
          createdBy: actorUserId,
        })
      } catch {
        account =
          (await findAccountByRole(organizationId, item.role)) ??
          (await findAccountByCode(organizationId, seed.code))
      }
    }
    if (!account) continue
    await upsertAccountMapping({
      organizationId,
      legalEntityId,
      role: item.role,
      accountId: account.id,
      updatedBy: actorUserId,
    })
  }
}

/**
 * D002 allowlisted chart commands — mirrors architecture actions pattern.
 */
export async function runChartOfAccountsAction(
  ctx: AccessContext,
  action: ChartAction | string,
  body: Record<string, unknown>,
  meta: RequestMeta,
) {
  switch (action) {
    case CHART_ACTIONS.CREATE_CUSTOM:
      return createAccount(
        ctx,
        {
          organizationId: body.organizationId as string | undefined,
          legalEntityId: body.legalEntityId as string | undefined,
          branchId: body.branchId as string | undefined,
          code: String(body.code ?? ''),
          name: String(body.name ?? ''),
          accountType: String(body.accountType ?? ''),
          parentAccountId: body.parentAccountId as string | undefined,
          description: body.description as string | undefined,
          isPostable: body.isPostable as boolean | undefined,
          openingBalance: body.openingBalance as string | undefined,
        },
        meta,
      )
    case CHART_ACTIONS.UPDATE:
      if (!body.accountId) throw invalidField('accountId', 'accountId is required.')
      return updateAccountRecord(
        ctx,
        String(body.accountId),
        {
          name: body.name as string | undefined,
          description: body.description as string | undefined,
          parentAccountId: body.parentAccountId as string | null | undefined,
          isPostable: body.isPostable as boolean | undefined,
          expectedVersion: body.expectedVersion as number | undefined,
        },
        meta,
      )
    case CHART_ACTIONS.ARCHIVE:
      if (!body.accountId) throw invalidField('accountId', 'accountId is required.')
      return archiveAccount(ctx, String(body.accountId), meta, body.reason as string | undefined)
    case CHART_ACTIONS.RESTORE:
      if (!body.accountId) throw invalidField('accountId', 'accountId is required.')
      return restoreAccount(ctx, String(body.accountId), meta)
    case CHART_ACTIONS.DEACTIVATE:
      if (!body.accountId) throw invalidField('accountId', 'accountId is required.')
      return deactivateAccount(ctx, String(body.accountId), meta)
    case CHART_ACTIONS.ACTIVATE:
      if (!body.accountId) throw invalidField('accountId', 'accountId is required.')
      return activateAccount(ctx, String(body.accountId), meta)
    case CHART_ACTIONS.SEED:
      if (!body.legalEntityId) throw invalidField('legalEntityId', 'legalEntityId is required.')
      return seedDefaultChart(
        ctx,
        {
          organizationId: body.organizationId as string | undefined,
          legalEntityId: String(body.legalEntityId),
        },
        meta,
      )
    case CHART_ACTIONS.UPSERT_MAPPING:
      return upsertMapping(
        ctx,
        {
          organizationId: body.organizationId as string | undefined,
          legalEntityId: String(body.legalEntityId ?? ''),
          role: String(body.role ?? ''),
          accountId: String(body.accountId ?? ''),
          effectiveFrom: body.effectiveFrom as string | undefined,
        },
        meta,
      )
    default:
      throw invalidField('action', `Unsupported chart action: ${action}`)
  }
}
