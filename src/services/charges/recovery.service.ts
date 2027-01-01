import { DEFAULT_ADMIN_FEE, FINE_STATUSES, TOLL_STATUSES } from '../../constants/charges.js'
import { CHARGE_KINDS } from '../../constants/contracts.js'
import { INVOICE_KINDS, INVOICE_LINE_SOURCES } from '../../constants/finance.js'
import { PERMISSIONS } from '../../constants/permissions.js'
import {
  findRecoveryBySource,
  insertDispute,
  insertRecovery,
  listDisputes,
  recordChargeStatusEvent,
  transitionFine,
  transitionToll,
  updateDispute,
  updateFine,
  updateToll,
} from '../../repositories/charges/charges.repository.js'
import { findChargeBySource, insertCharge } from '../../repositories/contracts/contract.repository.js'
import { findInvoiceLineBySource } from '../../repositories/finance/finance.repository.js'
import { emitAccountingSourceEvent } from '../../repositories/procurement/procurement.repository.js'
import type { AccessContext, RequestMeta } from '../../types/access.js'
import { conflict } from '../../utils/httpErrors.js'
import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES, recordAuditEvent } from '../audit/audit.service.js'
import { assertPermission } from '../authorization/authorization.service.js'
import { loadAccessibleFine, loadAccessibleToll } from './charges-access.js'
import { calculateRecoveryAmount } from './charges-rules.js'
import { syncChargeRecoveryFromInvoice } from './recovery-collection.service.js'

type RecoverBody = {
  policy?: 'EXACT' | 'EXACT_PLUS_ADMIN'
  adminFee?: string
}

const CHARGEABLE_FINE = new Set<string>([FINE_STATUSES.APPROVED, FINE_STATUSES.RECOVERY_PENDING, FINE_STATUSES.CHARGED])
const CHARGEABLE_TOLL = new Set<string>([TOLL_STATUSES.APPROVED, TOLL_STATUSES.RECOVERY_PENDING, TOLL_STATUSES.CHARGED])
const INVOICEABLE_FINE = new Set<string>([FINE_STATUSES.CHARGED, FINE_STATUSES.RECOVERY_PENDING])
const INVOICEABLE_TOLL = new Set<string>([TOLL_STATUSES.CHARGED, TOLL_STATUSES.RECOVERY_PENDING])

export async function recoverFine(ctx: AccessContext, id: string, body: RecoverBody, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.FINE_RECOVER)
  const fine = await loadAccessibleFine(ctx, id)
  if (!CHARGEABLE_FINE.has(fine.status)) {
    throw conflict('Only approved fines can be charged to the customer.')
  }
  if (!fine.contractId || !fine.customerId) throw conflict('Fine has no assigned contract/customer.')

  const existing = await findRecoveryBySource(fine.organizationId, 'FINE', fine.id)
  if (existing) {
    return {
      id: String(existing._id),
      sourceKind: 'fine',
      sourceId: fine.id,
      recoveryAmount: String(existing.recoveryAmount),
      contractChargeId: existing.contractChargeId ? String(existing.contractChargeId) : undefined,
      duplicate: true,
    }
  }

  const policy = body.policy ?? 'EXACT'
  const money = calculateRecoveryAmount(fine.amount, policy, body.adminFee ?? DEFAULT_ADMIN_FEE)
  const idempotencyKey = `fine.recovery:${fine.id}`

  if (fine.status !== FINE_STATUSES.CHARGED) {
    const pending = await transitionFine(fine.id, fine.status, FINE_STATUSES.RECOVERY_PENDING, {})
    if (!pending && fine.status !== FINE_STATUSES.RECOVERY_PENDING) {
      throw conflict('Fine could not enter recovery.')
    }
  }

  const existingCharge = await findChargeBySource(fine.contractId, CHARGE_KINDS.FINE_RECOVERY, fine.id)
  const charge = existingCharge
    ? { _id: existingCharge.id }
    : await insertCharge({
        contractId: fine.contractId,
        organizationId: fine.organizationId,
        kind: CHARGE_KINDS.FINE_RECOVERY,
        sourceId: fine.id,
        currency: fine.currency,
        unitAmount: money.recoveryAmount,
        quantityDays: 1,
        totalAmount: money.recoveryAmount,
        rateType: 'FIXED',
        periodStart: fine.eventAt,
        periodEnd: fine.eventAt,
        createdBy: ctx.userId,
      })

  const recovery = await insertRecovery({
    organizationId: fine.organizationId,
    legalEntityId: fine.legalEntityId,
    branchId: fine.branchId,
    sourceKind: 'FINE',
    sourceId: fine.id,
    contractId: fine.contractId,
    customerId: fine.customerId,
    vehicleId: fine.vehicleId,
    currency: fine.currency,
    authorityAmount: fine.amount,
    recoveryAmount: money.recoveryAmount,
    adminFee: money.adminFee,
    policy,
    contractChargeId: String(charge._id),
    status: 'CHARGED',
    idempotencyKey,
    createdBy: ctx.userId,
  })

  await updateFine(fine.id, {
    status: FINE_STATUSES.CHARGED,
    recoveryId: String(recovery!._id),
    recoveryAmount: money.recoveryAmount,
    contractChargeId: String(charge._id),
    collectedAmount: '0.00',
    outstandingAmount: money.recoveryAmount,
  })
  await recordChargeStatusEvent({
    entityType: 'fine',
    entityId: fine.id,
    organizationId: fine.organizationId,
    branchId: fine.branchId,
    fromStatus: fine.status,
    toStatus: FINE_STATUSES.CHARGED,
    reason: 'charged',
    actorUserId: ctx.userId,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.FINE_RECOVER,
    entityType: AUDIT_ENTITY_TYPES.FINE,
    entityId: fine.id,
    actorUserId: ctx.userId,
    organizationId: fine.organizationId,
    branchId: fine.branchId,
    metadata: { recoveryId: String(recovery!._id), recoveryAmount: money.recoveryAmount },
    meta,
  })

  return {
    id: String(recovery!._id),
    sourceKind: 'fine',
    sourceId: fine.id,
    recoveryAmount: money.recoveryAmount,
    contractChargeId: String(charge._id),
    duplicate: false,
  }
}

