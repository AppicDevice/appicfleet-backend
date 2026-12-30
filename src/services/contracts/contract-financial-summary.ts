/**
 * Authoritative contract financial rollup.
 * Amounts stay decimal strings; drafts never count as posted.
 */
import { CHARGE_KINDS } from '../../constants/contracts.js'
import { DOC_STATUSES } from '../../constants/finance.js'
import { JOURNAL_STATUSES } from '../../constants/accounting.js'
import {
  addMoney,
  compareMoney,
  isZeroMoney,
  multiplyMoney,
  normalizeMoney,
  percentOfMoney,
  subtractMoney,
} from '../../utils/money.js'


export type FinancialChargeInput = {
  id?: string
  kind: string
  sourceId?: string
  supersededBy?: string
  unitAmount?: unknown
  quantityDays?: unknown
  totalAmount?: unknown
  taxAmount?: unknown
  billingStatus?: unknown
}

/** Posted original invoice line for the primary RENTAL charge. */
export type IssuedOriginalRental = {
  chargeId: string
  taxableAmount: string
  taxAmount: string
  lineTotal: string
}

export type FinancialInvoiceInput = {
  id: string
  documentNumber?: string
  status: string
  totalAmount?: unknown
  taxAmount?: unknown
  taxableAmount?: unknown
  paidAmount?: unknown
  creditedAmount?: unknown
  outstandingAmount?: unknown
  accountingJournalId?: string
}

export type FinancialNoteInput = {
  id: string
  documentNumber?: string
  invoiceId?: string
  status: string
  totalAmount?: unknown
  taxAmount?: unknown
  accountingJournalId?: string
}

export type FinancialJournalInput = {
  id: string
  sourceId?: string
  status: string
  totalDebit: string
  totalCredit: string
}

export type ChargeMoney = {
  net: string
  vat: string
  gross: string
}

export type ContractVatFlags = {
  addVat: boolean
  amountContainsVat: boolean
  taxRatePercent?: string
}

export type ContractFinancialSummary = {
  originalContractAmount: string
  originalVatAmount: string
  additionalRentalCharges: string
  replacementRentalAdjustments: string
  extensionRentalCharges: string
  creditNotes: string
  debitNotes: string
  postedInvoiceTotals: string
  pendingAdjustments: string
  outstandingBalance: string
  contractNet: string
  contractVat: string
  contractGrandTotal: string
  paidAmount: string
  draftInvoiceTotals: string
  draftCreditNotes: string
  draftDebitNotes: string
  pendingChargeTotals: string
}

export type ContractFinancialMismatch = {
  code:
    | 'invoice_total_vs_posted'
    | 'outstanding_vs_posted'
    | 'invoice_journal_amount'
    | 'journal_unbalanced'
    | 'missing_journal'
    | 'note_journal_unbalanced'
    | 'original_rental_rewritten'
    | 'contract_total_vs_posted'
  documentId?: string
  documentNumber?: string
  expected: string
  actual: string
}

export type ContractFinancialReconciliation = {
  totalInvoiced: string
  outstandingBalance: string
  paymentsReceived: string
  postedCreditNotes: string
  postedDebitNotes: string
  journalsBalanced: boolean
  invoicesMatchJournals: boolean
  outstandingMatchesPosted: boolean
  mismatches: ContractFinancialMismatch[]
  historicalInvoicesUnchanged: true
}

function moneyOf(value: unknown, fallback = '0.00'): string {
  if (value == null) return fallback
  const text = String(value).trim().replace(/,/g, '')
  if (!text || !/^-?\d+(\.\d+)?$/.test(text)) return fallback
  return normalizeMoney(text)
}

function absMoney(value: string): string {
  return value.startsWith('-') ? value.slice(1) : value
}

function signedVat(net: string, vatAbs: string): string {
  if (isZeroMoney(vatAbs)) return '0.00'
  return compareMoney(net, '0.00') < 0 ? `-${absMoney(vatAbs)}` : absMoney(vatAbs)
}

function isPosted(status: string): boolean {
  return String(status).toUpperCase() === DOC_STATUSES.POSTED
}

function isDraft(status: string): boolean {
  return String(status).toUpperCase() === DOC_STATUSES.DRAFT
}

function billingStatusOf(value: unknown): string {
  return String(value ?? 'PENDING').toUpperCase()
}

function kindOf(value: string): string {
  return String(value ?? '').toUpperCase()
}

