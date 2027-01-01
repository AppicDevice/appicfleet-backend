import { DOC_STATUSES, type DocStatus } from '../../constants/finance.js'
import { PERMISSIONS } from '../../constants/permissions.js'
import { toPublicEnum } from '../../constants/vehicles.js'
import {
  allocateDocumentNumber,
  insertCreditNote,
  insertDebitNote,
  listCreditNoteLines,
  listCreditNotes,
  listDebitNoteLines,
  listDebitNotes,
  listFinanceStatusEvents,
  listInvoiceLines,
  recordFinanceStatusEvent,
  replaceCreditNoteLines,
  replaceDebitNoteLines,
  findInvoiceById,
  sumPostedCreditsForInvoice,
  sumPostedDebitsForInvoice,
  transitionCreditNote,
  transitionDebitNote,
  updateCreditNoteDraft as persistCreditNoteDraft,
  updateDebitNoteDraft as persistDebitNoteDraft,
  type CreditNoteRecord,
  type DebitNoteRecord,
} from '../../repositories/finance/finance.repository.js'
import type { AccessContext, RequestMeta } from '../../types/access.js'
import { addMoney, compareMoney, normalizeMoney, subtractMoney } from '../../utils/money.js'
import { conflict, invalidField, notFound } from '../../utils/httpErrors.js'
import { resolvePagination, toPaginated } from '../../utils/pagination.js'
import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES, recordAuditEvent } from '../audit/audit.service.js'
import { assertAnyPermission, assertPermission, hasBranchAccess } from '../authorization/authorization.service.js'
import {
  isOrganizationWide,
  loadAccessibleCreditNote,
  loadAccessibleDebitNote,
  loadAccessibleInvoice,
  resolveFinanceOrganization,
} from './finance-access.js'
import { assertDraftMutable, canTransitionDoc, creditCapacity } from './finance-rules.js'
import {
  assertCreditNoteLinesWithinCapacity,
  reservedCreditsForInvoice,
} from './credit-capacity.service.js'

async function creditedTowardInvoice(
  invoice: { id: string; creditedAmount?: string },
  options?: { excludeCreditNoteId?: string; excludeAdjustmentId?: string },
) {
  const posted = await sumPostedCreditsForInvoice(invoice.id)
  const recorded = invoice.creditedAmount || '0.00'
  const used = compareMoney(recorded, posted) > 0 ? recorded : posted
  const reserved = await reservedCreditsForInvoice(invoice.id, options)
  return compareMoney(reserved, used) > 0 ? reserved : used
}

async function resolveCreditNoteLines(invoiceId: string, lines: LineBody[]): Promise<LineBody[]> {
  const invoiceLines = await listInvoiceLines(invoiceId)
  const lineById = new Map(invoiceLines.map((line) => [line.id, line]))
  const seen = new Set<string>()
  const resolved: LineBody[] = []
  for (const line of lines) {
    if (!line.originalInvoiceLineId) {
      throw invalidField('originalInvoiceLineId', 'Each credit line must reference the original invoice line.')
    }
    if (seen.has(line.originalInvoiceLineId)) {
      throw invalidField('originalInvoiceLineId', 'The same invoice line cannot be credited twice in one request.')
    }
    seen.add(line.originalInvoiceLineId)
    const original = lineById.get(line.originalInvoiceLineId)
    if (!original) throw invalidField('originalInvoiceLineId', 'Original invoice line was not found.')
    const sourceTax = await sourceTaxForInvoiceLine(invoiceId, original)
    resolved.push({
      ...line,
      taxRatePercent: sourceTax.taxRatePercent,
      taxCode: sourceTax.taxCode,
      taxCodeId: sourceTax.taxCodeId,
      taxCodeName: sourceTax.taxCodeName,
      taxDescription: sourceTax.taxDescription,
      taxTreatment: sourceTax.taxTreatment,
      taxRuleVersion: sourceTax.taxRuleVersion,
      pricingMode: 'INCLUSIVE',
    })
  }
  return resolved
}

function assertDebitLinesDoNotDuplicateInvoice(
  invoiceLines: Array<{ description: string; unitPrice: string }>,
  lines: Array<{ description: string; unitPrice: string }>,
) {
  for (const line of lines) {
    const duplicate = invoiceLines.find(
      (invoiceLine) => invoiceLine.description.trim().toLowerCase() === line.description.trim().toLowerCase(),
    )
    if (duplicate) {
      throw invalidField(
        'lines',
        'Debit adjustments cannot duplicate an existing invoice line. Use an additional tax invoice for extra taxable consideration.',
      )
    }
  }
}
import { calculateInvoice, type InvoiceLineInput } from './invoice-calc.js'
import {
  assertIssuedTaxDocument,
  snapshotsFromIssuedLines,
  sourceTaxForInvoiceLine,
  stampDocumentTaxLines,
} from '../tax/tax-engine.service.js'
import { JOURNAL_STATUSES } from '../../constants/accounting.js'
import { findJournalById, findJournalBySourceKey } from '../../repositories/accounting/accounting.repository.js'
import { linkOperationalDocumentToAccounting } from '../accounting/operational-accounting.service.js'
import { applyPostedCredit } from './invoice.service.js'
import { runFinancialOperation } from './financial-operation.service.js'
import { FINANCIAL_OPERATION_TYPES } from './financial-operation-rules.js'
import { markFinancialOperationAllocation } from '../../repositories/finance/financial-operation.repository.js'
import type { FinancialOperationRecord } from '../../repositories/finance/financial-operation.repository.js'
import {
  toCreditNoteDetail,
  toCreditNoteResource,
  toDebitNoteDetail,
  toDebitNoteResource,
} from './finance.mapper.js'

