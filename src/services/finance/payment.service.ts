import {
  DEFAULT_CURRENCY,
  DOC_STATUSES,
  PAYMENT_METHODS,
  PAYMENT_STATUSES,
  type PaymentMethod,
  type PaymentStatus,
} from '../../constants/finance.js'
import { PERMISSIONS } from '../../constants/permissions.js'
import { toPublicEnum } from '../../constants/vehicles.js'
import { findCustomerById } from '../../repositories/customers/customer.repository.js'
import {
  allocateDocumentNumber,
  applyInvoicePaidDelta,
  assignPaymentNumber,
  attachIdempotencyPayment,
  claimIdempotencyKey,
  claimWebhookEvent,
  deletePaymentAllocations,
  deletePendingPayment,
  findDepositByPaymentId,
  findPaymentById,
  findReceiptByPaymentId,
  hashFinanceRequest,
  findAllocation,
  findInvoiceById,
  insertAllocation,
  insertPayment,
  insertReceipt,
  listAllocationsByPayment,
  markAllocationsReversed,
  listFinanceStatusEvents,
  listPayments,
  recordFinanceStatusEvent,
  releaseUnattachedIdempotencyKey,
  setPaymentAccountingJournal,
  transitionPayment,
  updatePaymentAllocationTotals,
  type PaymentRecord,
} from '../../repositories/finance/finance.repository.js'
import type { AccessContext, RequestMeta } from '../../types/access.js'
import { addMoney, compareMoney, normalizeMoney, subtractMoney } from '../../utils/money.js'
import { conflict, invalidField, notFound } from '../../utils/httpErrors.js'
import { resolvePagination, toPaginated } from '../../utils/pagination.js'
import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES, recordAuditEvent } from '../audit/audit.service.js'
import { assertPermission, hasBranchAccess } from '../authorization/authorization.service.js'
import { canAccessCustomer } from '../customers/customer-access.js'
import {
  isOrganizationWide,
  loadAccessibleInvoice,
  loadAccessiblePayment,
  resolveFinanceOrganization,
} from './finance-access.js'
import {
  linkOperationalDocumentToAccounting,
  paymentMethodUsesBank,
  reverseOperationalJournal,
} from '../accounting/operational-accounting.service.js'
import { canTransitionPayment, decidePaymentIdempotency } from './finance-rules.js'
import { toPaymentDetail, toPaymentResource, toReceiptResource } from './finance.mapper.js'
import { runFinancialOperation } from './financial-operation.service.js'
import { FINANCIAL_OPERATION_TYPES } from './financial-operation-rules.js'
import { withMongoTransaction } from '../../database/with-transaction.js'
import type { ClientSession } from 'mongoose'

type CreatePaymentBody = {
  organizationId?: string
  customerId: string
  currency?: string
  amount: string
  method: string
  paymentDate: Date
  externalReference?: string
  provider?: string
  notes?: string
  idempotencyKey?: string
  treatAsCredit?: boolean
  allocations?: Array<{ invoiceId: string; amount: string }>
}

type ListQuery = {
  organizationId?: string
  search?: string
  status?: string
  method?: string
  branchId?: string
  customerId?: string
  legalEntityId?: string
  invoiceId?: string
  paymentFrom?: Date
  paymentTo?: Date
  sort?: string
  order?: 'asc' | 'desc'
  page?: number
  pageSize?: number
  limit?: number
}

type WebhookBody = {
  organizationId?: string
  provider: string
  externalEventId: string
  externalReference: string
  status: string
  amount?: string
  signature?: string
}

function upperMethod(value: string): PaymentMethod {
  return value.toUpperCase() as PaymentMethod
}

function upperPaymentStatus(value?: string): PaymentStatus | undefined {
  if (!value) return undefined
  return value.toUpperCase() as PaymentStatus
}

async function audit(
  action: (typeof AUDIT_ACTIONS)[keyof typeof AUDIT_ACTIONS],
  payment: PaymentRecord,
  actorUserId: string | undefined,
  meta: RequestMeta | undefined,
  metadata: Record<string, unknown>,
) {
  await recordAuditEvent({
    action,
    entityType: AUDIT_ENTITY_TYPES.PAYMENT,
    entityId: payment.id,
    actorUserId,
    organizationId: payment.organizationId,
    branchId: payment.branchId,
    metadata,
    meta,
  })
}