export async function recoverToll(ctx: AccessContext, id: string, body: RecoverBody, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.TOLL_RECOVER)
  const toll = await loadAccessibleToll(ctx, id)
  if (!CHARGEABLE_TOLL.has(toll.status)) {
    throw conflict('Only approved tolls can be charged to the customer.')
  }
  if (!toll.contractId || !toll.customerId) throw conflict('Toll has no assigned contract/customer.')

  const existing = await findRecoveryBySource(toll.organizationId, 'TOLL', toll.id)
  if (existing) {
    return {
      id: String(existing._id),
      sourceKind: 'toll',
      sourceId: toll.id,
      recoveryAmount: String(existing.recoveryAmount),
      contractChargeId: existing.contractChargeId ? String(existing.contractChargeId) : undefined,
      duplicate: true,
    }
  }

  const policy = body.policy ?? 'EXACT'
  const money = calculateRecoveryAmount(toll.amount, policy, body.adminFee ?? DEFAULT_ADMIN_FEE)
  const idempotencyKey = `toll.recovery:${toll.id}`

  if (toll.status !== TOLL_STATUSES.CHARGED && toll.status !== TOLL_STATUSES.RECOVERY_PENDING) {
    await transitionToll(toll.id, toll.status, TOLL_STATUSES.RECOVERY_PENDING, {})
  }
  const existingCharge = await findChargeBySource(toll.contractId, CHARGE_KINDS.TOLL_RECOVERY, toll.id)
  const charge = existingCharge
    ? { _id: existingCharge.id }
    : await insertCharge({
        contractId: toll.contractId,
        organizationId: toll.organizationId,
        kind: CHARGE_KINDS.TOLL_RECOVERY,
        sourceId: toll.id,
        currency: toll.currency,
        unitAmount: money.recoveryAmount,
        quantityDays: 1,
        totalAmount: money.recoveryAmount,
        rateType: 'FIXED',
        periodStart: toll.eventAt,
        periodEnd: toll.eventAt,
        createdBy: ctx.userId,
      })
  const recovery = await insertRecovery({
    organizationId: toll.organizationId,
    legalEntityId: toll.legalEntityId,
    branchId: toll.branchId,
    sourceKind: 'TOLL',
    sourceId: toll.id,
    contractId: toll.contractId,
    customerId: toll.customerId,
    vehicleId: toll.vehicleId,
    currency: toll.currency,
    authorityAmount: toll.amount,
    recoveryAmount: money.recoveryAmount,
    adminFee: money.adminFee,
    policy,
    contractChargeId: String(charge._id),
    status: 'CHARGED',
    idempotencyKey,
    createdBy: ctx.userId,
  })
  await updateToll(toll.id, {
    status: TOLL_STATUSES.CHARGED,
    recoveryId: String(recovery!._id),
    recoveryAmount: money.recoveryAmount,
    contractChargeId: String(charge._id),
    collectedAmount: '0.00',
    outstandingAmount: money.recoveryAmount,
  })
  await recordChargeStatusEvent({
    entityType: 'toll',
    entityId: toll.id,
    organizationId: toll.organizationId,
    branchId: toll.branchId,
    fromStatus: toll.status,
    toStatus: TOLL_STATUSES.CHARGED,
    reason: 'charged',
    actorUserId: ctx.userId,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.TOLL_RECOVER,
    entityType: AUDIT_ENTITY_TYPES.TOLL,
    entityId: toll.id,
    actorUserId: ctx.userId,
    organizationId: toll.organizationId,
    branchId: toll.branchId,
    metadata: { recoveryId: String(recovery!._id) },
    meta,
  })
  return {
    id: String(recovery!._id),
    sourceKind: 'toll',
    sourceId: toll.id,
    recoveryAmount: money.recoveryAmount,
    contractChargeId: String(charge._id),
    duplicate: false,
  }
}