type LineBody = {
  description: string
  quantity: number
  unitPrice: string
  discountAmount?: string
  taxRatePercent?: string
  taxCode?: string
  taxCodeId?: string
  taxCodeName?: string
  taxDescription?: string
  taxTreatment?: string
  taxRuleVersion?: string
  pricingMode?: string
  originalInvoiceLineId?: string
}

type CreateCreditBody = {
  organizationId?: string
  invoiceId: string
  documentDate: Date
  reason: string
  notes?: string
  lines: LineBody[]
}

type CreateDebitBody = {
  organizationId?: string
  invoiceId?: string
  customerId?: string
  contractId?: string
  documentDate: Date
  reason: string
  notes?: string
  lines: LineBody[]
}

type ListQuery = {
  organizationId?: string
  search?: string
  status?: string
  branchId?: string
  customerId?: string
  invoiceId?: string
  documentFrom?: Date
  documentTo?: Date
  order?: 'asc' | 'desc'
  page?: number
  pageSize?: number
  limit?: number
}

function upperStatus(value?: string): DocStatus | undefined {
  if (!value) return undefined
  return value.toUpperCase() as DocStatus
}

function toLineInputs(lines: LineBody[]): InvoiceLineInput[] {
  if (!lines.length) throw invalidField('lines', 'At least one line is required.')
  return lines.map((line) => ({
    description: line.description,
    quantity: line.quantity,
    unitPrice: line.unitPrice,
    discountAmount: line.discountAmount,
    taxRatePercent: line.taxRatePercent,
    taxCode: line.taxCode,
    taxCodeId: line.taxCodeId,
    taxCodeName: line.taxCodeName,
    taxDescription: line.taxDescription,
    taxTreatment: line.taxTreatment,
    taxRuleVersion: line.taxRuleVersion,
    pricingMode: line.pricingMode,
  }))
}

function persistedNoteLines(
  totals: ReturnType<typeof calculateInvoice>,
  extras?: Array<{ originalInvoiceLineId?: string }>,
) {
  const snapshotAt = new Date()
  return totals.lines.map((line, index) => ({
    description: line.description,
    quantity: line.quantity,
    unitPrice: line.unitPrice,
    discountAmount: line.discountAmount,
    taxRatePercent: line.taxRatePercent,
    taxCode: line.taxCode,
    taxCodeId: line.taxCodeId,
    taxCodeName: line.taxCodeName,
    taxDescription: line.taxDescription,
    taxTreatment: line.taxTreatment,
    taxRuleVersion: line.taxRuleVersion,
    taxSnapshotAt: snapshotAt,
    pricingMode: line.pricingMode,
    lineSubtotal: line.lineSubtotal,
    taxableAmount: line.taxableAmount,
    taxAmount: line.taxAmount,
    lineTotal: line.lineTotal,
    sortOrder: index,
    originalInvoiceLineId: extras?.[index]?.originalInvoiceLineId,
  }))
}

async function creditDetail(note: CreditNoteRecord) {
  const [lines, history] = await Promise.all([
    listCreditNoteLines(note.id),
    listFinanceStatusEvents('credit_note', note.id),
  ])
  return toCreditNoteDetail(note, lines as Array<Record<string, unknown>>, history as Array<Record<string, unknown>>)
}

async function debitDetail(note: DebitNoteRecord) {
  const [lines, history] = await Promise.all([
    listDebitNoteLines(note.id),
    listFinanceStatusEvents('debit_note', note.id),
  ])
  return toDebitNoteDetail(note, lines as Array<Record<string, unknown>>, history as Array<Record<string, unknown>>)
}

function minMoney(left: string, right: string) {
  return compareMoney(left, right) <= 0 ? normalizeMoney(left) : normalizeMoney(right)
}

async function reconcileInvoiceNoteBalances(invoiceId: string) {
  const invoice = await findInvoiceById(invoiceId)
  if (!invoice) return null
  const credits = await sumPostedCreditsForInvoice(invoice.id)
  const debits = await sumPostedDebitsForInvoice(invoice.id)
  const grossDue = addMoney(normalizeMoney(invoice.totalAmount), debits)
  const afterPaid =
    compareMoney(grossDue, invoice.paidAmount || '0.00') >= 0
      ? subtractMoney(grossDue, invoice.paidAmount || '0.00')
      : '0.00'
  const appliedCredits = minMoney(credits, afterPaid)
  const outstanding =
    compareMoney(afterPaid, appliedCredits) >= 0 ? subtractMoney(afterPaid, appliedCredits) : '0.00'
  await applyPostedCredit(invoice.id, credits, outstanding)
  return { invoice, credits, debits, afterPaid, outstanding }
}

function leftoverCreditForNote(noteAmount: string, credits: string, afterPaid: string) {
  const creditsWithoutNote =
    compareMoney(credits, noteAmount) >= 0 ? subtractMoney(credits, noteAmount) : '0.00'
  const alreadyCovered = minMoney(creditsWithoutNote, afterPaid)
  const remainingDue =
    compareMoney(afterPaid, alreadyCovered) >= 0 ? subtractMoney(afterPaid, alreadyCovered) : '0.00'
  const appliedFromNote = minMoney(noteAmount, remainingDue)
  return compareMoney(noteAmount, appliedFromNote) > 0 ? subtractMoney(noteAmount, appliedFromNote) : '0.00'
}

