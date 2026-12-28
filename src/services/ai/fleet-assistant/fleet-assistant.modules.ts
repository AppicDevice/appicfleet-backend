import type { AccessContext } from '../../../types/access.js'
import { getAccountingOverview } from '../../accounting/settings.service.js'
import { listAccountDirectory } from '../../accounting/account.service.js'
import { listJournalDirectory, getJournal } from '../../accounting/journal.service.js'
import { getTrialBalance } from '../../accounting/ledger.service.js'
import { listPeriods } from '../../accounting/fiscal-period.service.js'
import {
  getBankAccountStats,
  listBankAccountDirectory,
  listStatementDirectory,
} from '../../banking/banking.service.js'
import { listTollDirectory } from '../../charges/toll.service.js'
import { listRefundDirectory } from '../../charges/refund.service.js'
import { listLeadDirectory, listCrmQuotes } from '../../crm/crm.service.js'
import { listEInvoiceDirectory } from '../../einvoice/einvoice.service.js'
import { listCreditNoteDirectory, listDebitNoteDirectory } from '../../finance/note.service.js'
import { listDepositDirectory } from '../../finance/deposit.service.js'
import { listPaymentDirectory } from '../../finance/payment.service.js'
import { listReceiptDirectory } from '../../finance/receipt.service.js'
import { listAdjustmentDirectory } from '../../finance/financial-adjustment.service.js'
import { getEmployee, listEmployeeDirectory } from '../../hr/employee.service.js'
import { listDepartmentDirectory } from '../../hr/department.service.js'
import { getHrSummary } from '../../hr/hr-summary.service.js'
import { listCommissionsService } from '../../hr-finance/hr-finance.service.js'
import { listInvestorDirectory } from '../../investors/investor-admin.service.js'
import { payrollSummaryService } from '../../payroll/summary.service.js'
import { listPayrollRunsService } from '../../payroll/run.service.js'
import { listPayslipsService } from '../../payroll/payslip.service.js'
import { performanceDashboard } from '../../performance/summary.service.js'
import { listCyclesService } from '../../performance/cycle.service.js'
import { listExpenseDirectory } from '../../procurement/expense.service.js'
import { listLpoDirectory } from '../../procurement/lpo.service.js'
import { listReminderDirectory } from '../../procurement/reminder.service.js'
import { listVendorBillDirectory } from '../../procurement/vendor-bill.service.js'
import { listVendorDirectory } from '../../procurement/vendor.service.js'
import { listWorkOrderDirectory } from '../../procurement/work-order.service.js'
import { listCandidatesService } from '../../recruitment/candidate.service.js'
import { listRequisitionsService } from '../../recruitment/requisition.service.js'
import { getReportsOverview } from '../../reporting/report.service.js'
import { listRtaDirectory } from '../../rta/rta.service.js'
import { getTaxOverview } from '../../tax/tax-config.service.js'
import { listTaxCodeDirectory } from '../../tax/tax-code.service.js'
import { listAttendanceService } from '../../workforce/attendance.service.js'
import { listLeaveRequestsService } from '../../workforce/leave.service.js'
import { workforceDashboard } from '../../workforce/summary.service.js'
import { listAddonDirectory } from '../../addons/addon.service.js'
import { listBranchDirectory } from '../../branches/branch.service.js'
import { listLegalEntityDirectory } from '../../legal-entities/legal-entity.service.js'
import { fleetAssistantModuleGuide } from './fleet-assistant.knowledge.js'

