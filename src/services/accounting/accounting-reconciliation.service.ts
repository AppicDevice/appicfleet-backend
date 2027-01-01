import {
  ACCOUNT_ROLES,
  FIXED_ASSET_CATEGORY_ASSET_ROLES,
  FIXED_ASSET_STATUSES,
  JOURNAL_STATUSES,
} from '../../constants/accounting.js'
import { PAYMENT_STATUSES } from '../../constants/finance.js'
import { PAYROLL_RUN_STATUSES } from '../../constants/payroll.js'
import { PERMISSIONS } from '../../constants/permissions.js'
import { EXPENSE_STATUSES, VENDOR_BILL_STATUSES } from '../../constants/procurement.js'
import {
  findJournalById,
  findMappedAccountId,
  listJournalLinesByJournalIds,
  listPostedJournals,
} from '../../repositories/accounting/accounting.repository.js'
import {
  listAllDepreciationRuns,
  listAllFixedAssets,
} from '../../repositories/accounting/depreciation.repository.js'
import { listAllFinanceAgreements } from '../../repositories/accounting/financing.repository.js'
import { listAllRevenueSchedules, listRecognitions } from '../../repositories/accounting/accrual.repository.js'
import { listDeposits, listPostedInvoices, listPayments } from '../../repositories/finance/finance.repository.js'
import { listPayrollRuns } from '../../repositories/payroll/payroll.repository.js'
import { listExpenses, listVendorBills } from '../../repositories/procurement/procurement.repository.js'
import { listTaxTransactions } from '../../repositories/tax/tax.repository.js'
import { TAX_PURCHASE_SOURCE_TYPES, TAX_SOURCE_TYPES } from '../../constants/tax.js'
import type { AccessContext } from '../../types/access.js'
import { addMoney, compareMoney, normalizeMoney, subtractMoney } from '../../utils/money.js'
import { assertPermission } from '../authorization/authorization.service.js'
import { resolveAccountingOrganization } from './accounting-access.js'

type CheckStatus = 'matched' | 'variance'

type ReconciliationCheck = {
  code: string
  title: string
  registerBalance: string
  ledgerBalance: string
  difference: string
  status: CheckStatus
  details: string
}

function signedBalance(normal: 'DEBIT' | 'CREDIT', debit: string, credit: string) {
  return normal === 'DEBIT' ? subtractMoney(debit, credit, true) : subtractMoney(credit, debit, true)
}

function check(
  code: string,
  title: string,
  registerBalance: string,
  ledgerBalance: string,
  details: string,
): ReconciliationCheck {
  const difference =
    compareMoney(registerBalance, ledgerBalance) >= 0
      ? subtractMoney(registerBalance, ledgerBalance, true)
      : subtractMoney(ledgerBalance, registerBalance, true)
  return {
    code,
    title,
    registerBalance,
    ledgerBalance,
    difference,
    status: compareMoney(difference, '0.00') === 0 ? 'matched' : 'variance',
    details,
  }
}

async function ledgerBalanceForRole(
  organizationId: string,
  legalEntityId: string,
  role: (typeof ACCOUNT_ROLES)[keyof typeof ACCOUNT_ROLES],
  normal: 'DEBIT' | 'CREDIT',
  movements: Map<string, { debit: string; credit: string }>,
) {
  const accountId = await findMappedAccountId(organizationId, legalEntityId, role)
  if (!accountId) return { accountId: undefined, balance: '0.00' }
  const movement = movements.get(accountId) ?? { debit: '0.00', credit: '0.00' }
  return { accountId, balance: signedBalance(normal, movement.debit, movement.credit) }
}

