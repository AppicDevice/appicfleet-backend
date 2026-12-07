import {
  CLOSE_CHECKLIST_CODES,
  CLOSE_RUN_STATUSES,
  PERIOD_STATUSES,
  RECONCILIATION_STATUSES,
  RECONCILIATION_TYPES,
  type ReconciliationType,
} from '../../constants/accounting.js'
import { PERMISSIONS } from '../../constants/permissions.js'
import { toPublicEnum } from '../../constants/vehicles.js'
import {
  findFiscalPeriodById,
  recordAccountingStatusEvent,
  transitionFiscalPeriod,
} from '../../repositories/accounting/accounting.repository.js'
import {
  findCloseRunById,
  insertCloseRun,
  insertReconciliation,
  listCloseRuns,
  listReconciliations,
  updateCloseRun,
} from '../../repositories/accounting/close.repository.js'
import type { AccessContext, RequestMeta } from '../../types/access.js'
import { compareMoney, normalizeMoney, subtractMoney } from '../../utils/money.js'
import { conflict, invalidField, notFound } from '../../utils/httpErrors.js'
import { resolvePagination, toPaginated } from '../../utils/pagination.js'
import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES, recordAuditEvent } from '../audit/audit.service.js'
import { assertPermission } from '../authorization/authorization.service.js'
import { canTransitionPeriod } from './accounting-rules.js'
import { loadAccessiblePeriod, resolveAccountingOrganization } from './accounting-access.js'
import { toFiscalPeriodResource } from './accounting.mapper.js'

const CHECKLIST_LABELS: Record<(typeof CLOSE_CHECKLIST_CODES)[number], string> = {
  BANK_RECONCILED: 'Bank reconciliation complete',
  AR_RECONCILED: 'AR subledger reconciled',
  AP_RECONCILED: 'AP subledger reconciled',
  TRIAL_BALANCE_BALANCED: 'Trial balance balanced',
  ACCRUALS_POSTED: 'Period accruals posted',
}

function toCloseRunResource(
  run: NonNullable<Awaited<ReturnType<typeof findCloseRunById>>>,
  reconciliations: Awaited<ReturnType<typeof listReconciliations>> = [],
) {
  return {
    id: run.id,
    organizationId: run.organizationId,
    legalEntityId: run.legalEntityId,
    fiscalPeriodId: run.fiscalPeriodId,
    status: toPublicEnum(run.status),
    checklist: run.checklist,
    checklistComplete: run.checklist.every((row) => row.done),
    submittedAt: run.submittedAt?.toISOString(),
    submittedBy: run.submittedBy,
    approvedAt: run.approvedAt?.toISOString(),
    approvedBy: run.approvedBy,
    completedAt: run.completedAt?.toISOString(),
    lockedPeriod: run.lockedPeriod,
    notes: run.notes,
    createdAt: run.createdAt.toISOString(),
    updatedAt: run.updatedAt.toISOString(),
    reconciliations: reconciliations.map((row) => ({
      id: row.id,
      type: toPublicEnum(row.type),
      label: row.label,
      expectedBalance: row.expectedBalance,
      actualBalance: row.actualBalance,
      variance: row.variance,
      status: toPublicEnum(row.status),
      notes: row.notes,
    })),
  }
}

export async function listFinancialCloseRuns(ctx: AccessContext, query: Record<string, unknown>) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_VIEW)
  const organizationId = resolveAccountingOrganization(ctx, query.organizationId as string | undefined)
  const pagination = resolvePagination(query)
  const page = await listCloseRuns({
    organizationId,
    legalEntityId: query.legalEntityId as string | undefined,
    fiscalPeriodId: query.fiscalPeriodId as string | undefined,
    skip: pagination.skip,
    take: pagination.take,
  })
  const items = []
  for (const run of page.items) {
    items.push(toCloseRunResource(run, await listReconciliations(run.id)))
  }
  return toPaginated(items, pagination.page, pagination.limit, page.total)
}

export async function getFinancialCloseRun(ctx: AccessContext, id: string) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_VIEW)
  const run = await findCloseRunById(id)
  if (!run) throw notFound('Close run was not found.')
  return toCloseRunResource(run, await listReconciliations(run.id))
}