/**
 * Split a stored charge into net / VAT / gross using the same exclusive-vs-gross
 * rule as invoice lines. Exclusive totals keep VAT beside the net amount.
 */
export function chargeAmountsFromStoredCharge(
  charge: FinancialChargeInput,
  flags: ContractVatFlags = { addVat: false, amountContainsVat: false },
): ChargeMoney {
  const unit = moneyOf(charge.unitAmount)
  const quantityRaw = Number(charge.quantityDays)
  const quantity = Number.isInteger(quantityRaw) && quantityRaw > 0 ? quantityRaw : 1
  const storedTotal = moneyOf(charge.totalAmount)
  const taxAmount = moneyOf(charge.taxAmount)
  let product = unit
  try {
    product = multiplyMoney(unit, quantity)
  } catch {
    product = unit
  }

  const storedLooksExclusive =
    compareMoney(storedTotal, product) === 0 || compareMoney(storedTotal, unit) === 0
  const storedLooksGross =
    taxAmount !== '0.00' &&
    compareMoney(absMoney(storedTotal), absMoney(taxAmount)) >= 0 &&
    (!storedLooksExclusive || flags.amountContainsVat)
  const net = storedLooksGross ? subtractMoney(storedTotal, taxAmount, true) : storedTotal
  let vat = taxAmount !== '0.00' ? signedVat(net, taxAmount) : '0.00'

  const kind = kindOf(charge.kind)
  if (
    kind === CHARGE_KINDS.VEHICLE_ADJUSTMENT &&
    compareMoney(net, '0.00') < 0 &&
    isZeroMoney(vat) &&
    flags.addVat &&
    !flags.amountContainsVat
  ) {
    vat = signedVat(net, percentOfMoney(absMoney(net), flags.taxRatePercent || '0.00'))
  }
  // Older rental lines were stored with tax 0 while the invoice applied contract VAT.
  if (
    kind === CHARGE_KINDS.RENTAL &&
    isZeroMoney(vat) &&
    flags.addVat &&
    !flags.amountContainsVat
  ) {
    vat = signedVat(net, percentOfMoney(absMoney(net), flags.taxRatePercent || '0.00'))
  }

  return { net, vat, gross: addMoney(net, vat) }
}

function sumCharges(
  charges: readonly FinancialChargeInput[],
  flags: ContractVatFlags,
  predicate: (charge: FinancialChargeInput) => boolean,
): ChargeMoney {
  return charges.filter(predicate).reduce<ChargeMoney>(
    (sum, charge) => {
      const amounts = chargeAmountsFromStoredCharge(charge, flags)
      return {
        net: addMoney(sum.net, amounts.net),
        vat: addMoney(sum.vat, amounts.vat),
        gross: addMoney(sum.gross, amounts.gross),
      }
    },
    { net: '0.00', vat: '0.00', gross: '0.00' },
  )
}

function isActiveCharge(charge: FinancialChargeInput): boolean {
  return !charge.supersededBy
}

function issuedOriginalAmounts(issued: IssuedOriginalRental): ChargeMoney {
  return {
    net: moneyOf(issued.taxableAmount),
    vat: moneyOf(issued.taxAmount),
    gross: moneyOf(issued.lineTotal),
  }
}

function isOriginalRentalCharge(charge: FinancialChargeInput, issued?: IssuedOriginalRental | null): boolean {
  if (kindOf(charge.kind) !== CHARGE_KINDS.RENTAL || !isActiveCharge(charge)) return false
  if (!issued?.chargeId) return true
  return !charge.id || charge.id === issued.chargeId
}

function amountsForCharge(
  charge: FinancialChargeInput,
  flags: ContractVatFlags,
  issued?: IssuedOriginalRental | null,
): ChargeMoney {
  if (issued && isOriginalRentalCharge(charge, issued)) return issuedOriginalAmounts(issued)
  return chargeAmountsFromStoredCharge(charge, flags)
}

function sumCanonicalCharges(
  charges: readonly FinancialChargeInput[],
  flags: ContractVatFlags,
  predicate: (charge: FinancialChargeInput) => boolean,
  issued?: IssuedOriginalRental | null,
): ChargeMoney {
  return charges.filter(predicate).reduce<ChargeMoney>(
    (sum, charge) => {
      const amounts = amountsForCharge(charge, flags, issued)
      return {
        net: addMoney(sum.net, amounts.net),
        vat: addMoney(sum.vat, amounts.vat),
        gross: addMoney(sum.gross, amounts.gross),
      }
    },
    { net: '0.00', vat: '0.00', gross: '0.00' },
  )
}

