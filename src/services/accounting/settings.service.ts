import { ACCOUNT_ROLES, ACCOUNT_STATUSES, type AccountRole } from '../../constants/accounting.js'
import { PERMISSIONS } from '../../constants/permissions.js'
import { toPublicEnum } from '../../constants/vehicles.js'
import {
  findAccountById,
  listAccountMappings,
  listJournals,
  listFiscalPeriods,
  upsertAccountMapping,
} from '../../repositories/accounting/accounting.repository.js'
import type { AccessContext, RequestMeta } from '../../types/access.js'
import { addMoney } from '../../utils/money.js'
import { invalidField, notFound } from '../../utils/httpErrors.js'
import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES, recordAuditEvent } from '../audit/audit.service.js'
import { assertPermission } from '../authorization/authorization.service.js'
import { resolveAccountingOrganization } from './accounting-access.js'

export async function listMappings(
  ctx: AccessContext,
  query: {
    organizationId?: string
    legalEntityId: string
    asOf?: string
    includeHistory?: boolean
  },
) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_VIEW)
  const organizationId = resolveAccountingOrganization(ctx, query.organizationId)
  const asOf = query.asOf ? new Date(query.asOf) : new Date()
  const rows = await listAccountMappings(organizationId, query.legalEntityId, {
    asOf,
    includeHistory: Boolean(query.includeHistory),
  })

  const items = []
  for (const row of rows) {
    const account = await findAccountById(row.accountId)
    items.push({
      id: row.id,
      organizationId: row.organizationId,
      legalEntityId: row.legalEntityId,
      role: toPublicEnum(row.role),
      accountId: row.accountId,
      accountCode: account?.code,
      accountName: account?.name,
      accountStatus: account ? toPublicEnum(account.status) : undefined,
      effectiveFrom: row.effectiveFrom ? new Date(row.effectiveFrom).toISOString() : new Date(0).toISOString(),
      effectiveTo: row.effectiveTo ? new Date(row.effectiveTo).toISOString() : undefined,
      version: row.version,
      isCurrent: !row.effectiveTo || new Date(row.effectiveTo).getTime() > asOf.getTime(),
      createdAt: row.createdAt ? new Date(row.createdAt).toISOString() : new Date(0).toISOString(),
      updatedAt: row.updatedAt ? new Date(row.updatedAt).toISOString() : new Date(0).toISOString(),
    })
  }
  return items
}

export async function upsertMapping(
  ctx: AccessContext,
  body: {
    organizationId?: string
    legalEntityId: string
    role: string
    accountId: string
    effectiveFrom?: string
  },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_MANAGE_ACCOUNTS)
  const organizationId = resolveAccountingOrganization(ctx, body.organizationId)
  if (!body.legalEntityId) throw invalidField('legalEntityId', 'legalEntityId is required.')
  if (!body.accountId) throw invalidField('accountId', 'accountId is required.')
  const role = body.role.toUpperCase() as AccountRole
  if (!(Object.values(ACCOUNT_ROLES) as string[]).includes(role)) {
    throw invalidField('role', 'Unsupported account role.')
  }
  const account = await findAccountById(body.accountId)
  if (!account || account.organizationId !== organizationId) throw notFound('Account was not found.')
  if (account.status !== ACCOUNT_STATUSES.ACTIVE || !account.isActive) {
    throw invalidField('accountId', 'Cannot map an archived account.')
  }
  if (!account.isPostable) {
    throw invalidField('accountId', 'Cannot map a non-postable parent account.')
  }

  const effectiveFrom = body.effectiveFrom ? new Date(body.effectiveFrom) : new Date()
  if (Number.isNaN(effectiveFrom.getTime())) {
    throw invalidField('effectiveFrom', 'effectiveFrom must be a valid date.')
  }

  const mapping = await upsertAccountMapping({
    organizationId,
    legalEntityId: body.legalEntityId,
    role,
    accountId: body.accountId,
    updatedBy: ctx.userId,
    effectiveFrom,
  })

  await recordAuditEvent({
    action: AUDIT_ACTIONS.MAPPING_UPDATE,
    entityType: AUDIT_ENTITY_TYPES.ACCOUNT_MAPPING,
    entityId: mapping.id,
    actorUserId: ctx.userId,
    organizationId,
    metadata: {
      role,
      accountId: body.accountId,
      effectiveFrom: mapping.effectiveFrom.toISOString(),
      version: mapping.version,
    },
    meta,
  })

  return {
    id: mapping.id,
    organizationId: mapping.organizationId,
    legalEntityId: mapping.legalEntityId,
    role: toPublicEnum(role),
    accountId: mapping.accountId,
    accountCode: account.code,
    accountName: account.name,
    effectiveFrom: mapping.effectiveFrom.toISOString(),
    effectiveTo: mapping.effectiveTo?.toISOString(),
    version: mapping.version,
    isCurrent: true,
  }
}

export async function getAccountingOverview(
  ctx: AccessContext,
  query: { organizationId?: string; legalEntityId?: string },
) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_VIEW)
  const organizationId = resolveAccountingOrganization(ctx, query.organizationId)
  const periods = await listFiscalPeriods(organizationId, query.legalEntityId)
  const openPeriod = periods.find((period) => period.status === 'OPEN')
  const recent = await listJournals({
    organizationId,
    legalEntityId: query.legalEntityId,
    skip: 0,
    take: 8,
    sort: 'createdAt',
    order: 'desc',
  })
  const posted = recent.items.filter((row) => row.status === 'POSTED')
  return {
    currentPeriod: openPeriod
      ? {
          id: openPeriod.id,
          name: openPeriod.name,
          status: toPublicEnum(openPeriod.status),
          startDate: openPeriod.startDate.toISOString(),
          endDate: openPeriod.endDate.toISOString(),
        }
      : null,
    recentJournals: recent.items.map((row) => ({
      id: row.id,
      journalNumber: row.journalNumber,
      description: row.description,
      status: toPublicEnum(row.status),
      totalDebit: row.totalDebit,
      totalCredit: row.totalCredit,
      accountingDate: row.accountingDate.toISOString(),
    })),
    periodPostedDebit: posted.reduce((sum, row) => addMoney(sum, row.totalDebit), '0.00'),
    periodPostedCredit: posted.reduce((sum, row) => addMoney(sum, row.totalCredit), '0.00'),
    openPeriodCount: periods.filter((period) => period.status === 'OPEN').length,
    closedPeriodCount: periods.filter((period) => period.status === 'CLOSED').length,
  }
}
