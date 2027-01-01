import { ACCOUNT_ROLES } from '../../constants/accounting.js'
import { DOC_STATUSES, PAYMENT_STATUSES } from '../../constants/finance.js'
import { PERMISSIONS } from '../../constants/permissions.js'
import { toPublicEnum } from '../../constants/vehicles.js'
import {
  findMappedAccountId,
  listLedgerLines,
} from '../../repositories/accounting/accounting.repository.js'
import {
  listCreditNotes,
  listDebitNotes,
  listDeposits,
  listInvoices,
  listPayments,
} from '../../repositories/finance/finance.repository.js'
import type { AccessContext } from '../../types/access.js'
import { addMoney, isZeroMoney, normalizeMoney, subtractMoney } from '../../utils/money.js'
import { assertPermission } from '../authorization/authorization.service.js'
import { isOrganizationWide, loadAccessibleCustomer } from './customer-access.js'
import { invoicePaymentStatus } from '../finance/finance-rules.js'

function dateIso(value?: Date) {
  return value ? value.toISOString() : undefined
}

export async function getCustomerStatement(ctx: AccessContext, customerId: string) {
  assertPermission(ctx, PERMISSIONS.CUSTOMER_VIEW)
  const customer = await loadAccessibleCustomer(ctx, customerId)
  const orgWide = isOrganizationWide(ctx)
  const branchIds = orgWide ? undefined : [...ctx.branchIds]
  const legalEntityIds = !orgWide && ctx.legalEntityIds.length > 0 ? [...ctx.legalEntityIds] : undefined
  const scope = {
    organizationId: customer.organizationId,
    branchIds,
    legalEntityIds,
    skip: 0,
    take: 500,
    customerId: customer.id,
  }

  const [invoicesPage, paymentsPage, creditPage, debitPage, depositPage] = await Promise.all([
    listInvoices({ ...scope, sort: 'documentDate', order: 'asc' }),
    listPayments({ ...scope, sort: 'paymentDate', order: 'asc' }),
    listCreditNotes({ ...scope, order: 'asc' }),
    listDebitNotes({ ...scope, order: 'asc' }),
    listDeposits({ ...scope, sort: 'heldAt', order: 'asc' }),
  ])

  const invoices = invoicesPage.items.filter(
    (row) => row.status === DOC_STATUSES.POSTED || row.status === DOC_STATUSES.VOIDED,
  )
  const payments = paymentsPage.items.filter(
    (row) => row.status === PAYMENT_STATUSES.COMPLETED || row.status === PAYMENT_STATUSES.REVERSED,
  )
  const creditNotes = creditPage.items.filter(
    (row) => row.status === DOC_STATUSES.POSTED || row.status === DOC_STATUSES.VOIDED,
  )
  const debitNotes = debitPage.items.filter(
    (row) => row.status === DOC_STATUSES.POSTED || row.status === DOC_STATUSES.VOIDED,
  )
  const deposits = depositPage.items

  let invoiced = '0.00'
  let paid = '0.00'
  let outstanding = '0.00'
  let customerCredit = '0.00'
  for (const invoice of invoices) {
    if (invoice.status !== DOC_STATUSES.POSTED) continue
    invoiced = addMoney(invoiced, normalizeMoney(invoice.totalAmount))
    paid = addMoney(paid, normalizeMoney(invoice.paidAmount))
    outstanding = addMoney(outstanding, normalizeMoney(invoice.outstandingAmount))
  }
  for (const payment of payments) {
    if (payment.status !== PAYMENT_STATUSES.COMPLETED) continue
    customerCredit = addMoney(customerCredit, normalizeMoney(payment.unallocatedAmount))
  }

  const invoiceRows = invoices.map((invoice) => ({
    id: invoice.id,
    documentNumber: invoice.documentNumber,
    documentDate: dateIso(invoice.documentDate),
    status: toPublicEnum(invoice.status),
    paymentStatus: toPublicEnum(
      invoicePaymentStatus(invoice.totalAmount, invoice.paidAmount, invoice.outstandingAmount),
    ),
    totalAmount: invoice.totalAmount,
    paidAmount: invoice.paidAmount,
    outstandingAmount: invoice.outstandingAmount,
    accountingJournalId: invoice.accountingJournalId,
  }))

  const paymentRows = payments.map((payment) => ({
    id: payment.id,
    paymentNumber: payment.paymentNumber,
    paymentDate: dateIso(payment.completedAt ?? payment.paymentDate),
    status: toPublicEnum(payment.status),
    method: toPublicEnum(payment.method),
    amount: payment.amount,
    unallocatedAmount: payment.unallocatedAmount,
    accountingJournalId: payment.accountingJournalId,
  }))

  const creditNoteRows = creditNotes.map((note) => ({
    id: note.id,
    documentNumber: note.documentNumber,
    documentDate: dateIso(note.documentDate),
    status: toPublicEnum(note.status),
    totalAmount: note.totalAmount,
    invoiceId: note.invoiceId,
    accountingJournalId: note.accountingJournalId,
  }))

  const debitNoteRows = debitNotes.map((note) => ({
    id: note.id,
    documentNumber: note.documentNumber,
    documentDate: dateIso(note.documentDate),
    status: toPublicEnum(note.status),
    totalAmount: note.totalAmount,
    invoiceId: note.invoiceId,
    accountingJournalId: note.accountingJournalId,
  }))

  const depositRows = deposits.map((deposit) => ({
    id: deposit.id,
    depositNumber: deposit.depositNumber,
    heldAt: dateIso(deposit.heldAt),
    status: toPublicEnum(deposit.status),
    amount: deposit.amount,
    appliedAmount: deposit.appliedAmount,
    remainingAmount: deposit.remainingAmount,
    accountingJournalId: deposit.accountingJournalId,
  }))

  const openingBalance = '0.00'
  const events = [
    ...invoiceRows.map((row) => ({
      kind: 'invoice' as const,
      id: row.id,
      date: row.documentDate,
      reference: row.documentNumber ?? row.id,
      debit: row.status === 'voided' ? '0.00' : row.totalAmount,
      credit: '0.00',
      journalId: row.accountingJournalId,
    })),
    ...paymentRows
      .filter((row) => row.status === 'completed')
      .map((row) => ({
        kind: 'payment' as const,
        id: row.id,
        date: row.paymentDate,
        reference: row.paymentNumber ?? row.id,
        debit: '0.00',
        credit: row.amount,
        journalId: row.accountingJournalId,
      })),
    ...creditNoteRows.map((row) => ({
      kind: 'credit_note' as const,
      id: row.id,
      date: row.documentDate,
      reference: row.documentNumber ?? row.id,
      debit: '0.00',
      credit: row.status === 'voided' ? '0.00' : row.totalAmount,
      journalId: row.accountingJournalId,
    })),
    ...debitNoteRows.map((row) => ({
      kind: 'debit_note' as const,
      id: row.id,
      date: row.documentDate,
      reference: row.documentNumber ?? row.id,
      debit: row.status === 'voided' ? '0.00' : row.totalAmount,
      credit: '0.00',
      journalId: row.accountingJournalId,
    })),
  ].sort((a, b) => String(a.date ?? '').localeCompare(String(b.date ?? '')))

  let running = openingBalance
  const statement = events.map((row) => {
    running = addMoney(running, normalizeMoney(row.debit))
    running = subtractMoney(running, row.credit, true)
    return { ...row, balance: running }
  })
  const closingBalance = statement.at(-1)?.balance ?? openingBalance
  const expectedClose = subtractMoney(outstanding, customerCredit, true)

  const arAccountId = await findMappedAccountId(
    customer.organizationId,
    customer.legalEntityId,
    ACCOUNT_ROLES.ACCOUNTS_RECEIVABLE,
  )
  const ledger = arAccountId
    ? await listLedgerLines({
        organizationId: customer.organizationId,
        accountId: arAccountId,
        customerId: customer.id,
        skip: 0,
        take: 500,
      })
    : { items: [], total: 0 }

  let arRunning = '0.00'
  const ledgerLines = ledger.items.map((line) => {
    arRunning = addMoney(arRunning, normalizeMoney(line.debit))
    arRunning = subtractMoney(arRunning, line.credit, true)
    return {
      id: line.id,
      journalId: line.journalId,
      journalNumber: line.journalNumber,
      accountingDate: dateIso(line.accountingDate),
      reference: line.journalReference,
      description: line.description ?? line.journalDescription,
      debit: line.debit,
      credit: line.credit,
      balance: arRunning,
      invoiceId: line.invoiceId,
      paymentId: line.paymentId,
    }
  })

  return {
    customerId: customer.id,
    customerName: customer.displayName,
    currency: invoices[0]?.currency ?? payments[0]?.currency ?? 'AED',
    openingBalance,
    closingBalance,
    invoiced,
    paid,
    outstanding,
    customerCredit,
    outstandingBalanced:
      (isZeroMoney(outstanding) && isZeroMoney(customerCredit)) || closingBalance === expectedClose,
    invoices: invoiceRows,
    payments: paymentRows,
    creditNotes: creditNoteRows,
    debitNotes: debitNoteRows,
    deposits: depositRows,
    statement,
    ledgerLines,
  }
}