async function ensureCreditNoteAllocations(
  note: CreditNoteRecord,
  operation?: FinancialOperationRecord,
) {
  const balances = await reconcileInvoiceNoteBalances(note.invoiceId)
  if (!balances) return
  const leftover = leftoverCreditForNote(note.totalAmount, balances.credits, balances.afterPaid)
  if (compareMoney(leftover, '0.00') > 0) {
    const { applyCustomerCreditDelta } = await import('../../repositories/finance/financial-adjustment.repository.js')
    await applyCustomerCreditDelta({
      organizationId: note.organizationId,
      legalEntityId: note.legalEntityId,
      customerId: note.customerId,
      currency: note.currency,
      delta: leftover,
      kind: 'CREDIT_NOTE',
      actorUserId: note.postedBy ?? note.createdBy,
      invoiceId: note.invoiceId,
      sourceId: `credit_note:${note.id}`,
    })
  }
  if (operation) await markFinancialOperationAllocation(operation.id)
}

async function recoverPostedCreditNote(
  ctx: AccessContext,
  id: string,
  operation: FinancialOperationRecord,
) {
  const current = await loadAccessibleCreditNote(ctx, id)
  if (current.status !== DOC_STATUSES.POSTED || !current.accountingJournalId) return null
  await ensureCreditNoteAllocations(current, operation)
  return creditDetail(current)
}

async function recoverPostedDebitNote(
  ctx: AccessContext,
  id: string,
  operation: FinancialOperationRecord,
) {
  const current = await loadAccessibleDebitNote(ctx, id)
  if (current.status !== DOC_STATUSES.POSTED || !current.accountingJournalId) return null
  if (current.invoiceId) await reconcileInvoiceNoteBalances(current.invoiceId)
  await markFinancialOperationAllocation(operation.id)
  return debitDetail(current)
}

export async function listCreditNoteDirectory(ctx: AccessContext, query: ListQuery) {
  assertPermission(ctx, PERMISSIONS.CREDIT_NOTE_VIEW)
  const organizationId = resolveFinanceOrganization(ctx, query.organizationId)
  if (query.branchId && !hasBranchAccess(ctx, query.branchId, organizationId)) throw notFound('Branch was not found.')
  const orgWide = isOrganizationWide(ctx)
  const pagination = resolvePagination(query)
  const page = await listCreditNotes({
    organizationId,
    branchIds: orgWide ? undefined : [...ctx.branchIds],
    legalEntityIds: !orgWide && ctx.legalEntityIds.length > 0 ? [...ctx.legalEntityIds] : undefined,
    skip: pagination.skip,
    take: pagination.take,
    search: query.search,
    status: upperStatus(query.status),
    branchId: query.branchId,
    customerId: query.customerId,
    invoiceId: query.invoiceId,
    documentFrom: query.documentFrom,
    documentTo: query.documentTo,
    order: query.order ?? 'desc',
  })
  return toPaginated(page.items.map(toCreditNoteResource), pagination.page, pagination.limit, page.total)
}

export async function getCreditNote(ctx: AccessContext, id: string) {
  assertPermission(ctx, PERMISSIONS.CREDIT_NOTE_VIEW)
  return creditDetail(await loadAccessibleCreditNote(ctx, id))
}

export async function createCreditNoteDraft(
  ctx: AccessContext,
  body: CreateCreditBody,
  meta: RequestMeta,
  options?: { excludeAdjustmentId?: string },
) {
  assertAnyPermission(ctx, [PERMISSIONS.CREDIT_NOTE_CREATE, PERMISSIONS.FINANCIAL_ADJUSTMENT_ISSUE])
  const invoice = await loadAccessibleInvoice(ctx, body.invoiceId)
  if (invoice.status !== DOC_STATUSES.POSTED) {
    throw invalidField('invoiceId', 'Credit notes require a posted invoice.')
  }
  if (!body.reason?.trim() || body.reason.trim().length < 3) {
    throw invalidField('reason', 'A reason is required for financial adjustments.')
  }
  const resolvedLines = await resolveCreditNoteLines(invoice.id, body.lines)
  const totals = calculateInvoice(toLineInputs(resolvedLines))
  assertIssuedTaxDocument(totals)
  const already = await creditedTowardInvoice(invoice, { excludeAdjustmentId: options?.excludeAdjustmentId })
  const capacity = creditCapacity(invoice.totalAmount, already)
  if (compareMoney(totals.totalAmount, capacity) > 0) {
    throw invalidField('lines', `Credit total cannot exceed remaining invoice credit capacity (${capacity}).`)
  }
  await assertCreditNoteLinesWithinCapacity(
    invoice.id,
    totals.lines.map((line, index) => ({
      originalInvoiceLineId: resolvedLines[index]?.originalInvoiceLineId,
      lineTotal: line.lineTotal,
    })),
    { excludeAdjustmentId: options?.excludeAdjustmentId },
  )
  const note = await insertCreditNote({
    organizationId: invoice.organizationId,
    legalEntityId: invoice.legalEntityId,
    branchId: invoice.branchId,
    customerId: invoice.customerId,
    customerDisplayName: invoice.customerDisplayName,
    invoiceId: invoice.id,
    contractId: invoice.contractId,
    currency: invoice.currency,
    documentDate: body.documentDate,
    reason: body.reason,
    status: DOC_STATUSES.DRAFT,
    subtotal: totals.subtotal,
    discountTotal: totals.discountTotal,
    taxableAmount: totals.taxableAmount,
    taxAmount: totals.taxAmount,
    totalAmount: totals.totalAmount,
    notes: body.notes,
    createdBy: ctx.userId,
  })
  await replaceCreditNoteLines(note.id, note.organizationId, persistedNoteLines(totals, resolvedLines))
  await recordFinanceStatusEvent({
    entityType: 'credit_note',
    entityId: note.id,
    organizationId: note.organizationId,
    branchId: note.branchId,
    toStatus: DOC_STATUSES.DRAFT,
    reason: 'created',
    actorUserId: ctx.userId,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.CREDIT_NOTE_CREATE,
    entityType: AUDIT_ENTITY_TYPES.CREDIT_NOTE,
    entityId: note.id,
    actorUserId: ctx.userId,
    organizationId: note.organizationId,
    branchId: note.branchId,
    metadata: { invoiceId: invoice.id, totalAmount: note.totalAmount },
    meta,
  })
  return creditDetail(note)
}

