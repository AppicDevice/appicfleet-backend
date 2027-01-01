import { PERMISSIONS } from '../../constants/permissions.js'
import { USER_STATUSES } from '../../constants/roles.js'
import { DOC_STATUSES, PAYMENT_STATUSES, DEPOSIT_STATUSES } from '../../constants/finance.js'
import { PAYROLL_RUN_STATUSES } from '../../constants/payroll.js'
import { Deposit, Invoice, Payment } from '../../models/finance.model.js'
import { PayrollRunModel } from '../../models/payroll.model.js'
import {
  claimDueOutboxEvents,
  enqueueOutboxEvent,
  listFailedOutboxEvents,
  markOutboxFailed,
  markOutboxProcessed,
  requeueOutboxEvent,
} from '../../repositories/platform/platform.repository.js'
import { toObjectId } from '../../repositories/object-id.js'
import type { AccessContext, RequestMeta } from '../../types/access.js'
import { notFound } from '../../utils/httpErrors.js'
import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES, recordAuditEvent } from '../audit/audit.service.js'
import { assertPermission } from '../authorization/authorization.service.js'
import { postFromOperationalSource, type SourcePostBody } from '../accounting/source-posting.service.js'
import { logger } from '../../lib/logger/index.js'

export const ACCOUNTING_SOURCE_POST = 'accounting.source.post'
export const INTEGRATION_FAILURE = 'integration.failure'

function workerContext(organizationId: string, actorUserId: string): AccessContext {
  return {
    userId: actorUserId,
    organizationId,
    permissions: new Set([PERMISSIONS.ACCOUNTING_CREATE, PERMISSIONS.ACCOUNTING_POST, PERMISSIONS.PLATFORM_MANAGE]),
    roleCodes: ['ORG_ADMIN'],
    branchIds: [],
    legalEntityIds: [],
    accessAllBranches: true,
    accessAllOrganizations: false,
    status: USER_STATUSES.ACTIVE,
  }
}

function asSourceBody(payload: Record<string, unknown>): SourcePostBody {
  const accountingDate = payload.accountingDate
  return {
    ...(payload as unknown as SourcePostBody),
    accountingDate: accountingDate instanceof Date ? accountingDate : new Date(String(accountingDate)),
  }
}

export async function recordIntegrationFailure(input: {
  organizationId: string
  actorUserId: string
  correlationId?: string
  sourceModule: string
  workflow: string
  aggregateType: string
  aggregateId: string
  idempotencyKey: string
  reason: string
  recoveryHint: string
  payload?: Record<string, unknown>
  retryable?: boolean
}) {
  const event = await enqueueOutboxEvent({
    organizationId: input.organizationId,
    eventType: input.retryable ? ACCOUNTING_SOURCE_POST : INTEGRATION_FAILURE,
    aggregateType: input.aggregateType,
    aggregateId: input.aggregateId,
    payload: input.payload ?? {},
    idempotencyKey: input.idempotencyKey,
    correlationId: input.correlationId,
    sourceModule: input.sourceModule,
    workflow: input.workflow,
    recoveryHint: input.recoveryHint,
    actorUserId: input.actorUserId,
  })
  if (event.status !== 'processed') await markOutboxFailed(event.id, input.reason)
  logger.warn('Integration failed', {
    module: 'integration',
    sourceModule: input.sourceModule,
    workflow: input.workflow,
    aggregateId: input.aggregateId,
    correlationId: input.correlationId,
    reason: input.reason,
  })
  return event
}

export async function processDueOutboxEvents() {
  const claimed = await claimDueOutboxEvents(20)
  for (const event of claimed) {
    try {
      if (event.eventType === ACCOUNTING_SOURCE_POST) {
        const organizationId = event.organizationId
        if (!organizationId) throw new Error('Outbox event is missing organizationId.')
        const actorUserId = event.actorUserId
        if (!actorUserId) throw new Error('Outbox event is missing actorUserId.')
        const journal = await postFromOperationalSource(
          workerContext(organizationId, actorUserId),
          asSourceBody(event.payload),
          { correlationId: event.correlationId ?? undefined },
          { trustOperationalCaller: true },
        )
        await markOutboxProcessed(event.id)
        await recordAuditEvent({
          action: AUDIT_ACTIONS.INTEGRATION_RETRY,
          entityType: AUDIT_ENTITY_TYPES.INTEGRATION,
          entityId: event.id,
          actorUserId,
          organizationId,
          metadata: { journalId: journal.id, idempotencyKey: event.idempotencyKey },
          meta: { correlationId: event.correlationId ?? undefined },
        })
      } else {
        await markOutboxProcessed(event.id)
      }
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'Integration retry failed'
      const updated = await markOutboxFailed(event.id, reason)
      if (updated?.status === 'dead') {
        await recordAuditEvent({
          action: AUDIT_ACTIONS.INTEGRATION_DEAD,
          entityType: AUDIT_ENTITY_TYPES.INTEGRATION,
          entityId: event.id,
          actorUserId: event.actorUserId ?? '000000000000000000000000',
          organizationId: event.organizationId,
          metadata: { reason, recoveryHint: event.recoveryHint },
          meta: { correlationId: event.correlationId ?? undefined },
        })
      }
    }
  }
  return { processed: claimed.length }
}

