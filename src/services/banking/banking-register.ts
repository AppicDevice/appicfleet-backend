import {
  BANK_MATCH_TARGET_TYPES,
  BANK_TXN_KINDS,
  type BankMatchTargetType,
  type BankTxnKind,
} from '../../constants/banking.js'
import { PAYMENT_METHODS, PAYMENT_STATUSES } from '../../constants/finance.js'
import { PAYROLL_PAYMENT_STATUSES } from '../../constants/payroll.js'
import { REFUND_STATUSES } from '../../constants/charges.js'
import { JournalEntry, JournalLine } from '../../models/accounting.model.js'
import { Refund } from '../../models/charges.model.js'
import { Payment } from '../../models/finance.model.js'
import { PayrollPaymentModel } from '../../models/payroll.model.js'
import { ApPayment, Expense } from '../../models/procurement.model.js'
import { findMappedAccountId } from '../../repositories/accounting/accounting.repository.js'
import {
  listActiveBankAccountsForLegalEntity,
  listBankCheques,
  listBankTransfers,
  type BankAccountRecord,
} from '../../repositories/banking/banking.repository.js'
import { toObjectId } from '../../repositories/object-id.js'
import { ACCOUNT_ROLES } from '../../constants/accounting.js'
import { addMoney, compareMoney, normalizeMoney, subtractMoney } from '../../utils/money.js'

export type BankRegisterRow = {
  id: string
  kind: BankTxnKind
  targetType: BankMatchTargetType
  date: string
  amount: string
  signedAmount: string
  reference?: string
  counterparty?: string
  bankTransactionId?: string
  description: string
}

function day(value: Date) {
  return value.toISOString().slice(0, 10)
}

function signed(amount: string, inbound: boolean) {
  const normalized = normalizeMoney(amount)
  if (compareMoney(normalized, '0.00') === 0) return '0.00'
  return inbound ? normalized.replace(/^-/, '') : `-${normalized.replace(/^-/, '')}`
}

export async function isOperatingBankAccount(account: BankAccountRecord) {
  const mapped = await findMappedAccountId(account.organizationId, account.legalEntityId, ACCOUNT_ROLES.BANK)
  const peers = await listActiveBankAccountsForLegalEntity(account.organizationId, account.legalEntityId)
  if (!peers.length) return account.glAccountId === mapped
  const operating = peers.find((row) => row.glAccountId === mapped) ?? peers[0]
  return operating.id === account.id
}

export async function glBalanceForAccount(organizationId: string, glAccountId: string) {
  const orgId = toObjectId(organizationId)
  const accountId = toObjectId(glAccountId)
  if (!orgId || !accountId) return '0.00'
  const journals = await JournalEntry.find({
    organizationId: orgId,
    status: { $in: ['POSTED', 'REVERSED'] },
  })
    .select({ _id: 1 })
    .lean()
  if (!journals.length) return '0.00'
  const lines = await JournalLine.find({
    organizationId: orgId,
    accountId,
    journalId: { $in: journals.map((row) => row._id) },
  }).lean()
  let debit = '0.00'
  let credit = '0.00'
  for (const line of lines) {
    debit = addMoney(debit, normalizeMoney(String(line.debit ?? '0.00')))
    credit = addMoney(credit, normalizeMoney(String(line.credit ?? '0.00')))
  }
  return subtractMoney(debit, credit, true)
}