async function invoiceRecoveryCharge(
  ctx: AccessContext,
  input: {
    organizationId: string
    customerId: string
    contractId: string
    currency: string
    contractChargeId: string
    notes: string
  },
  meta: RequestMeta,
) {
  const { createInvoiceDraft, postInvoice } = await import('../finance/invoice.service.js')
  const existingLine = await findInvoiceLineBySource(
    input.organizationId,
    INVOICE_LINE_SOURCES.CONTRACT_CHARGE,
    input.contractChargeId,
  )
  if (existingLine) {
    const posted = await postInvoice(ctx, existingLine.invoiceId, meta, { trustOperationalCaller: true })
    await syncChargeRecoveryFromInvoice(posted.id)
    return posted
  }
  const documentDate = new Date()
  const dueDate = new Date(documentDate.getTime() + 14 * 24 * 60 * 60 * 1000)
  const draft = await createInvoiceDraft(
    ctx,
    {
      organizationId: input.organizationId,
      customerId: input.customerId,
      contractId: input.contractId,
      currency: input.currency,
      documentDate,
      dueDate,
      notes: input.notes,
      chargeIds: [input.contractChargeId],
      kind: INVOICE_KINDS.FINE,
      source: 'FINE_RECOVERY',
    },
    meta,
    { trustOperationalCaller: true },
  )
  const posted = await postInvoice(ctx, draft.id, meta, { trustOperationalCaller: true })
  await syncChargeRecoveryFromInvoice(posted.id)
  return posted
}

export async function invoiceFine(ctx: AccessContext, id: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.FINE_RECOVER)
  const fine = await loadAccessibleFine(ctx, id)
  if (fine.invoiceId) return { invoiceId: fine.invoiceId, duplicate: true }
  if (!INVOICEABLE_FINE.has(fine.status)) throw conflict('Only charged fines can be invoiced.')
  if (!fine.contractId || !fine.customerId || !fine.contractChargeId) {
    throw conflict('Fine has no linked customer charge.')
  }
  const invoice = await invoiceRecoveryCharge(
    ctx,
    {
      organizationId: fine.organizationId,
      customerId: fine.customerId,
      contractId: fine.contractId,
      currency: fine.currency,
      contractChargeId: fine.contractChargeId,
      notes: `Fine recovery ${fine.documentNumber ?? fine.externalReference}`,
    },
    meta,
  )
  const current = await loadAccessibleFine(ctx, id)
  if (current.status === FINE_STATUSES.CHARGED || current.status === FINE_STATUSES.RECOVERY_PENDING) {
    await updateFine(current.id, {
      status: FINE_STATUSES.INVOICED,
      invoiceId: invoice.id,
      collectedAmount: '0.00',
      outstandingAmount: invoice.outstandingAmount,
    })
    await recordChargeStatusEvent({
      entityType: 'fine',
      entityId: current.id,
      organizationId: current.organizationId,
      branchId: current.branchId,
      fromStatus: current.status,
      toStatus: FINE_STATUSES.INVOICED,
      reason: 'invoiced',
      actorUserId: ctx.userId,
    })
  }
  return { invoiceId: invoice.id, documentNumber: invoice.documentNumber, duplicate: false }
}

