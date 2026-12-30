/**
 * Loads posted finance documents for one contract and derives the shared totals.
 * Original issued invoices are never rewritten.
 */
import { JOURNAL_STATUSES } from '../../constants/accounting.js'
import { CHARGE_KINDS } from '../../constants/contracts.js'
import { DOC_STATUSES, INVOICE_LINE_SOURCES } from '../../constants/finance.js'
import { PERMISSIONS } from '../../constants/permissions.js'
import { findJournalById, findJournalBySourceKey } from '../../repositories/accounting/accounting.repository.js'
import {
  findContractById,
  listCharges,
  listExtensionContractIds,
  listReplacementContractIds,
  listReplacements,
  transitionContract,
  type ContractRecord,
} from '../../repositories/contracts/contract.repository.js'
import {
  findInvoiceById,
  findInvoiceLineBySource,
  listFinanceDocumentsForContract,
  type CreditNoteRecord,
  type DebitNoteRecord,
  type InvoiceRecord,
} from '../../repositories/finance/finance.repository.js'
import type { AccessContext } from '../../types/access.js'
import { assertPermission } from '../authorization/authorization.service.js'
import { vatFlagsFromDetails } from '../pricing/rental-pricing.service.js'
import { canAccessContract, loadAccessibleContract, resolveContractOrganization } from './contract-access.js'
import {
  buildContractFinancialSummary,
  originalRentalWasRewritten,
  overlayContractFinancialDetails,
  reconcileContractFinancials,
  type ContractFinancialReconciliation,
  type ContractFinancialSummary,
  type FinancialChargeInput,
  type FinancialJournalInput,
  type IssuedOriginalRental,
} from './contract-financial-summary.js'