async function detail(payment: PaymentRecord) {
  const [allocations, receipt, history] = await Promise.all([
    listAllocationsByPayment(payment.id, true),
    findReceiptByPaymentId(payment.id),
    listFinanceStatusEvents('payment', payment.id),
  ])
  const allocationRows = await Promise.all(
    (allocations as Array<Record<string, unknown>>).map(async (row) => {
      const invoice = row.invoiceId ? await findInvoiceById(String(row.invoiceId)) : null
      return { ...row, invoiceNumber: invoice?.documentNumber }
    }),
  )
  return toPaymentDetail(payment, allocationRows, receipt, history as Array<Record<string, unknown>>)
}

export async function listPaymentDirectory(ctx: AccessContext, query: ListQuery) {
  assertPermission(ctx, PERMISSIONS.PAYMENT_VIEW)
  const organizationId = resolveFinanceOrganization(ctx, query.organizationId)
  if (query.branchId && !hasBranchAccess(ctx, query.branchId, organizationId)) {
    throw notFound('Branch was not found.')
  }
  const orgWide = isOrganizationWide(ctx)
  const pagination = resolvePagination(query)
  const page = await listPayments({
    organizationId,
    branchIds: orgWide ? undefined : [...ctx.branchIds],
    legalEntityIds: !orgWide && ctx.legalEntityIds.length > 0 ? [...ctx.legalEntityIds] : undefined,
    skip: pagination.skip,
    take: pagination.take,
    search: query.search,
    status: upperPaymentStatus(query.status),
    method: query.method ? upperMethod(query.method) : undefined,
    branchId: query.branchId,
    customerId: query.customerId,
    legalEntityId: query.legalEntityId,
    invoiceId: query.invoiceId,
    paymentFrom: query.paymentFrom,
    paymentTo: query.paymentTo,
    sort: (query.sort as 'createdAt') ?? 'createdAt',
    order: query.order ?? 'desc',
  })
  return toPaginated(page.items.map(toPaymentResource), pagination.page, pagination.limit, page.total)
}

export async function getPayment(ctx: AccessContext, id: string) {
  assertPermission(ctx, PERMISSIONS.PAYMENT_VIEW)
  return detail(await loadAccessiblePayment(ctx, id))
}

async function assertAllocationsFitPayment(
  ctx: AccessContext,
  payment: { customerId: string; currency: string; amount: string; unallocatedAmount?: string },
  allocations: Array<{ invoiceId: string; amount: string }>,
) {
  let runningUnallocated = payment.unallocatedAmount ?? payment.amount
  for (const item of allocations) {
    const amount = normalizeMoney(item.amount)
    if (compareMoney(amount, '0.00') <= 0) throw invalidField('allocations', 'Allocation amount must be positive.')
    if (compareMoney(amount, runningUnallocated) > 0) {
      throw invalidField('allocations', 'Allocated amount cannot exceed the unallocated payment balance.')
    }
    const invoice = await loadAccessibleInvoice(ctx, item.invoiceId)
    if (invoice.status !== DOC_STATUSES.POSTED) {
      throw invalidField('allocations', 'Payments can only be allocated to posted invoices.')
    }
    if (invoice.customerId !== payment.customerId) {
      throw invalidField('allocations', 'Invoice customer must match the payment customer.')
    }
    if (invoice.currency !== payment.currency) {
      throw invalidField('allocations', 'Invoice currency must match the payment currency.')
    }
    if (compareMoney(amount, invoice.outstandingAmount) > 0) {
      throw invalidField('allocations', 'Allocated amount cannot exceed invoice outstanding.')
    }
    runningUnallocated = subtractMoney(runningUnallocated, amount)
  }
}

