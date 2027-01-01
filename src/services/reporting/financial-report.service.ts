import { JOURNAL_STATUSES } from '../../constants/accounting.js'
import { DOC_STATUSES } from '../../constants/finance.js'
import { EXPENSE_STATUSES, VENDOR_BILL_STATUSES } from '../../constants/procurement.js'
import { toPublicEnum } from '../../constants/vehicles.js'
import { JournalEntry, RevenueRecognition, RevenueSchedule } from '../../models/accounting.model.js'
import { Invoice } from '../../models/finance.model.js'
import { ApPayment, ApPaymentAllocation, Expense, VendorBill, WorkOrder } from '../../models/procurement.model.js'
import { Vehicle } from '../../models/vehicle.model.js'
import { VehicleMileageHistory } from '../../models/vehicle-fleet.model.js'
import { Contract } from '../../models/contract.model.js'
import { listJournals } from '../../repositories/accounting/accounting.repository.js'
import {
  listAllDepreciationRuns,
  listAllFixedAssets,
  listFixedAssets,
} from '../../repositories/accounting/depreciation.repository.js'
import { listAllFinanceAgreements, listInvestorInterests } from '../../repositories/accounting/financing.repository.js'
import { listBankStatements } from '../../repositories/banking/banking.repository.js'
import { listPayrollRuns } from '../../repositories/payroll/payroll.repository.js'
import { toObjectId } from '../../repositories/object-id.js'
import type { AccessContext } from '../../types/access.js'
import { addMoney, normalizeMoney, subtractMoney } from '../../utils/money.js'
import { resolvePagination, toPaginated } from '../../utils/pagination.js'
import { resolveReportDateRange } from './date-range.js'
import { resolveReportTimezone } from './report-timezone.js'
import { assertFinancialReports, resolveReportScope, type ReportScope } from './reporting-access.js'
import * as repo from '../../repositories/reporting/reporting.repository.js'

type CommonQuery = {
  organizationId?: string
  branchId?: string
  legalEntityId?: string
  preset?: string
  from?: Date
  to?: Date
  timezone?: string
  page?: number
  pageSize?: number
  limit?: number
}

function scopeMatch(scope: ReportScope) {
  return repo.buildScopeMatch(scope)
}

async function rangeFrom(ctx: AccessContext, query: CommonQuery) {
  const timezone = await resolveReportTimezone(ctx, query)
  return resolveReportDateRange({
    preset: query.preset,
    from: query.from,
    to: query.to,
    timezone,
  })
}

async function journalsBySource(organizationId: string, sourceIds: string[]) {
  const orgId = toObjectId(organizationId)
  const ids = sourceIds.map((id) => toObjectId(id)).filter(Boolean)
  if (!orgId || ids.length === 0) return new Map<string, string>()
  const docs = await JournalEntry.find({ organizationId: orgId, sourceId: { $in: ids } })
    .select({ _id: 1, sourceId: 1 })
    .lean()
  return new Map(docs.map((doc) => [String(doc.sourceId), String(doc._id)]))
}

export async function sumRecognizedRevenue(scope: ReportScope, from: Date, toExclusive: Date) {
  const orgId = toObjectId(scope.organizationId)
  if (!orgId) return { amount: '0.00', count: 0 }
  const scheduleMatch: Record<string, unknown> = { organizationId: orgId }
  if (scope.branchIds) scheduleMatch.branchId = { $in: scope.branchIds.map((id) => toObjectId(id)).filter(Boolean) }
  if (scope.legalEntityIds) {
    scheduleMatch.legalEntityId = { $in: scope.legalEntityIds.map((id) => toObjectId(id)).filter(Boolean) }
  }
  const schedules = await RevenueSchedule.find(scheduleMatch).select({ _id: 1 }).lean()
  const rows = await RevenueRecognition.aggregate([
    {
      $match: {
        organizationId: orgId,
        status: 'POSTED',
        scheduleId: { $in: schedules.map((row) => row._id) },
        periodStart: { $lt: toExclusive },
        periodEnd: { $gte: from },
      },
    },
    { $group: { _id: null, amount: { $sum: { $toDecimal: '$amount' } }, count: { $sum: 1 } } },
  ])
  return {
    amount: rows[0] ? normalizeMoney(String(rows[0].amount)) : '0.00',
    count: rows[0]?.count ?? 0,
  }
}