export async function updateCreditNoteDraft(
  ctx: AccessContext,
  id: string,
  body: { reason?: string; documentDate?: Date; notes?: string | null; lines?: LineBody[] },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.CREDIT_NOTE_CREATE)
  const existing = await loadAccessibleCreditNote(ctx, id)
  try {
    assertDraftMutable(existing.status)
  } catch {
    throw conflict('Posted financial documents cannot be edited.')
  }
  let totals = {
    subtotal: existing.subtotal,
    discountTotal: existing.discountTotal,
    taxableAmount: existing.taxableAmount,
    taxAmount: existing.taxAmount,
    totalAmount: existing.totalAmount,
  }
  if (body.lines) {
    const invoice = await loadAccessibleInvoice(ctx, existing.invoiceId)
    const resolvedLines = await resolveCreditNoteLines(invoice.id, body.lines)
    const calculated = calculateInvoice(toLineInputs(resolvedLines))
    assertIssuedTaxDocument(calculated)
    const already = await creditedTowardInvoice(invoice, { excludeCreditNoteId: existing.id })
    const capacity = creditCapacity(invoice.totalAmount, already)
    if (compareMoney(calculated.totalAmount, capacity) > 0) {
      throw invalidField('lines', `Credit total cannot exceed remaining invoice credit capacity (${capacity}).`)
    }
    await assertCreditNoteLinesWithinCapacity(
      invoice.id,
      calculated.lines.map((line, index) => ({
        originalInvoiceLineId: resolvedLines[index]?.originalInvoiceLineId,
        lineTotal: line.lineTotal,
      })),
      { excludeCreditNoteId: existing.id },
    )
    totals = calculated
    await replaceCreditNoteLines(existing.id, existing.organizationId, persistedNoteLines(calculated, resolvedLines))
  }
  const updated = await persistCreditNoteDraft(existing.id, {
    reason: body.reason,
    documentDate: body.documentDate,
    notes: body.notes,
    ...totals,
  })
  if (!updated) throw conflict('Credit note could not be updated.')
  await recordAuditEvent({
    action: AUDIT_ACTIONS.CREDIT_NOTE_CREATE,
    entityType: AUDIT_ENTITY_TYPES.CREDIT_NOTE,
    entityId: updated.id,
    actorUserId: ctx.userId,
    organizationId: updated.organizationId,
    branchId: updated.branchId,
    metadata: { updated: true },
    meta,
  })
  return creditDetail(updated)
}

export async function postCreditNote(ctx: AccessContext, id: string, meta: RequestMeta) {
  assertAnyPermission(ctx, [PERMISSIONS.CREDIT_NOTE_POST, PERMISSIONS.FINANCIAL_ADJUSTMENT_POST])
  const existing = await loadAccessibleCreditNote(ctx, id)
  return runFinancialOperation({
    ctx,
    meta,
    organizationId: existing.organizationId,
    legalEntityId: existing.legalEntityId,
    branchId: existing.branchId,
    operationType: FINANCIAL_OPERATION_TYPES.CREDIT_NOTE_POST,
    sourceId: existing.id,
    payload: { id: existing.id, totalAmount: existing.totalAmount, invoiceId: existing.invoiceId },
    recover: (operation) => recoverPostedCreditNote(ctx, id, operation),
    execute: (operation) => executePostCreditNote(ctx, id, meta, operation),
    resultOf: (detail) => ({
      documentId: detail.id,
      documentNumber: detail.documentNumber,
      documentStatus: detail.status,
      journalId: detail.accountingJournalId,
    }),
  })
}