async function applyAllocations(
  ctx: AccessContext,
  payment: PaymentRecord,
  allocations: Array<{ invoiceId: string; amount: string }>,
  meta: RequestMeta,
  session?: ClientSession | null,
) {
  let runningAllocated = payment.allocatedAmount
  let runningUnallocated = payment.unallocatedAmount
  for (const item of allocations) {
    const amount = normalizeMoney(item.amount)
    if (compareMoney(amount, '0.00') <= 0) throw invalidField('allocations', 'Allocation amount must be positive.')
    if (compareMoney(amount, runningUnallocated) > 0) {
      throw invalidField('allocations', 'Allocated amount cannot exceed the unallocated payment balance.')
    }
    const existingAllocation = await findAllocation(payment.id, item.invoiceId, session)
    if (existingAllocation && !existingAllocation.reversedAt) {
      if (normalizeMoney(String(existingAllocation.amount)) === amount) {
        continue
      }
      throw conflict('This payment is already allocated to the selected invoice.')
    }
    const invoice = await loadAccessibleInvoice(ctx, item.invoiceId)
    if (invoice.status !== DOC_STATUSES.POSTED) {
      throw invalidField('allocations', 'Payments can only be allocated to posted invoices.')
    }
    if (invoice.customerId !== payment.customerId) {
      throw invalidField('allocations', 'Invoice customer must match the payment customer.')
    }
    if (invoice.currency !== payment.currency) {
      throw invalidField('allocations', 'Invoice currency must match the payment currency.')
    }
    if (compareMoney(amount, invoice.outstandingAmount) > 0) {
      throw invalidField('allocations', 'Allocated amount cannot exceed invoice outstanding.')
    }
    await insertAllocation(
      {
        paymentId: payment.id,
        invoiceId: invoice.id,
        organizationId: payment.organizationId,
        amount,
        createdBy: ctx.userId,
      },
      session,
    )
    const newPaid = addMoney(invoice.paidAmount, amount)
    const newOutstanding = subtractMoney(invoice.outstandingAmount, amount)
    if (compareMoney(newOutstanding, '0.00') < 0) {
      throw invalidField('allocations', 'Allocated amount cannot exceed invoice outstanding.')
    }
    const updatedInvoice = await applyInvoicePaidDelta(
      invoice.id,
      amount,
      newOutstanding,
      newPaid,
      {
        paidAmount: invoice.paidAmount,
        outstandingAmount: invoice.outstandingAmount,
      },
      session,
    )
    if (!updatedInvoice) throw conflict('Invoice balance could not be updated.')
    runningAllocated = addMoney(runningAllocated, amount)
    runningUnallocated = subtractMoney(runningUnallocated, amount)
  }
  const updatedPayment = await updatePaymentAllocationTotals(
    payment.id,
    runningAllocated,
    runningUnallocated,
    session,
  )
  if (!updatedPayment) throw conflict('Payment allocation totals could not be updated.')
  await audit(AUDIT_ACTIONS.PAYMENT_ALLOCATE, updatedPayment, ctx.userId, meta, {
    allocations: allocations.length,
  })
  return updatedPayment
}

async function allocateToInvoices(
  ctx: AccessContext,
  payment: PaymentRecord,
  allocations: Array<{ invoiceId: string; amount: string }>,
  meta: RequestMeta,
) {
  const updated = await withMongoTransaction((session) => applyAllocations(ctx, payment, allocations, meta, session))
  const { syncChargeRecoveryFromInvoice } = await import('../charges/recovery-collection.service.js')
  for (const item of allocations) await syncChargeRecoveryFromInvoice(item.invoiceId)
  return updated
}

async function rollbackFailedPaymentCreate(paymentId: string) {
  const payment = await findPaymentById(paymentId)
  if (!payment || payment.status !== PAYMENT_STATUSES.PENDING) return
  const allocations = await listAllocationsByPayment(paymentId)
  for (const row of allocations) {
    const invoice = await findInvoiceById(String(row.invoiceId))
    if (!invoice) continue
    const amount = normalizeMoney(String(row.amount))
    await applyInvoicePaidDelta(
      invoice.id,
      amount,
      addMoney(invoice.outstandingAmount, amount),
      subtractMoney(invoice.paidAmount, amount, true),
    )
  }
  const invoiceIds = allocations.map((row) => String(row.invoiceId))
  await deletePaymentAllocations(paymentId)
  await deletePendingPayment(paymentId)
  const { syncChargeRecoveryFromInvoice } = await import('../charges/recovery-collection.service.js')
  for (const invoiceId of invoiceIds) await syncChargeRecoveryFromInvoice(invoiceId)
}

