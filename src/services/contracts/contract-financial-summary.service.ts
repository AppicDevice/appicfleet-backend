/**
 * Loads posted finance documents for one contract and derives the shared totals.
 * Original issued invoices are never rewritten.
 */
import { JOURNAL_STATUSES } from '../../constants/accounting.js'
import { PERMISSIONS } from '../../constants/permissions.js'
import { findJournalById, findJournalBySourceKey } from '../../repositories/accounting/accounting.repository.js'
import { listCharges, transitionContract, type ContractRecord } from '../../repositories/contracts/contract.repository.js'
import {
  listFinanceDocumentsForContract,
  type CreditNoteRecord,
  type DebitNoteRecord,
  type InvoiceRecord,
} from '../../repositories/finance/finance.repository.js'
import type { AccessContext } from '../../types/access.js'
import { assertPermission } from '../authorization/authorization.service.js'
import { vatFlagsFromDetails } from '../pricing/rental-pricing.service.js'
import { loadAccessibleContract } from './contract-access.js'
import {
  buildContractFinancialSummary,
  overlayContractFinancialDetails,
  reconcileContractFinancials,
  type ContractFinancialReconciliation,
  type ContractFinancialSummary,
  type FinancialChargeInput,
  type FinancialJournalInput,
} from './contract-financial-summary.js'

function asChargeInput(row: Record<string, unknown>): FinancialChargeInput {
  return {
    kind: String(row.kind ?? ''),
    sourceId: row.sourceId ? String(row.sourceId) : undefined,
    supersededBy: row.supersededBy ? String(row.supersededBy) : undefined,
    unitAmount: row.unitAmount,
    quantityDays: row.quantityDays,
    totalAmount: row.totalAmount,
    taxAmount: row.taxAmount,
    billingStatus: row.billingStatus,
  }
}

export type LoadedContractFinancials = {
  summary: ContractFinancialSummary
  reconciliation: ContractFinancialReconciliation
  postedInvoiceCount: number
  invoices: InvoiceRecord[]
  creditNotes: CreditNoteRecord[]
  debitNotes: DebitNoteRecord[]
}

async function loadJournalsForContract(
  organizationId: string,
  invoices: InvoiceRecord[],
  creditNotes: CreditNoteRecord[],
  debitNotes: DebitNoteRecord[],
): Promise<FinancialJournalInput[]> {
  const seen = new Set<string>()
  const journals: FinancialJournalInput[] = []
  const push = (journal: Awaited<ReturnType<typeof findJournalById>>, sourceId?: string) => {
    if (!journal || seen.has(journal.id)) return
    seen.add(journal.id)
    journals.push({
      id: journal.id,
      sourceId: journal.sourceId ?? sourceId,
      status: journal.status,
      totalDebit: journal.totalDebit,
      totalCredit: journal.totalCredit,
    })
  }

  for (const invoice of invoices) {
    if (String(invoice.status) !== 'POSTED') continue
    const linked = invoice.accountingJournalId ? await findJournalById(invoice.accountingJournalId) : null
    const source = await findJournalBySourceKey(organizationId, `invoice.posted:${invoice.id}`)
    push(linked ?? source, invoice.id)
  }
  for (const note of creditNotes) {
    if (String(note.status) !== 'POSTED') continue
    const linked = note.accountingJournalId ? await findJournalById(note.accountingJournalId) : null
    const source = await findJournalBySourceKey(organizationId, `credit_note.posted:${note.id}`)
    push(linked ?? source, note.id)
  }
  for (const note of debitNotes) {
    if (String(note.status) !== 'POSTED') continue
    const linked = note.accountingJournalId ? await findJournalById(note.accountingJournalId) : null
    const source = await findJournalBySourceKey(organizationId, `debit_note.posted:${note.id}`)
    push(linked ?? source, note.id)
  }
  return journals.filter((row) => row.status === JOURNAL_STATUSES.POSTED || row.status === JOURNAL_STATUSES.REVERSED)
}

export async function loadContractFinancials(contract: ContractRecord): Promise<LoadedContractFinancials> {
  try {
    const { ensureRentalCharge } = await import('../finance/contract-invoice.service.js')
    await ensureRentalCharge(contract, contract.createdBy)
  } catch {
    // Totals still load if the rental line cannot be repaired.
  }
  const [charges, documents] = await Promise.all([
    listCharges(contract.id),
    listFinanceDocumentsForContract(contract.organizationId, contract.id),
  ])
  const flags = vatFlagsFromDetails((contract.details ?? {}) as Record<string, unknown>)
  const chargeInputs = charges.map((row) => asChargeInput(row as Record<string, unknown>))
  const summary = buildContractFinancialSummary({
    charges: chargeInputs,
    invoices: documents.invoices,
    creditNotes: documents.creditNotes,
    debitNotes: documents.debitNotes,
    flags,
  })
  const journals = await loadJournalsForContract(
    contract.organizationId,
    documents.invoices,
    documents.creditNotes,
    documents.debitNotes,
  )
  const reconciliation = reconcileContractFinancials({
    summary,
    invoices: documents.invoices,
    creditNotes: documents.creditNotes,
    debitNotes: documents.debitNotes,
    journals,
  })
  return {
    summary,
    reconciliation,
    postedInvoiceCount: documents.invoices.filter((row) => row.status === 'POSTED').length,
    invoices: documents.invoices,
    creditNotes: documents.creditNotes,
    debitNotes: documents.debitNotes,
  }
}

export function applyContractFinancialOverlay(
  contract: ContractRecord,
  loaded: LoadedContractFinancials,
): ContractRecord {
  return {
    ...contract,
    details: overlayContractFinancialDetails(
      (contract.details ?? {}) as Record<string, unknown>,
      loaded.summary,
      loaded.postedInvoiceCount,
    ),
  }
}

/** Persist derived totals onto the contract snapshot used by lists and older PDFs. */
export async function persistContractFinancialSnapshot(contract: ContractRecord): Promise<ContractRecord> {
  const loaded = await loadContractFinancials(contract)
  const details = overlayContractFinancialDetails(
    (contract.details ?? {}) as Record<string, unknown>,
    loaded.summary,
    loaded.postedInvoiceCount,
  )
  const saved = await transitionContract(contract.id, contract.organizationId, contract.status, contract.status, {
    details,
  })
  return saved ?? { ...contract, details }
}

export async function reconcileContractFinancialReport(
  ctx: AccessContext,
  contractId: string,
): Promise<ContractFinancialReconciliation & { contractId: string; summary: ContractFinancialSummary }> {
  assertPermission(ctx, PERMISSIONS.CONTRACT_VIEW)
  const contract = await loadAccessibleContract(ctx, contractId, { includeDeleted: true })
  const loaded = await loadContractFinancials(contract)
  return {
    contractId: contract.id,
    summary: loaded.summary,
    ...loaded.reconciliation,
  }
}