const LIST_LIMIT = 50

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function textArg(args: Record<string, unknown>, key: string): string | undefined {
  const value = args[key]
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function itemsOf(page: unknown): Record<string, unknown>[] {
  if (Array.isArray(page)) return page.map(asRecord)
  const record = asRecord(page)
  if (Array.isArray(record.items)) return record.items.map(asRecord)
  return []
}

function pageSummary(page: unknown, pick: (row: Record<string, unknown>) => Record<string, unknown>) {
  const record = asRecord(page)
  const items = itemsOf(page)
  const total = typeof record.total === 'number' ? record.total : items.length
  return {
    total,
    returned: items.length,
    truncated: total > items.length,
    items: items.slice(0, LIST_LIMIT).map(pick),
  }
}

function pick(row: Record<string, unknown>, keys: string[]) {
  const out: Record<string, unknown> = {}
  for (const key of keys) {
    if (row[key] !== undefined) out[key] = row[key]
  }
  return out
}

function listQuery(organizationId: string, args: Record<string, unknown>) {
  return {
    organizationId,
    page: 1,
    limit: LIST_LIMIT,
    pageSize: LIST_LIMIT,
    search: textArg(args, 'search'),
    status: textArg(args, 'status'),
  }
}

export const FLEET_ASSISTANT_MODULE_TOOLS = [
  'module_guide',
  'search_addons',
  'accounting_overview',
  'search_accounts',
  'search_journals',
  'get_journal',
  'trial_balance',
  'search_fiscal_periods',
  'tax_overview',
  'search_tax_codes',
  'search_einvoices',
  'banking_overview',
  'search_bank_accounts',
  'search_bank_statements',
  'finance_overview',
  'search_payments',
  'search_receipts',
  'search_deposits',
  'search_credit_notes',
  'search_debit_notes',
  'search_adjustments',
  'procurement_overview',
  'search_vendors',
  'search_lpos',
  'search_vendor_bills',
  'search_expenses',
  'search_work_orders',
  'search_service_reminders',
  'search_tolls',
  'search_refunds',
  'hr_overview',
  'search_employees',
  'get_employee',
  'search_departments',
  'payroll_overview',
  'search_payroll_runs',
  'search_payslips',
  'search_commissions',
  'workforce_overview',
  'search_leave_requests',
  'search_attendance',
  'recruitment_overview',
  'search_requisitions',
  'search_candidates',
  'performance_overview',
  'search_performance_cycles',
  'search_leads',
  'search_quotes',
  'search_investors',
  'reports_overview',
  'search_branches',
  'search_legal_entities',
  'rta_history',
] as const

export function isModuleReadTool(name: string): name is (typeof FLEET_ASSISTANT_MODULE_TOOLS)[number] {
  return (FLEET_ASSISTANT_MODULE_TOOLS as readonly string[]).includes(name)
}

async function totalOf(load: () => Promise<unknown>): Promise<number | { error: string }> {
  try {
    const page = await load()
    const record = asRecord(page)
    if (typeof record.total === 'number') return record.total
    return itemsOf(page).length
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'Lookup failed.' }
  }
}