function asChargeInput(row: Record<string, unknown>): FinancialChargeInput {
  return {
    id: row._id ? String(row._id) : row.id ? String(row.id) : undefined,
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

export const ORIGINAL_RENTAL_CORRECTION_PLAN = [
  'Leave every issued invoice, credit note, debit note, payment allocation, and journal unchanged.',
  'Restore the original RENTAL charge quantity, net, VAT, and period from the original posted invoice line.',
  'Keep each EXTENSION charge and its separate extension invoice.',
  'Recompute contract.details totals from unique original + extension + other charge events.',
  'Do not void, reissue, or edit INV amounts that already posted correctly.',
] as const

export type LoadedContractFinancials = {
  summary: ContractFinancialSummary
  reconciliation: ContractFinancialReconciliation
  postedInvoiceCount: number
  invoices: InvoiceRecord[]
  creditNotes: CreditNoteRecord[]
  debitNotes: DebitNoteRecord[]
  issuedOriginalRental: IssuedOriginalRental | null
  originalRentalRewritten: boolean
  canonicalCharges: FinancialChargeInput[]
}

async function loadIssuedOriginalRental(
  contract: ContractRecord,
  charges: Array<Record<string, unknown>>,
): Promise<IssuedOriginalRental | null> {
  const rental = charges.find(
    (row) => String(row.kind) === CHARGE_KINDS.RENTAL && !row.supersededBy,
  )
  if (!rental) return null
  const chargeId = String(rental._id ?? rental.id ?? '')
  if (!chargeId) return null
  const line = await findInvoiceLineBySource(
    contract.organizationId,
    INVOICE_LINE_SOURCES.CONTRACT_CHARGE,
    chargeId,
  )
  if (!line) return null
  const invoice = await findInvoiceById(line.invoiceId)
  if (!invoice || invoice.status !== DOC_STATUSES.POSTED) return null
  return {
    chargeId,
    taxableAmount: line.taxableAmount,
    taxAmount: line.taxAmount,
    lineTotal: line.lineTotal,
  }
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
  const details = (contract.details ?? {}) as Record<string, unknown>
  const flags = {
    ...vatFlagsFromDetails(details),
    taxRatePercent:
      typeof details.taxRatePercent === 'string' && details.taxRatePercent.trim()
        ? details.taxRatePercent
        : undefined,
  }
  const chargeRows = charges.map((row) => row as Record<string, unknown>)
  const chargeInputs = chargeRows.map((row) => asChargeInput(row))
  const issuedOriginalRental = await loadIssuedOriginalRental(contract, chargeRows)
  const originalRentalRewritten = originalRentalWasRewritten(chargeInputs, flags, issuedOriginalRental)
  const summary = buildContractFinancialSummary({
    charges: chargeInputs,
    invoices: documents.invoices,
    creditNotes: documents.creditNotes,
    debitNotes: documents.debitNotes,
    flags,
    issuedOriginalRental,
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
  if (originalRentalRewritten && issuedOriginalRental) {
    const original = chargeInputs.find((row) => row.id === issuedOriginalRental.chargeId)
    reconciliation.mismatches.push({
      code: 'original_rental_rewritten',
      documentId: issuedOriginalRental.chargeId,
      expected: issuedOriginalRental.lineTotal,
      actual: original
        ? String(original.totalAmount ?? '0.00')
        : summary.originalContractAmount,
    })
  }
  return {
    summary,
    reconciliation,
    postedInvoiceCount: documents.invoices.filter((row) => row.status === 'POSTED').length,
    invoices: documents.invoices,
    creditNotes: documents.creditNotes,
    debitNotes: documents.debitNotes,
    issuedOriginalRental,
    originalRentalRewritten,
    canonicalCharges: chargeInputs,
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
  if (loaded.issuedOriginalRental) {
    if (details.originalNetAmount == null) details.originalNetAmount = loaded.issuedOriginalRental.taxableAmount
    if (details.originalVatAmount == null) details.originalVatAmount = loaded.issuedOriginalRental.taxAmount
    if (details.originalGrandTotal == null) details.originalGrandTotal = loaded.issuedOriginalRental.lineTotal
  }
  const saved = await transitionContract(contract.id, contract.organizationId, contract.status, contract.status, {
    details,
  })
  return saved ?? { ...contract, details }
}

export async function reconcileContractFinancialReport(
  ctx: AccessContext,
  contractId: string,
): Promise<
  ContractFinancialReconciliation & {
    contractId: string
    summary: ContractFinancialSummary
    originalRentalRewritten: boolean
    correctionPlan: readonly string[]
  }
> {
  assertPermission(ctx, PERMISSIONS.CONTRACT_VIEW)
  const contract = await loadAccessibleContract(ctx, contractId, { includeDeleted: true })
  const loaded = await loadContractFinancials(contract)
  return {
    contractId: contract.id,
    summary: loaded.summary,
    originalRentalRewritten: loaded.originalRentalRewritten,
    correctionPlan: loaded.originalRentalRewritten ? ORIGINAL_RENTAL_CORRECTION_PLAN : [],
    ...loaded.reconciliation,
  }
}

export type ExtensionFinancialDiscrepancy = {
  contractId: string
  contractNumber: string
  originalInvoiceTotal: string
  postedInvoiceTotals: string
  contractGrandTotal: string
  originalRentalRewritten: boolean
  mismatches: ContractFinancialReconciliation['mismatches']
  correctionPlan: readonly string[]
}

/** Read-only scan of extended contracts whose stored rental no longer matches issued invoices. */
export async function listExtensionFinancialDiscrepancies(
  ctx: AccessContext,
  organizationId?: string,
): Promise<{ items: ExtensionFinancialDiscrepancy[]; historicalInvoicesUnchanged: true }> {
  assertPermission(ctx, PERMISSIONS.CONTRACT_VIEW)
  const orgId = resolveContractOrganization(ctx, organizationId)
  const contractIds = await listExtensionContractIds(orgId)
  const items: ExtensionFinancialDiscrepancy[] = []
  for (const contractId of contractIds) {
    const contract = await findContractById(contractId, { includeDeleted: true })
    if (!contract || contract.organizationId !== orgId || !canAccessContract(ctx, contract)) continue
    const loaded = await loadContractFinancials(contract)
    const drifted =
      loaded.originalRentalRewritten ||
      loaded.reconciliation.mismatches.some(
        (row) => row.code === 'contract_total_vs_posted' || row.code === 'original_rental_rewritten',
      )
    if (!drifted) continue
    const originalInvoice = loaded.invoices.find((row) => row.status === 'POSTED')
    items.push({
      contractId: contract.id,
      contractNumber: contract.contractNumber,
      originalInvoiceTotal: originalInvoice?.totalAmount ?? '0.00',
      postedInvoiceTotals: loaded.summary.postedInvoiceTotals,
      contractGrandTotal: loaded.summary.contractGrandTotal,
      originalRentalRewritten: loaded.originalRentalRewritten,
      mismatches: loaded.reconciliation.mismatches,
      correctionPlan: ORIGINAL_RENTAL_CORRECTION_PLAN,
    })
  }
  return { items, historicalInvoicesUnchanged: true }
}

export const REPLACEMENT_CORRECTION_PLAN = [
  'Leave every issued invoice, credit note, payment allocation, and journal unchanged.',
  'Rebuild the rental obligation from the original charge schedule, extensions, and recalculate events.',
  'Compare that obligation with posted rental invoices and pending replacement charges.',
  'Issue a reviewed supplemental invoice or credit note only for a confirmed remaining difference.',
  'Do not edit INV amounts that already posted.',
] as const

export type ReplacementFinancialDiscrepancy = {
  contractId: string
  contractNumber: string
  displayedGrandTotal: string
  postedInvoiceTotals: string
  replacementCount: number
  recalculateSnapshots: Array<{
    replacementId: string
    originalRentalAmount?: string
    revisedContractRental?: string
    additionalRentalAmount?: string
    newInvoiceAmount?: string
  }>
  correctionPlan: readonly string[]
}

/** Read-only scan of replaced contracts whose displayed total drifted from posted invoices. */
export async function listReplacementFinancialDiscrepancies(
  ctx: AccessContext,
  organizationId?: string,
): Promise<{ items: ReplacementFinancialDiscrepancy[]; historicalInvoicesUnchanged: true }> {
  assertPermission(ctx, PERMISSIONS.CONTRACT_VIEW)
  const orgId = resolveContractOrganization(ctx, organizationId)
  const contractIds = await listReplacementContractIds(orgId)
  const items: ReplacementFinancialDiscrepancy[] = []
  for (const contractId of contractIds) {
    const contract = await findContractById(contractId, { includeDeleted: true })
    if (!contract || contract.organizationId !== orgId || !canAccessContract(ctx, contract)) continue
    const loaded = await loadContractFinancials(contract)
    const replacements = await listReplacements(contract.id)
    const details = (contract.details ?? {}) as Record<string, unknown>
    const displayed = String(details.grandTotal ?? loaded.summary.contractGrandTotal)
    const drifted =
      displayed !== loaded.summary.postedInvoiceTotals ||
      loaded.summary.contractGrandTotal !== loaded.summary.postedInvoiceTotals ||
      replacements.some((row) => {
        const snapshot =
          row.billingSnapshot && typeof row.billingSnapshot === 'object'
            ? (row.billingSnapshot as Record<string, unknown>)
            : {}
        return String(row.billingMethod ?? '') === 'recalculate' && snapshot.originalRentalAmount != null
      })
    if (!drifted && replacements.length === 0) continue
    if (!drifted) continue
    items.push({
      contractId: contract.id,
      contractNumber: contract.contractNumber,
      displayedGrandTotal: displayed,
      postedInvoiceTotals: loaded.summary.postedInvoiceTotals,
      replacementCount: replacements.length,
      recalculateSnapshots: replacements
        .filter((row) => String(row.billingMethod ?? '') === 'recalculate')
        .map((row) => {
          const snapshot =
            row.billingSnapshot && typeof row.billingSnapshot === 'object'
              ? (row.billingSnapshot as Record<string, unknown>)
              : {}
          return {
            replacementId: String(row._id),
            originalRentalAmount:
              typeof snapshot.originalRentalAmount === 'string' ? snapshot.originalRentalAmount : undefined,
            revisedContractRental:
              typeof snapshot.revisedContractRental === 'string' ? snapshot.revisedContractRental : undefined,
            additionalRentalAmount:
              typeof snapshot.additionalRentalAmount === 'string' ? snapshot.additionalRentalAmount : undefined,
            newInvoiceAmount:
              typeof snapshot.newInvoiceAmount === 'string' ? snapshot.newInvoiceAmount : undefined,
          }
        }),
      correctionPlan: REPLACEMENT_CORRECTION_PLAN,
    })
  }
  return { items, historicalInvoicesUnchanged: true }
}