export async function sumPostedExpenses(scope: ReportScope, from: Date, toExclusive: Date) {
  const rows = await Expense.aggregate([
    {
      $match: {
        ...scopeMatch(scope),
        deletedAt: null,
        status: EXPENSE_STATUSES.POSTED,
        expenseDate: { $gte: from, $lt: toExclusive },
      },
    },
    {
      $group: {
        _id: null,
        incurred: { $sum: { $toDecimal: '$totalAmount' } },
        paid: { $sum: { $toDecimal: '$paidAmount' } },
        count: { $sum: 1 },
      },
    },
  ])
  return {
    incurred: rows[0] ? normalizeMoney(String(rows[0].incurred)) : '0.00',
    paid: rows[0] ? normalizeMoney(String(rows[0].paid)) : '0.00',
    count: rows[0]?.count ?? 0,
  }
}

export async function getJournalRegister(ctx: AccessContext, query: CommonQuery & { status?: string; sourceModule?: string }) {
  assertFinancialReports(ctx)
  const scope = resolveReportScope(ctx, query)
  const range = await rangeFrom(ctx, query)
  const pagination = resolvePagination(query)
  const page = await listJournals({
    organizationId: scope.organizationId,
    branchIds: scope.branchIds,
    legalEntityIds: scope.legalEntityIds,
    skip: pagination.skip,
    take: pagination.take,
    status: (query.status?.toUpperCase() as 'POSTED') || JOURNAL_STATUSES.POSTED,
    legalEntityId: scope.legalEntityId,
    branchId: scope.branchId,
    sourceModule: query.sourceModule,
    accountingFrom: range.from,
    accountingTo: new Date(range.toExclusive.getTime() - 1),
    sort: 'accountingDate',
    order: 'desc',
  })
  return toPaginated(
    page.items.map((row) => ({
      id: row.id,
      journalNumber: row.journalNumber ?? null,
      journalType: toPublicEnum(row.journalType),
      accountingDate: row.accountingDate.toISOString(),
      description: row.description,
      sourceModule: row.sourceModule.toLowerCase(),
      sourceType: row.sourceType ? row.sourceType.toLowerCase() : null,
      sourceId: row.sourceId ?? null,
      status: toPublicEnum(row.status),
      totalDebit: row.totalDebit,
      totalCredit: row.totalCredit,
    })),
    pagination.page,
    pagination.limit,
    page.total,
  )
}