export async function reconcileAccountingControls(
  ctx: AccessContext,
  query: { organizationId?: string; legalEntityId: string },
) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_VIEW)
  const organizationId = resolveAccountingOrganization(ctx, query.organizationId)
  const legalEntityId = query.legalEntityId

  const posted = await listPostedJournals(organizationId, legalEntityId)
  const lines = await listJournalLinesByJournalIds(posted.map((journal) => journal.id))
  const movements = new Map<string, { debit: string; credit: string }>()
  let glDebit = '0.00'
  let glCredit = '0.00'
  for (const line of lines) {
    const current = movements.get(line.accountId) ?? { debit: '0.00', credit: '0.00' }
    movements.set(line.accountId, {
      debit: addMoney(current.debit, normalizeMoney(line.debit)),
      credit: addMoney(current.credit, normalizeMoney(line.credit)),
    })
    glDebit = addMoney(glDebit, normalizeMoney(line.debit))
    glCredit = addMoney(glCredit, normalizeMoney(line.credit))
  }

  const invoices = (await listPostedInvoices({ organizationId })).filter(
    (row) => row.legalEntityId === legalEntityId,
  )
  const arRegister = invoices.reduce((sum, row) => addMoney(sum, normalizeMoney(row.outstandingAmount)), '0.00')
  const arLedger = await ledgerBalanceForRole(
    organizationId,
    legalEntityId,
    ACCOUNT_ROLES.ACCOUNTS_RECEIVABLE,
    'DEBIT',
    movements,
  )

  const bills = await listVendorBills({
    organizationId,
    skip: 0,
    take: 10000,
    status: VENDOR_BILL_STATUSES.POSTED,
    sort: 'createdAt',
  })
  const expenses = await listExpenses({
    organizationId,
    skip: 0,
    take: 10000,
    status: EXPENSE_STATUSES.POSTED,
    sort: 'createdAt',
  })
  const apBills = bills.items
    .filter((row) => row.legalEntityId === legalEntityId)
    .reduce((sum, row) => addMoney(sum, normalizeMoney(row.outstandingAmount)), '0.00')
  const apExpenses = expenses.items
    .filter(
      (row) =>
        row.legalEntityId === legalEntityId && String(row.paymentStatus ?? '').toUpperCase() !== 'PAID',
    )
    .reduce(
      (sum, row) => addMoney(sum, normalizeMoney(row.outstandingAmount || row.totalAmount)),
      '0.00',
    )
  const apRegister = addMoney(apBills, apExpenses)
  const apLedger = await ledgerBalanceForRole(
    organizationId,
    legalEntityId,
    ACCOUNT_ROLES.ACCOUNTS_PAYABLE,
    'CREDIT',
    movements,
  )

  const payments = await listPayments({
    organizationId,
    skip: 0,
    take: 10000,
    status: PAYMENT_STATUSES.COMPLETED,
    sort: 'createdAt',
  })
  const paymentRegister = payments.items
    .filter((row) => row.legalEntityId === legalEntityId)
    .reduce((sum, row) => addMoney(sum, normalizeMoney(row.amount)), '0.00')
  let paymentJournalCash = '0.00'
  for (const payment of payments.items.filter((row) => row.legalEntityId === legalEntityId)) {
    if (!payment.accountingJournalId) continue
    const journal = await findJournalById(payment.accountingJournalId)
    if (!journal || journal.status !== JOURNAL_STATUSES.POSTED) continue
    paymentJournalCash = addMoney(paymentJournalCash, normalizeMoney(journal.totalDebit))
  }

  const assets = await listAllFixedAssets(organizationId, legalEntityId)
  const capitalizedAssets = assets.filter(
    (row) => row.status !== FIXED_ASSET_STATUSES.DISPOSED && row.status !== FIXED_ASSET_STATUSES.DRAFT,
  )
  const assetRegister = capitalizedAssets.reduce(
    (sum, row) => addMoney(sum, normalizeMoney(row.capitalizedCost || row.cost)),
    '0.00',
  )
  const accumRegister = capitalizedAssets.reduce(
    (sum, row) => addMoney(sum, normalizeMoney(row.accumulatedDepreciation)),
    '0.00',
  )
  let assetLedgerBalance = '0.00'
  for (const role of Object.values(FIXED_ASSET_CATEGORY_ASSET_ROLES)) {
    const ledger = await ledgerBalanceForRole(organizationId, legalEntityId, role, 'DEBIT', movements)
    assetLedgerBalance = addMoney(assetLedgerBalance, ledger.balance)
  }
  const assetLedger = { balance: assetLedgerBalance }
  const accumLedger = await ledgerBalanceForRole(
    organizationId,
    legalEntityId,
    ACCOUNT_ROLES.ACCUMULATED_DEPRECIATION,
    'CREDIT',
    movements,
  )

  const depRuns = await listAllDepreciationRuns(organizationId)
  const depRegister = depRuns.reduce((sum, row) => addMoney(sum, normalizeMoney(row.amount)), '0.00')
  let depJournalTotal = '0.00'
  for (const run of depRuns) {
    if (!run.journalId) continue
    const journal = await findJournalById(run.journalId)
    if (journal?.status === JOURNAL_STATUSES.POSTED) {
      depJournalTotal = addMoney(depJournalTotal, normalizeMoney(journal.totalDebit))
    }
  }

  const payroll = await listPayrollRuns({ organizationId, limit: 10000, skip: 0 })
  const payrollRegister = payroll.items
    .filter(
      (row) =>
        row.legalEntityId === legalEntityId &&
        (row.status === PAYROLL_RUN_STATUSES.APPROVED || row.status === PAYROLL_RUN_STATUSES.PAID),
    )
    .reduce((sum, row) => addMoney(sum, normalizeMoney(row.grossTotal)), '0.00')
  let payrollJournalTotal = '0.00'
  for (const run of payroll.items) {
    if (!run.accountingJournalId) continue
    const journal = await findJournalById(run.accountingJournalId)
    if (journal?.status === JOURNAL_STATUSES.POSTED && journal.legalEntityId === legalEntityId) {
      payrollJournalTotal = addMoney(payrollJournalTotal, normalizeMoney(run.grossTotal))
    }
  }

  const tax = await listTaxTransactions({ organizationId, legalEntityId }, 0, 10000)
  let outputRegister = '0.00'
  let inputRegister = '0.00'
  let sawPurchaseSnapshot = false
  for (const row of tax.items) {
    const source = String(row.sourceType)
    const taxAmount = normalizeMoney(String(row.taxAmount ?? '0.00'))
    if ((TAX_PURCHASE_SOURCE_TYPES as readonly string[]).includes(source)) {
      sawPurchaseSnapshot = true
      inputRegister =
        source === TAX_SOURCE_TYPES.SUPPLIER_CREDIT_NOTE
          ? subtractMoney(inputRegister, taxAmount, true)
          : addMoney(inputRegister, taxAmount)
      continue
    }
    if (source === TAX_SOURCE_TYPES.CREDIT_NOTE) outputRegister = subtractMoney(outputRegister, taxAmount, true)
    else outputRegister = addMoney(outputRegister, taxAmount)
  }
  if (!sawPurchaseSnapshot) {
    for (const bill of bills.items.filter((row) => row.legalEntityId === legalEntityId && row.status === VENDOR_BILL_STATUSES.POSTED)) {
      inputRegister = addMoney(inputRegister, normalizeMoney(bill.taxAmount))
    }
    for (const expense of expenses.items.filter((row) => row.legalEntityId === legalEntityId && row.status === EXPENSE_STATUSES.POSTED)) {
      inputRegister = addMoney(inputRegister, normalizeMoney(expense.taxAmount))
    }
  }
  const outputLedger = await ledgerBalanceForRole(
    organizationId,
    legalEntityId,
    ACCOUNT_ROLES.OUTPUT_VAT,
    'CREDIT',
    movements,
  )
  const inputLedger = await ledgerBalanceForRole(
    organizationId,
    legalEntityId,
    ACCOUNT_ROLES.INPUT_VAT,
    'DEBIT',
    movements,
  )

  const financeAgreements = await listAllFinanceAgreements(organizationId, legalEntityId)
  const financeRegister = financeAgreements
    .filter((row) => row.status === 'ACTIVE')
    .reduce((sum, row) => addMoney(sum, normalizeMoney(row.remainingPrincipal)), '0.00')
  const financeLedger = await ledgerBalanceForRole(
    organizationId,
    legalEntityId,
    ACCOUNT_ROLES.FINANCE_LIABILITY,
    'CREDIT',
    movements,
  )

  const schedules = await listAllRevenueSchedules(organizationId, legalEntityId)
  const recognizedRegister = schedules.reduce(
    (sum, row) => addMoney(sum, normalizeMoney(row.recognizedAmount)),
    '0.00',
  )
  let recognitionJournalTotal = '0.00'
  for (const schedule of schedules) {
    const recognitions = await listRecognitions(schedule.id)
    for (const recognition of recognitions) {
      if (!recognition.journalId) continue
      const journal = await findJournalById(recognition.journalId)
      if (journal?.status === JOURNAL_STATUSES.POSTED) {
        recognitionJournalTotal = addMoney(recognitionJournalTotal, normalizeMoney(recognition.amount))
      }
    }
  }
  const deferredRegister = schedules
    .filter((row) => row.status !== 'CANCELLED')
    .reduce((sum, row) => addMoney(sum, subtractMoney(row.totalAmount, row.recognizedAmount, true)), '0.00')
  const deferredLedger = await ledgerBalanceForRole(
    organizationId,
    legalEntityId,
    ACCOUNT_ROLES.DEFERRED_REVENUE,
    'CREDIT',
    movements,
  )
  const deposits = await listDeposits({
    organizationId,
    legalEntityId,
    skip: 0,
    take: 10000,
    sort: 'createdAt',
  })
  const depositRegister = deposits.items.reduce(
    (sum, row) => addMoney(sum, normalizeMoney(row.remainingAmount)),
    '0.00',
  )
  const depositLedger = await ledgerBalanceForRole(
    organizationId,
    legalEntityId,
    ACCOUNT_ROLES.CUSTOMER_DEPOSITS,
    'CREDIT',
    movements,
  )

  const cashLedger = await ledgerBalanceForRole(organizationId, legalEntityId, ACCOUNT_ROLES.CASH, 'DEBIT', movements)
  const bankLedger = await ledgerBalanceForRole(organizationId, legalEntityId, ACCOUNT_ROLES.BANK, 'DEBIT', movements)
  const cashBankLedger = addMoney(cashLedger.balance, bankLedger.balance)

  const checks: ReconciliationCheck[] = [
    check(
      'AR_INVOICES',
      'Customer invoices and accounts receivable',
      arRegister,
      arLedger.balance,
      'Outstanding posted invoices compared with the AR control account.',
    ),
    check(
      'AP_BILLS',
      'Vendor bills and accounts payable',
      apRegister,
      apLedger.balance,
      'Outstanding vendor bills plus unpaid expenses compared with the AP control account.',
    ),
    check(
      'CASH_PAYMENTS',
      'Payments and bank/cash accounts',
      paymentRegister,
      paymentJournalCash,
      'Completed customer payments compared with posted payment journals. Cash/bank GL is reported separately.',
    ),
    check(
      'FA_REGISTER',
      'Fixed asset register and general ledger',
      assetRegister,
      assetLedger.balance,
      'Capitalized fixed-asset cost compared with the configured category asset accounts.',
    ),
    check(
      'FA_ACCUM_DEP',
      'Accumulated depreciation register and general ledger',
      accumRegister,
      accumLedger.balance,
      'Register accumulated depreciation compared with the contra-asset account.',
    ),
    check(
      'DEPRECIATION_JOURNALS',
      'Depreciation schedule and depreciation journals',
      depRegister,
      depJournalTotal,
      'Posted depreciation runs compared with their journals.',
    ),
    check(
      'FINANCE_LIABILITY',
      'Vehicle financing outstanding and financing liability',
      financeRegister,
      financeLedger.balance,
      'Outstanding financed principal compared with the financing liability account.',
    ),
    check(
      'PAYROLL_JOURNALS',
      'Payroll register and payroll journals',
      payrollRegister,
      payrollJournalTotal,
      'Approved or paid payroll gross compared with posted payroll journals.',
    ),
    check(
      'VAT_OUTPUT',
      'VAT register and output tax control',
      outputRegister,
      outputLedger.balance,
      'Tax register output VAT compared with the output VAT account.',
    ),
    check(
      'VAT_INPUT',
      'Input VAT register and input tax control',
      inputRegister,
      inputLedger.balance,
      'Vendor bill and expense input VAT compared with the input VAT account.',
    ),
    check(
      'REVENUE_RECOGNITION',
      'Recognized rental revenue and recognition journals',
      recognizedRegister,
      recognitionJournalTotal,
      'Schedule recognized amounts compared with posted recognition journals.',
    ),
    check(
      'DEFERRED_REVENUE',
      'Unearned rental schedule and deferred revenue',
      deferredRegister,
      deferredLedger.balance,
      'Unrecognized scheduled rental compared with the deferred revenue account. Historical invoices posted directly to revenue can leave a variance.',
    ),
    check(
      'CUSTOMER_DEPOSITS',
      'Deposit register and customer deposit liability',
      depositRegister,
      depositLedger.balance,
      'Outstanding refundable deposits compared with the customer deposits liability account.',
    ),
    check(
      'GL_TB',
      'General ledger and trial balance totals',
      glDebit,
      glCredit,
      'Posted journal debits must equal posted journal credits.',
    ),
  ]

  return {
    organizationId,
    legalEntityId,
    cashBankLedger,
    matchedCount: checks.filter((row) => row.status === 'matched').length,
    varianceCount: checks.filter((row) => row.status === 'variance').length,
    checks,
  }
}