export async function listBankRegister(account: BankAccountRecord): Promise<BankRegisterRow[]> {
  const orgId = toObjectId(account.organizationId)
  const leId = toObjectId(account.legalEntityId)
  if (!orgId || !leId) return []
  const operating = await isOperatingBankAccount(account)
  const rows: BankRegisterRow[] = []

  if (operating) {
    const payments = await Payment.find({
      organizationId: orgId,
      legalEntityId: leId,
      status: PAYMENT_STATUSES.COMPLETED,
    })
      .sort({ paymentDate: -1 })
      .limit(500)
      .lean()
    for (const payment of payments) {
      if (String(payment.method) !== PAYMENT_METHODS.BANK_TRANSFER) continue
      rows.push({
        id: String(payment._id),
        kind: BANK_TXN_KINDS.CUSTOMER_RECEIPT,
        targetType: BANK_MATCH_TARGET_TYPES.PAYMENT,
        date: day(payment.paymentDate as Date),
        amount: String(payment.amount),
        signedAmount: signed(String(payment.amount), true),
        reference: payment.externalReference ? String(payment.externalReference) : payment.paymentNumber ? String(payment.paymentNumber) : undefined,
        counterparty: String(payment.customerDisplayName ?? ''),
        bankTransactionId: payment.paymentNumber ? String(payment.paymentNumber) : undefined,
        description: `Customer receipt ${payment.paymentNumber ?? payment._id}`,
      })
    }

    const apPayments = await ApPayment.find({
      organizationId: orgId,
      legalEntityId: leId,
      status: 'COMPLETED',
    })
      .sort({ paymentDate: -1 })
      .limit(500)
      .lean()
    for (const payment of apPayments) {
      if (String(payment.method).toUpperCase() === 'CASH') continue
      const number = payment.paymentNumber
        ? String(payment.paymentNumber)
        : payment.documentNumber
          ? String(payment.documentNumber)
          : String(payment._id)
      rows.push({
        id: String(payment._id),
        kind: BANK_TXN_KINDS.VENDOR_PAYMENT,
        targetType: BANK_MATCH_TARGET_TYPES.AP_PAYMENT,
        date: day(payment.paymentDate as Date),
        amount: String(payment.amount),
        signedAmount: signed(String(payment.amount), false),
        reference: number,
        counterparty: String(payment.vendorName ?? ''),
        bankTransactionId: number,
        description: `Vendor payment ${number}`,
      })
    }

    const payroll = await PayrollPaymentModel.find({
      organizationId: orgId,
      legalEntityId: leId,
      status: PAYROLL_PAYMENT_STATUSES.PAID,
    })
      .sort({ paymentDate: -1 })
      .limit(500)
      .lean()
    for (const payment of payroll) {
      if (String(payment.paymentMethod).toUpperCase() === 'CASH') continue
      const date = (payment.paymentDate as Date | undefined) ?? (payment.createdAt as Date)
      rows.push({
        id: String(payment._id),
        kind: BANK_TXN_KINDS.PAYROLL_PAYMENT,
        targetType: BANK_MATCH_TARGET_TYPES.PAYROLL,
        date: day(date),
        amount: String(payment.amount),
        signedAmount: signed(String(payment.amount), false),
        reference: payment.externalReference
          ? String(payment.externalReference)
          : payment.reconciliationReference
            ? String(payment.reconciliationReference)
            : undefined,
        bankTransactionId: String(payment._id),
        description: 'Payroll payment',
      })
    }

    const expenses = await Expense.find({
      organizationId: orgId,
      legalEntityId: leId,
      status: 'POSTED',
      paymentStatus: 'PAID',
      deletedAt: null,
    })
      .sort({ expenseDate: -1 })
      .limit(500)
      .lean()
    for (const expense of expenses) {
      if (String(expense.paymentType ?? '').toUpperCase() === 'CASH') continue
      const date = (expense.expenseDate as Date | undefined) ?? (expense.createdAt as Date)
      const number = expense.documentNumber ? String(expense.documentNumber) : String(expense._id)
      rows.push({
        id: String(expense._id),
        kind: BANK_TXN_KINDS.OTHER,
        targetType: BANK_MATCH_TARGET_TYPES.MANUAL,
        date: day(date),
        amount: String(expense.totalAmount ?? expense.amount),
        signedAmount: signed(String(expense.totalAmount ?? expense.amount), false),
        reference: expense.receiptNumber ? String(expense.receiptNumber) : number,
        counterparty: expense.vendorName ? String(expense.vendorName) : undefined,
        bankTransactionId: number,
        description: String(expense.description ?? `Expense ${number}`),
      })
    }

    const refunds = await Refund.find({
      organizationId: orgId,
      legalEntityId: leId,
      status: REFUND_STATUSES.COMPLETED,
    })
      .sort({ createdAt: -1 })
      .limit(500)
      .lean()
    for (const refund of refunds) {
      const date = (refund.executedAt as Date | undefined) ?? (refund.createdAt as Date)
      rows.push({
        id: String(refund._id),
        kind: BANK_TXN_KINDS.REFUND,
        targetType: BANK_MATCH_TARGET_TYPES.REFUND,
        date: day(date),
        amount: String(refund.amount),
        signedAmount: signed(String(refund.amount), false),
        reference: refund.externalReference
          ? String(refund.externalReference)
          : refund.documentNumber
            ? String(refund.documentNumber)
            : undefined,
        counterparty: String(refund.customerName ?? ''),
        bankTransactionId: refund.documentNumber ? String(refund.documentNumber) : undefined,
        description: `Refund ${refund.documentNumber ?? refund._id}`,
      })
    }
  }

  const transfers = await listBankTransfers({
    organizationId: account.organizationId,
    skip: 0,
    take: 500,
  })
  for (const transfer of transfers.items) {
    if (transfer.status !== 'POSTED') continue
    if (transfer.fromBankAccountId !== account.id && transfer.toBankAccountId !== account.id) continue
    const inbound = transfer.toBankAccountId === account.id
    rows.push({
      id: transfer.id,
      kind: BANK_TXN_KINDS.TRANSFER,
      targetType: BANK_MATCH_TARGET_TYPES.TRANSFER,
      date: day(transfer.transferDate),
      amount: transfer.amount,
      signedAmount: signed(transfer.amount, inbound),
      reference: transfer.transferNumber,
      bankTransactionId: transfer.transferNumber,
      description: transfer.description || `Transfer ${transfer.transferNumber}`,
    })
  }

  const cheques = await listBankCheques({
    organizationId: account.organizationId,
    skip: 0,
    take: 500,
    bankAccountId: account.id,
  })
  for (const cheque of cheques.items) {
    if (cheque.status === 'VOIDED') continue
    rows.push({
      id: cheque.id,
      kind: BANK_TXN_KINDS.CHEQUE,
      targetType: BANK_MATCH_TARGET_TYPES.CHEQUE,
      date: day(cheque.clearDate ?? cheque.issueDate),
      amount: cheque.amount,
      signedAmount: signed(cheque.amount, false),
      reference: cheque.chequeNumber,
      counterparty: cheque.payee,
      bankTransactionId: cheque.chequeNumber,
      description: `Cheque ${cheque.chequeNumber}`,
    })
  }

  const charges = await JournalEntry.find({
    organizationId: orgId,
    sourceType: 'BANK_CHARGE',
    sourceId: toObjectId(account.id),
    status: 'POSTED',
  })
    .sort({ accountingDate: -1 })
    .limit(200)
    .lean()
  for (const journal of charges) {
    rows.push({
      id: String(journal._id),
      kind: BANK_TXN_KINDS.BANK_CHARGE,
      targetType: BANK_MATCH_TARGET_TYPES.CHARGE,
      date: day(journal.accountingDate as Date),
      amount: String(journal.totalDebit ?? journal.totalCredit ?? '0.00'),
      signedAmount: signed(String(journal.totalDebit ?? '0.00'), false),
      reference: journal.reference ? String(journal.reference) : undefined,
      bankTransactionId: String(journal._id),
      description: String(journal.description ?? 'Bank charge'),
    })
  }

  rows.sort((left, right) => right.date.localeCompare(left.date) || right.id.localeCompare(left.id))
  return rows
}

export function bookBalanceFromRegister(openingBalance: string, rows: BankRegisterRow[]) {
  return rows
    .filter((row) => row.kind !== BANK_TXN_KINDS.CHEQUE)
    .reduce((sum, row) => addMoney(sum, row.signedAmount), normalizeMoney(openingBalance))
}