export async function getPayablesReport(ctx: AccessContext, query: CommonQuery) {
  assertFinancialReports(ctx)
  const scope = resolveReportScope(ctx, query)
  const pagination = resolvePagination(query)
  const match = {
    ...scopeMatch(scope),
    status: VENDOR_BILL_STATUSES.POSTED,
    outstandingAmount: { $nin: ['0', '0.0', '0.00'] },
  }
  const [bills, billTotal, expenses] = await Promise.all([
    VendorBill.find(match).sort({ dueDate: 1 }).skip(pagination.skip).limit(pagination.take).lean(),
    VendorBill.countDocuments(match),
    Expense.find({
      ...scopeMatch(scope),
      deletedAt: null,
      status: EXPENSE_STATUSES.POSTED,
      outstandingAmount: { $nin: ['0', '0.0', '0.00'] },
    })
      .sort({ expenseDate: 1 })
      .limit(200)
      .lean(),
  ])
  const sourceIds = [...bills.map((row) => String(row._id)), ...expenses.map((row) => String(row._id))]
  const journals = await journalsBySource(scope.organizationId, sourceIds)
  const outstandingBills = bills.reduce((sum, row) => addMoney(sum, normalizeMoney(String(row.outstandingAmount ?? '0.00'))), '0.00')
  const outstandingExpenses = expenses.reduce(
    (sum, row) => addMoney(sum, normalizeMoney(String(row.outstandingAmount ?? '0.00'))),
    '0.00',
  )
  return {
    summary: {
      billOutstanding: outstandingBills,
      expenseOutstanding: outstandingExpenses,
      total: addMoney(outstandingBills, outstandingExpenses),
    },
    expenses: expenses.map((row) => ({
      id: String(row._id),
      kind: 'expense',
      number: row.documentNumber ? String(row.documentNumber) : null,
      vendorId: row.vendorId ? String(row.vendorId) : null,
      vendorName: row.vendorName ? String(row.vendorName) : null,
      outstanding: String(row.outstandingAmount ?? '0.00'),
      journalId: journals.get(String(row._id)) ?? null,
    })),
    ...toPaginated(
      bills.map((row) => ({
        id: String(row._id),
        kind: 'vendor_bill',
        number: row.documentNumber ? String(row.documentNumber) : null,
        vendorId: String(row.vendorId),
        vendorName: String(row.vendorName),
        billDate: (row.billDate as Date).toISOString(),
        dueDate: (row.dueDate as Date).toISOString(),
        totalAmount: String(row.totalAmount),
        paidAmount: String(row.paidAmount ?? '0.00'),
        outstanding: String(row.outstandingAmount),
        paymentStatus: toPublicEnum(String(row.paymentStatus)),
        journalId: journals.get(String(row._id)) ?? null,
      })),
      pagination.page,
      pagination.limit,
      billTotal,
    ),
  }
}

export async function getBankReconciliationReport(ctx: AccessContext, query: CommonQuery) {
  assertFinancialReports(ctx)
  const scope = resolveReportScope(ctx, query)
  const pagination = resolvePagination(query)
  const page = await listBankStatements({
    organizationId: scope.organizationId,
    branchIds: scope.branchIds,
    skip: pagination.skip,
    take: pagination.take,
  })
  return toPaginated(
    page.items.map((row) => ({
      id: row.id,
      bankAccountId: row.bankAccountId,
      statementDate: row.statementDate.toISOString().slice(0, 10),
      openingBalance: row.openingBalance,
      closingBalance: row.closingBalance,
      status: toPublicEnum(row.status),
      matchedCount: row.matchedCount,
      lineCount: row.lineCount,
    })),
    pagination.page,
    pagination.limit,
    page.total,
  )
}

