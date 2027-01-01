import { PAYMENT_METHODS } from '../../constants/finance.js'
import { paymentMethodAccountRole } from './payment-account-role.js'
import { emitAccountingSourceEvent } from '../../repositories/procurement/procurement.repository.js'
import type { AccessContext, RequestMeta } from '../../types/access.js'
import { reverseJournal } from './posting.service.js'
import {
  postFromOperationalSource,
  type OperationalSourceModule,
  type SourcePostBody,
} from './source-posting.service.js'

export type LinkAccountingInput = {
  organizationId: string
  legalEntityId: string
  branchId: string
  sourceModule: OperationalSourceModule
  sourceType: string
  sourceId: string
  eventType: string
  entityType: string
  amount: string
  currency: string
  description: string
  accountingDate: Date
  idempotencyKey: string
  customerId?: string
  vendorId?: string
  invoiceId?: string
  paymentId?: string
  contractId?: string
  allocations?: Array<{ invoiceId: string; amount: string }>
  reference?: string
  useBank?: boolean
  paymentMethod?: string
  taxAmount?: string
  taxableAmount?: string
  expenseCategory?: string
  paymentStatus?: string
  unpaid?: boolean
  depositLinked?: boolean
  revenueLines?: Array<{
    taxableAmount: string
    taxAmount: string
    revenueRole: 'RENTAL_REVENUE' | 'OTHER_REVENUE' | 'FINE_RECOVERY_REVENUE' | 'TOLL_RECOVERY_REVENUE'
    description?: string
  }>
  extraPayload?: Record<string, unknown>
}

export function paymentMethodUsesBank(method?: string): boolean {
  const value = String(method ?? '').toUpperCase()
  return (
    value === PAYMENT_METHODS.BANK_TRANSFER ||
    value === PAYMENT_METHODS.CARD ||
    value === PAYMENT_METHODS.ONLINE ||
    value === PAYMENT_METHODS.CHEQUE
  )
}

export { paymentMethodAccountRole }

/**
 * Posts an operational document into the double-entry ledger and records the
 * accounting source event with the resulting journal id (idempotent).
 */
export async function linkOperationalDocumentToAccounting(
  ctx: AccessContext,
  input: LinkAccountingInput,
  meta: RequestMeta,
): Promise<{ journalId: string; journalNumber?: string; status: string }> {
  const body: SourcePostBody = {
    organizationId: input.organizationId,
    legalEntityId: input.legalEntityId,
    branchId: input.branchId,
    sourceModule: input.sourceModule,
    sourceType: input.sourceType,
    sourceId: input.sourceId,
    accountingDate: input.accountingDate,
    amount: input.amount,
    currency: input.currency,
    description: input.description,
    reference: input.reference,
    customerId: input.customerId,
    vendorId: input.vendorId,
    invoiceId: input.invoiceId,
    paymentId: input.paymentId,
    allocations: input.allocations,
    contractId: input.contractId,
    useBank: input.useBank,
    paymentMethod: input.paymentMethod,
    taxAmount: input.taxAmount,
    taxableAmount: input.taxableAmount,
    expenseCategory: input.expenseCategory,
    paymentStatus: input.paymentStatus,
    unpaid: input.unpaid,
    depositLinked: input.depositLinked,
    revenueLines: input.revenueLines,
    idempotencyKey: input.idempotencyKey,
  }

  let journal
  try {
    journal = await postFromOperationalSource(ctx, body, meta, { trustOperationalCaller: true })
  } catch (error) {
    const { recordIntegrationFailure } = await import('../integration/integration.service.js')
    await recordIntegrationFailure({
      organizationId: input.organizationId,
      actorUserId: ctx.userId,
      correlationId: meta.correlationId,
      sourceModule: input.sourceModule,
      workflow: input.eventType,
      aggregateType: input.entityType,
      aggregateId: input.sourceId,
      idempotencyKey: `outbox:${input.idempotencyKey}`,
      reason: error instanceof Error ? error.message : 'Accounting post failed',
      recoveryHint:
        'Retry this outbox event, then re-run the original post. The source idempotency key prevents a duplicate journal.',
      payload: {
        ...body,
        accountingDate: input.accountingDate.toISOString(),
      },
      retryable: true,
    })
    throw error
  }

  await emitAccountingSourceEvent({
    organizationId: input.organizationId,
    eventType: input.eventType,
    entityType: input.entityType,
    entityId: input.sourceId,
    idempotencyKey: input.idempotencyKey,
    payload: {
      ...(input.extraPayload ?? {}),
      accountingJournalId: journal.id,
      journalNumber: journal.journalNumber,
      journalStatus: journal.status,
      amount: input.amount,
      currency: input.currency,
      legalEntityId: input.legalEntityId,
      branchId: input.branchId,
    },
  })

  return {
    journalId: journal.id,
    journalNumber: journal.journalNumber,
    status: String(journal.status),
  }
}

/** Reverse a journal posted from an operational document, using the existing reversal flow. */
export async function reverseOperationalJournal(
  ctx: AccessContext,
  journalId: string,
  reason: string,
  meta: RequestMeta,
) {
  return reverseJournal(ctx, journalId, reason, meta, { trustOperationalCaller: true })
}
