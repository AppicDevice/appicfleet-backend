import {
  ACCOUNT_ROLES,
  JOURNAL_STATUSES,
  JOURNAL_TYPES,
  SOURCE_MODULES,
  type AccountRole,
} from '../../constants/accounting.js'
import { PERMISSIONS } from '../../constants/permissions.js'
import {
  findJournalBySourceKey,
  findMappedAccountId,
  listJournalLines,
} from '../../repositories/accounting/accounting.repository.js'
import { resolveOperatingBankGlId } from '../banking/bank-gl.js'
import { findRevenueScheduleByContractId } from '../../repositories/accounting/accrual.repository.js'
import { paymentMethodAccountRole } from './payment-account-role.js'
import type { AccessContext, RequestMeta } from '../../types/access.js'
import { addMoney, compareMoney, isZeroMoney, normalizeMoney, subtractMoney } from '../../utils/money.js'
import { conflict, invalidField } from '../../utils/httpErrors.js'
import { assertPermission, hasPermission } from '../authorization/authorization.service.js'
import { createJournalDraft, postJournal, type JournalLineBody } from './posting.service.js'
import { resolveAccountingOrganization } from './accounting-access.js'
import { ensureVatAccountsForLegalEntity } from './account.service.js'
import { ensureOperationalAccountingReady } from './operational-readiness.service.js'

export type OperationalSourceModule = 'finance' | 'charges' | 'procurement'

export type SourcePostBody = {
  organizationId?: string
  legalEntityId: string
  branchId: string
  sourceModule: OperationalSourceModule
  sourceType: string
  sourceId: string
  accountingDate: Date
  amount: string
  currency?: string
  description: string
  reference?: string
  customerId?: string
  vendorId?: string
  invoiceId?: string
  paymentId?: string
  contractId?: string
  allocations?: Array<{ invoiceId: string; amount: string }>
  /** Prefer bank clearing when payment method is bank/transfer/cheque. */
  useBank?: boolean
  paymentMethod?: string
  idempotencyKey: string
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
}

export type SourcePostOptions = {
  /**
   * Trusted operational modules already checked domain permissions
   * (invoice.post, payment.complete, etc.). Still enforces period locks,
   * balance, and account mappings.
   */
  trustOperationalCaller?: boolean
}

async function requireMapped(
  organizationId: string,
  legalEntityId: string,
  role: AccountRole,
): Promise<string> {
  if (role === ACCOUNT_ROLES.BANK) {
    const bankGl = await resolveOperatingBankGlId(organizationId, legalEntityId)
    if (bankGl) return bankGl
  }
  const accountId = await findMappedAccountId(organizationId, legalEntityId, role)
  if (!accountId) {
    throw conflict(`Account mapping for role ${role.toLowerCase()} is not configured.`)
  }
  return accountId
}

async function optionalMapped(organizationId: string, legalEntityId: string, role: AccountRole) {
  return findMappedAccountId(organizationId, legalEntityId, role)
}

async function mappedOrFallback(
  organizationId: string,
  legalEntityId: string,
  role: AccountRole,
  fallback: AccountRole,
) {
  return (await optionalMapped(organizationId, legalEntityId, role)) ?? requireMapped(organizationId, legalEntityId, fallback)
}

function expenseRoleFromCategory(category?: string): AccountRole {
  const value = String(category ?? '').toUpperCase()
  if (value === 'FUEL') return ACCOUNT_ROLES.FUEL_EXPENSE
  if (value === 'INSURANCE') return ACCOUNT_ROLES.INSURANCE_EXPENSE
  if (['MAINTENANCE', 'REPAIRS', 'TYRES', 'SPARE_PARTS', 'TOWING'].includes(value)) {
    return ACCOUNT_ROLES.MAINTENANCE_EXPENSE
  }
  return ACCOUNT_ROLES.RENTAL_EXPENSE
}