export async function getSupplierReport(ctx: AccessContext, query: CommonQuery) {
  assertFinancialReports(ctx)
  const scope = resolveReportScope(ctx, query)
  const range = await rangeFrom(ctx, query)
  const pagination = resolvePagination(query)
  const match = {
    ...scopeMatch(scope),
    billDate: { $gte: range.from, $lt: range.toExclusive },
  }
  const [items, total] = await Promise.all([
    VendorBill.find(match).sort({ billDate: -1 }).skip(pagination.skip).limit(pagination.take).lean(),
    VendorBill.countDocuments(match),
  ])
  const journals = await journalsBySource(
    scope.organizationId,
    items.map((row) => String(row._id)),
  )
  const allocations = await ApPaymentAllocation.find({
    organizationId: toObjectId(scope.organizationId),
    vendorBillId: { $in: items.map((row) => row._id) },
  }).lean()
  const paymentIds = [...new Set(allocations.map((row) => String(row.apPaymentId)))]
  const payments = paymentIds.length
    ? await ApPayment.find({ _id: { $in: paymentIds.map((id) => toObjectId(id)).filter(Boolean) } }).lean()
    : []
  const paymentMap = new Map(payments.map((row) => [String(row._id), row]))
  const paymentJournals = await journalsBySource(scope.organizationId, paymentIds)
  const allocByBill = new Map<string, Array<Record<string, unknown>>>()
  for (const row of allocations) {
    const billId = String(row.vendorBillId)
    const payment = paymentMap.get(String(row.apPaymentId))
    const list = allocByBill.get(billId) ?? []
    list.push({
      paymentId: String(row.apPaymentId),
      paymentNumber: payment?.paymentNumber ? String(payment.paymentNumber) : null,
      amount: String(row.amount),
      journalId: paymentJournals.get(String(row.apPaymentId)) ?? null,
    })
    allocByBill.set(billId, list)
  }
  return toPaginated(
    items.map((row) => ({
      id: String(row._id),
      number: row.documentNumber ? String(row.documentNumber) : null,
      vendorId: String(row.vendorId),
      vendorName: String(row.vendorName),
      billDate: (row.billDate as Date).toISOString(),
      status: toPublicEnum(String(row.status)),
      totalAmount: String(row.totalAmount),
      paidAmount: String(row.paidAmount ?? '0.00'),
      outstanding: String(row.outstandingAmount),
      journalId: journals.get(String(row._id)) ?? null,
      payments: allocByBill.get(String(row._id)) ?? [],
    })),
    pagination.page,
    pagination.limit,
    total,
  )
}

export async function getPayrollReport(ctx: AccessContext, query: CommonQuery) {
  assertFinancialReports(ctx)
  const scope = resolveReportScope(ctx, query)
  const pagination = resolvePagination(query)
  const page = await listPayrollRuns({
    organizationId: scope.organizationId,
    skip: pagination.skip,
    limit: pagination.take,
  })
  return toPaginated(
    page.items.map((row) => ({
      id: row.id,
      runNumber: row.runNumber,
      status: toPublicEnum(row.status),
      employeeCount: row.employeeCount,
      grossTotal: row.grossTotal,
      deductionTotal: row.deductionTotal,
      netTotal: row.netTotal,
      employerCostTotal: row.employerCostTotal,
      journalId: row.accountingJournalId ?? null,
    })),
    pagination.page,
    pagination.limit,
    page.total,
  )
}

export async function getAssetRegisterReport(ctx: AccessContext, query: CommonQuery) {
  assertFinancialReports(ctx)
  const scope = resolveReportScope(ctx, query)
  const pagination = resolvePagination(query)
  const page = await listFixedAssets({
    organizationId: scope.organizationId,
    legalEntityId: scope.legalEntityId,
    skip: pagination.skip,
    take: pagination.take,
  })
  return toPaginated(
    page.items.map((row) => ({
      id: row.id,
      assetNumber: row.assetNumber,
      name: row.name,
      category: row.category.toLowerCase(),
      vehicleId: row.vehicleId ?? null,
      cost: row.cost,
      accumulatedDepreciation: row.accumulatedDepreciation,
      netBookValue: subtractMoney(
        addMoney(row.cost, '0.00'),
        addMoney(row.accumulatedDepreciation, row.accumulatedImpairment),
        true,
      ),
      status: toPublicEnum(row.status),
    })),
    pagination.page,
    pagination.limit,
    page.total,
  )
}

export async function getDepreciationScheduleReport(ctx: AccessContext, query: CommonQuery) {
  return getAssetRegisterReport(ctx, query)
}

async function vehicleDirectory(scope: ReportScope) {
  const vehicles = await Vehicle.find({ ...scopeMatch(scope), deletedAt: null })
    .select('_id plateNumber category mileageKm')
    .lean()
  return vehicles
}

