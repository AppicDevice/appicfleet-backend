import {
  JOURNAL_APPROVAL_STATUSES,
  JOURNAL_STATUSES,
} from '../../constants/accounting.js'
import { PERMISSIONS } from '../../constants/permissions.js'
import { toPublicEnum } from '../../constants/vehicles.js'
import {
  decideApproval,
  findApprovalByJournalId,
  listPendingApprovals,
  upsertPendingApproval,
} from '../../repositories/accounting/journal-approval.repository.js'
import {
  listJournalLines,
  recordAccountingStatusEvent,
  transitionJournal,
} from '../../repositories/accounting/accounting.repository.js'
import type { AccessContext, RequestMeta } from '../../types/access.js'
import { conflict, invalidField } from '../../utils/httpErrors.js'
import { resolvePagination, toPaginated } from '../../utils/pagination.js'
import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES, recordAuditEvent } from '../audit/audit.service.js'
import { assertPermission } from '../authorization/authorization.service.js'
import { canTransitionJournal, isJournalBalanced, journalDifference } from './accounting-rules.js'
import { loadAccessibleJournal, resolveAccountingOrganization } from './accounting-access.js'
import { toJournalResource } from './accounting.mapper.js'
import { isSensitiveJournal } from './journal-sensitivity.js'
import { postJournal } from './posting.service.js'

export { isSensitiveJournal }

export async function submitJournalForApproval(
  ctx: AccessContext,
  id: string,
  reason: string | undefined,
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_POST)
  const existing = await loadAccessibleJournal(ctx, id)
  if (existing.status !== JOURNAL_STATUSES.DRAFT) {
    throw conflict('Only draft journals can be submitted for approval.')
  }
  const lines = await listJournalLines(existing.id)
  if (!isJournalBalanced(lines)) {
    throw invalidField('lines', `Journal is not balanced. Difference ${journalDifference(lines)}.`)
  }
  if (!isSensitiveJournal(existing)) {
    throw invalidField('status', 'This journal does not require approval. Post it directly.')
  }

  const approval = await upsertPendingApproval({
    organizationId: existing.organizationId,
    legalEntityId: existing.legalEntityId,
    branchId: existing.branchId,
    journalId: existing.id,
    requestedBy: ctx.userId,
    reason,
  })
  if (!approval) throw conflict('Approval request could not be created.')

  const updated = await transitionJournal(existing.id, JOURNAL_STATUSES.DRAFT, JOURNAL_STATUSES.PENDING_APPROVAL, {
    requiresApproval: true,
    approvalId: approval.id,
    updatedBy: ctx.userId,
  })
  if (!updated) throw conflict('Journal could not be submitted for approval.')

  await recordAccountingStatusEvent({
    entityType: 'journal',
    entityId: updated.id,
    organizationId: updated.organizationId,
    branchId: updated.branchId,
    fromStatus: JOURNAL_STATUSES.DRAFT,
    toStatus: JOURNAL_STATUSES.PENDING_APPROVAL,
    reason: reason || 'submitted_for_approval',
    actorUserId: ctx.userId,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.JOURNAL_SUBMIT_APPROVAL,
    entityType: AUDIT_ENTITY_TYPES.JOURNAL_APPROVAL,
    entityId: approval.id,
    actorUserId: ctx.userId,
    organizationId: updated.organizationId,
    branchId: updated.branchId,
    metadata: { journalId: updated.id },
    meta,
  })
  return {
    ...toJournalResource(updated),
    approval: {
      id: approval.id,
      status: toPublicEnum(approval.status),
      reason: approval.reason,
    },
  }
}