async function executePostCreditNote(
  ctx: AccessContext,
  id: string,
  meta: RequestMeta,
  operation: FinancialOperationRecord,
) {
  const existing = await loadAccessibleCreditNote(ctx, id)
  if (existing.status === DOC_STATUSES.POSTED && existing.accountingJournalId) {
    await ensureCreditNoteAllocations(existing, operation)
    return creditDetail(existing)
  }
  if (existing.status === DOC_STATUSES.POSTED) {
    throw conflict(
      'This credit note is posted without a ledger journal. Historical journals are not created automatically.',
    )
  }
  if (!canTransitionDoc(existing.status, DOC_STATUSES.POSTED)) {
    throw invalidField('status', `A credit note cannot move from ${toPublicEnum(existing.status)} to posted`)
  }
  const invoice = await loadAccessibleInvoice(ctx, existing.invoiceId)
  if (invoice.status !== DOC_STATUSES.POSTED) {
    throw invalidField('invoiceId', 'Credit notes require a posted invoice.')
  }
  const linkedJournal = invoice.accountingJournalId ? await findJournalById(invoice.accountingJournalId) : null
  const sourceJournal = await findJournalBySourceKey(invoice.organizationId, `invoice.posted:${invoice.id}`)
  const invoiceJournal = linkedJournal ?? sourceJournal
  if (!invoiceJournal || invoiceJournal.status !== JOURNAL_STATUSES.POSTED) {
    throw conflict(
      'The invoice has no ledger journal. Post the invoice to accounting before issuing a credit note. Historical invoices are not posted automatically.',
    )
  }
  const already = await creditedTowardInvoice(invoice, { excludeCreditNoteId: existing.id })
  const capacity = creditCapacity(invoice.totalAmount, already)
  if (compareMoney(existing.totalAmount, capacity) > 0) {
    throw conflict(`Credit total exceeds remaining capacity (${capacity}).`)
  }
  let noteLines = await listCreditNoteLines(existing.id)
  if (noteLines.some((line) => !line.taxCode || !line.taxTreatment)) {
    const recovered = await resolveCreditNoteLines(
      invoice.id,
      noteLines.map((line) => ({
        description: String(line.description),
        quantity: Number(line.quantity),
        unitPrice: String(line.unitPrice),
        discountAmount: String(line.discountAmount ?? '0.00'),
        originalInvoiceLineId: line.originalInvoiceLineId ? String(line.originalInvoiceLineId) : undefined,
      })),
    )
    const recoveredTotals = calculateInvoice(toLineInputs(recovered))
    assertIssuedTaxDocument(recoveredTotals)
    await replaceCreditNoteLines(existing.id, existing.organizationId, persistedNoteLines(recoveredTotals, recovered))
    noteLines = await listCreditNoteLines(existing.id)
  }
  assertIssuedTaxDocument({
    taxableAmount: existing.taxableAmount,
    taxAmount: existing.taxAmount,
    totalAmount: existing.totalAmount,
    lines: noteLines.map((line) => ({
      taxCode: line.taxCode ? String(line.taxCode) : undefined,
      taxTreatment: line.taxTreatment ? String(line.taxTreatment) : undefined,
      taxRatePercent: String(line.taxRatePercent ?? '0.00'),
      taxableAmount: String(line.taxableAmount),
      taxAmount: String(line.taxAmount),
      lineTotal: String(line.lineTotal),
      pricingMode: line.pricingMode ? String(line.pricingMode) : undefined,
    })),
  })
  await assertCreditNoteLinesWithinCapacity(
    invoice.id,
    noteLines.map((line) => ({
      originalInvoiceLineId: line.originalInvoiceLineId ? String(line.originalInvoiceLineId) : undefined,
      lineTotal: String(line.lineTotal),
    })),
    { excludeCreditNoteId: existing.id },
  )
  const postedJournal = await linkOperationalDocumentToAccounting(
    ctx,
    {
      organizationId: existing.organizationId,
      legalEntityId: existing.legalEntityId,
      branchId: existing.branchId,
      sourceModule: 'finance',
      sourceType: 'CREDIT_NOTE',
      sourceId: existing.id,
      eventType: 'credit_note.posted',
      entityType: 'credit_note',
      amount: existing.totalAmount,
      taxAmount: existing.taxAmount,
      taxableAmount: existing.taxableAmount,
      currency: existing.currency,
      description: `Credit note ${existing.documentNumber ?? existing.id}`,
      accountingDate: existing.documentDate,
      idempotencyKey: `credit_note.posted:${existing.id}`,
      customerId: existing.customerId,
      invoiceId: invoice.id,
      contractId: existing.contractId ?? invoice.contractId,
    },
    meta,
  )
  if (String(postedJournal.status).toUpperCase() !== JOURNAL_STATUSES.POSTED) {
    throw conflict('Accounting journal was not posted. Credit note remains a draft.')
  }
  const documentNumber = existing.documentNumber ?? (await allocateDocumentNumber(existing.organizationId, 'credit_note'))
  const posted = await transitionCreditNote(existing.id, DOC_STATUSES.DRAFT, DOC_STATUSES.POSTED, {
    actorUserId: ctx.userId,
    documentNumber,
    accountingJournalId: postedJournal.journalId,
  })
  if (!posted) {
    const current = await loadAccessibleCreditNote(ctx, id)
    if (current.status === DOC_STATUSES.POSTED && current.accountingJournalId) {
      await ensureCreditNoteAllocations(current, operation)
      return creditDetail(current)
    }
    throw conflict('Credit note was already posted.')
  }
  await ensureCreditNoteAllocations(posted, operation)
  await recordFinanceStatusEvent({
    entityType: 'credit_note',
    entityId: posted.id,
    organizationId: posted.organizationId,
    branchId: posted.branchId,
    fromStatus: DOC_STATUSES.DRAFT,
    toStatus: DOC_STATUSES.POSTED,
    reason: 'posted',
    actorUserId: ctx.userId,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.CREDIT_NOTE_POST,
    entityType: AUDIT_ENTITY_TYPES.CREDIT_NOTE,
    entityId: posted.id,
    actorUserId: ctx.userId,
    organizationId: posted.organizationId,
    branchId: posted.branchId,
    metadata: {
      documentNumber,
      invoiceId: invoice.id,
      accountingJournalId: postedJournal.journalId,
    },
    meta,
  })
  const { recordTaxSnapshots } = await import('../tax/tax-transaction.service.js')
  await recordTaxSnapshots({
    organizationId: posted.organizationId,
    legalEntityId: posted.legalEntityId,
    branchId: posted.branchId,
    sourceType: 'CREDIT_NOTE',
    sourceId: posted.id,
    documentNumber: posted.documentNumber,
    customerId: posted.customerId,
    customerDisplayName: posted.customerDisplayName,
    transactionDate: posted.documentDate,
    currency: posted.currency,
    actorUserId: ctx.userId,
    lines: snapshotsFromIssuedLines(
      noteLines.map((line) => ({
        taxCode: line.taxCode ? String(line.taxCode) : undefined,
        taxCodeId: line.taxCodeId ? String(line.taxCodeId) : undefined,
        taxTreatment: line.taxTreatment ? String(line.taxTreatment) : undefined,
        taxRatePercent: String(line.taxRatePercent ?? '0.00'),
        pricingMode: line.pricingMode ? String(line.pricingMode) : undefined,
        taxableAmount: String(line.taxableAmount),
        taxAmount: String(line.taxAmount),
        lineTotal: String(line.lineTotal),
      })),
    ).map((snapshot) => ({
      taxCode: snapshot.taxCode,
      taxCodeId: snapshot.taxCodeId,
      taxRatePercent: snapshot.taxRatePercent,
      taxTreatment: snapshot.taxTreatment,
      taxableAmount: snapshot.taxableAmount,
      taxAmount: snapshot.taxAmount,
      grossAmount: snapshot.grossAmount,
      pricingMode: snapshot.pricingMode,
    })),
  })
  const contractId = posted.contractId ?? invoice.contractId
  if (contractId) {
    const { syncContractRevenueSchedule } = await import('../accounting/accrual.service.js')
    await syncContractRevenueSchedule(ctx, contractId).catch(() => undefined)
  }
  return creditDetail(posted)
}