export async function listIntegrationFailures(
  ctx: AccessContext,
  query: { page?: number; pageSize?: number; organizationId?: string },
) {
  assertPermission(ctx, PERMISSIONS.PLATFORM_VIEW)
  const organizationId = ctx.accessAllOrganizations ? query.organizationId : (ctx.organizationId ?? undefined)
  return listFailedOutboxEvents({
    organizationId,
    page: query.page ?? 1,
    pageSize: Math.min(query.pageSize ?? 50, 100),
  })
}

export async function retryIntegrationFailure(ctx: AccessContext, id: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.PLATFORM_MANAGE)
  const updated = await requeueOutboxEvent(id)
  if (!updated) throw notFound('Integration failure was not found.')
  if (updated.eventType !== ACCOUNTING_SOURCE_POST) {
    await markOutboxFailed(updated.id, 'Re-run the original business action to recover this integration.')
    return {
      ...updated,
      status: 'failed',
      recoveryHint:
        updated.recoveryHint ??
        'Re-run the original business action. Retrying this record does not post a journal by itself.',
    }
  }
  await recordAuditEvent({
    action: AUDIT_ACTIONS.INTEGRATION_RETRY,
    entityType: AUDIT_ENTITY_TYPES.INTEGRATION,
    entityId: id,
    actorUserId: ctx.userId,
    organizationId: ctx.organizationId,
    metadata: { idempotencyKey: updated.idempotencyKey },
    meta,
  })
  await processDueOutboxEvents()
  return updated
}

export async function reconcileLedgerLinks(ctx: AccessContext, organizationId?: string) {
  assertPermission(ctx, PERMISSIONS.PLATFORM_VIEW)
  const orgId = toObjectId(organizationId ?? ctx.organizationId ?? '')
  if (!orgId) return { items: [] as Array<Record<string, string>> }
  const [invoices, payments, deposits, payroll] = await Promise.all([
    Invoice.find({
      organizationId: orgId,
      status: DOC_STATUSES.POSTED,
      $or: [{ accountingJournalId: { $exists: false } }, { accountingJournalId: null }],
    })
      .select('_id documentNumber')
      .limit(100)
      .lean(),
    Payment.find({
      organizationId: orgId,
      status: PAYMENT_STATUSES.COMPLETED,
      $or: [{ accountingJournalId: { $exists: false } }, { accountingJournalId: null }],
    })
      .select('_id paymentNumber')
      .limit(100)
      .lean(),
    Deposit.find({
      organizationId: orgId,
      status: { $in: [DEPOSIT_STATUSES.HELD, DEPOSIT_STATUSES.PARTIALLY_APPLIED, DEPOSIT_STATUSES.APPLIED] },
      $or: [{ accountingJournalId: { $exists: false } }, { accountingJournalId: null }],
    })
      .select('_id depositNumber')
      .limit(100)
      .lean(),
    PayrollRunModel.find({
      organizationId: orgId,
      status: { $in: [PAYROLL_RUN_STATUSES.POSTED, PAYROLL_RUN_STATUSES.PAID, PAYROLL_RUN_STATUSES.RECONCILED] },
      $or: [{ accountingJournalId: { $exists: false } }, { accountingJournalId: null }],
    })
      .select('_id')
      .limit(100)
      .lean(),
  ])
  return {
    items: [
      ...invoices.map((row) => ({
        source: 'invoice',
        id: String(row._id),
        number: String(row.documentNumber ?? row._id),
        recovery: 'Re-post the invoice. The ledger key invoice.posted:{id} prevents a duplicate journal.',
      })),
      ...payments.map((row) => ({
        source: 'payment',
        id: String(row._id),
        number: String(row.paymentNumber ?? row._id),
        recovery: 'Complete the payment again. The payment journal key is reused on retry.',
      })),
      ...deposits.map((row) => ({
        source: 'deposit',
        id: String(row._id),
        number: String(row.depositNumber ?? row._id),
        recovery: 'Re-run deposit collection. Deposit posting is idempotent by deposit id.',
      })),
      ...payroll.map((row) => ({
        source: 'payroll',
        id: String(row._id),
        number: String(row._id),
        recovery: 'Post the payroll run again. Accrual uses payroll:accrual:{runId}.',
      })),
    ],
  }
}