export async function createPayment(ctx: AccessContext, body: CreatePaymentBody, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.PAYMENT_CREATE)
  const organizationId = resolveFinanceOrganization(ctx, body.organizationId)
  const amount = normalizeMoney(body.amount)
  if (compareMoney(amount, '0.00') <= 0) throw invalidField('amount', 'Payment amount must be positive.')
  let allocatedTotal = '0.00'
  for (const item of body.allocations ?? []) {
    allocatedTotal = addMoney(allocatedTotal, normalizeMoney(item.amount))
  }
  if (compareMoney(allocatedTotal, amount) > 0) {
    throw invalidField('allocations', 'Allocated amount cannot exceed the payment amount.')
  }
  if (compareMoney(allocatedTotal, amount) < 0 && !body.treatAsCredit) {
    throw invalidField(
      'treatAsCredit',
      'Unallocated remainder must be recorded as customer credit or an advance.',
    )
  }
  const method = upperMethod(body.method)
  if (!Object.values(PAYMENT_METHODS).includes(method)) {
    throw invalidField('method', 'Unsupported payment method.')
  }
  const requestHash = hashFinanceRequest({
    customerId: body.customerId,
    amount,
    method,
    paymentDate: body.paymentDate.toISOString(),
    externalReference: body.externalReference ?? null,
    allocations: body.allocations ?? [],
  })
  if (body.idempotencyKey) {
    const claim = await claimIdempotencyKey(organizationId, body.idempotencyKey, requestHash)
    if (claim.kind === 'existing') {
      const decision = decidePaymentIdempotency(
        { requestHash: claim.requestHash, paymentId: claim.paymentId },
        requestHash,
      )
      if (decision === 'mismatch') throw conflict('Idempotency key was reused with a different payload.')
      if (decision === 'busy') throw conflict('A payment with this idempotency key is still being processed.')
      if (decision === 'replay' && claim.paymentId) {
        return detail(await loadAccessiblePayment(ctx, claim.paymentId))
      }
    }
  }
  let createdPaymentId: string | undefined
  try {
    const customer = await findCustomerById(body.customerId)
    if (!customer || customer.organizationId !== organizationId || !canAccessCustomer(ctx, customer)) {
      throw notFound('Customer was not found.')
    }
    const currency = (body.currency ?? DEFAULT_CURRENCY).toUpperCase()
    if (body.allocations?.length) {
      await assertAllocationsFitPayment(
        ctx,
        { customerId: customer.id, currency, amount, unallocatedAmount: amount },
        body.allocations,
      )
    }
    const payment = await withMongoTransaction(async (session) => {
      const created = await insertPayment(
        {
          organizationId,
          legalEntityId: customer.legalEntityId,
          branchId: customer.branchId,
          customerId: customer.id,
          customerDisplayName: customer.displayName,
          currency,
          amount,
          allocatedAmount: '0.00',
          unallocatedAmount: amount,
          method,
          paymentDate: body.paymentDate,
          status: PAYMENT_STATUSES.PENDING,
          externalReference: body.externalReference,
          provider: body.provider,
          notes: body.notes,
          createdBy: ctx.userId,
        },
        session,
      )
      createdPaymentId = created.id
      if (!body.allocations?.length) return created
      return applyAllocations(ctx, created, body.allocations, meta, session)
    })
    if (body.allocations?.length) {
      const { syncChargeRecoveryFromInvoice } = await import('../charges/recovery-collection.service.js')
      for (const item of body.allocations) await syncChargeRecoveryFromInvoice(item.invoiceId)
    }
    if (body.idempotencyKey) {
      await attachIdempotencyPayment(organizationId, body.idempotencyKey, payment.id)
    }
    await recordFinanceStatusEvent({
      entityType: 'payment',
      entityId: payment.id,
      organizationId,
      branchId: payment.branchId,
      toStatus: PAYMENT_STATUSES.PENDING,
      reason: 'created',
      actorUserId: ctx.userId,
    })
    await audit(AUDIT_ACTIONS.PAYMENT_CREATE, payment, ctx.userId, meta, { amount, method })
    return detail(payment)
  } catch (error) {
    if (createdPaymentId) {
      await rollbackFailedPaymentCreate(createdPaymentId).catch(() => undefined)
    }
    if (body.idempotencyKey) {
      await releaseUnattachedIdempotencyKey(organizationId, body.idempotencyKey).catch(() => undefined)
    }
    throw error
  }
}