export async function listDebitNoteDirectory(ctx: AccessContext, query: ListQuery) {
  assertPermission(ctx, PERMISSIONS.DEBIT_NOTE_VIEW)
  const organizationId = resolveFinanceOrganization(ctx, query.organizationId)
  if (query.branchId && !hasBranchAccess(ctx, query.branchId, organizationId)) throw notFound('Branch was not found.')
  const orgWide = isOrganizationWide(ctx)
  const pagination = resolvePagination(query)
  const page = await listDebitNotes({
    organizationId,
    branchIds: orgWide ? undefined : [...ctx.branchIds],
    legalEntityIds: !orgWide && ctx.legalEntityIds.length > 0 ? [...ctx.legalEntityIds] : undefined,
    skip: pagination.skip,
    take: pagination.take,
    search: query.search,
    status: upperStatus(query.status),
    branchId: query.branchId,
    customerId: query.customerId,
    invoiceId: query.invoiceId,
    documentFrom: query.documentFrom,
    documentTo: query.documentTo,
    order: query.order ?? 'desc',
  })
  return toPaginated(page.items.map(toDebitNoteResource), pagination.page, pagination.limit, page.total)
}

export async function getDebitNote(ctx: AccessContext, id: string) {
  assertPermission(ctx, PERMISSIONS.DEBIT_NOTE_VIEW)
  return debitDetail(await loadAccessibleDebitNote(ctx, id))
}

export async function createDebitNoteDraft(ctx: AccessContext, body: CreateDebitBody, meta: RequestMeta) {
  assertAnyPermission(ctx, [PERMISSIONS.DEBIT_NOTE_CREATE, PERMISSIONS.FINANCIAL_ADJUSTMENT_ISSUE])
  if (!body.invoiceId) {
    throw invalidField('invoiceId', 'A debit note must reference the original invoice.')
  }
  let organizationId = resolveFinanceOrganization(ctx, body.organizationId)
  let legalEntityId = ''
  let branchId = ''
  let customerId = body.customerId ?? ''
  let customerDisplayName = ''
  let currency = 'AED'
  let contractId = body.contractId
  let invoiceId = body.invoiceId
  if (body.invoiceId) {
    const invoice = await loadAccessibleInvoice(ctx, body.invoiceId)
    if (invoice.status !== DOC_STATUSES.POSTED) {
      throw invalidField('invoiceId', 'Debit notes that reference an invoice require a posted invoice.')
    }
    organizationId = invoice.organizationId
    legalEntityId = invoice.legalEntityId
    branchId = invoice.branchId
    customerId = invoice.customerId
    customerDisplayName = invoice.customerDisplayName
    currency = invoice.currency
    contractId = invoice.contractId
    invoiceId = invoice.id
  } else {
    const { findCustomerById } = await import('../../repositories/customers/customer.repository.js')
    const { canAccessCustomer } = await import('../customers/customer-access.js')
    const customer = await findCustomerById(body.customerId!)
    if (!customer || customer.organizationId !== organizationId || !canAccessCustomer(ctx, customer)) {
      throw notFound('Customer was not found.')
    }
    legalEntityId = customer.legalEntityId
    branchId = customer.branchId
    customerId = customer.id
    customerDisplayName = customer.displayName
  }
  const stamped = await stampDocumentTaxLines(
    {
      organizationId,
      legalEntityId,
      at: body.documentDate,
      transactionType: 'DEBIT_NOTE',
    },
    toLineInputs(body.lines),
  )
  const totals = calculateInvoice(stamped)
  assertIssuedTaxDocument(totals)
  if (invoiceId) {
    assertDebitLinesDoNotDuplicateInvoice(await listInvoiceLines(invoiceId), body.lines)
  }
  if (!body.reason?.trim() || body.reason.trim().length < 3) {
    throw invalidField('reason', 'A reason is required for financial adjustments.')
  }
  const note = await insertDebitNote({
    organizationId,
    legalEntityId,
    branchId,
    customerId,
    customerDisplayName,
    invoiceId,
    contractId,
    currency,
    documentDate: body.documentDate,
    reason: body.reason,
    status: DOC_STATUSES.DRAFT,
    subtotal: totals.subtotal,
    discountTotal: totals.discountTotal,
    taxableAmount: totals.taxableAmount,
    taxAmount: totals.taxAmount,
    totalAmount: totals.totalAmount,
    notes: body.notes,
    createdBy: ctx.userId,
  })
  await replaceDebitNoteLines(note.id, note.organizationId, persistedNoteLines(totals))
  await recordFinanceStatusEvent({
    entityType: 'debit_note',
    entityId: note.id,
    organizationId: note.organizationId,
    branchId: note.branchId,
    toStatus: DOC_STATUSES.DRAFT,
    reason: 'created',
    actorUserId: ctx.userId,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.DEBIT_NOTE_CREATE,
    entityType: AUDIT_ENTITY_TYPES.DEBIT_NOTE,
    entityId: note.id,
    actorUserId: ctx.userId,
    organizationId: note.organizationId,
    branchId: note.branchId,
    metadata: { totalAmount: note.totalAmount },
    meta,
  })
  return debitDetail(note)
}

