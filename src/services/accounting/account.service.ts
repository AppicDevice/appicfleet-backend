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
  findAccountByRole,
  findMappedAccountId,
  insertAccount,
  listAccounts,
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
  const pagination = resolvePagination(query)
  const page = await listAccounts({
    organizationId,
    skip: pagination.skip,
    take: pagination.take,
    search: query.search as string | undefined,
    accountType: query.accountType ? (String(query.accountType).toUpperCase() as AccountType) : undefined,
    isActive: query.isActive === undefined ? undefined : String(query.isActive) === 'true',
    sort: (query.sort as 'code') ?? 'code',
    order: (query.order as 'asc' | 'desc') ?? 'asc',
  })
  const childCounts = await listChildAccountIds(organizationId)
  const items = []
  for (const account of page.items) {
    if (query.status) {
      const wanted = String(query.status).toUpperCase() as AccountStatus
      if (account.status !== wanted) continue
    }
    if (query.isPostable !== undefined) {
      const wanted = String(query.isPostable) === 'true'
      const childCount = childCounts.get(account.id) ?? 0
      const postable = account.isPostable && childCount === 0
      if (postable !== wanted) continue
    }
    items.push(await enrichAccount(account, childCounts))
  }
  return toPaginated(items, pagination.page, pagination.limit, page.total)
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
    code: string
    name: string
    accountType: string
    parentAccountId?: string
    description?: string
    systemRole?: string
    isSystem?: boolean
    isPostable?: boolean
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

/** Seeds default chart + role mappings for a legal entity. Idempotent by account code. */
export async function seedDefaultChart(
  ctx: AccessContext,
  body: { organizationId?: string; legalEntityId: string },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_MANAGE_ACCOUNTS)
  const organizationId = resolveAccountingOrganization(ctx, body.organizationId)
  const codeToId = new Map<string, string>()
  const parentCodes = new Set(
    DEFAULT_CHART_SEED.map((seed) => seed.parentCode).filter((code): code is string => Boolean(code)),
  )
  let created = 0

  for (const seed of DEFAULT_CHART_SEED) {
    const existing = await findAccountByCode(organizationId, seed.code)
    if (existing) {
      codeToId.set(seed.code, existing.id)
      continue
    }
    const parentAccountId = seed.parentCode ? codeToId.get(seed.parentCode) : undefined
    const isHeader = parentCodes.has(seed.code) || !seed.role
    const account = await insertAccount({
      organizationId,
      legalEntityId: body.legalEntityId,
      code: seed.code,
      name: seed.name,
      accountType: seed.accountType,
      normalBalance: normalBalanceForType(seed.accountType),
      parentAccountId,
      isSystem: Boolean(seed.role),
      systemRole: seed.role,
      isPostable: !isHeader || Boolean(seed.role),
      status: ACCOUNT_STATUSES.ACTIVE,
      isActive: true,
      createdBy: ctx.userId,
    })
    codeToId.set(seed.code, account.id)
    created += 1
    if (seed.role) {
      await upsertAccountMapping({
        organizationId,
        legalEntityId: body.legalEntityId,
        role: seed.role,
        accountId: account.id,
        updatedBy: ctx.userId,
      })
    }
  }

  // Ensure every parent of a seeded child is non-postable.
  for (const seed of DEFAULT_CHART_SEED) {
    if (!seed.parentCode) continue
    const parentId = codeToId.get(seed.parentCode)
    if (parentId) await markParentNonPostable(parentId, ctx.userId)
  }

  await recordAuditEvent({
    action: AUDIT_ACTIONS.CHART_SEED,
    entityType: AUDIT_ENTITY_TYPES.GL_ACCOUNT,
    actorUserId: ctx.userId,
    organizationId,
    metadata: { created, legalEntityId: body.legalEntityId },
    meta,
  })
  return { created, total: DEFAULT_CHART_SEED.length }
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
          code: String(body.code ?? ''),
          name: String(body.name ?? ''),
          accountType: String(body.accountType ?? ''),
          parentAccountId: body.parentAccountId as string | undefined,
          description: body.description as string | undefined,
          isPostable: body.isPostable as boolean | undefined,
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