export async function completePayment(ctx: AccessContext, id: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.PAYMENT_COMPLETE)
  const existing = await loadAccessiblePayment(ctx, id)
  return runFinancialOperation({
    ctx,
    meta,
    organizationId: existing.organizationId,
    legalEntityId: existing.legalEntityId,
    branchId: existing.branchId,
    operationType: FINANCIAL_OPERATION_TYPES.PAYMENT_COMPLETE,
    sourceId: existing.id,
    payload: { id: existing.id, amount: existing.amount },
    recover: async () => {
      const current = await loadAccessiblePayment(ctx, id)
      if (current.status === PAYMENT_STATUSES.COMPLETED && current.accountingJournalId) return detail(current)
      return null
    },
    execute: () => executeCompletePayment(ctx, id, meta),
    resultOf: (value) => ({
      documentId: value.id,
      documentNumber: value.paymentNumber,
      documentStatus: value.status,
      journalId: value.accountingJournalId,
    }),
  })
}

async function paymentAllocationLinks(paymentId: string) {
  const allocations = await listAllocationsByPayment(paymentId)
  const invoiceIds: string[] = []
  const invoiceNumbers: string[] = []
  const journalAllocations: Array<{ invoiceId: string; amount: string }> = []
  for (const row of allocations) {
    const invoiceId = String(row.invoiceId)
    const amount = normalizeMoney(String(row.amount))
    journalAllocations.push({ invoiceId, amount })
    if (!invoiceIds.includes(invoiceId)) invoiceIds.push(invoiceId)
    const invoice = await findInvoiceById(invoiceId)
    if (invoice?.documentNumber) invoiceNumbers.push(invoice.documentNumber)
  }
  return { invoiceIds, invoiceNumbers, journalAllocations }
}

async function validatePaymentForAccounting(ctx: AccessContext, payment: PaymentRecord) {
  if (compareMoney(payment.amount, '0.00') <= 0) {
    throw invalidField('amount', 'Payment amount must be positive.')
  }
  const allocations = await listAllocationsByPayment(payment.id)
  for (const row of allocations) {
    const invoice = await loadAccessibleInvoice(ctx, String(row.invoiceId))
    if (invoice.status !== DOC_STATUSES.POSTED) {
      throw invalidField('allocations', 'Payments can only be completed against posted invoices.')
    }
    if (invoice.customerId !== payment.customerId) {
      throw invalidField('allocations', 'Invoice customer must match the payment customer.')
    }
    if (invoice.currency !== payment.currency) {
      throw invalidField('allocations', 'Invoice currency must match the payment currency.')
    }
  }
}

async function postPaymentJournal(ctx: AccessContext, payment: PaymentRecord, meta: RequestMeta) {
  await validatePaymentForAccounting(ctx, payment)
  const links = await paymentAllocationLinks(payment.id)
  const invoiceLabel = links.invoiceNumbers.length ? ` for ${links.invoiceNumbers.join(', ')}` : ''
  const paymentJournal = await linkOperationalDocumentToAccounting(
    ctx,
    {
      organizationId: payment.organizationId,
      legalEntityId: payment.legalEntityId,
      branchId: payment.branchId,
      sourceModule: 'finance',
      sourceType: 'PAYMENT',
      sourceId: payment.id,
      eventType: 'payment.completed',
      entityType: 'payment',
      amount: payment.amount,
      currency: payment.currency,
      description: `Payment ${payment.paymentNumber ?? payment.id}${invoiceLabel}`,
      reference: links.invoiceNumbers[0] ?? payment.paymentNumber ?? payment.id,
      accountingDate: payment.completedAt ?? payment.paymentDate ?? new Date(),
      idempotencyKey: `payment.completed:${payment.id}`,
      customerId: payment.customerId,
      paymentId: payment.id,
      invoiceId: links.invoiceIds.length === 1 ? links.invoiceIds[0] : undefined,
      allocations: links.journalAllocations,
      useBank: paymentMethodUsesBank(payment.method),
      paymentMethod: payment.method,
      depositLinked: Boolean(await findDepositByPaymentId(payment.id)),
      extraPayload: {
        paymentNumber: payment.paymentNumber,
        method: payment.method,
        invoiceIds: links.invoiceIds,
        invoiceNumbers: links.invoiceNumbers,
      },
    },
    meta,
  )
  if (!paymentJournal.journalId || String(paymentJournal.status).toUpperCase() !== 'POSTED') {
    throw conflict('Payment journal was not posted.')
  }
  const withJournal = await setPaymentAccountingJournal(payment.id, paymentJournal.journalId)
  if (!withJournal?.accountingJournalId) throw conflict('Payment journal could not be linked.')
  return withJournal
}