export async function updateDebitNoteDraft(
  ctx: AccessContext,
  id: string,
  body: { reason?: string; documentDate?: Date; notes?: string | null; lines?: LineBody[] },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.DEBIT_NOTE_CREATE)
  const existing = await loadAccessibleDebitNote(ctx, id)
  try {
    assertDraftMutable(existing.status)
  } catch {
    throw conflict('Posted financial documents cannot be edited.')
  }
  let totals = {
    subtotal: existing.subtotal,
    discountTotal: existing.discountTotal,
    taxableAmount: existing.taxableAmount,
    taxAmount: existing.taxAmount,
    totalAmount: existing.totalAmount,
  }
  if (body.lines) {
    const stamped = await stampDocumentTaxLines(
      {
        organizationId: existing.organizationId,
        legalEntityId: existing.legalEntityId,
        at: body.documentDate ?? existing.documentDate,
        transactionType: 'DEBIT_NOTE',
      },
      toLineInputs(body.lines),
    )
    const calculated = calculateInvoice(stamped)
    assertIssuedTaxDocument(calculated)
    if (existing.invoiceId) {
      assertDebitLinesDoNotDuplicateInvoice(await listInvoiceLines(existing.invoiceId), body.lines)
    }
    totals = calculated
    await replaceDebitNoteLines(existing.id, existing.organizationId, persistedNoteLines(calculated))
  }
  const updated = await persistDebitNoteDraft(existing.id, {
    reason: body.reason,
    documentDate: body.documentDate,
    notes: body.notes,
    ...totals,
  })
  if (!updated) throw conflict('Debit note could not be updated.')
  void meta
  return debitDetail(updated)
}

export async function postDebitNote(ctx: AccessContext, id: string, meta: RequestMeta) {
  assertAnyPermission(ctx, [PERMISSIONS.DEBIT_NOTE_POST, PERMISSIONS.FINANCIAL_ADJUSTMENT_POST])
  const existing = await loadAccessibleDebitNote(ctx, id)
  return runFinancialOperation({
    ctx,
    meta,
    organizationId: existing.organizationId,
    legalEntityId: existing.legalEntityId,
    branchId: existing.branchId,
    operationType: FINANCIAL_OPERATION_TYPES.DEBIT_NOTE_POST,
    sourceId: existing.id,
    payload: { id: existing.id, totalAmount: existing.totalAmount, invoiceId: existing.invoiceId ?? null },
    recover: (operation) => recoverPostedDebitNote(ctx, id, operation),
    execute: (operation) => executePostDebitNote(ctx, id, meta, operation),
    resultOf: (detail) => ({
      documentId: detail.id,
      documentNumber: detail.documentNumber,
      documentStatus: detail.status,
      journalId: detail.accountingJournalId,
    }),
  })
}