export async function startFinancialClose(
  ctx: AccessContext,
  body: { organizationId?: string; legalEntityId: string; fiscalPeriodId: string; notes?: string },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_MANAGE_CLOSE)
  const organizationId = resolveAccountingOrganization(ctx, body.organizationId)
  const period = await loadAccessiblePeriod(ctx, body.fiscalPeriodId)
  if (period.organizationId !== organizationId || period.legalEntityId !== body.legalEntityId) {
    throw notFound('Fiscal period was not found.')
  }
  if (period.status === PERIOD_STATUSES.LOCKED) {
    throw conflict('Period is already locked.')
  }

  const run = await insertCloseRun({
    organizationId,
    legalEntityId: body.legalEntityId,
    fiscalPeriodId: body.fiscalPeriodId,
    notes: body.notes,
    createdBy: ctx.userId,
    checklist: CLOSE_CHECKLIST_CODES.map((code) => ({
      code,
      label: CHECKLIST_LABELS[code],
      done: false,
    })),
  })
  await updateCloseRun(run.id, { status: CLOSE_RUN_STATUSES.IN_PROGRESS, updatedBy: ctx.userId })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.CLOSE_RUN_CREATE,
    entityType: AUDIT_ENTITY_TYPES.CLOSE_RUN,
    entityId: run.id,
    actorUserId: ctx.userId,
    organizationId,
    metadata: { fiscalPeriodId: body.fiscalPeriodId },
    meta,
  })
  return getFinancialCloseRun(ctx, run.id)
}

export async function updateCloseChecklist(
  ctx: AccessContext,
  id: string,
  body: { code: string; done: boolean; notes?: string },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_MANAGE_CLOSE)
  const run = await findCloseRunById(id)
  if (!run) throw notFound('Close run was not found.')
  if (
    run.status !== CLOSE_RUN_STATUSES.DRAFT &&
    run.status !== CLOSE_RUN_STATUSES.IN_PROGRESS
  ) {
    throw conflict('Checklist can only change while the close run is in progress.')
  }
  const checklist = run.checklist.map((row) =>
    row.code === body.code ? { ...row, done: body.done, notes: body.notes ?? row.notes } : row,
  )
  if (!checklist.some((row) => row.code === body.code)) {
    throw invalidField('code', 'Unknown checklist item.')
  }
  await updateCloseRun(run.id, {
    checklist,
    status: CLOSE_RUN_STATUSES.IN_PROGRESS,
    updatedBy: ctx.userId,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.CLOSE_RUN_UPDATE,
    entityType: AUDIT_ENTITY_TYPES.CLOSE_RUN,
    entityId: run.id,
    actorUserId: ctx.userId,
    organizationId: run.organizationId,
    metadata: { code: body.code, done: body.done },
    meta,
  })
  return getFinancialCloseRun(ctx, run.id)
}

export async function addCloseReconciliation(
  ctx: AccessContext,
  id: string,
  body: {
    type: string
    label: string
    expectedBalance: string
    actualBalance: string
    notes?: string
  },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_MANAGE_CLOSE)
  const run = await findCloseRunById(id)
  if (!run) throw notFound('Close run was not found.')
  const type = body.type.toUpperCase() as ReconciliationType
  if (!(Object.values(RECONCILIATION_TYPES) as string[]).includes(type)) {
    throw invalidField('type', 'Unsupported reconciliation type.')
  }
  const expected = normalizeMoney(body.expectedBalance)
  const actual = normalizeMoney(body.actualBalance)
  const variance = subtractMoney(expected, actual, true)
  const status =
    compareMoney(variance, '0.00') === 0
      ? RECONCILIATION_STATUSES.MATCHED
      : RECONCILIATION_STATUSES.VARIANCE
  await insertReconciliation({
    organizationId: run.organizationId,
    closeRunId: run.id,
    fiscalPeriodId: run.fiscalPeriodId,
    type,
    label: body.label.trim(),
    expectedBalance: expected,
    actualBalance: actual,
    variance,
    status,
    notes: body.notes,
    createdBy: ctx.userId,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.CLOSE_RUN_UPDATE,
    entityType: AUDIT_ENTITY_TYPES.CLOSE_RUN,
    entityId: run.id,
    actorUserId: ctx.userId,
    organizationId: run.organizationId,
    metadata: { reconciliationType: type, variance },
    meta,
  })
  return getFinancialCloseRun(ctx, run.id)
}

export async function submitFinancialClose(ctx: AccessContext, id: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_MANAGE_CLOSE)
  const run = await findCloseRunById(id)
  if (!run) throw notFound('Close run was not found.')
  if (!run.checklist.every((row) => row.done)) {
    throw conflict('Complete every close checklist item before submit.')
  }
  const reconciliations = await listReconciliations(run.id)
  if (reconciliations.length === 0) {
    throw conflict('Add at least one reconciliation before submit.')
  }
  if (reconciliations.some((row) => row.status === RECONCILIATION_STATUSES.VARIANCE)) {
    throw conflict('Resolve reconciliation variances before submit.')
  }
  await updateCloseRun(run.id, {
    status: CLOSE_RUN_STATUSES.PENDING_APPROVAL,
    submittedAt: new Date(),
    submittedBy: ctx.userId,
    updatedBy: ctx.userId,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.CLOSE_RUN_UPDATE,
    entityType: AUDIT_ENTITY_TYPES.CLOSE_RUN,
    entityId: run.id,
    actorUserId: ctx.userId,
    organizationId: run.organizationId,
    metadata: { status: CLOSE_RUN_STATUSES.PENDING_APPROVAL },
    meta,
  })
  return getFinancialCloseRun(ctx, run.id)
}