export async function runModuleRead(
  ctx: AccessContext,
  organizationId: string,
  name: string,
  rawArgs: unknown,
): Promise<unknown> {
  const args = asRecord(rawArgs)
  const query = listQuery(organizationId, args)

  switch (name) {
    case 'module_guide':
      return fleetAssistantModuleGuide(textArg(args, 'module'))
    case 'search_addons':
      return pageSummary(
        await listAddonDirectory(ctx, {
          ...query,
          category: textArg(args, 'category') as 'extra' | 'protection' | undefined,
        }),
        (row) =>
          pick(row, [
            'id',
            'code',
            'name',
            'category',
            'chargeType',
            'dailyFee',
            'weeklyFee',
            'monthlyFee',
            'vehicleTypes',
            'showOnContract',
            'status',
          ]),
      )
    case 'accounting_overview': {
      const overview = await getAccountingOverview(ctx, { organizationId })
      const accounts = await listAccountDirectory(ctx, { organizationId, page: 1, limit: 1 })
      const journals = await listJournalDirectory(ctx, { organizationId, page: 1, limit: 1 })
      return { ...overview, accountCount: accounts.total, journalCount: journals.total }
    }
    case 'search_accounts':
      return pageSummary(await listAccountDirectory(ctx, query), (row) =>
        pick(row, ['id', 'code', 'name', 'accountType', 'status', 'isPostable', 'normalBalance']),
      )
    case 'search_journals':
      return pageSummary(await listJournalDirectory(ctx, query), (row) =>
        pick(row, [
          'id',
          'journalNumber',
          'journalType',
          'status',
          'description',
          'accountingDate',
          'totalDebit',
          'totalCredit',
          'sourceModule',
        ]),
      )
    case 'get_journal': {
      const id = textArg(args, 'id')
      if (!id) throw new Error('A valid record id is required.')
      const journal = asRecord(await getJournal(ctx, id))
      return {
        ...pick(journal, [
          'id',
          'journalNumber',
          'status',
          'description',
          'accountingDate',
          'totalDebit',
          'totalCredit',
          'sourceModule',
        ]),
        lines: Array.isArray(journal.lines)
          ? journal.lines.map((line) =>
              pick(asRecord(line), ['accountCode', 'accountName', 'debit', 'credit', 'description']),
            )
          : [],
      }
    }
    case 'search_fiscal_periods': {
      const periods = await listPeriods(ctx, { organizationId })
      return { total: periods.length, items: periods }
    }
    case 'trial_balance': {
      let fiscalPeriodId = textArg(args, 'fiscalPeriodId')
      if (!fiscalPeriodId) {
        const periods = await listPeriods(ctx, { organizationId })
        const open = periods.find((row) => String(row.status).toLowerCase() === 'open') ?? periods[0]
        fiscalPeriodId = open?.id
      }
      if (!fiscalPeriodId) return { error: 'No fiscal period is available for a trial balance.' }
      const balance = asRecord(await getTrialBalance(ctx, { organizationId, fiscalPeriodId, page: 1, limit: 50 }))
      return {
        fiscalPeriodId,
        totalDebit: balance.totalDebit,
        totalCredit: balance.totalCredit,
        difference: balance.difference,
        balanced: balance.balanced,
        accounts: itemsOf(balance).slice(0, 50).map((row) =>
          pick(row, ['accountCode', 'accountName', 'debitBalance', 'creditBalance']),
        ),
      }
    }
    case 'tax_overview':
      return getTaxOverview(ctx, { organizationId })
    case 'search_tax_codes':
      return pageSummary(await listTaxCodeDirectory(ctx, query), (row) =>
        pick(row, ['id', 'code', 'name', 'treatment', 'isActive']),
      )
    case 'search_einvoices':
      return pageSummary(await listEInvoiceDirectory(ctx, query), (row) =>
        pick(row, ['id', 'documentNumber', 'status', 'sourceType', 'customerName', 'totalAmount']),
      )
    case 'banking_overview': {
      const stats = await getBankAccountStats(ctx, organizationId)
      const accounts = await listBankAccountDirectory(ctx, { organizationId, page: 1, limit: LIST_LIMIT })
      return {
        stats,
        accounts: itemsOf(accounts).map((row) =>
          pick(row, ['id', 'name', 'bankName', 'currency', 'status', 'openingBalance']),
        ),
      }
    }
    case 'search_bank_accounts':
      return pageSummary(await listBankAccountDirectory(ctx, query), (row) =>
        pick(row, ['id', 'name', 'bankName', 'currency', 'status', 'openingBalance']),
      )
    case 'search_bank_statements':
      return pageSummary(await listStatementDirectory(ctx, query), (row) =>
        pick(row, ['id', 'bankAccountId', 'status', 'statementDate', 'openingBalance', 'closingBalance']),
      )
    case 'finance_overview': {
      const [payments, receipts, deposits, creditNotes, debitNotes, adjustments] = await Promise.all([
        listPaymentDirectory(ctx, { organizationId, page: 1, limit: 1 }),
        listReceiptDirectory(ctx, { organizationId, page: 1, limit: 1 }),
        listDepositDirectory(ctx, { organizationId, page: 1, limit: 1 }),
        listCreditNoteDirectory(ctx, { organizationId, page: 1, limit: 1 }),
        listDebitNoteDirectory(ctx, { organizationId, page: 1, limit: 1 }),
        listAdjustmentDirectory(ctx, { organizationId, page: 1, limit: 1 }),
      ])
      return {
        payments: payments.total,
        receipts: receipts.total,
        deposits: deposits.total,
        creditNotes: creditNotes.total,
        debitNotes: debitNotes.total,
        adjustments: adjustments.total,
      }
    }
    case 'search_payments':
      return pageSummary(await listPaymentDirectory(ctx, query), (row) =>
        pick(row, ['id', 'documentNumber', 'customerName', 'status', 'method', 'amount', 'paymentDate']),
      )
    case 'search_receipts':
      return pageSummary(await listReceiptDirectory(ctx, query), (row) =>
        pick(row, ['id', 'documentNumber', 'customerName', 'amount', 'issuedAt']),
      )
    case 'search_deposits':
      return pageSummary(await listDepositDirectory(ctx, query), (row) =>
        pick(row, ['id', 'documentNumber', 'customerName', 'status', 'amount', 'remainingAmount']),
      )
    case 'search_credit_notes':
      return pageSummary(await listCreditNoteDirectory(ctx, query), (row) =>
        pick(row, ['id', 'documentNumber', 'customerName', 'status', 'totalAmount']),
      )
    case 'search_debit_notes':
      return pageSummary(await listDebitNoteDirectory(ctx, query), (row) =>
        pick(row, ['id', 'documentNumber', 'customerName', 'status', 'totalAmount']),
      )
    case 'search_adjustments':
      return pageSummary(await listAdjustmentDirectory(ctx, query), (row) =>
        pick(row, ['id', 'documentNumber', 'status', 'type', 'amount', 'customerName']),
      )
    case 'procurement_overview': {
      const [vendors, lpos, bills, expenses, workOrders, reminders] = await Promise.all([
        listVendorDirectory(ctx, { organizationId, page: 1, limit: 1 }),
        listLpoDirectory(ctx, { organizationId, page: 1, limit: 1 }),
        listVendorBillDirectory(ctx, { organizationId, page: 1, limit: 1 }),
        listExpenseDirectory(ctx, { organizationId, page: 1, limit: 1 }),
        listWorkOrderDirectory(ctx, { organizationId, page: 1, limit: 1 }),
        listReminderDirectory(ctx, { organizationId, page: 1, limit: 1 }),
      ])
      return {
        vendors: vendors.total,
        lpos: lpos.total,
        vendorBills: bills.total,
        expenses: expenses.total,
        workOrders: workOrders.total,
        serviceReminders: reminders.total,
      }
    }
    case 'search_vendors':
      return pageSummary(await listVendorDirectory(ctx, query), (row) =>
        pick(row, ['id', 'vendorCode', 'name', 'status', 'vendorType']),
      )
    case 'search_lpos':
      return pageSummary(await listLpoDirectory(ctx, query), (row) =>
        pick(row, ['id', 'documentNumber', 'vendorName', 'status', 'totalAmount']),
      )
    case 'search_vendor_bills':
      return pageSummary(await listVendorBillDirectory(ctx, query), (row) =>
        pick(row, ['id', 'documentNumber', 'vendorName', 'status', 'totalAmount', 'balanceDue']),
      )
    case 'search_expenses':
      return pageSummary(await listExpenseDirectory(ctx, query), (row) =>
        pick(row, ['id', 'documentNumber', 'categoryName', 'status', 'amount', 'vendorName']),
      )
    case 'search_work_orders':
      return pageSummary(await listWorkOrderDirectory(ctx, query), (row) =>
        pick(row, ['id', 'documentNumber', 'vehiclePlate', 'status', 'priority', 'serviceType']),
      )
    case 'search_service_reminders':
      return pageSummary(await listReminderDirectory(ctx, query), (row) =>
        pick(row, ['id', 'vehiclePlate', 'status', 'dueDate', 'title']),
      )
    case 'search_tolls':
      return pageSummary(await listTollDirectory(ctx, query), (row) =>
        pick(row, ['id', 'documentNumber', 'vehiclePlate', 'customerName', 'amount', 'status', 'provider']),
      )
    case 'search_refunds':
      return pageSummary(await listRefundDirectory(ctx, query), (row) =>
        pick(row, ['id', 'documentNumber', 'customerName', 'status', 'amount']),
      )
    case 'hr_overview':
      return getHrSummary(ctx, organizationId)
    case 'search_employees':
      return pageSummary(await listEmployeeDirectory(ctx, query), (row) =>
        pick(row, ['id', 'employeeNumber', 'firstName', 'lastName', 'status', 'jobTitle', 'employeeCategory']),
      )
    case 'get_employee': {
      const id = textArg(args, 'id')
      if (!id) throw new Error('A valid record id is required.')
      return pick(asRecord(await getEmployee(ctx, id, organizationId)), [
        'id',
        'employeeNumber',
        'firstName',
        'lastName',
        'status',
        'jobTitle',
        'employeeCategory',
        'workEmail',
        'workPhone',
      ])
    }
    case 'search_departments':
      return pageSummary(await listDepartmentDirectory(ctx, query), (row) =>
        pick(row, ['id', 'name', 'code', 'status']),
      )
    case 'payroll_overview':
      return payrollSummaryService(ctx, { organizationId })
    case 'search_payroll_runs':
      return pageSummary(await listPayrollRunsService(ctx, query), (row) =>
        pick(row, ['id', 'runNumber', 'status', 'employeeCount', 'grossTotal', 'netTotal', 'currency']),
      )
    case 'search_payslips':
      return pageSummary(await listPayslipsService(ctx, query), (row) =>
        pick(row, ['id', 'employeeName', 'status', 'netPay', 'periodName']),
      )
    case 'search_commissions':
      return pageSummary(await listCommissionsService(ctx, query), (row) =>
        pick(row, ['id', 'employeeName', 'status', 'amount']),
      )
    case 'workforce_overview':
      return workforceDashboard(ctx, { organizationId })
    case 'search_leave_requests':
      return pageSummary(
        await listLeaveRequestsService(ctx, {
          organizationId,
          status: textArg(args, 'status'),
          page: 1,
          pageSize: LIST_LIMIT,
        }),
        (row) => pick(row, ['id', 'employeeName', 'status', 'fromDate', 'toDate', 'days']),
      )
    case 'search_attendance':
      return pageSummary(
        await listAttendanceService(ctx, {
          organizationId,
          status: textArg(args, 'status'),
          page: 1,
          pageSize: LIST_LIMIT,
        }),
        (row) => pick(row, ['id', 'employeeName', 'businessDate', 'status', 'lateMinutes']),
      )
    case 'recruitment_overview': {
      const [requisitions, candidates] = await Promise.all([
        listRequisitionsService(ctx, { organizationId, page: 1, pageSize: 1 }),
        listCandidatesService(ctx, { organizationId, page: 1, pageSize: 1 }),
      ])
      return { requisitions: requisitions.total, candidates: candidates.total }
    }
    case 'search_requisitions':
      return pageSummary(
        await listRequisitionsService(ctx, {
          organizationId,
          status: textArg(args, 'status'),
          page: 1,
          pageSize: LIST_LIMIT,
        }),
        (row) => pick(row, ['id', 'title', 'status', 'openings', 'departmentName']),
      )
    case 'search_candidates':
      return pageSummary(
        await listCandidatesService(ctx, {
          organizationId,
          status: textArg(args, 'status'),
          q: textArg(args, 'search'),
          page: 1,
          pageSize: LIST_LIMIT,
        }),
        (row) => pick(row, ['id', 'fullName', 'email', 'status']),
      )
    case 'performance_overview':
      return performanceDashboard(ctx, { organizationId })
    case 'search_performance_cycles':
      return pageSummary(
        await listCyclesService(ctx, {
          organizationId,
          status: textArg(args, 'status'),
          page: 1,
          pageSize: LIST_LIMIT,
        }),
        (row) => pick(row, ['id', 'name', 'status', 'startDate', 'endDate']),
      )
    case 'search_leads':
      return pageSummary(await listLeadDirectory(ctx, query), (row) =>
        pick(row, ['id', 'displayName', 'stage', 'source', 'status']),
      )
    case 'search_quotes':
      return pageSummary(await listCrmQuotes(ctx, query), (row) =>
        pick(row, ['id', 'quoteNumber', 'status', 'totalAmount', 'customerName']),
      )
    case 'search_investors':
      return pageSummary(await listInvestorDirectory(ctx, query), (row) =>
        pick(row, ['id', 'displayName', 'status', 'email']),
      )
    case 'reports_overview':
      return getReportsOverview(ctx, { organizationId, preset: 'this_month' })
    case 'search_branches':
      return pageSummary(await listBranchDirectory(ctx, query), (row) =>
        pick(row, ['id', 'name', 'code', 'status']),
      )
    case 'search_legal_entities':
      return pageSummary(await listLegalEntityDirectory(ctx, query), (row) =>
        pick(row, ['id', 'name', 'code', 'status']),
      )
    case 'rta_history': {
      const page = await listRtaDirectory({
        access: ctx,
        via: 'jwt',
        requestedOrganizationId: organizationId,
        query: { page: 1, pageSize: 10, organizationId },
      })
      return pageSummary(page, (row) =>
        pick(row, ['id', 'traffic_file_no', 'total_tickets', 'total_amount', 'created_at']),
      )
    }
    default:
      throw new Error(`Unknown module tool ${name}.`)
  }
}