async function finishCompletedPaymentJournal(
  ctx: AccessContext,
  existing: PaymentRecord,
  meta: RequestMeta,
) {
  const existingReceipt = await findReceiptByPaymentId(existing.id)
  if (!existingReceipt) {
    const receiptNumber = await allocateDocumentNumber(existing.organizationId, 'receipt')
    await insertReceipt({
      organizationId: existing.organizationId,
      legalEntityId: existing.legalEntityId,
      branchId: existing.branchId,
      receiptNumber,
      paymentId: existing.id,
      customerId: existing.customerId,
      customerDisplayName: existing.customerDisplayName,
      currency: existing.currency,
      amount: existing.amount,
      method: existing.method,
      issuedAt: new Date(),
      status: DOC_STATUSES.POSTED,
      createdBy: ctx.userId,
    })
  }
  return detail(await postPaymentJournal(ctx, existing, meta))
}

async function executeCompletePayment(ctx: AccessContext, id: string, meta: RequestMeta) {
  const existing = await loadAccessiblePayment(ctx, id)
  if (existing.status === PAYMENT_STATUSES.COMPLETED) {
    if (existing.accountingJournalId) return detail(existing)
    return finishCompletedPaymentJournal(ctx, existing, meta)
  }
  if (!canTransitionPayment(existing.status, PAYMENT_STATUSES.COMPLETED)) {
    throw invalidField('status', `A payment cannot move from ${toPublicEnum(existing.status)} to completed`)
  }
  const paymentNumber = existing.paymentNumber ?? (await allocateDocumentNumber(existing.organizationId, 'payment'))
  const numbered =
    existing.paymentNumber != null
      ? existing
      : ((await assignPaymentNumber(existing.id, paymentNumber)) ?? { ...existing, paymentNumber })
  const withJournal = await postPaymentJournal(ctx, numbered, meta)
  const completedAt = new Date()
  const completed = await withMongoTransaction(async (session) => {
    const transitioned = await transitionPayment(
      existing.id,
      existing.status,
      PAYMENT_STATUSES.COMPLETED,
      { paymentNumber, completedAt },
      session,
    )
    if (!transitioned) return null
    const existingReceipt = await findReceiptByPaymentId(transitioned.id)
    if (!existingReceipt) {
      const receiptNumber = await allocateDocumentNumber(transitioned.organizationId, 'receipt')
      await insertReceipt(
        {
          organizationId: transitioned.organizationId,
          legalEntityId: transitioned.legalEntityId,
          branchId: transitioned.branchId,
          receiptNumber,
          paymentId: transitioned.id,
          customerId: transitioned.customerId,
          customerDisplayName: transitioned.customerDisplayName,
          currency: transitioned.currency,
          amount: transitioned.amount,
          method: transitioned.method,
          issuedAt: completedAt,
          status: DOC_STATUSES.POSTED,
          createdBy: ctx.userId,
        },
        session,
      )
      await audit(AUDIT_ACTIONS.RECEIPT_ISSUE, transitioned, ctx.userId, meta, { receiptNumber })
    }
    return transitioned
  })
  if (!completed) {
    const current = await loadAccessiblePayment(ctx, id)
    if (current.status === PAYMENT_STATUSES.COMPLETED) {
      return finishCompletedPaymentJournal(ctx, current, meta)
    }
    throw conflict('Payment could not be completed.')
  }
  await recordFinanceStatusEvent({
    entityType: 'payment',
    entityId: completed.id,
    organizationId: completed.organizationId,
    branchId: completed.branchId,
    fromStatus: existing.status,
    toStatus: PAYMENT_STATUSES.COMPLETED,
    reason: 'completed',
    actorUserId: ctx.userId,
  })
  await audit(AUDIT_ACTIONS.PAYMENT_COMPLETE, completed, ctx.userId, meta, { paymentNumber })
  return detail({ ...completed, accountingJournalId: withJournal.accountingJournalId, paymentNumber })
}

