/**
 * Read-only check of posted invoices against ledger journals.
 * Historical invoices are never rewritten and missing journals are not created here.
 */
import { JOURNAL_STATUSES } from '../../constants/accounting.js'
import { PERMISSIONS } from '../../constants/permissions.js'
import { findJournalById, findJournalBySourceKey } from '../../repositories/accounting/accounting.repository.js'
import { listPostedInvoices } from '../../repositories/finance/finance.repository.js'
import type { AccessContext } from '../../types/access.js'
import { assertPermission } from '../authorization/authorization.service.js'
import { isOrganizationWide, resolveFinanceOrganization } from './finance-access.js'

export type InvoiceLedgerCorrection =
  | 'none'
  | 'link_existing_journal'
  | 'post_journal_manually'

export type InvoiceLedgerReconciliationRow = {
  invoiceId: string
  invoiceNumber?: string
  invoiceAmount: string
  postingStatus: string
  accountingJournalId?: string
  journalNumber?: string
  journalStatus?: string
  missingJournal: boolean
  correction: InvoiceLedgerCorrection
}

export function invoiceLedgerCorrection(input: {
  linkedJournalId?: string
  linkedJournalStatus?: string
  sourceJournalId?: string
  sourceJournalStatus?: string
}): InvoiceLedgerCorrection {
  if (input.linkedJournalId && input.linkedJournalStatus === JOURNAL_STATUSES.POSTED) return 'none'
  if (input.sourceJournalId && input.sourceJournalStatus === JOURNAL_STATUSES.POSTED) {
    return input.linkedJournalId === input.sourceJournalId ? 'none' : 'link_existing_journal'
  }
  return 'post_journal_manually'
}

export async function reconcileInvoiceLedger(ctx: AccessContext, organizationId?: string) {
  assertPermission(ctx, PERMISSIONS.INVOICE_VIEW)
  const orgId = resolveFinanceOrganization(ctx, organizationId)
  const invoices = await listPostedInvoices({
    organizationId: orgId,
    branchIds: isOrganizationWide(ctx) ? undefined : ctx.branchIds,
    legalEntityIds: !isOrganizationWide(ctx) && ctx.legalEntityIds.length > 0 ? ctx.legalEntityIds : undefined,
  })

  const rows: InvoiceLedgerReconciliationRow[] = []
  for (const invoice of invoices) {
    const sourceJournal = await findJournalBySourceKey(orgId, `invoice.posted:${invoice.id}`)
    const linked = invoice.accountingJournalId ? await findJournalById(invoice.accountingJournalId) : null
    const journal = linked ?? sourceJournal
    const correction = invoiceLedgerCorrection({
      linkedJournalId: invoice.accountingJournalId,
      linkedJournalStatus: linked?.status,
      sourceJournalId: sourceJournal?.id,
      sourceJournalStatus: sourceJournal?.status,
    })
    if (correction === 'none' && invoice.accountingJournalId) continue
    rows.push({
      invoiceId: invoice.id,
      invoiceNumber: invoice.documentNumber,
      invoiceAmount: invoice.totalAmount,
      postingStatus: invoice.status.toLowerCase(),
      accountingJournalId: journal?.id ?? invoice.accountingJournalId,
      journalNumber: journal?.journalNumber,
      journalStatus: journal?.status?.toLowerCase(),
      missingJournal: !journal || journal.status !== JOURNAL_STATUSES.POSTED,
      correction,
    })
  }

  return {
    organizationId: orgId,
    postedInvoiceCount: invoices.length,
    mismatchCount: rows.length,
    historicalInvoicesUnchanged: true as const,
    autoCreatedJournals: false as const,
    items: rows,
  }
}