export async function invoiceToll(ctx: AccessContext, id: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.TOLL_RECOVER)
  const toll = await loadAccessibleToll(ctx, id)
  if (toll.invoiceId) return { invoiceId: toll.invoiceId, duplicate: true }
  if (!INVOICEABLE_TOLL.has(toll.status)) throw conflict('Only charged tolls can be invoiced.')
  if (!toll.contractId || !toll.customerId || !toll.contractChargeId) {
    throw conflict('Toll has no linked customer charge.')
  }
  const invoice = await invoiceRecoveryCharge(
    ctx,
    {
      organizationId: toll.organizationId,
      customerId: toll.customerId,
      contractId: toll.contractId,
      currency: toll.currency,
      contractChargeId: toll.contractChargeId,
      notes: `Toll recovery ${toll.documentNumber ?? toll.externalReference}`,
    },
    meta,
  )
  const current = await loadAccessibleToll(ctx, id)
  if (current.status === TOLL_STATUSES.CHARGED || current.status === TOLL_STATUSES.RECOVERY_PENDING) {
    await updateToll(current.id, {
      status: TOLL_STATUSES.INVOICED,
      invoiceId: invoice.id,
      collectedAmount: '0.00',
      outstandingAmount: invoice.outstandingAmount,
    })
    await recordChargeStatusEvent({
      entityType: 'toll',
      entityId: current.id,
      organizationId: current.organizationId,
      branchId: current.branchId,
      fromStatus: current.status,
      toStatus: TOLL_STATUSES.INVOICED,
      reason: 'invoiced',
      actorUserId: ctx.userId,
    })
  }
  return { invoiceId: invoice.id, documentNumber: invoice.documentNumber, duplicate: false }
}

const DISPUTABLE = new Set<string>([
  FINE_STATUSES.ASSIGNED,
  FINE_STATUSES.APPROVED,
  FINE_STATUSES.RECOVERY_PENDING,
  FINE_STATUSES.CHARGED,
  FINE_STATUSES.INVOICED,
  FINE_STATUSES.PARTIALLY_RECOVERED,
])

export async function disputeFine(
  ctx: AccessContext,
  id: string,
  body: { reason: string; description?: string; evidenceKey?: string },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.FINE_DISPUTE)
  const fine = await loadAccessibleFine(ctx, id)
  if (!DISPUTABLE.has(fine.status)) {
    throw conflict('Fine cannot be disputed in its current status.')
  }
  const dispute = await insertDispute({
    organizationId: fine.organizationId,
    sourceKind: 'FINE',
    sourceId: fine.id,
    status: 'OPEN',
    reason: body.reason,
    description: body.description,
    evidenceKey: body.evidenceKey,
    createdBy: ctx.userId,
  })
  await transitionFine(fine.id, fine.status, FINE_STATUSES.DISPUTED, {})
  await recordChargeStatusEvent({
    entityType: 'fine',
    entityId: fine.id,
    organizationId: fine.organizationId,
    branchId: fine.branchId,
    fromStatus: fine.status,
    toStatus: FINE_STATUSES.DISPUTED,
    reason: body.reason,
    actorUserId: ctx.userId,
  })
  await emitAccountingSourceEvent({
    organizationId: fine.organizationId,
    eventType: 'fine.disputed',
    entityType: 'fine',
    entityId: fine.id,
    idempotencyKey: `fine.disputed:${fine.id}:${String(dispute._id)}`,
    payload: { fineId: fine.id, disputeId: String(dispute._id), reason: body.reason },
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.FINE_DISPUTE,
    entityType: AUDIT_ENTITY_TYPES.FINE,
    entityId: fine.id,
    actorUserId: ctx.userId,
    organizationId: fine.organizationId,
    branchId: fine.branchId,
    metadata: { disputeId: String(dispute._id) },
    meta,
  })
  return { id: String(dispute._id), status: 'open' }
}

export async function disputeToll(
  ctx: AccessContext,
  id: string,
  body: { reason: string; description?: string; evidenceKey?: string },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.TOLL_REVIEW)
  const toll = await loadAccessibleToll(ctx, id)
  if (!DISPUTABLE.has(toll.status)) {
    throw conflict('Toll cannot be disputed in its current status.')
  }
  const dispute = await insertDispute({
    organizationId: toll.organizationId,
    sourceKind: 'TOLL',
    sourceId: toll.id,
    status: 'OPEN',
    reason: body.reason,
    description: body.description,
    evidenceKey: body.evidenceKey,
    createdBy: ctx.userId,
  })
  await transitionToll(toll.id, toll.status, TOLL_STATUSES.DISPUTED, {})
  await recordChargeStatusEvent({
    entityType: 'toll',
    entityId: toll.id,
    organizationId: toll.organizationId,
    branchId: toll.branchId,
    fromStatus: toll.status,
    toStatus: TOLL_STATUSES.DISPUTED,
    reason: body.reason,
    actorUserId: ctx.userId,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.TOLL_UPDATE,
    entityType: AUDIT_ENTITY_TYPES.TOLL,
    entityId: toll.id,
    actorUserId: ctx.userId,
    organizationId: toll.organizationId,
    branchId: toll.branchId,
    metadata: { disputeId: String(dispute._id) },
    meta,
  })
  return { id: String(dispute._id), status: 'open' }
}