export async function moduleSnapshot(ctx: AccessContext, organizationId: string) {
  const wrap = async (load: () => Promise<unknown>) => {
    try {
      return await load()
    } catch (error) {
      return { error: error instanceof Error ? error.message : 'Lookup failed.' }
    }
  }

  const [
    accounting,
    tax,
    banking,
    finance,
    procurement,
    hr,
    payroll,
    workforce,
    recruitment,
    performance,
    reports,
    tolls,
    refunds,
    leads,
    investors,
    addons,
  ] = await Promise.all([
    wrap(() => runModuleRead(ctx, organizationId, 'accounting_overview', {})),
    wrap(() => runModuleRead(ctx, organizationId, 'tax_overview', {})),
    wrap(() => runModuleRead(ctx, organizationId, 'banking_overview', {})),
    wrap(() => runModuleRead(ctx, organizationId, 'finance_overview', {})),
    wrap(() => runModuleRead(ctx, organizationId, 'procurement_overview', {})),
    wrap(() => runModuleRead(ctx, organizationId, 'hr_overview', {})),
    wrap(() => runModuleRead(ctx, organizationId, 'payroll_overview', {})),
    wrap(() => runModuleRead(ctx, organizationId, 'workforce_overview', {})),
    wrap(() => runModuleRead(ctx, organizationId, 'recruitment_overview', {})),
    wrap(() => runModuleRead(ctx, organizationId, 'performance_overview', {})),
    wrap(() => runModuleRead(ctx, organizationId, 'reports_overview', {})),
    totalOf(() => listTollDirectory(ctx, { organizationId, page: 1, limit: 1 })),
    totalOf(() => listRefundDirectory(ctx, { organizationId, page: 1, limit: 1 })),
    totalOf(() => listLeadDirectory(ctx, { organizationId, page: 1, pageSize: 1 })),
    totalOf(() => listInvestorDirectory(ctx, { organizationId, page: 1, pageSize: 1 })),
    totalOf(() => listAddonDirectory(ctx, { organizationId, page: 1, limit: 1 })),
  ])

  return {
    accounting,
    tax,
    banking,
    finance,
    procurement,
    hr,
    payroll,
    workforce,
    recruitment,
    performance,
    reports,
    charges: { tolls, refunds },
    crm: { leads },
    investors,
    addons,
  }
}