async function recognizedByVehicle(scope: ReportScope, from: Date, toExclusive: Date) {
  const orgId = toObjectId(scope.organizationId)
  if (!orgId) return new Map<string, string>()
  const schedules = await RevenueSchedule.find({
    organizationId: orgId,
    vehicleId: { $ne: null },
    ...(scope.branchIds ? { branchId: { $in: scope.branchIds.map((id) => toObjectId(id)).filter(Boolean) } } : {}),
  })
    .select('_id vehicleId')
    .lean()
  const vehicleBySchedule = new Map(schedules.map((row) => [String(row._id), String(row.vehicleId)]))
  const recognitions = await RevenueRecognition.find({
    organizationId: orgId,
    status: 'POSTED',
    scheduleId: { $in: schedules.map((row) => row._id) },
    periodStart: { $lt: toExclusive },
    periodEnd: { $gte: from },
  })
    .select('scheduleId amount')
    .lean()
  const totals = new Map<string, string>()
  for (const row of recognitions) {
    const vehicleId = vehicleBySchedule.get(String(row.scheduleId))
    if (!vehicleId) continue
    totals.set(vehicleId, addMoney(totals.get(vehicleId) ?? '0.00', normalizeMoney(String(row.amount))))
  }
  return totals
}

async function postedExpenseByVehicle(scope: ReportScope, from: Date, toExclusive: Date, category?: string) {
  const match: Record<string, unknown> = {
    ...scopeMatch(scope),
    deletedAt: null,
    status: EXPENSE_STATUSES.POSTED,
    vehicleId: { $ne: null },
    expenseDate: { $gte: from, $lt: toExclusive },
  }
  if (category) match.categoryCode = category
  const rows = await Expense.aggregate([
    { $match: match },
    { $group: { _id: '$vehicleId', amount: { $sum: { $toDecimal: '$totalAmount' } } } },
  ])
  return new Map(rows.map((row) => [String(row._id), normalizeMoney(String(row.amount))]))
}

export async function getVehicleProfitabilityReport(ctx: AccessContext, query: CommonQuery) {
  assertFinancialReports(ctx)
  const scope = resolveReportScope(ctx, query)
  const range = await rangeFrom(ctx, query)
  const [vehicles, recognized, invoiced, expenses] = await Promise.all([
    vehicleDirectory(scope),
    recognizedByVehicle(scope, range.from, range.toExclusive),
    invoicedByVehicle(scope, range.from, range.toExclusive),
    postedExpenseByVehicle(scope, range.from, range.toExclusive),
  ])
  const [assets, runs] = await Promise.all([
    listAllFixedAssets(scope.organizationId, scope.legalEntityId),
    listAllDepreciationRuns(scope.organizationId),
  ])
  const vehicleByAsset = new Map(assets.filter((row) => row.vehicleId).map((row) => [row.id, row.vehicleId as string]))
  const depByVehicle = new Map<string, string>()
  for (const run of runs) {
    if (run.status !== 'POSTED') continue
    if (run.periodStart >= range.toExclusive || run.periodEnd < range.from) continue
    const vehicleId = vehicleByAsset.get(run.assetId)
    if (!vehicleId) continue
    depByVehicle.set(vehicleId, addMoney(depByVehicle.get(vehicleId) ?? '0.00', normalizeMoney(run.amount)))
  }
  const items = vehicles.map((vehicle) => {
    const id = String(vehicle._id)
    const revenueRecognized = recognized.get(id) ?? '0.00'
    const salesInvoiced = invoiced.get(id) ?? '0.00'
    const runningCost = expenses.get(id) ?? '0.00'
    const depreciation = depByVehicle.get(id) ?? '0.00'
    const costs = addMoney(runningCost, depreciation)
    return {
      id,
      vehiclePlate: String(vehicle.plateNumber),
      salesInvoiced,
      revenueRecognized,
      runningCost,
      depreciation,
      costs,
      contribution: subtractMoney(revenueRecognized, costs, true),
    }
  })
  return { generatedAt: new Date().toISOString(), source: 'recognized_revenue_and_posted_costs', items }
}