/** Restore original rental amounts from the issued invoice line when the stored charge was rewritten. */
export function canonicalizeOriginalRentalCharges(
  charges: readonly FinancialChargeInput[],
  issued?: IssuedOriginalRental | null,
): FinancialChargeInput[] {
  if (!issued) return charges.map((charge) => ({ ...charge }))
  return charges.map((charge) => {
    if (!isOriginalRentalCharge(charge, issued)) return { ...charge }
    return {
      ...charge,
      quantityDays: 1,
      unitAmount: issued.taxableAmount,
      totalAmount: issued.taxableAmount,
      taxAmount: issued.taxAmount,
    }
  })
}

export function originalRentalWasRewritten(
  charges: readonly FinancialChargeInput[],
  flags: ContractVatFlags,
  issued?: IssuedOriginalRental | null,
): boolean {
  if (!issued) return false
  const original = charges.find((charge) => isOriginalRentalCharge(charge, issued))
  if (!original) return false
  const stored = chargeAmountsFromStoredCharge(original, flags)
  return compareMoney(stored.gross, moneyOf(issued.lineTotal)) !== 0
}

export function buildContractFinancialSummary(input: {
  charges: readonly FinancialChargeInput[]
  invoices: readonly FinancialInvoiceInput[]
  creditNotes: readonly FinancialNoteInput[]
  debitNotes: readonly FinancialNoteInput[]
  flags?: ContractVatFlags
  issuedOriginalRental?: IssuedOriginalRental | null
}): ContractFinancialSummary {
  const flags = input.flags ?? { addVat: false, amountContainsVat: false }
  const issued = input.issuedOriginalRental ?? null
  const charges = canonicalizeOriginalRentalCharges(input.charges, issued)
  const originalRental = charges.find((charge) => isOriginalRentalCharge(charge, issued))
  const originalAmounts = issued
    ? issuedOriginalAmounts(issued)
    : originalRental
      ? chargeAmountsFromStoredCharge(originalRental, flags)
      : { net: '0.00', vat: '0.00', gross: '0.00' }

  const additionalBase = sumCanonicalCharges(
    charges,
    flags,
    (charge) =>
      isActiveCharge(charge) &&
      [
        CHARGE_KINDS.ADDON,
        CHARGE_KINDS.PROTECTION,
        CHARGE_KINDS.MILEAGE,
        CHARGE_KINDS.FUEL,
        CHARGE_KINDS.FINE_RECOVERY,
        CHARGE_KINDS.TOLL_RECOVERY,
      ].includes(kindOf(charge.kind) as (typeof CHARGE_KINDS)[keyof typeof CHARGE_KINDS]),
    issued,
  )
  const amendment = charges.find(
    (charge) => isActiveCharge(charge) && kindOf(charge.kind) === CHARGE_KINDS.AMENDMENT,
  )
  const amendmentDelta = amendment
    ? subtractMoney(amountsForCharge(amendment, flags, issued).gross, originalAmounts.gross, true)
    : '0.00'
  const additional = {
    ...additionalBase,
    gross: addMoney(additionalBase.gross, amendmentDelta),
  }
  const replacement = sumCanonicalCharges(
    charges,
    flags,
    (charge) => isActiveCharge(charge) && kindOf(charge.kind) === CHARGE_KINDS.VEHICLE_ADJUSTMENT,
    issued,
  )
  const extension = sumCanonicalCharges(
    charges,
    flags,
    (charge) => isActiveCharge(charge) && kindOf(charge.kind) === CHARGE_KINDS.EXTENSION,
    issued,
  )
  const active = sumCanonicalCharges(charges, flags, isActiveCharge, issued)

  const postedInvoices = input.invoices.filter((row) => isPosted(row.status))
  const draftInvoices = input.invoices.filter((row) => isDraft(row.status))
  const postedCredits = input.creditNotes.filter((row) => isPosted(row.status))
  const draftCredits = input.creditNotes.filter((row) => isDraft(row.status))
  const postedDebits = input.debitNotes.filter((row) => isPosted(row.status))
  const draftDebits = input.debitNotes.filter((row) => isDraft(row.status))

  const postedInvoiceTotals = postedInvoices.reduce(
    (sum, row) => addMoney(sum, moneyOf(row.totalAmount)),
    '0.00',
  )
  const paidAmount = postedInvoices.reduce((sum, row) => addMoney(sum, moneyOf(row.paidAmount)), '0.00')
  const outstandingBalance = postedInvoices.reduce(
    (sum, row) => addMoney(sum, moneyOf(row.outstandingAmount)),
    '0.00',
  )
  const creditNotes = postedCredits.reduce((sum, row) => addMoney(sum, moneyOf(row.totalAmount)), '0.00')
  const debitNotes = postedDebits.reduce((sum, row) => addMoney(sum, moneyOf(row.totalAmount)), '0.00')
  const draftInvoiceTotals = draftInvoices.reduce(
    (sum, row) => addMoney(sum, moneyOf(row.totalAmount)),
    '0.00',
  )
  const draftCreditNotes = draftCredits.reduce((sum, row) => addMoney(sum, moneyOf(row.totalAmount)), '0.00')
  const draftDebitNotes = draftDebits.reduce((sum, row) => addMoney(sum, moneyOf(row.totalAmount)), '0.00')

  const pendingCharges = sumCanonicalCharges(
    charges,
    flags,
    (charge) => isActiveCharge(charge) && billingStatusOf(charge.billingStatus) === 'PENDING',
    issued,
  )
  const pendingAdjustments = addMoney(
    addMoney(pendingCharges.gross, draftInvoiceTotals),
    addMoney(draftCreditNotes, draftDebitNotes),
  )

  const hasPostedInvoices = postedInvoices.length > 0
  return {
    originalContractAmount: originalAmounts.net,
    originalVatAmount: originalAmounts.vat,
    additionalRentalCharges: additional.gross,
    replacementRentalAdjustments: replacement.gross,
    extensionRentalCharges: extension.gross,
    creditNotes,
    debitNotes,
    postedInvoiceTotals,
    pendingAdjustments,
    outstandingBalance: hasPostedInvoices ? outstandingBalance : '0.00',
    contractNet: active.net,
    contractVat: active.vat,
    contractGrandTotal: active.gross,
    paidAmount,
    draftInvoiceTotals,
    draftCreditNotes,
    draftDebitNotes,
    pendingChargeTotals: pendingCharges.gross,
  }
}