function expenseIsUnpaid(body: SourcePostBody) {
  if (body.unpaid === true) return true
  if (body.unpaid === false) return false
  return String(body.paymentStatus ?? 'UNPAID').toUpperCase() !== 'PAID'
}

async function expenseDebitLines(
  organizationId: string,
  body: SourcePostBody,
  amount: string,
): Promise<JournalLineBody[]> {
  const role = expenseRoleFromCategory(body.expenseCategory)
  const expense = await mappedOrFallback(organizationId, body.legalEntityId, role, ACCOUNT_ROLES.RENTAL_EXPENSE)
  const vatAccount = await optionalMapped(organizationId, body.legalEntityId, ACCOUNT_ROLES.INPUT_VAT)
  const { taxAmount, taxableAmount } = taxParts(amount, body)
  if (compareMoney(taxAmount, '0.00') > 0 && !vatAccount) {
    throw conflict('Account mapping for role input_vat is not configured.')
  }
  const split = Boolean(vatAccount) && compareMoney(taxAmount, '0.00') > 0
  return [
    {
      accountId: expense,
      debit: split ? taxableAmount : amount,
      credit: '0.00',
      vendorId: body.vendorId,
      contractId: body.contractId,
    },
    ...(split ? [{ accountId: vatAccount!, debit: taxAmount, credit: '0.00', vendorId: body.vendorId }] : []),
  ]
}

function taxParts(amount: string, body: SourcePostBody) {
  const taxAmount = body.taxAmount ? normalizeMoney(body.taxAmount) : '0.00'
  const taxableAmount = body.taxableAmount
    ? normalizeMoney(body.taxableAmount)
    : compareMoney(taxAmount, '0.00') > 0
      ? subtractMoney(amount, taxAmount)
      : amount
  return { taxAmount, taxableAmount }
}

function resolveSourceModule(module: OperationalSourceModule) {
  if (module === 'finance') return SOURCE_MODULES.FINANCE
  if (module === 'charges') return SOURCE_MODULES.CHARGES
  return SOURCE_MODULES.PROCUREMENT
}