async function invoicedByVehicle(scope: ReportScope, from: Date, toExclusive: Date) {
  const contracts = await Contract.find({ ...scopeMatch(scope), deletedAt: null, currentVehicleId: { $ne: null } })
    .select('_id currentVehicleId')
    .lean()
  const vehicleByContract = new Map(contracts.map((row) => [String(row._id), String(row.currentVehicleId)]))
  const invoices = await Invoice.find({
    ...scopeMatch(scope),
    status: DOC_STATUSES.POSTED,
    documentDate: { $gte: from, $lt: toExclusive },
    contractId: { $in: contracts.map((row) => row._id) },
  })
    .select('contractId totalAmount accountingJournalId documentNumber vehiclePlate')
    .lean()
  const totals = new Map<string, string>()
  for (const invoice of invoices) {
    const vehicleId = vehicleByContract.get(String(invoice.contractId))
    if (!vehicleId) continue
    totals.set(vehicleId, addMoney(totals.get(vehicleId) ?? '0.00', normalizeMoney(String(invoice.totalAmount ?? '0.00'))))
  }
  return totals
}

export async function getVehicleRunningCostReport(ctx: AccessContext, query: CommonQuery) {
  assertFinancialReports(ctx)
  const scope = resolveReportScope(ctx, query)
  const range = await rangeFrom(ctx, query)
  const pagination = resolvePagination(query)
  const [items, total] = await Promise.all([
    Expense.find({
      ...scopeMatch(scope),
      deletedAt: null,
      status: EXPENSE_STATUSES.POSTED,
      vehicleId: { $ne: null },
      expenseDate: { $gte: range.from, $lt: range.toExclusive },
    })
      .sort({ expenseDate: -1 })
      .skip(pagination.skip)
      .limit(pagination.take)
      .lean(),
    Expense.countDocuments({
      ...scopeMatch(scope),
      deletedAt: null,
      status: EXPENSE_STATUSES.POSTED,
      vehicleId: { $ne: null },
      expenseDate: { $gte: range.from, $lt: range.toExclusive },
    }),
  ])
  const journals = await journalsBySource(
    scope.organizationId,
    items.map((row) => String(row._id)),
  )
  return toPaginated(
    items.map((row) => ({
      id: String(row._id),
      expenseNumber: row.documentNumber ? String(row.documentNumber) : null,
      vehicleId: row.vehicleId ? String(row.vehicleId) : null,
      vehiclePlate: row.vehiclePlate ? String(row.vehiclePlate) : null,
      category: row.categoryCode ? String(row.categoryCode) : null,
      amount: String(row.totalAmount ?? row.amount ?? '0.00'),
      paidAmount: String(row.paidAmount ?? '0.00'),
      outstanding: String(row.outstandingAmount ?? '0.00'),
      journalId: journals.get(String(row._id)) ?? null,
      expenseDate: (row.expenseDate as Date).toISOString(),
    })),
    pagination.page,
    pagination.limit,
    total,
  )
}

export async function getVehicleMaintenanceCostReport(ctx: AccessContext, query: CommonQuery) {
  assertFinancialReports(ctx)
  const scope = resolveReportScope(ctx, query)
  const range = await rangeFrom(ctx, query)
  const pagination = resolvePagination(query)
  const match = {
    ...scopeMatch(scope),
    deletedAt: null,
    status: EXPENSE_STATUSES.POSTED,
    categoryCode: { $in: ['MAINTENANCE', 'REPAIRS'] },
    expenseDate: { $gte: range.from, $lt: range.toExclusive },
  }
  const [expenses, total, workOrders] = await Promise.all([
    Expense.find(match).sort({ expenseDate: -1 }).skip(pagination.skip).limit(pagination.take).lean(),
    Expense.countDocuments(match),
    WorkOrder.find({
      ...scopeMatch(scope),
      completedAt: { $gte: range.from, $lt: range.toExclusive },
    })
      .limit(100)
      .lean(),
  ])
  const journals = await journalsBySource(
    scope.organizationId,
    expenses.map((row) => String(row._id)),
  )
  return {
    workOrders: workOrders.map((row) => ({
      id: String(row._id),
      number: row.documentNumber ? String(row.documentNumber) : null,
      vehicleId: row.vehicleId ? String(row.vehicleId) : null,
      cost: row.actualCost ? String(row.actualCost) : row.estimatedCost ? String(row.estimatedCost) : null,
    })),
    ...toPaginated(
      expenses.map((row) => ({
        id: String(row._id),
        expenseNumber: row.documentNumber ? String(row.documentNumber) : null,
        vehicleId: row.vehicleId ? String(row.vehicleId) : null,
        vehiclePlate: row.vehiclePlate ? String(row.vehiclePlate) : null,
        vendorName: row.vendorName ? String(row.vendorName) : null,
        amount: String(row.totalAmount ?? '0.00'),
        journalId: journals.get(String(row._id)) ?? null,
        expenseDate: (row.expenseDate as Date).toISOString(),
      })),
      pagination.page,
      pagination.limit,
      total,
    ),
  }
}