/** Approve close: close period if still open, then lock it (D010). */
export async function approveFinancialClose(
  ctx: AccessContext,
  id: string,
  reason: string | undefined,
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_MANAGE_CLOSE)
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_CLOSE_PERIOD)
  const run = await findCloseRunById(id)
  if (!run) throw notFound('Close run was not found.')
  if (run.status !== CLOSE_RUN_STATUSES.PENDING_APPROVAL) {
    throw conflict('Only submitted close runs can be approved.')
  }
  const period = await findFiscalPeriodById(run.fiscalPeriodId)
  if (!period) throw notFound('Fiscal period was not found.')

  if (period.status === PERIOD_STATUSES.OPEN) {
    const closed = await transitionFiscalPeriod(period.id, PERIOD_STATUSES.OPEN, PERIOD_STATUSES.CLOSED, {
      closedAt: new Date(),
      closedBy: ctx.userId,
      closeReason: reason || 'Approved financial close',
    })
    if (!closed) throw conflict('Period could not be closed.')
  }

  const locked = await transitionFiscalPeriod(
    period.id,
    PERIOD_STATUSES.CLOSED,
    PERIOD_STATUSES.LOCKED,
    {},
  )
  if (!locked) {
    const current = await findFiscalPeriodById(period.id)
    if (current?.status !== PERIOD_STATUSES.LOCKED) {
      throw conflict('Period could not be locked.')
    }
  }

  await updateCloseRun(run.id, {
    status: CLOSE_RUN_STATUSES.COMPLETED,
    approvedAt: new Date(),
    approvedBy: ctx.userId,
    completedAt: new Date(),
    lockedPeriod: true,
    updatedBy: ctx.userId,
  })
  await recordAccountingStatusEvent({
    entityType: 'fiscal_period',
    entityId: period.id,
    organizationId: period.organizationId,
    fromStatus: PERIOD_STATUSES.CLOSED,
    toStatus: PERIOD_STATUSES.LOCKED,
    reason: reason || 'close_approved',
    actorUserId: ctx.userId,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.CLOSE_RUN_APPROVE,
    entityType: AUDIT_ENTITY_TYPES.CLOSE_RUN,
    entityId: run.id,
    actorUserId: ctx.userId,
    organizationId: run.organizationId,
    metadata: { fiscalPeriodId: period.id, locked: true },
    meta,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.PERIOD_LOCK,
    entityType: AUDIT_ENTITY_TYPES.FISCAL_PERIOD,
    entityId: period.id,
    actorUserId: ctx.userId,
    organizationId: period.organizationId,
    metadata: { closeRunId: run.id },
    meta,
  })
  return getFinancialCloseRun(ctx, run.id)
}

export async function unlockFiscalPeriod(
  ctx: AccessContext,
  periodId: string,
  reason: string,
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_REOPEN_PERIOD)
  if (!reason.trim()) throw invalidField('reason', 'Unlock reason is required.')
  const existing = await loadAccessiblePeriod(ctx, periodId)
  if (existing.status !== PERIOD_STATUSES.LOCKED) {
    throw conflict('Only locked periods can be unlocked.')
  }
  if (!canTransitionPeriod(existing.status, PERIOD_STATUSES.OPEN)) {
    throw invalidField('status', 'Period cannot unlock to open.')
  }
  const unlocked = await transitionFiscalPeriod(existing.id, PERIOD_STATUSES.LOCKED, PERIOD_STATUSES.OPEN, {
    reopenedAt: new Date(),
    reopenedBy: ctx.userId,
    reopenReason: reason,
  })
  if (!unlocked) throw conflict('Period could not be unlocked.')
  await recordAccountingStatusEvent({
    entityType: 'fiscal_period',
    entityId: unlocked.id,
    organizationId: unlocked.organizationId,
    fromStatus: PERIOD_STATUSES.LOCKED,
    toStatus: PERIOD_STATUSES.OPEN,
    reason,
    actorUserId: ctx.userId,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.PERIOD_UNLOCK,
    entityType: AUDIT_ENTITY_TYPES.FISCAL_PERIOD,
    entityId: unlocked.id,
    actorUserId: ctx.userId,
    organizationId: unlocked.organizationId,
    metadata: { reason },
    meta,
  })
  return toFiscalPeriodResource(unlocked)
}
