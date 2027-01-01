import {
  ACCOUNT_ROLES,
  JOURNAL_TYPES,
  SOURCE_MODULES,
  type AccountRole,
} from '../../constants/accounting.js'
import { PERMISSIONS } from '../../constants/permissions.js'
import { findMappedAccountId } from '../../repositories/accounting/accounting.repository.js'
import { resolveOperatingBankGlId } from '../banking/bank-gl.js'
import type { AccessContext, RequestMeta } from '../../types/access.js'
import { conflict } from '../../utils/httpErrors.js'
import { addMoney, normalizeMoney, subtractMoney } from '../../utils/money.js'
import { assertPermission } from '../authorization/authorization.service.js'
import { createJournalDraft, postJournal, type JournalLineBody } from '../accounting/posting.service.js'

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

/**
 * Posts payroll accrual journal via Module 11 accounting engine.
 * Dr Salary Expense (+ employer contribution expense)
 *    Cr Payroll Payable
 */
export async function postPayrollAccrual(
  ctx: AccessContext,
  input: {
    organizationId: string
    legalEntityId: string
    branchId: string
    payrollRunId: string
    accountingDate: Date
    grossTotal: string
    reimbursementTotal: string
    deductionTotal: string
    netTotal: string
    employerCostTotal: string
    currency: string
    description: string
  },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_POST)
  const salaryExpense = await requireMapped(
    input.organizationId,
    input.legalEntityId,
    ACCOUNT_ROLES.SALARY_EXPENSE,
  )
  const payable = await requireMapped(
    input.organizationId,
    input.legalEntityId,
    ACCOUNT_ROLES.PAYROLL_PAYABLE,
  )
  const gross = normalizeMoney(input.grossTotal)
  const reimbursements = normalizeMoney(input.reimbursementTotal)
  const deductions = normalizeMoney(input.deductionTotal)
  const net = normalizeMoney(input.netTotal)
  const employer = normalizeMoney(input.employerCostTotal)
  const expectedNet = subtractMoney(addMoney(gross, reimbursements), deductions, true)
  if (expectedNet !== net) {
    throw conflict('Payroll payable does not reconcile to gross, deductions, and reimbursements.')
  }
  const lines: JournalLineBody[] = [{ accountId: salaryExpense, debit: gross, credit: '0.00' }]

  if (reimbursements !== '0.00') {
    const reimbursementExpense = await requireMapped(
      input.organizationId,
      input.legalEntityId,
      ACCOUNT_ROLES.REIMBURSEMENT_EXPENSE,
    )
    lines.push({ accountId: reimbursementExpense, debit: reimbursements, credit: '0.00' })
  }

  if (deductions !== '0.00') {
    const deductionsPayable = await requireMapped(
      input.organizationId,
      input.legalEntityId,
      ACCOUNT_ROLES.PAYROLL_DEDUCTIONS_PAYABLE,
    )
    lines.push({ accountId: deductionsPayable, debit: '0.00', credit: deductions })
  }

  if (employer !== '0.00') {
    const employerExpense = await requireMapped(
      input.organizationId,
      input.legalEntityId,
      ACCOUNT_ROLES.EMPLOYER_CONTRIBUTION_EXPENSE,
    )
    const employerPayable = await requireMapped(
      input.organizationId,
      input.legalEntityId,
      ACCOUNT_ROLES.EMPLOYER_CONTRIBUTION_PAYABLE,
    )
    lines.push({ accountId: employerExpense, debit: employer, credit: '0.00' })
    lines.push({ accountId: employerPayable, debit: '0.00', credit: employer })
  }
  lines.push({ accountId: payable, debit: '0.00', credit: net })

  try {
    const draft = await createJournalDraft(
      ctx,
      {
        organizationId: input.organizationId,
        legalEntityId: input.legalEntityId,
        branchId: input.branchId,
        journalType: JOURNAL_TYPES.SYSTEM,
        accountingDate: input.accountingDate,
        description: input.description,
        currency: input.currency,
        sourceModule: SOURCE_MODULES.PAYROLL,
        sourceType: 'PAYROLL_ACCRUAL',
        sourceId: input.payrollRunId,
        sourceIdempotencyKey: `payroll:accrual:${input.payrollRunId}`,
        lines,
      },
      meta,
    )
    return postJournal(ctx, draft.id, meta)
  } catch (error) {
    const { recordIntegrationFailure } = await import('../integration/integration.service.js')
    await recordIntegrationFailure({
      organizationId: input.organizationId,
      actorUserId: ctx.userId,
      correlationId: meta.correlationId,
      sourceModule: 'payroll',
      workflow: 'payroll.accrual',
      aggregateType: 'payroll_run',
      aggregateId: input.payrollRunId,
      idempotencyKey: `outbox:payroll:accrual:${input.payrollRunId}`,
      reason: error instanceof Error ? error.message : 'Payroll accrual post failed',
      recoveryHint: 'Fix account mappings or the fiscal period, then post the payroll run again. Key payroll:accrual:{runId} is reused.',
      retryable: false,
    })
    throw error
  }
}

/**
 * Posts payroll payment clearing journal.
 * Dr Payroll Payable
 *    Cr Bank/Cash
 */
export async function postPayrollPaymentClearing(
  ctx: AccessContext,
  input: {
    organizationId: string
    legalEntityId: string
    branchId: string
    payrollRunId: string
    accountingDate: Date
    netTotal: string
    currency: string
    description: string
    useBank?: boolean
  },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_POST)
  const payable = await requireMapped(
    input.organizationId,
    input.legalEntityId,
    ACCOUNT_ROLES.PAYROLL_PAYABLE,
  )
  const cashOrBank = await requireMapped(
    input.organizationId,
    input.legalEntityId,
    input.useBank === false ? ACCOUNT_ROLES.CASH : ACCOUNT_ROLES.BANK,
  )
  const amount = normalizeMoney(input.netTotal)
  const lines: JournalLineBody[] = [
    { accountId: payable, debit: amount, credit: '0.00' },
    { accountId: cashOrBank, debit: '0.00', credit: amount },
  ]

  try {
    const draft = await createJournalDraft(
      ctx,
      {
        organizationId: input.organizationId,
        legalEntityId: input.legalEntityId,
        branchId: input.branchId,
        journalType: JOURNAL_TYPES.PAYMENT,
        accountingDate: input.accountingDate,
        description: input.description,
        currency: input.currency,
        sourceModule: SOURCE_MODULES.PAYROLL,
        sourceType: 'PAYROLL_PAYMENT',
        sourceId: input.payrollRunId,
        sourceIdempotencyKey: `payroll:payment:${input.payrollRunId}`,
        lines,
      },
      meta,
    )
    return postJournal(ctx, draft.id, meta)
  } catch (error) {
    const { recordIntegrationFailure } = await import('../integration/integration.service.js')
    await recordIntegrationFailure({
      organizationId: input.organizationId,
      actorUserId: ctx.userId,
      correlationId: meta.correlationId,
      sourceModule: 'payroll',
      workflow: 'payroll.payment',
      aggregateType: 'payroll_run',
      aggregateId: input.payrollRunId,
      idempotencyKey: `outbox:payroll:payment:${input.payrollRunId}`,
      reason: error instanceof Error ? error.message : 'Payroll payment post failed',
      recoveryHint: 'Fix BANK/CASH mapping, then pay the payroll run again. Key payroll:payment:{runId} is reused.',
      retryable: false,
    })
    throw error
  }
}