export async function getVehicleDepreciationReport(ctx: AccessContext, query: CommonQuery) {
  assertFinancialReports(ctx)
  const scope = resolveReportScope(ctx, query)
  const page = await listFixedAssets({
    organizationId: scope.organizationId,
    legalEntityId: scope.legalEntityId,
    skip: 0,
    take: 500,
  })
  const items = page.items
    .filter((row) => row.vehicleId || row.category === 'VEHICLE')
    .map((row) => ({
      id: row.id,
      assetNumber: row.assetNumber,
      name: row.name,
      vehicleId: row.vehicleId ?? null,
      cost: row.cost,
      accumulatedDepreciation: row.accumulatedDepreciation,
      method: row.method.toLowerCase(),
      status: toPublicEnum(row.status),
    }))
  return { items, total: items.length }
}

export async function getVehicleFinancingReport(ctx: AccessContext, query: CommonQuery) {
  assertFinancialReports(ctx)
  const scope = resolveReportScope(ctx, query)
  const agreements = await listAllFinanceAgreements(scope.organizationId, scope.legalEntityId)
  return {
    items: agreements.map((row) => ({
      id: row.id,
      agreementNumber: row.agreementNumber,
      vehicleId: row.vehicleId ?? null,
      principal: row.principal,
      remainingPrincipal: row.remainingPrincipal,
      interestRatePercent: row.interestRatePercent,
      status: toPublicEnum(row.status),
    })),
    total: agreements.length,
  }
}

export async function getRentalIncomeReport(ctx: AccessContext, query: CommonQuery) {
  assertFinancialReports(ctx)
  const scope = resolveReportScope(ctx, query)
  const range = await rangeFrom(ctx, query)
  const pagination = resolvePagination(query)
  const match = {
    ...scopeMatch(scope),
    status: DOC_STATUSES.POSTED,
    documentDate: { $gte: range.from, $lt: range.toExclusive },
  }
  const [items, total] = await Promise.all([
    Invoice.find(match).sort({ documentDate: -1 }).skip(pagination.skip).limit(pagination.take).lean(),
    Invoice.countDocuments(match),
  ])
  return toPaginated(
    items.map((row) => ({
      id: String(row._id),
      documentNumber: row.documentNumber ? String(row.documentNumber) : null,
      customerId: String(row.customerId),
      customerName: String(row.customerDisplayName),
      contractId: row.contractId ? String(row.contractId) : null,
      vehiclePlate: row.vehiclePlate ? String(row.vehiclePlate) : null,
      salesInvoiced: String(row.totalAmount),
      paidAmount: String(row.paidAmount ?? '0.00'),
      outstanding: String(row.outstandingAmount),
      journalId: row.accountingJournalId ? String(row.accountingJournalId) : null,
      documentDate: (row.documentDate as Date).toISOString(),
    })),
    pagination.page,
    pagination.limit,
    total,
  )
}