function restoreAfterDispute(row: {
  invoiceId?: string
  collectedAmount?: string
  outstandingAmount?: string
  recoveryId?: string
}) {
  if (row.invoiceId) {
    return recoveryStatusFromAmounts(row.collectedAmount ?? '0.00', row.outstandingAmount ?? '0.00')
  }
  if (row.recoveryId) return FINE_STATUSES.CHARGED
  return FINE_STATUSES.ASSIGNED
}

function recoveryStatusFromAmounts(collected: string, outstanding: string) {
  if (outstanding === '0.00' && collected !== '0.00') return FINE_STATUSES.FULLY_RECOVERED
  if (collected !== '0.00') return FINE_STATUSES.PARTIALLY_RECOVERED
  return FINE_STATUSES.INVOICED
}

export async function resolveFineDispute(
  ctx: AccessContext,
  id: string,
  body: { disputeId: string; decision: 'accepted' | 'rejected'; resolution?: string },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.FINE_REVIEW)
  const fine = await loadAccessibleFine(ctx, id)
  const disputes = await listDisputes(fine.organizationId, 'FINE', fine.id)
  const dispute = disputes.find((row) => String(row._id) === body.disputeId)
  if (!dispute) throw conflict('Dispute was not found.')
  const status = body.decision === 'accepted' ? 'ACCEPTED' : 'REJECTED'
  await updateDispute(body.disputeId, {
    status,
    resolution: body.resolution,
    resolvedBy: ctx.userId,
    resolvedAt: new Date(),
  })
  if (body.decision === 'accepted') {
    await transitionFine(fine.id, fine.status, FINE_STATUSES.WAIVED, {
      waivedReason: body.resolution ?? 'Dispute accepted',
    })
    const { requestFineWaiverCredit } = await import('./charge-adjustment.service.js')
    await requestFineWaiverCredit(ctx, fine, body.resolution ?? 'Dispute accepted', meta)
  } else if (fine.status === FINE_STATUSES.DISPUTED) {
    await transitionFine(fine.id, FINE_STATUSES.DISPUTED, restoreAfterDispute(fine), {})
  }
  await recordAuditEvent({
    action: AUDIT_ACTIONS.FINE_DISPUTE,
    entityType: AUDIT_ENTITY_TYPES.FINE,
    entityId: fine.id,
    actorUserId: ctx.userId,
    organizationId: fine.organizationId,
    branchId: fine.branchId,
    metadata: { disputeId: body.disputeId, decision: body.decision },
    meta,
  })
  return { id: body.disputeId, status: status.toLowerCase() }
}

export async function resolveTollDispute(
  ctx: AccessContext,
  id: string,
  body: { disputeId: string; decision: 'accepted' | 'rejected'; resolution?: string },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.TOLL_REVIEW)
  const toll = await loadAccessibleToll(ctx, id)
  const disputes = await listDisputes(toll.organizationId, 'TOLL', toll.id)
  const dispute = disputes.find((row) => String(row._id) === body.disputeId)
  if (!dispute) throw conflict('Dispute was not found.')
  const status = body.decision === 'accepted' ? 'ACCEPTED' : 'REJECTED'
  await updateDispute(body.disputeId, {
    status,
    resolution: body.resolution,
    resolvedBy: ctx.userId,
    resolvedAt: new Date(),
  })
  if (body.decision === 'accepted') {
    await transitionToll(toll.id, toll.status, TOLL_STATUSES.WAIVED, {
      reviewReason: body.resolution ?? 'Dispute accepted',
    })
  } else if (toll.status === TOLL_STATUSES.DISPUTED) {
    await transitionToll(toll.id, TOLL_STATUSES.DISPUTED, restoreAfterDispute(toll), {})
  }
  return { id: body.disputeId, status: status.toLowerCase() }
}
