import { DOC_STATUSES } from '../../constants/finance.js'
import { FinancialAdjustment, FinancialAdjustmentLine } from '../../models/financial-adjustment.model.js'
import { CreditNote, CreditNoteLine } from '../../models/finance.model.js'
import { listInvoiceLines } from '../../repositories/finance/finance.repository.js'
import { toObjectId } from '../../repositories/object-id.js'
import { addMoney, compareMoney, normalizeMoney } from '../../utils/money.js'
import { invalidField } from '../../utils/httpErrors.js'
import { remainingCreditable } from './financial-adjustment-rules.js'

const UNISSUED_CREDIT_STATUSES = ['DRAFT', 'REQUESTED', 'PENDING_APPROVAL', 'APPROVED']
const CREDIT_ADJUSTMENT_TYPES = [
  'CUSTOMER_CREDIT_NOTE',
  'PARTIAL_INVOICE_REVERSAL',
  'FULL_INVOICE_REVERSAL',
  'INVOICE_CORRECTION',
]

export type CapacityOptions = {
  excludeCreditNoteId?: string
  excludeAdjustmentId?: string
}

async function sumNoteCreditsForLine(
  invoiceId: string,
  lineId: string,
  statuses: string[],
  excludeCreditNoteId?: string,
): Promise<string> {
  const invoiceObjectId = toObjectId(invoiceId)
  const lineObjectId = toObjectId(lineId)
  if (!invoiceObjectId || !lineObjectId) return '0.00'
  const notes = await CreditNote.find({
    invoiceId: invoiceObjectId,
    status: { $in: statuses },
    ...(excludeCreditNoteId && toObjectId(excludeCreditNoteId)
      ? { _id: { $ne: toObjectId(excludeCreditNoteId) } }
      : {}),
  })
    .select('_id')
    .lean()
  if (!notes.length) return '0.00'
  const lines = await CreditNoteLine.find({
    creditNoteId: { $in: notes.map((note) => note._id) },
    originalInvoiceLineId: lineObjectId,
  })
    .select('lineTotal')
    .lean()
  return lines.reduce((sum, line) => addMoney(sum, String(line.lineTotal)), '0.00')
}

async function sumUnissuedAdjustmentCreditsForLine(
  invoiceId: string,
  lineId: string,
  excludeAdjustmentId?: string,
): Promise<string> {
  const invoiceObjectId = toObjectId(invoiceId)
  const lineObjectId = toObjectId(lineId)
  if (!invoiceObjectId || !lineObjectId) return '0.00'
  const parentFilter: Record<string, unknown> = {
    originalDocumentId: invoiceObjectId,
    status: { $in: UNISSUED_CREDIT_STATUSES },
    adjustmentType: { $in: CREDIT_ADJUSTMENT_TYPES },
  }
  if (excludeAdjustmentId && toObjectId(excludeAdjustmentId)) {
    parentFilter._id = { $ne: toObjectId(excludeAdjustmentId) }
  }
  const parents = await FinancialAdjustment.find(parentFilter).select('_id').lean()
  if (!parents.length) return '0.00'
  const lines = await FinancialAdjustmentLine.find({
    adjustmentId: { $in: parents.map((row) => row._id) },
    originalInvoiceLineId: lineObjectId,
  })
    .select('currentCreditAmount totalAmount')
    .lean()
  let total = '0.00'
  for (const line of lines) {
    total = addMoney(total, String(line.currentCreditAmount ?? line.totalAmount ?? '0.00'))
  }
  return total
}

/**
 * Posted credits, draft credit notes, and unissued credit adjustments reserve line capacity.
 * Issued adjustments are represented by their credit note, so they are not counted twice.
 */
export async function reservedCreditsForInvoiceLine(
  invoiceId: string,
  lineId: string,
  options?: CapacityOptions,
): Promise<string> {
  const posted = await sumNoteCreditsForLine(invoiceId, lineId, [DOC_STATUSES.POSTED], options?.excludeCreditNoteId)
  const drafts = await sumNoteCreditsForLine(invoiceId, lineId, [DOC_STATUSES.DRAFT], options?.excludeCreditNoteId)
  const unissued = await sumUnissuedAdjustmentCreditsForLine(invoiceId, lineId, options?.excludeAdjustmentId)
  return addMoney(addMoney(posted, drafts), unissued)
}

export async function reservedCreditsForInvoice(invoiceId: string, options?: CapacityOptions): Promise<string> {
  const invoiceObjectId = toObjectId(invoiceId)
  if (!invoiceObjectId) return '0.00'
  const notes = await CreditNote.find({
    invoiceId: invoiceObjectId,
    status: { $in: [DOC_STATUSES.POSTED, DOC_STATUSES.DRAFT] },
    ...(options?.excludeCreditNoteId && toObjectId(options.excludeCreditNoteId)
      ? { _id: { $ne: toObjectId(options.excludeCreditNoteId) } }
      : {}),
  })
    .select('totalAmount')
    .lean()
  let reserved = notes.reduce((sum, note) => addMoney(sum, String(note.totalAmount)), '0.00')
  const parentFilter: Record<string, unknown> = {
    originalDocumentId: invoiceObjectId,
    status: { $in: UNISSUED_CREDIT_STATUSES },
    adjustmentType: { $in: CREDIT_ADJUSTMENT_TYPES },
  }
  if (options?.excludeAdjustmentId && toObjectId(options.excludeAdjustmentId)) {
    parentFilter._id = { $ne: toObjectId(options.excludeAdjustmentId) }
  }
  const adjustments = await FinancialAdjustment.find(parentFilter).select('totalAmount').lean()
  for (const row of adjustments) reserved = addMoney(reserved, String(row.totalAmount))
  return reserved
}

export async function remainingCreditableForCreditNoteLine(
  invoiceId: string,
  lineId: string,
  originalLineTotal: string,
  options?: CapacityOptions,
): Promise<{ previouslyCredited: string; remaining: string }> {
  const previouslyCredited = await reservedCreditsForInvoiceLine(invoiceId, lineId, options)
  return {
    previouslyCredited,
    remaining: remainingCreditable(originalLineTotal, previouslyCredited),
  }
}

/** Authoritative per-line check used when creating, issuing, or posting a credit note. */
export async function assertCreditNoteLinesWithinCapacity(
  invoiceId: string,
  lines: Array<{ originalInvoiceLineId?: string; lineTotal: string }>,
  options?: CapacityOptions,
): Promise<void> {
  const invoiceLines = await listInvoiceLines(invoiceId)
  const byId = new Map(invoiceLines.map((line) => [line.id, line]))
  const requestedByLine = new Map<string, string>()

  for (const line of lines) {
    if (!line.originalInvoiceLineId) {
      throw invalidField('originalInvoiceLineId', 'Each credit line must reference the original invoice line.')
    }
    const original = byId.get(line.originalInvoiceLineId)
    if (!original) throw invalidField('originalInvoiceLineId', 'Original invoice line was not found.')
    const current = requestedByLine.get(original.id) ?? '0.00'
    requestedByLine.set(original.id, addMoney(current, normalizeMoney(line.lineTotal)))
  }

  for (const [lineId, requested] of requestedByLine) {
    const original = byId.get(lineId)!
    const { remaining } = await remainingCreditableForCreditNoteLine(
      invoiceId,
      lineId,
      original.lineTotal,
      options,
    )
    if (compareMoney(requested, remaining) > 0) {
      throw invalidField(
        'currentCreditAmount',
        `Credit cannot exceed remaining creditable amount (${remaining}).`,
      )
    }
  }
}