export async function getInvestorVehicleProfitabilityReport(ctx: AccessContext, query: CommonQuery) {
  assertFinancialReports(ctx)
  const scope = resolveReportScope(ctx, query)
  const range = await rangeFrom(ctx, query)
  const [interests, profitability] = await Promise.all([
    listInvestorInterests({
      organizationId: scope.organizationId,
      legalEntityId: scope.legalEntityId,
      skip: 0,
      take: 200,
    }),
    getVehicleProfitabilityReport(ctx, query),
  ])
  const byVehicle = new Map(profitability.items.map((row) => [row.id, row]))
  return {
    items: interests.items.map((row) => {
      const vehicle = row.vehicleId ? byVehicle.get(row.vehicleId) : undefined
      const share = Number(row.sharePercent || '0') / 100
      const contribution = vehicle?.contribution ?? '0.00'
      const cents = Math.round(Number(contribution) * share * 100) / 100
      return {
        id: row.id,
        investorName: row.investorName,
        vehicleId: row.vehicleId ?? null,
        sharePercent: row.sharePercent,
        vehicleContribution: contribution,
        investorShare: cents.toFixed(2),
        revenueRecognized: vehicle?.revenueRecognized ?? '0.00',
      }
    }),
    total: interests.total,
    range: { from: range.from.toISOString(), toExclusive: range.toExclusive.toISOString() },
  }
}

export async function getCostPerKmReport(ctx: AccessContext, query: CommonQuery) {
  assertFinancialReports(ctx)
  const scope = resolveReportScope(ctx, query)
  const range = await rangeFrom(ctx, query)
  const [vehicles, expenses] = await Promise.all([
    vehicleDirectory(scope),
    postedExpenseByVehicle(scope, range.from, range.toExclusive),
  ])
  const orgId = toObjectId(scope.organizationId)
  const items = []
  for (const vehicle of vehicles) {
    const vehicleId = String(vehicle._id)
    const readings = orgId
      ? await VehicleMileageHistory.find({
          organizationId: orgId,
          vehicleId: vehicle._id,
          occurredAt: { $gte: range.from, $lt: range.toExclusive },
        })
          .sort({ occurredAt: 1 })
          .select('mileageKm')
          .lean()
      : []
    const first = readings[0]?.mileageKm
    const last = readings[readings.length - 1]?.mileageKm
    const km = first != null && last != null && readings.length >= 2 && last > first ? last - first : null
    const cost = expenses.get(vehicleId) ?? '0.00'
    items.push({
      id: vehicleId,
      vehiclePlate: String(vehicle.plateNumber),
      runningCost: cost,
      kilometres: km,
      reliable: km != null && km > 0,
      costPerKm: km && km > 0 ? (Number(cost) / km).toFixed(2) : null,
    })
  }
  return {
    items,
    note: 'Cost per kilometre is shown only when mileage history has at least two increasing readings in the period.',
  }
}

export async function getFinancialPositionSummary(ctx: AccessContext, query: CommonQuery) {
  assertFinancialReports(ctx)
  const scope = resolveReportScope(ctx, query)
  const range = await rangeFrom(ctx, query)
  const [invoiced, recognized, collected, receivables, expenses] = await Promise.all([
    repo.sumPostedInvoiceRevenue(scope, range.from, range.toExclusive),
    sumRecognizedRevenue(scope, range.from, range.toExclusive),
    repo.sumCompletedPayments(scope, range.from, range.toExclusive),
    repo.sumOutstandingReceivables(scope),
    sumPostedExpenses(scope, range.from, range.toExclusive),
  ])
  return {
    salesInvoiced: invoiced.amount,
    revenueRecognized: recognized.amount,
    cashCollected: collected.amount,
    accountsReceivable: receivables.amount,
    expensesIncurred: expenses.incurred,
    expensesPaid: expenses.paid,
    currency: invoiced.currency,
  }
}

export { journalsBySource }