export async function approveJournal(ctx: AccessContext, id: string, reason: string | undefined, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_APPROVE)
  const existing = await loadAccessibleJournal(ctx, id)
  if (existing.status !== JOURNAL_STATUSES.PENDING_APPROVAL) {
    throw conflict('Only journals pending approval can be approved.')
  }
  const approval = await findApprovalByJournalId(existing.id)
  if (!approval || approval.status !== JOURNAL_APPROVAL_STATUSES.PENDING) {
    throw conflict('No pending approval was found for this journal.')
  }
  const decided = await decideApproval(
    approval.id,
    JOURNAL_APPROVAL_STATUSES.APPROVED,
    ctx.userId,
    reason,
  )
  if (!decided) throw conflict('Approval could not be decided.')

  await transitionJournal(existing.id, JOURNAL_STATUSES.PENDING_APPROVAL, JOURNAL_STATUSES.DRAFT, {
    approvedAt: new Date(),
    approvedBy: ctx.userId,
    updatedBy: ctx.userId,
  })
  // Move through draft→posted via the central posting engine (validates period + balance).
  const posted = await postJournal(ctx, existing.id, meta, { bypassSensitivityGate: true })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.JOURNAL_APPROVE,
    entityType: AUDIT_ENTITY_TYPES.JOURNAL_APPROVAL,
    entityId: decided.id,
    actorUserId: ctx.userId,
    organizationId: existing.organizationId,
    branchId: existing.branchId,
    metadata: { journalId: existing.id, reason },
    meta,
  })
  return posted
}

export async function rejectJournal(ctx: AccessContext, id: string, reason: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_APPROVE)
  if (!reason.trim()) throw invalidField('reason', 'Rejection reason is required.')
  const existing = await loadAccessibleJournal(ctx, id)
  if (existing.status !== JOURNAL_STATUSES.PENDING_APPROVAL) {
    throw conflict('Only journals pending approval can be rejected.')
  }
  if (!canTransitionJournal(existing.status, JOURNAL_STATUSES.DRAFT)) {
    throw invalidField('status', 'Journal cannot return to draft.')
  }
  const approval = await findApprovalByJournalId(existing.id)
  if (!approval || approval.status !== JOURNAL_APPROVAL_STATUSES.PENDING) {
    throw conflict('No pending approval was found for this journal.')
  }
  const decided = await decideApproval(
    approval.id,
    JOURNAL_APPROVAL_STATUSES.REJECTED,
    ctx.userId,
    reason,
  )
  if (!decided) throw conflict('Approval could not be rejected.')

  const updated = await transitionJournal(existing.id, JOURNAL_STATUSES.PENDING_APPROVAL, JOURNAL_STATUSES.DRAFT, {
    rejectionReason: reason,
    updatedBy: ctx.userId,
  })
  if (!updated) throw conflict('Journal could not be rejected.')
  await recordAccountingStatusEvent({
    entityType: 'journal',
    entityId: updated.id,
    organizationId: updated.organizationId,
    branchId: updated.branchId,
    fromStatus: JOURNAL_STATUSES.PENDING_APPROVAL,
    toStatus: JOURNAL_STATUSES.DRAFT,
    reason,
    actorUserId: ctx.userId,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.JOURNAL_REJECT,
    entityType: AUDIT_ENTITY_TYPES.JOURNAL_APPROVAL,
    entityId: decided.id,
    actorUserId: ctx.userId,
    organizationId: updated.organizationId,
    branchId: updated.branchId,
    metadata: { journalId: updated.id, reason },
    meta,
  })
  return toJournalResource(updated)
}

export async function listJournalApprovals(ctx: AccessContext, query: Record<string, unknown>) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_VIEW)
  const organizationId = resolveAccountingOrganization(ctx, query.organizationId as string | undefined)
  const pagination = resolvePagination(query)
  const page = await listPendingApprovals(organizationId, pagination.skip, pagination.take)
  const items = []
  for (const approval of page.items) {
    try {
      const journal = await loadAccessibleJournal(ctx, approval.journalId)
      items.push({
        id: approval.id,
        status: toPublicEnum(approval.status),
        reason: approval.reason,
        requestedBy: approval.requestedBy,
        createdAt: approval.createdAt.toISOString(),
        journal: toJournalResource(journal),
      })
    } catch {
      // skip inaccessible
    }
  }
  return toPaginated(items, pagination.page, pagination.limit, page.total)
}