export function overlayContractFinancialDetails(
  details: Record<string, unknown> | undefined,
  summary: ContractFinancialSummary,
  postedInvoiceCount: number,
): Record<string, unknown> {
  const next = { ...(details ?? {}) }
  if (!isZeroMoney(summary.contractGrandTotal) || next.grandTotal == null) {
    next.netAmount = summary.contractNet
    next.vatAmount = summary.contractVat
    next.grandTotal = summary.contractGrandTotal
  }
  next.paidTotal = postedInvoiceCount > 0 ? summary.paidAmount : next.paidTotal
  if (postedInvoiceCount > 0) next.balanceDue = summary.outstandingBalance
  else if (next.balanceDue == null) next.balanceDue = summary.outstandingBalance
  return next
}

export function reconcileContractFinancials(input: {
  summary: ContractFinancialSummary
  invoices: readonly FinancialInvoiceInput[]
  creditNotes: readonly FinancialNoteInput[]
  debitNotes: readonly FinancialNoteInput[]
  journals: readonly FinancialJournalInput[]
}): ContractFinancialReconciliation {
  const mismatches: ContractFinancialMismatch[] = []
  const postedInvoices = input.invoices.filter((row) => isPosted(row.status))
  const postedCredits = input.creditNotes.filter((row) => isPosted(row.status))
  const postedDebits = input.debitNotes.filter((row) => isPosted(row.status))
  const journalsById = new Map(input.journals.map((row) => [row.id, row]))
  const journalsBySource = new Map(
    input.journals.filter((row) => row.sourceId).map((row) => [row.sourceId as string, row]),
  )

  const totalInvoiced = postedInvoices.reduce((sum, row) => addMoney(sum, moneyOf(row.totalAmount)), '0.00')
  if (compareMoney(totalInvoiced, input.summary.postedInvoiceTotals) !== 0) {
    mismatches.push({
      code: 'invoice_total_vs_posted',
      expected: totalInvoiced,
      actual: input.summary.postedInvoiceTotals,
    })
  }

  const outstandingFromInvoices = postedInvoices.reduce(
    (sum, row) => addMoney(sum, moneyOf(row.outstandingAmount)),
    '0.00',
  )
  const paymentsReceived = postedInvoices.reduce((sum, row) => addMoney(sum, moneyOf(row.paidAmount)), '0.00')
  const creditedOnInvoices = postedInvoices.reduce(
    (sum, row) => addMoney(sum, moneyOf(row.creditedAmount)),
    '0.00',
  )
  const expectedOutstanding = subtractMoney(
    subtractMoney(totalInvoiced, paymentsReceived, true),
    creditedOnInvoices,
    true,
  )
  const outstandingMatchesPosted =
    compareMoney(outstandingFromInvoices, input.summary.outstandingBalance) === 0 ||
    postedInvoices.length === 0
  if (postedInvoices.length > 0 && compareMoney(outstandingFromInvoices, expectedOutstanding) !== 0) {
    mismatches.push({
      code: 'outstanding_vs_posted',
      expected: expectedOutstanding,
      actual: outstandingFromInvoices,
    })
  }

  if (
    postedInvoices.length > 0 &&
    compareMoney(input.summary.contractGrandTotal, input.summary.postedInvoiceTotals) !== 0 &&
    isZeroMoney(input.summary.pendingChargeTotals)
  ) {
    mismatches.push({
      code: 'contract_total_vs_posted',
      expected: input.summary.postedInvoiceTotals,
      actual: input.summary.contractGrandTotal,
    })
  }

  let journalsBalanced = true
  let invoicesMatchJournals = true

  const checkJournal = (
    journal: FinancialJournalInput | undefined,
    documentId: string,
    documentNumber: string | undefined,
    amount: string,
    missingCode: ContractFinancialMismatch['code'],
  ) => {
    if (!journal || journal.status !== JOURNAL_STATUSES.POSTED) {
      invoicesMatchJournals = false
      mismatches.push({
        code: missingCode,
        documentId,
        documentNumber,
        expected: amount,
        actual: '0.00',
      })
      return
    }
    if (compareMoney(journal.totalDebit, journal.totalCredit) !== 0) {
      journalsBalanced = false
      mismatches.push({
        code: 'journal_unbalanced',
        documentId,
        documentNumber,
        expected: journal.totalDebit,
        actual: journal.totalCredit,
      })
    }
    if (compareMoney(journal.totalDebit, amount) !== 0) {
      invoicesMatchJournals = false
      mismatches.push({
        code: 'invoice_journal_amount',
        documentId,
        documentNumber,
        expected: amount,
        actual: journal.totalDebit,
      })
    }
  }

  for (const invoice of postedInvoices) {
    const journal =
      (invoice.accountingJournalId ? journalsById.get(invoice.accountingJournalId) : undefined) ??
      journalsBySource.get(invoice.id)
    checkJournal(journal, invoice.id, invoice.documentNumber, moneyOf(invoice.totalAmount), 'missing_journal')
  }
  for (const note of [...postedCredits, ...postedDebits]) {
    const journal =
      (note.accountingJournalId ? journalsById.get(note.accountingJournalId) : undefined) ??
      journalsBySource.get(note.id)
    if (!journal) continue
    if (compareMoney(journal.totalDebit, journal.totalCredit) !== 0) {
      journalsBalanced = false
      mismatches.push({
        code: 'note_journal_unbalanced',
        documentId: note.id,
        documentNumber: note.documentNumber,
        expected: journal.totalDebit,
        actual: journal.totalCredit,
      })
    }
  }

  return {
    totalInvoiced,
    outstandingBalance: postedInvoices.length > 0 ? outstandingFromInvoices : input.summary.outstandingBalance,
    paymentsReceived,
    postedCreditNotes: postedCredits.reduce((sum, row) => addMoney(sum, moneyOf(row.totalAmount)), '0.00'),
    postedDebitNotes: postedDebits.reduce((sum, row) => addMoney(sum, moneyOf(row.totalAmount)), '0.00'),
    journalsBalanced,
    invoicesMatchJournals,
    outstandingMatchesPosted,
    mismatches,
    historicalInvoicesUnchanged: true,
  }
}

export function replacementChargeSummary(
  charges: readonly FinancialChargeInput[],
  flags?: ContractVatFlags,
): ChargeMoney {
  return sumCharges(
    charges,
    flags ?? { addVat: false, amountContainsVat: false },
    (charge) =>
      isActiveCharge(charge) &&
      (kindOf(charge.kind) === CHARGE_KINDS.VEHICLE_ADJUSTMENT ||
        String(charge.sourceId ?? '').startsWith('replacement:')),
  )
}