async function buildLines(
  organizationId: string,
  body: SourcePostBody,
  amount: string,
): Promise<{ journalType: string; lines: JournalLineBody[] }> {
  const sourceType = body.sourceType.toUpperCase()
  const cashRole = body.useBank ? ACCOUNT_ROLES.BANK : ACCOUNT_ROLES.CASH
  const receiptRole =
    sourceType === 'PAYMENT'
      ? paymentMethodAccountRole(body.paymentMethod, body.useBank)
      : cashRole

  if (body.sourceModule === 'finance' && (sourceType === 'INVOICE' || sourceType === 'DEBIT_NOTE')) {
    const ar = await requireMapped(organizationId, body.legalEntityId, ACCOUNT_ROLES.ACCOUNTS_RECEIVABLE)
    const rentalAccount = body.contractId
      ? await requireMapped(organizationId, body.legalEntityId, ACCOUNT_ROLES.DEFERRED_REVENUE)
      : await requireMapped(organizationId, body.legalEntityId, ACCOUNT_ROLES.RENTAL_REVENUE)
    const otherAccount = await optionalMapped(organizationId, body.legalEntityId, ACCOUNT_ROLES.OTHER_REVENUE)
    const vatAccount = await optionalMapped(organizationId, body.legalEntityId, ACCOUNT_ROLES.OUTPUT_VAT)
    const header = taxParts(amount, body)
    let taxAmount = header.taxAmount
    let rentalCredit = header.taxableAmount
    let otherCredit = '0.00'
    let fineCredit = '0.00'
    let tollCredit = '0.00'
    const fineAccount = await optionalMapped(organizationId, body.legalEntityId, ACCOUNT_ROLES.FINE_RECOVERY_REVENUE)
    const tollAccount = await optionalMapped(organizationId, body.legalEntityId, ACCOUNT_ROLES.TOLL_RECOVERY_REVENUE)
    const revenueLines = body.revenueLines ?? []
    const usable =
      revenueLines.length > 0 &&
      revenueLines.every(
        (line) =>
          compareMoney(normalizeMoney(line.taxableAmount), '0.00') >= 0 &&
          compareMoney(normalizeMoney(line.taxAmount), '0.00') >= 0,
      )
    if (usable) {
      rentalCredit = '0.00'
      otherCredit = '0.00'
      let lineTax = '0.00'
      for (const line of revenueLines) {
        const taxable = normalizeMoney(line.taxableAmount)
        lineTax = addMoney(lineTax, normalizeMoney(line.taxAmount))
        if (line.revenueRole === 'FINE_RECOVERY_REVENUE' && fineAccount) {
          fineCredit = addMoney(fineCredit, taxable)
        } else if (line.revenueRole === 'TOLL_RECOVERY_REVENUE' && tollAccount) {
          tollCredit = addMoney(tollCredit, taxable)
        } else if (line.revenueRole === 'OTHER_REVENUE' && otherAccount) {
          otherCredit = addMoney(otherCredit, taxable)
        } else {
          rentalCredit = addMoney(rentalCredit, taxable)
        }
      }
      const groupedTaxable = addMoney(addMoney(rentalCredit, otherCredit), addMoney(fineCredit, tollCredit))
      if (
        compareMoney(lineTax, header.taxAmount) === 0 &&
        compareMoney(groupedTaxable, header.taxableAmount) === 0
      ) {
        taxAmount = lineTax
      } else {
        rentalCredit = header.taxableAmount
        otherCredit = '0.00'
        fineCredit = '0.00'
        tollCredit = '0.00'
        taxAmount = header.taxAmount
      }
    }
    if (compareMoney(taxAmount, '0.00') > 0 && !vatAccount) {
      throw conflict('Account mapping for role output_vat is not configured.')
    }
    const split = Boolean(vatAccount) && compareMoney(taxAmount, '0.00') > 0
    const recoveryCredit = addMoney(fineCredit, tollCredit)
    if (!split) {
      const revenueTotal = addMoney(addMoney(rentalCredit, otherCredit), recoveryCredit)
      if (compareMoney(revenueTotal, amount) !== 0) {
        rentalCredit = amount
        otherCredit = '0.00'
        fineCredit = '0.00'
        tollCredit = '0.00'
      }
    } else if (compareMoney(addMoney(addMoney(addMoney(rentalCredit, otherCredit), recoveryCredit), taxAmount), amount) !== 0) {
      rentalCredit = header.taxableAmount
      otherCredit = '0.00'
      fineCredit = '0.00'
      tollCredit = '0.00'
    }
    const revenueLinesOut: JournalLineBody[] = []
    if (compareMoney(rentalCredit, '0.00') > 0) {
      revenueLinesOut.push({
        accountId: rentalAccount,
        debit: '0.00',
        credit: rentalCredit,
        description: body.contractId ? 'Deferred rental revenue' : 'Rental revenue',
        customerId: body.customerId,
        invoiceId: body.invoiceId,
        contractId: body.contractId,
      })
    }
    if (otherAccount && compareMoney(otherCredit, '0.00') > 0) {
      revenueLinesOut.push({
        accountId: otherAccount,
        debit: '0.00',
        credit: otherCredit,
        description: 'Other revenue',
        customerId: body.customerId,
        invoiceId: body.invoiceId,
        contractId: body.contractId,
      })
    }
    if (fineAccount && compareMoney(fineCredit, '0.00') > 0) {
      revenueLinesOut.push({
        accountId: fineAccount,
        debit: '0.00',
        credit: fineCredit,
        description: 'Fine recovery revenue',
        customerId: body.customerId,
        invoiceId: body.invoiceId,
        contractId: body.contractId,
      })
    }
    if (tollAccount && compareMoney(tollCredit, '0.00') > 0) {
      revenueLinesOut.push({
        accountId: tollAccount,
        debit: '0.00',
        credit: tollCredit,
        description: 'Toll recovery revenue',
        customerId: body.customerId,
        invoiceId: body.invoiceId,
        contractId: body.contractId,
      })
    }
    if (revenueLinesOut.length === 0) {
      revenueLinesOut.push({
        accountId: rentalAccount,
        debit: '0.00',
        credit: split ? header.taxableAmount : amount,
        description: body.contractId ? 'Deferred rental revenue' : 'Rental revenue',
        customerId: body.customerId,
        invoiceId: body.invoiceId,
        contractId: body.contractId,
      })
    }
    return {
      journalType: JOURNAL_TYPES.SALES,
      lines: [
        {
          accountId: ar,
          debit: amount,
          credit: '0.00',
          description: 'Customer invoice',
          customerId: body.customerId,
          invoiceId: body.invoiceId,
          contractId: body.contractId,
        },
        ...revenueLinesOut,
        ...(split
          ? [
              {
                accountId: vatAccount!,
                debit: '0.00',
                credit: taxAmount,
                description: 'Output VAT',
                customerId: body.customerId,
                invoiceId: body.invoiceId,
                contractId: body.contractId,
              },
            ]
          : []),
      ],
    }
  }

  // Mirror of invoice: reduce unearned or earned revenue, VAT and AR when a credit note posts.
  if (body.sourceModule === 'finance' && sourceType === 'CREDIT_NOTE') {
    const ar = await requireMapped(organizationId, body.legalEntityId, ACCOUNT_ROLES.ACCOUNTS_RECEIVABLE)
    const revenue = await requireMapped(organizationId, body.legalEntityId, ACCOUNT_ROLES.RENTAL_REVENUE)
    const deferred = await optionalMapped(organizationId, body.legalEntityId, ACCOUNT_ROLES.DEFERRED_REVENUE)
    const vatAccount = await optionalMapped(organizationId, body.legalEntityId, ACCOUNT_ROLES.OUTPUT_VAT)
    const { taxAmount, taxableAmount } = taxParts(amount, body)
    if (compareMoney(taxAmount, '0.00') > 0 && !vatAccount) {
      throw conflict('Account mapping for role output_vat is not configured.')
    }
    const split = Boolean(vatAccount) && compareMoney(taxAmount, '0.00') > 0
    const creditTaxable = split ? taxableAmount : amount
    let deferredDebit = '0.00'
    let revenueDebit = creditTaxable
    if (deferred && body.invoiceId) {
      const invoiceJournal = await findJournalBySourceKey(organizationId, `invoice.posted:${body.invoiceId}`)
      const invoiceLines = invoiceJournal ? await listJournalLines(invoiceJournal.id) : []
      const postedToDeferred = invoiceLines.some(
        (line) => line.accountId === deferred && compareMoney(normalizeMoney(line.credit), '0.00') > 0,
      )
      if (postedToDeferred) {
        const schedule = body.contractId
          ? await findRevenueScheduleByContractId(organizationId, body.contractId)
          : null
        const unearned = schedule
          ? subtractMoney(schedule.totalAmount, schedule.recognizedAmount, true)
          : creditTaxable
        deferredDebit = compareMoney(unearned, creditTaxable) < 0 ? unearned : creditTaxable
        if (compareMoney(deferredDebit, '0.00') < 0) deferredDebit = '0.00'
        revenueDebit = subtractMoney(creditTaxable, deferredDebit, true)
      }
    }
    return {
      journalType: JOURNAL_TYPES.SALES,
      lines: [
        ...(compareMoney(deferredDebit, '0.00') > 0
          ? [
              {
                accountId: deferred!,
                debit: deferredDebit,
                credit: '0.00',
                customerId: body.customerId,
                invoiceId: body.invoiceId,
                contractId: body.contractId,
              },
            ]
          : []),
        ...(compareMoney(revenueDebit, '0.00') > 0
          ? [
              {
                accountId: revenue,
                debit: revenueDebit,
                credit: '0.00',
                customerId: body.customerId,
                invoiceId: body.invoiceId,
                contractId: body.contractId,
              },
            ]
          : []),
        ...(split
          ? [
              {
                accountId: vatAccount!,
                debit: taxAmount,
                credit: '0.00',
                customerId: body.customerId,
                invoiceId: body.invoiceId,
                contractId: body.contractId,
              },
            ]
          : []),
        {
          accountId: ar,
          debit: '0.00',
          credit: amount,
          customerId: body.customerId,
          invoiceId: body.invoiceId,
          contractId: body.contractId,
        },
      ],
    }
  }

  if (body.sourceModule === 'finance' && sourceType === 'PAYMENT') {
    const cash = await requireMapped(organizationId, body.legalEntityId, receiptRole)
    const creditRole = body.depositLinked ? ACCOUNT_ROLES.CUSTOMER_DEPOSITS : ACCOUNT_ROLES.ACCOUNTS_RECEIVABLE
    const ar = await requireMapped(organizationId, body.legalEntityId, creditRole)
    const paymentId = body.paymentId ?? body.sourceId
    const allocations = body.depositLinked
      ? []
      : (body.allocations ?? [])
          .map((row) => ({ invoiceId: row.invoiceId, amount: normalizeMoney(row.amount) }))
          .filter((row) => compareMoney(row.amount, '0.00') > 0)
    const allocatedTotal = allocations.reduce((sum, row) => addMoney(sum, row.amount), '0.00')
    const remainder = allocations.length ? subtractMoney(amount, allocatedTotal) : amount
    if (compareMoney(allocatedTotal, amount) > 0) {
      throw conflict('Payment allocations cannot exceed the payment amount.')
    }
    return {
      journalType: JOURNAL_TYPES.RECEIPT,
      lines: [
        {
          accountId: cash,
          debit: amount,
          credit: '0.00',
          customerId: body.customerId,
          paymentId,
          invoiceId: allocations.length === 1 ? allocations[0].invoiceId : body.invoiceId,
        },
        ...(allocations.length
          ? allocations.map((row) => ({
              accountId: ar,
              debit: '0.00',
              credit: row.amount,
              customerId: body.customerId,
              paymentId,
              invoiceId: row.invoiceId,
            }))
          : [
              {
                accountId: ar,
                debit: '0.00',
                credit: amount,
                customerId: body.customerId,
                paymentId,
                invoiceId: body.invoiceId,
              },
            ]),
        ...(!isZeroMoney(remainder) && allocations.length
          ? [
              {
                accountId: ar,
                debit: '0.00',
                credit: remainder,
                customerId: body.customerId,
                paymentId,
              },
            ]
          : []),
      ],
    }
  }

  if (body.sourceModule === 'finance' && sourceType === 'DEPOSIT') {
    const liability = await requireMapped(organizationId, body.legalEntityId, ACCOUNT_ROLES.CUSTOMER_DEPOSITS)
    if (body.paymentId) {
      const ar = await requireMapped(organizationId, body.legalEntityId, ACCOUNT_ROLES.ACCOUNTS_RECEIVABLE)
      return {
        journalType: JOURNAL_TYPES.SYSTEM,
        lines: [
          { accountId: ar, debit: amount, credit: '0.00', customerId: body.customerId, paymentId: body.paymentId },
          {
            accountId: liability,
            debit: '0.00',
            credit: amount,
            customerId: body.customerId,
            contractId: body.contractId,
            paymentId: body.paymentId,
          },
        ],
      }
    }
    const receiptRole = paymentMethodAccountRole(body.paymentMethod, body.useBank)
    const cash = await requireMapped(organizationId, body.legalEntityId, receiptRole)
    return {
      journalType: JOURNAL_TYPES.RECEIPT,
      lines: [
        { accountId: cash, debit: amount, credit: '0.00', customerId: body.customerId },
        {
          accountId: liability,
          debit: '0.00',
          credit: amount,
          customerId: body.customerId,
          contractId: body.contractId,
        },
      ],
    }
  }

  // Apply security deposit against an invoice: reduce deposit liability and AR.
  if (body.sourceModule === 'finance' && sourceType === 'DEPOSIT_APPLY') {
    const liability = await requireMapped(organizationId, body.legalEntityId, ACCOUNT_ROLES.CUSTOMER_DEPOSITS)
    const ar = await requireMapped(organizationId, body.legalEntityId, ACCOUNT_ROLES.ACCOUNTS_RECEIVABLE)
    return {
      journalType: JOURNAL_TYPES.SYSTEM,
      lines: [
        {
          accountId: liability,
          debit: amount,
          credit: '0.00',
          customerId: body.customerId,
          contractId: body.contractId,
        },
        {
          accountId: ar,
          debit: '0.00',
          credit: amount,
          customerId: body.customerId,
          invoiceId: body.invoiceId,
          contractId: body.contractId,
        },
      ],
    }
  }

  // Release remaining deposit to customer (cash out).
  if (body.sourceModule === 'finance' && sourceType === 'DEPOSIT_RELEASE') {
    const liability = await requireMapped(organizationId, body.legalEntityId, ACCOUNT_ROLES.CUSTOMER_DEPOSITS)
    const cash = await requireMapped(organizationId, body.legalEntityId, cashRole)
    return {
      journalType: JOURNAL_TYPES.PAYMENT,
      lines: [
        {
          accountId: liability,
          debit: amount,
          credit: '0.00',
          customerId: body.customerId,
          contractId: body.contractId,
        },
        { accountId: cash, debit: '0.00', credit: amount, customerId: body.customerId },
      ],
    }
  }

  if (body.sourceModule === 'charges' && sourceType === 'FINE_RECOVERY') {
    const receivable = await requireMapped(
      organizationId,
      body.legalEntityId,
      ACCOUNT_ROLES.FINE_RECOVERY_RECEIVABLE,
    )
    const revenue = await requireMapped(organizationId, body.legalEntityId, ACCOUNT_ROLES.FINE_RECOVERY_REVENUE)
    return {
      journalType: JOURNAL_TYPES.SALES,
      lines: [
        {
          accountId: receivable,
          debit: amount,
          credit: '0.00',
          customerId: body.customerId,
          contractId: body.contractId,
        },
        {
          accountId: revenue,
          debit: '0.00',
          credit: amount,
          customerId: body.customerId,
          contractId: body.contractId,
        },
      ],
    }
  }

  if (body.sourceModule === 'charges' && sourceType === 'TOLL_RECOVERY') {
    const receivable = await requireMapped(
      organizationId,
      body.legalEntityId,
      ACCOUNT_ROLES.TOLL_RECOVERY_RECEIVABLE,
    )
    const revenue = await requireMapped(organizationId, body.legalEntityId, ACCOUNT_ROLES.TOLL_RECOVERY_REVENUE)
    return {
      journalType: JOURNAL_TYPES.SALES,
      lines: [
        {
          accountId: receivable,
          debit: amount,
          credit: '0.00',
          customerId: body.customerId,
          contractId: body.contractId,
        },
        {
          accountId: revenue,
          debit: '0.00',
          credit: amount,
          customerId: body.customerId,
          contractId: body.contractId,
        },
      ],
    }
  }

  if (body.sourceModule === 'charges' && sourceType === 'REFUND_ACCRUAL') {
    const ar = await requireMapped(organizationId, body.legalEntityId, ACCOUNT_ROLES.ACCOUNTS_RECEIVABLE)
    const liability = await requireMapped(organizationId, body.legalEntityId, ACCOUNT_ROLES.REFUND_LIABILITY)
    return {
      journalType: JOURNAL_TYPES.SYSTEM,
      lines: [
        { accountId: ar, debit: amount, credit: '0.00', customerId: body.customerId },
        { accountId: liability, debit: '0.00', credit: amount, customerId: body.customerId },
      ],
    }
  }

  // Customer refund / deposit payout.
  if (body.sourceModule === 'charges' && (sourceType === 'REFUND' || sourceType === 'DEPOSIT_REFUND')) {
    const liabilityRole =
      sourceType === 'DEPOSIT_REFUND' ? ACCOUNT_ROLES.CUSTOMER_DEPOSITS : ACCOUNT_ROLES.REFUND_LIABILITY
    const liability = await requireMapped(organizationId, body.legalEntityId, liabilityRole)
    const cash = await requireMapped(organizationId, body.legalEntityId, cashRole)
    return {
      journalType: JOURNAL_TYPES.PAYMENT,
      lines: [
        { accountId: liability, debit: amount, credit: '0.00', customerId: body.customerId },
        { accountId: cash, debit: '0.00', credit: amount, customerId: body.customerId },
      ],
    }
  }

  if (body.sourceModule === 'procurement' && sourceType === 'SUPPLIER_CREDIT_NOTE') {
    const expense = await requireMapped(organizationId, body.legalEntityId, ACCOUNT_ROLES.RENTAL_EXPENSE)
    const ap = await requireMapped(organizationId, body.legalEntityId, ACCOUNT_ROLES.ACCOUNTS_PAYABLE)
    const vatAccount = await optionalMapped(organizationId, body.legalEntityId, ACCOUNT_ROLES.INPUT_VAT)
    const { taxAmount, taxableAmount } = taxParts(amount, body)
    const split = Boolean(vatAccount) && compareMoney(taxAmount, '0.00') > 0
    return {
      journalType: JOURNAL_TYPES.PURCHASE,
      lines: [
        { accountId: ap, debit: amount, credit: '0.00', vendorId: body.vendorId },
        { accountId: expense, debit: '0.00', credit: split ? taxableAmount : amount, vendorId: body.vendorId },
        ...(split ? [{ accountId: vatAccount!, debit: '0.00', credit: taxAmount, vendorId: body.vendorId }] : []),
      ],
    }
  }

  // Approved/posted supplier bill: expense (+ input VAT) + AP.
  if (body.sourceModule === 'procurement' && sourceType === 'VENDOR_BILL') {
    const ap = await requireMapped(organizationId, body.legalEntityId, ACCOUNT_ROLES.ACCOUNTS_PAYABLE)
    const debitLines = await expenseDebitLines(organizationId, body, amount)
    return {
      journalType: JOURNAL_TYPES.PURCHASE,
      lines: [...debitLines, { accountId: ap, debit: '0.00', credit: amount, vendorId: body.vendorId }],
    }
  }

  // AP payment: clear payable from bank/cash.
  if (body.sourceModule === 'procurement' && sourceType === 'AP_PAYMENT') {
    const ap = await requireMapped(organizationId, body.legalEntityId, ACCOUNT_ROLES.ACCOUNTS_PAYABLE)
    const cash = await requireMapped(organizationId, body.legalEntityId, cashRole)
    return {
      journalType: JOURNAL_TYPES.PAYMENT,
      lines: [
        { accountId: ap, debit: amount, credit: '0.00', vendorId: body.vendorId },
        { accountId: cash, debit: '0.00', credit: amount, vendorId: body.vendorId },
      ],
    }
  }

  // Operating expense: unpaid credits AP; paid credits cash/bank. Category selects the expense account.
  if (body.sourceModule === 'procurement' && sourceType === 'EXPENSE') {
    const debitLines = await expenseDebitLines(organizationId, body, amount)
    if (expenseIsUnpaid(body)) {
      const ap = await requireMapped(organizationId, body.legalEntityId, ACCOUNT_ROLES.ACCOUNTS_PAYABLE)
      return {
        journalType: JOURNAL_TYPES.PURCHASE,
        lines: [...debitLines, { accountId: ap, debit: '0.00', credit: amount, vendorId: body.vendorId }],
      }
    }
    const cash = await requireMapped(organizationId, body.legalEntityId, cashRole)
    return {
      journalType: JOURNAL_TYPES.PAYMENT,
      lines: [...debitLines, { accountId: cash, debit: '0.00', credit: amount, vendorId: body.vendorId }],
    }
  }

  if (body.sourceModule === 'procurement' && sourceType === 'EXPENSE_PAYMENT') {
    const ap = await requireMapped(organizationId, body.legalEntityId, ACCOUNT_ROLES.ACCOUNTS_PAYABLE)
    const cash = await requireMapped(organizationId, body.legalEntityId, cashRole)
    return {
      journalType: JOURNAL_TYPES.PAYMENT,
      lines: [
        { accountId: ap, debit: amount, credit: '0.00', vendorId: body.vendorId },
        { accountId: cash, debit: '0.00', credit: amount, vendorId: body.vendorId },
      ],
    }
  }

  throw invalidField('sourceType', 'Unsupported operational source for accounting posting.')
}