export async function failPayment(ctx: AccessContext, id: string, reason: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.PAYMENT_COMPLETE)
  const existing = await loadAccessiblePayment(ctx, id)
  if (!canTransitionPayment(existing.status, PAYMENT_STATUSES.FAILED)) {
    throw invalidField('status', `A payment cannot move from ${toPublicEnum(existing.status)} to failed`)
  }
  const failed = await transitionPayment(existing.id, existing.status, PAYMENT_STATUSES.FAILED, {})
  if (!failed) throw conflict('Payment could not be marked failed.')
  await recordFinanceStatusEvent({
    entityType: 'payment',
    entityId: failed.id,
    organizationId: failed.organizationId,
    branchId: failed.branchId,
    fromStatus: existing.status,
    toStatus: PAYMENT_STATUSES.FAILED,
    reason,
    actorUserId: ctx.userId,
  })
  await audit(AUDIT_ACTIONS.PAYMENT_FAIL, failed, ctx.userId, meta, { reason })
  return detail(failed)
}

export async function cancelPayment(ctx: AccessContext, id: string, reason: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.PAYMENT_COMPLETE)
  const existing = await loadAccessiblePayment(ctx, id)
  if (!canTransitionPayment(existing.status, PAYMENT_STATUSES.CANCELLED)) {
    throw invalidField('status', `A payment cannot move from ${toPublicEnum(existing.status)} to cancelled`)
  }
  if (compareMoney(existing.allocatedAmount, '0.00') > 0) {
    throw conflict('Allocated payments cannot be cancelled. Reverse them instead.')
  }
  const cancelled = await transitionPayment(existing.id, existing.status, PAYMENT_STATUSES.CANCELLED, {})
  if (!cancelled) throw conflict('Payment could not be cancelled.')
  await recordFinanceStatusEvent({
    entityType: 'payment',
    entityId: cancelled.id,
    organizationId: cancelled.organizationId,
    branchId: cancelled.branchId,
    fromStatus: existing.status,
    toStatus: PAYMENT_STATUSES.CANCELLED,
    reason,
    actorUserId: ctx.userId,
  })
  await audit(AUDIT_ACTIONS.PAYMENT_CANCEL, cancelled, ctx.userId, meta, { reason })
  return detail(cancelled)
}

export async function reversePayment(ctx: AccessContext, id: string, reason: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.PAYMENT_REVERSE)
  const existing = await loadAccessiblePayment(ctx, id)
  if (!canTransitionPayment(existing.status, PAYMENT_STATUSES.REVERSED)) {
    throw invalidField('status', `A payment cannot move from ${toPublicEnum(existing.status)} to reversed`)
  }
  if (existing.accountingJournalId) {
    await reverseOperationalJournal(ctx, existing.accountingJournalId, reason, meta)
  }
  const reversed = await withMongoTransaction(async (session) => {
    const allocations = await listAllocationsByPayment(existing.id)
    for (const row of allocations) {
      const invoice = await loadAccessibleInvoice(ctx, String(row.invoiceId))
      const amount = normalizeMoney(String(row.amount))
      const newPaid = subtractMoney(invoice.paidAmount, amount)
      const newOutstanding = addMoney(invoice.outstandingAmount, amount)
      if (compareMoney(newPaid, '0.00') < 0) {
        throw conflict('Invoice paid amount cannot go negative on reversal.')
      }
      const updated = await applyInvoicePaidDelta(
        invoice.id,
        amount,
        newOutstanding,
        newPaid,
        {
          paidAmount: invoice.paidAmount,
          outstandingAmount: invoice.outstandingAmount,
        },
        session,
      )
      if (!updated) throw conflict('Invoice balance could not be reversed.')
    }
    await markAllocationsReversed(existing.id, session)
    const transitioned = await transitionPayment(
      existing.id,
      existing.status,
      PAYMENT_STATUSES.REVERSED,
      { reversedAt: new Date() },
      session,
    )
    if (!transitioned) throw conflict('Payment could not be reversed.')
    await updatePaymentAllocationTotals(transitioned.id, '0.00', transitioned.amount, session)
    return transitioned
  })
  await recordFinanceStatusEvent({
    entityType: 'payment',
    entityId: reversed.id,
    organizationId: reversed.organizationId,
    branchId: reversed.branchId,
    fromStatus: existing.status,
    toStatus: PAYMENT_STATUSES.REVERSED,
    reason,
    actorUserId: ctx.userId,
  })
  await audit(AUDIT_ACTIONS.PAYMENT_REVERSE, reversed, ctx.userId, meta, { reason })
  const reversedAllocations = await listAllocationsByPayment(reversed.id, true)
  const { syncChargeRecoveryFromInvoice } = await import('../charges/recovery-collection.service.js')
  for (const row of reversedAllocations) await syncChargeRecoveryFromInvoice(String(row.invoiceId))
  return detail(reversed)
}