async function executePostDebitNote(
  ctx: AccessContext,
  id: string,
  meta: RequestMeta,
  operation: FinancialOperationRecord,
) {
  const existing = await loadAccessibleDebitNote(ctx, id)
  if (existing.status === DOC_STATUSES.POSTED && existing.accountingJournalId) {
    if (existing.invoiceId) await reconcileInvoiceNoteBalances(existing.invoiceId)
    await markFinancialOperationAllocation(operation.id)
    return debitDetail(existing)
  }
  if (existing.status === DOC_STATUSES.POSTED) {
    throw conflict(
      'This debit note is posted without a ledger journal. Historical journals are not created automatically.',
    )
  }
  if (!canTransitionDoc(existing.status, DOC_STATUSES.POSTED)) {
    throw invalidField('status', `A debit note cannot move from ${toPublicEnum(existing.status)} to posted`)
  }
  if (existing.invoiceId) {
    const invoice = await loadAccessibleInvoice(ctx, existing.invoiceId)
    if (invoice.status !== DOC_STATUSES.POSTED) {
      throw invalidField('invoiceId', 'Debit notes that reference an invoice require a posted invoice.')
    }
    const linkedJournal = invoice.accountingJournalId ? await findJournalById(invoice.accountingJournalId) : null
    const sourceJournal = await findJournalBySourceKey(invoice.organizationId, `invoice.posted:${invoice.id}`)
    const invoiceJournal = linkedJournal ?? sourceJournal
    if (!invoiceJournal || invoiceJournal.status !== JOURNAL_STATUSES.POSTED) {
      throw conflict(
        'The invoice has no ledger journal. Post the invoice to accounting before issuing a debit note. Historical invoices are not posted automatically.',
      )
    }
  }
  let debitLines = await listDebitNoteLines(existing.id)
  if (debitLines.some((line) => !line.taxCode || !line.taxTreatment)) {
    const stamped = await stampDocumentTaxLines(
      {
        organizationId: existing.organizationId,
        legalEntityId: existing.legalEntityId,
        at: existing.documentDate,
        transactionType: 'DEBIT_NOTE',
      },
      debitLines.map((line) => ({
        description: String(line.description),
        quantity: Number(line.quantity),
        unitPrice: String(line.unitPrice),
        discountAmount: String(line.discountAmount ?? '0.00'),
        taxRatePercent: line.taxRatePercent ? String(line.taxRatePercent) : undefined,
        taxCode: line.taxCode ? String(line.taxCode) : undefined,
        taxTreatment: line.taxTreatment ? String(line.taxTreatment) : undefined,
        pricingMode: line.pricingMode ? String(line.pricingMode) : undefined,
      })),
    )
    const stampedTotals = calculateInvoice(stamped)
    assertIssuedTaxDocument(stampedTotals)
    await replaceDebitNoteLines(existing.id, existing.organizationId, persistedNoteLines(stampedTotals))
    debitLines = await listDebitNoteLines(existing.id)
  }
  assertIssuedTaxDocument({
    taxableAmount: existing.taxableAmount,
    taxAmount: existing.taxAmount,
    totalAmount: existing.totalAmount,
    lines: debitLines.map((line) => ({
      taxCode: line.taxCode ? String(line.taxCode) : undefined,
      taxTreatment: line.taxTreatment ? String(line.taxTreatment) : undefined,
      taxRatePercent: String(line.taxRatePercent ?? '0.00'),
      taxableAmount: String(line.taxableAmount),
      taxAmount: String(line.taxAmount),
      lineTotal: String(line.lineTotal),
      pricingMode: line.pricingMode ? String(line.pricingMode) : undefined,
    })),
  })
  const postedJournal = await linkOperationalDocumentToAccounting(
    ctx,
    {
      organizationId: existing.organizationId,
      legalEntityId: existing.legalEntityId,
      branchId: existing.branchId,
      sourceModule: 'finance',
      sourceType: 'DEBIT_NOTE',
      sourceId: existing.id,
      eventType: 'debit_note.posted',
      entityType: 'debit_note',
      amount: existing.totalAmount,
      taxAmount: existing.taxAmount,
      taxableAmount: existing.taxableAmount,
      currency: existing.currency,
      description: `Debit note ${existing.documentNumber ?? existing.id}`,
      accountingDate: existing.documentDate,
      idempotencyKey: `debit_note.posted:${existing.id}`,
      customerId: existing.customerId,
      invoiceId: existing.invoiceId,
      contractId: existing.contractId,
    },
    meta,
  )
  if (String(postedJournal.status).toUpperCase() !== JOURNAL_STATUSES.POSTED) {
    throw conflict('Accounting journal was not posted. Debit note remains a draft.')
  }
  const documentNumber = existing.documentNumber ?? (await allocateDocumentNumber(existing.organizationId, 'debit_note'))
  const posted = await transitionDebitNote(existing.id, DOC_STATUSES.DRAFT, DOC_STATUSES.POSTED, {
    actorUserId: ctx.userId,
    documentNumber,
    accountingJournalId: postedJournal.journalId,
  })
  if (!posted) {
    const current = await loadAccessibleDebitNote(ctx, id)
    if (current.status === DOC_STATUSES.POSTED && current.accountingJournalId) {
      if (current.invoiceId) await reconcileInvoiceNoteBalances(current.invoiceId)
      await markFinancialOperationAllocation(operation.id)
      return debitDetail(current)
    }
    throw conflict('Debit note was already posted.')
  }
  await recordFinanceStatusEvent({
    entityType: 'debit_note',
    entityId: posted.id,
    organizationId: posted.organizationId,
    branchId: posted.branchId,
    fromStatus: DOC_STATUSES.DRAFT,
    toStatus: DOC_STATUSES.POSTED,
    reason: 'posted',
    actorUserId: ctx.userId,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.DEBIT_NOTE_POST,
    entityType: AUDIT_ENTITY_TYPES.DEBIT_NOTE,
    entityId: posted.id,
    actorUserId: ctx.userId,
    organizationId: posted.organizationId,
    branchId: posted.branchId,
    metadata: { documentNumber },
    meta,
  })
  if (posted.invoiceId) {
    await reconcileInvoiceNoteBalances(posted.invoiceId)
  }
  await markFinancialOperationAllocation(operation.id)
  const noteLines = await listDebitNoteLines(posted.id)
  const { recordTaxSnapshots } = await import('../tax/tax-transaction.service.js')
  await recordTaxSnapshots({
    organizationId: posted.organizationId,
    legalEntityId: posted.legalEntityId,
    branchId: posted.branchId,
    sourceType: 'DEBIT_NOTE',
    sourceId: posted.id,
    documentNumber: posted.documentNumber,
    customerId: posted.customerId,
    customerDisplayName: posted.customerDisplayName,
    transactionDate: posted.documentDate,
    currency: posted.currency,
    actorUserId: ctx.userId,
    lines: snapshotsFromIssuedLines(
      noteLines.map((line) => ({
        taxCode: line.taxCode ? String(line.taxCode) : undefined,
        taxCodeId: line.taxCodeId ? String(line.taxCodeId) : undefined,
        taxTreatment: line.taxTreatment ? String(line.taxTreatment) : undefined,
        taxRatePercent: String(line.taxRatePercent ?? '0.00'),
        pricingMode: line.pricingMode ? String(line.pricingMode) : undefined,
        taxableAmount: String(line.taxableAmount),
        taxAmount: String(line.taxAmount),
        lineTotal: String(line.lineTotal),
      })),
    ).map((snapshot) => ({
      taxCode: snapshot.taxCode,
      taxCodeId: snapshot.taxCodeId,
      taxRatePercent: snapshot.taxRatePercent,
      taxTreatment: snapshot.taxTreatment,
      taxableAmount: snapshot.taxableAmount,
      taxAmount: snapshot.taxAmount,
      grossAmount: snapshot.grossAmount,
      pricingMode: snapshot.pricingMode,
    })),
  })
  return debitDetail(posted)
}