/**
 * Creates and posts a system journal from an operational source document using configured
 * account mappings. Idempotent via sourceIdempotencyKey. Does not invent tax treatment.
 */
export async function postFromOperationalSource(
  ctx: AccessContext,
  body: SourcePostBody,
  meta: RequestMeta,
  options?: SourcePostOptions,
) {
  if (!options?.trustOperationalCaller) {
    assertPermission(ctx, PERMISSIONS.ACCOUNTING_POST)
  } else if (
    !hasPermission(ctx, PERMISSIONS.ACCOUNTING_POST) &&
    !hasPermission(ctx, PERMISSIONS.ACCOUNTING_CREATE)
  ) {
    // Operational caller may lack accounting.* ; elevate only when they have create+post OR we
    // temporarily grant via assert on create/post below by using elevated draft path.
  }

  const organizationId = resolveAccountingOrganization(ctx, body.organizationId)
  const amount = normalizeMoney(body.amount)
  const sourceType = body.sourceType.toUpperCase()
  await ensureOperationalAccountingReady({
    organizationId,
    legalEntityId: body.legalEntityId,
    branchId: body.branchId,
    accountingDate: body.accountingDate,
    actorUserId: ctx.userId,
  })
  if (
    (body.sourceModule === 'finance' &&
      (sourceType === 'INVOICE' || sourceType === 'DEBIT_NOTE' || sourceType === 'CREDIT_NOTE')) ||
    (body.sourceModule === 'procurement' &&
      (sourceType === 'VENDOR_BILL' || sourceType === 'EXPENSE' || sourceType === 'SUPPLIER_CREDIT_NOTE'))
  ) {
    await ensureVatAccountsForLegalEntity(organizationId, body.legalEntityId, ctx.userId)
  }
  const { journalType, lines } = await buildLines(organizationId, body, amount)

  const draft = await createJournalDraft(
    ctx,
    {
      organizationId,
      legalEntityId: body.legalEntityId,
      branchId: body.branchId,
      journalType,
      accountingDate: body.accountingDate,
      description: body.description,
      reference: body.reference,
      currency: body.currency,
      sourceModule: resolveSourceModule(body.sourceModule),
      sourceType,
      sourceId: body.sourceId,
      sourceIdempotencyKey: body.idempotencyKey,
      customerId: body.customerId,
      lines,
    },
    meta,
    options?.trustOperationalCaller ? { trustOperationalCaller: true } : undefined,
  )

  const posted =
    String(draft.status).toUpperCase() === JOURNAL_STATUSES.POSTED
      ? draft
      : await postJournal(
          ctx,
          draft.id,
          meta,
          options?.trustOperationalCaller
            ? { bypassSensitivityGate: true, trustOperationalCaller: true }
            : undefined,
        )

  if (options?.trustOperationalCaller && String(posted.status).toUpperCase() !== JOURNAL_STATUSES.POSTED) {
    throw conflict('Accounting journal was not posted.')
  }
  if (
    String(posted.status).toUpperCase() === JOURNAL_STATUSES.POSTED &&
    compareMoney(normalizeMoney(String(posted.totalDebit)), amount) !== 0
  ) {
    throw conflict('Existing ledger journal amount does not match this document. The document was not posted.')
  }
  return posted
}