export async function allocatePayment(
  ctx: AccessContext,
  id: string,
  allocations: Array<{ invoiceId: string; amount: string }>,
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.PAYMENT_COMPLETE)
  const payment = await loadAccessiblePayment(ctx, id)
  if (payment.status !== PAYMENT_STATUSES.COMPLETED && payment.status !== PAYMENT_STATUSES.PENDING) {
    throw conflict('Only pending or completed payments can receive allocations.')
  }
  const updated = await allocateToInvoices(ctx, payment, allocations, meta)
  return detail(updated)
}

export async function issueReceipt(ctx: AccessContext, paymentId: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.RECEIPT_ISSUE)
  const payment = await loadAccessiblePayment(ctx, paymentId)
  if (payment.status !== PAYMENT_STATUSES.COMPLETED) {
    throw conflict('Receipts can only be issued for completed payments.')
  }
  const existing = await findReceiptByPaymentId(payment.id)
  if (existing) return toReceiptResource(existing)
  const receiptNumber = await allocateDocumentNumber(payment.organizationId, 'receipt')
  const receipt = await insertReceipt({
    organizationId: payment.organizationId,
    legalEntityId: payment.legalEntityId,
    branchId: payment.branchId,
    receiptNumber,
    paymentId: payment.id,
    customerId: payment.customerId,
    customerDisplayName: payment.customerDisplayName,
    currency: payment.currency,
    amount: payment.amount,
    method: payment.method,
    issuedAt: new Date(),
    status: DOC_STATUSES.POSTED,
    createdBy: ctx.userId,
  })
  await audit(AUDIT_ACTIONS.RECEIPT_ISSUE, payment, ctx.userId, meta, { receiptNumber })
  return toReceiptResource(receipt)
}

/**
 * Provider-agnostic webhook foundation. Verifies an optional shared signature header pattern,
 * claims the external event id once, and completes/fails the matching payment by external reference.
 */
export async function processPaymentWebhook(ctx: AccessContext, body: WebhookBody, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.PAYMENT_COMPLETE)
  const organizationId = resolveFinanceOrganization(ctx, body.organizationId)
  const payloadHash = hashFinanceRequest({
    provider: body.provider,
    externalEventId: body.externalEventId,
    externalReference: body.externalReference,
    status: body.status,
    amount: body.amount ?? null,
  })
  const claim = await claimWebhookEvent({
    organizationId,
    provider: body.provider,
    externalEventId: body.externalEventId,
    payloadHash,
  })
  if (claim.duplicate) {
    await recordAuditEvent({
      action: AUDIT_ACTIONS.PAYMENT_WEBHOOK_DUPLICATE,
      entityType: AUDIT_ENTITY_TYPES.PAYMENT,
      actorUserId: ctx.userId,
      organizationId,
      metadata: { provider: body.provider, externalEventId: body.externalEventId },
      meta,
    })
    return { duplicate: true }
  }
  const page = await listPayments({
    organizationId,
    skip: 0,
    take: 1,
    search: body.externalReference,
    sort: 'createdAt',
    order: 'desc',
  })
  const payment = page.items.find((row) => row.externalReference === body.externalReference)
  if (!payment || !payment.id) throw notFound('Payment was not found for webhook reference.')
  const status = body.status.toUpperCase()
  if (status === 'COMPLETED' || status === 'SUCCESS') {
    return { duplicate: false, payment: await completePayment(ctx, payment.id, meta) }
  }
  if (status === 'FAILED') {
    return { duplicate: false, payment: await failPayment(ctx, payment.id, 'provider webhook', meta) }
  }
  return { duplicate: false, payment: await detail(payment) }
}