export async function moduleDiagnose(ctx: AccessContext, organizationId: string) {
  const issues: Array<{ issue: string; detail: string; resolve: string }> = []
  const wrap = async (load: () => Promise<unknown>) => {
    try {
      return await load()
    } catch {
      return null
    }
  }

  const [hr, payroll, workforce, tax, procurement] = await Promise.all([
    wrap(() => getHrSummary(ctx, organizationId)),
    wrap(() => payrollSummaryService(ctx, { organizationId })),
    wrap(() => workforceDashboard(ctx, { organizationId })),
    wrap(() => getTaxOverview(ctx, { organizationId })),
    wrap(() => runModuleRead(ctx, organizationId, 'procurement_overview', {})),
  ])

  const hrData = asRecord(hr)
  const expiredDocs = Number(asRecord(hrData.documents).expired ?? 0)
  if (expiredDocs > 0) {
    issues.push({
      issue: 'Expired employee documents',
      detail: `${expiredDocs} employee document(s) are expired.`,
      resolve: 'Open HR Document expiry, collect the renewed document, and update the expiry date.',
    })
  }

  const pendingPayroll = Number(asRecord(payroll).pendingApprovals ?? 0)
  if (pendingPayroll > 0) {
    issues.push({
      issue: 'Payroll waiting for approval',
      detail: `${pendingPayroll} payroll run(s) are pending approval.`,
      resolve: 'Open Payroll, review the calculated run, then approve it with a different user from the calculator.',
    })
  }

  const workforceKpis = asRecord(asRecord(workforce).kpis)
  const pendingLeave = Number(workforceKpis.pendingLeaveRequests ?? 0)
  if (pendingLeave > 0) {
    issues.push({
      issue: 'Leave requests pending',
      detail: `${pendingLeave} leave request(s) still need a decision.`,
      resolve: 'Open Workforce leave requests and approve or reject each one.',
    })
  }

  const einvoices = asRecord(asRecord(tax).einvoiceStatusCounts)
  const rejected = Number(einvoices.rejected ?? einvoices.REJECTED ?? 0)
  if (rejected > 0) {
    issues.push({
      issue: 'Rejected e-invoices',
      detail: `${rejected} e-invoice(s) were rejected.`,
      resolve: 'Open Tax e-invoices, correct the source document, then retry submission.',
    })
  }

  const workOrders = Number(asRecord(procurement).workOrders ?? 0)
  if (workOrders > 0) {
    const openOrders = await wrap(() =>
      listWorkOrderDirectory(ctx, { organizationId, page: 1, limit: 1, status: 'IN_PROGRESS' }),
    )
    const inProgress = Number(asRecord(openOrders).total ?? 0)
    if (inProgress > 0) {
      issues.push({
        issue: 'Service work in progress',
        detail: `${inProgress} work order(s) are in progress.`,
        resolve: 'Open Work orders, complete the service, then return the vehicle to available.',
      })
    }
  }

  return issues
}
