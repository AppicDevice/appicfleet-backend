import { Types } from 'mongoose'
import { Booking } from '../../models/booking.model.js'
import { Contract, ContractCharge } from '../../models/contract.model.js'
import { Customer } from '../../models/customer.model.js'
import { Fine, Refund, Toll } from '../../models/charges.model.js'
import { CreditNote, Invoice, Payment } from '../../models/finance.model.js'
import { Expense, WorkOrder } from '../../models/procurement.model.js'
import { EInvoiceDocument } from '../../models/tax.model.js'
import { Vehicle } from '../../models/vehicle.model.js'
import { VehicleAssignment } from '../../models/vehicle-assignment.model.js'
import { DOC_STATUSES, PAYMENT_STATUSES } from '../../constants/finance.js'
import { CHARGE_KINDS, CONTRACT_STATUSES } from '../../constants/contracts.js'
import { UTILIZATION_ELIGIBLE_STATUSES } from '../../constants/reporting.js'
import { ASSIGNMENT_STATUSES, VEHICLE_STATUSES } from '../../constants/vehicles.js'
import { toObjectId, toObjectIds } from '../object-id.js'
import { addMoney, normalizeMoney, subtractMoney } from '../../utils/money.js'
import { formatFleetDate } from '../../services/vehicles/fleet-timezone.js'

function trendDateToString(format: string, dateField: string, timezone = 'UTC') {
  return { $dateToString: { format, date: dateField, timezone: timezone.trim() || 'UTC' } }
}

/** Same VAT portion used across contracts/invoices: amount × 5/105. */
const VAT_PORTION = 5 / 105

export type ScopeFilter = {
  organizationId: string
  branchIds?: readonly string[]
  legalEntityIds?: readonly string[]
  branchId?: string
  legalEntityId?: string
}

function oid(value: string): Types.ObjectId {
  const id = toObjectId(value)
  if (!id) throw new Error(`Invalid ObjectId: ${value}`)
  return id
}

export function buildScopeMatch(scope: ScopeFilter): Record<string, unknown> {
  const match: Record<string, unknown> = { organizationId: oid(scope.organizationId) }
  if (scope.branchId) match.branchId = oid(scope.branchId)
  else if (scope.branchIds) match.branchId = { $in: toObjectIds(scope.branchIds) }
  if (scope.legalEntityId) match.legalEntityId = oid(scope.legalEntityId)
  else if (scope.legalEntityIds) match.legalEntityId = { $in: toObjectIds(scope.legalEntityIds) }
  return match
}

/** Operational contract views exclude Trash. Finance collections stay unfiltered. */
export function buildLiveContractMatch(scope: ScopeFilter): Record<string, unknown> {
  return { ...buildScopeMatch(scope), deletedAt: null }
}

function decimalSum(field: string) {
  return { $sum: { $toDecimal: `$${field}` } }
}

function moneyFromAgg(value: unknown): string {
  if (value == null) return '0.00'
  return normalizeMoney(String(value))
}

/** Posted invoice totals in [from, toExclusive) by documentDate — operational revenue. */
export async function sumPostedInvoiceRevenue(
  scope: ScopeFilter,
  from: Date,
  toExclusive: Date,
): Promise<{ amount: string; count: number; currency: string | null }> {
  const rows = await Invoice.aggregate([
    {
      $match: {
        ...buildScopeMatch(scope),
        status: DOC_STATUSES.POSTED,
        documentDate: { $gte: from, $lt: toExclusive },
      },
    },
    {
      $group: {
        _id: '$currency',
        amount: decimalSum('totalAmount'),
        count: { $sum: 1 },
      },
    },
    { $sort: { count: -1 } },
  ])
  if (rows.length === 0) return { amount: '0.00', count: 0, currency: null }
  const primary = rows[0]!
  let total = moneyFromAgg(primary.amount)
  let count = primary.count as number
  for (const row of rows.slice(1)) {
    // Multi-currency: sum only matching primary currency; others reported separately is out of scope.
    if (String(row._id) === String(primary._id)) {
      total = moneyFromAgg(row.amount)
      count += row.count as number
    }
  }
  return { amount: total, count, currency: primary._id ? String(primary._id) : null }
}

/** Posted credit notes in [from, toExclusive) by documentDate. Draft/rejected notes are excluded. */
export async function sumPostedCreditNotes(
  scope: ScopeFilter,
  from: Date,
  toExclusive: Date,
): Promise<{ amount: string; count: number; currency: string | null }> {
  const rows = await CreditNote.aggregate([
    {
      $match: {
        ...buildScopeMatch(scope),
        status: DOC_STATUSES.POSTED,
        documentDate: { $gte: from, $lt: toExclusive },
      },
    },
    {
      $group: {
        _id: '$currency',
        amount: decimalSum('totalAmount'),
        count: { $sum: 1 },
      },
    },
    { $sort: { count: -1 } },
  ])
  if (rows.length === 0) return { amount: '0.00', count: 0, currency: null }
  const primary = rows[0]!
  return {
    amount: moneyFromAgg(primary.amount),
    count: primary.count as number,
    currency: primary._id ? String(primary._id) : null,
  }
}

export async function revenueTrend(
  scope: ScopeFilter,
  from: Date,
  toExclusive: Date,
  groupBy: 'DAY' | 'WEEK' | 'MONTH',
  timezone = 'UTC',
): Promise<Array<{ period: string; amount: string; count: number }>> {
  const dateFormat =
    groupBy === 'MONTH' ? '%Y-%m' : groupBy === 'WEEK' ? '%G-W%V' : '%Y-%m-%d'
  const rows = await Invoice.aggregate([
    {
      $match: {
        ...buildScopeMatch(scope),
        status: DOC_STATUSES.POSTED,
        documentDate: { $gte: from, $lt: toExclusive },
      },
    },
    {
      $group: {
        _id: {
          currency: '$currency',
          period: trendDateToString(dateFormat, '$documentDate', timezone),
        },
        amount: decimalSum('totalAmount'),
        count: { $sum: 1 },
      },
    },
    { $sort: { '_id.period': 1 } },
  ])
  const currencyCounts = new Map<string, number>()
  for (const row of rows) {
    const currency = String(row._id.currency)
    currencyCounts.set(currency, (currencyCounts.get(currency) ?? 0) + Number(row.count ?? 0))
  }
  const currency = [...currencyCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]
  return rows
    .filter((row) => String(row._id.currency) === currency)
    .map((row) => ({
      period: String(row._id.period),
      amount: moneyFromAgg(row.amount),
      count: row.count as number,
    }))
}

export async function countBookingsByStatus(
  scope: ScopeFilter,
  from: Date,
  toExclusive: Date,
): Promise<Record<string, number>> {
  const rows = await Booking.aggregate([
    {
      $match: {
        ...buildScopeMatch(scope),
        createdAt: { $gte: from, $lt: toExclusive },
      },
    },
    { $group: { _id: '$status', count: { $sum: 1 } } },
  ])
  return Object.fromEntries(rows.map((row) => [String(row._id), row.count as number]))
}

export async function bookingTrend(
  scope: ScopeFilter,
  from: Date,
  toExclusive: Date,
  groupBy: 'DAY' | 'WEEK' | 'MONTH',
  timezone = 'UTC',
): Promise<Array<{ period: string; count: number }>> {
  const dateFormat =
    groupBy === 'MONTH' ? '%Y-%m' : groupBy === 'WEEK' ? '%G-W%V' : '%Y-%m-%d'
  const rows = await Booking.aggregate([
    {
      $match: {
        ...buildScopeMatch(scope),
        createdAt: { $gte: from, $lt: toExclusive },
      },
    },
    {
      $group: {
        _id: trendDateToString(dateFormat, '$createdAt', timezone),
        count: { $sum: 1 },
      },
    },
    { $sort: { _id: 1 } },
  ])
  return rows.map((row) => ({ period: String(row._id), count: row.count as number }))
}

export async function contractTrend(
  scope: ScopeFilter,
  from: Date,
  toExclusive: Date,
  groupBy: 'DAY' | 'WEEK' | 'MONTH',
  timezone = 'UTC',
): Promise<Array<{ period: string; count: number }>> {
  const dateFormat =
    groupBy === 'MONTH' ? '%Y-%m' : groupBy === 'WEEK' ? '%G-W%V' : '%Y-%m-%d'
  const rows = await Contract.aggregate([
    {
      $match: {
        ...buildLiveContractMatch(scope),
        createdAt: { $gte: from, $lt: toExclusive },
      },
    },
    {
      $group: {
        _id: trendDateToString(dateFormat, '$createdAt', timezone),
        count: { $sum: 1 },
      },
    },
    { $sort: { _id: 1 } },
  ])
  return rows.map((row) => ({ period: String(row._id), count: row.count as number }))
}

export async function customerTrend(
  scope: ScopeFilter,
  from: Date,
  toExclusive: Date,
  groupBy: 'DAY' | 'WEEK' | 'MONTH',
  timezone = 'UTC',
): Promise<Array<{ period: string; count: number }>> {
  const dateFormat =
    groupBy === 'MONTH' ? '%Y-%m' : groupBy === 'WEEK' ? '%G-W%V' : '%Y-%m-%d'
  const rows = await Customer.aggregate([
    {
      $match: {
        ...buildScopeMatch(scope),
        createdAt: { $gte: from, $lt: toExclusive },
      },
    },
    {
      $group: {
        _id: trendDateToString(dateFormat, '$createdAt', timezone),
        count: { $sum: 1 },
      },
    },
    { $sort: { _id: 1 } },
  ])
  return rows.map((row) => ({ period: String(row._id), count: row.count as number }))
}

export async function countContractsByStatus(scope: ScopeFilter): Promise<Record<string, number>> {
  const rows = await Contract.aggregate([
    { $match: buildLiveContractMatch(scope) },
    { $group: { _id: '$status', count: { $sum: 1 } } },
  ])
  return Object.fromEntries(rows.map((row) => [String(row._id), row.count as number]))
}

export async function countContractsByType(scope: ScopeFilter): Promise<Record<string, number>> {
  const rows = await Contract.aggregate([
    { $match: buildLiveContractMatch(scope) },
    { $group: { _id: '$type', count: { $sum: 1 } } },
  ])
  return Object.fromEntries(rows.map((row) => [String(row._id), row.count as number]))
}

export async function countCustomers(scope: ScopeFilter): Promise<number> {
  return Customer.countDocuments(buildScopeMatch(scope))
}

export async function countActiveContracts(scope: ScopeFilter): Promise<number> {
  return Contract.countDocuments({
    ...buildLiveContractMatch(scope),
    status: CONTRACT_STATUSES.ACTIVE,
  })
}

export async function countOverdueContracts(scope: ScopeFilter, now = new Date()): Promise<number> {
  return Contract.countDocuments({
    ...buildLiveContractMatch(scope),
    status: CONTRACT_STATUSES.ACTIVE,
    endsAt: { $lt: now },
  })
}

export async function listUpcomingReturns(
  scope: ScopeFilter,
  from: Date,
  toExclusive: Date,
  limit = 20,
) {
  const docs = await Contract.find({
    ...buildLiveContractMatch(scope),
    status: CONTRACT_STATUSES.ACTIVE,
    endsAt: { $gte: from, $lt: toExclusive },
  })
    .sort({ endsAt: 1 })
    .limit(limit)
    .lean()
  return docs.map((doc) => ({
    id: doc._id.toString(),
    contractNumber: String(doc.contractNumber),
    customerId: doc.customerId.toString(),
    customerName: doc.customerSnapshot?.displayName ? String(doc.customerSnapshot.displayName) : null,
    vehicleId: doc.currentVehicleId ? doc.currentVehicleId.toString() : null,
    vehiclePlate: doc.currentPlate ? String(doc.currentPlate) : null,
    endsAt: doc.endsAt as Date,
    branchId: doc.branchId.toString(),
    status: String(doc.status),
  }))
}

export async function listOverdueContracts(scope: ScopeFilter, now = new Date(), limit = 50) {
  const docs = await Contract.find({
    ...buildLiveContractMatch(scope),
    status: CONTRACT_STATUSES.ACTIVE,
    endsAt: { $lt: now },
  })
    .sort({ endsAt: 1 })
    .limit(limit)
    .lean()
  return docs.map((doc) => {
    const endsAt = doc.endsAt as Date
    const daysOverdue = Math.max(0, Math.floor((now.getTime() - endsAt.getTime()) / (24 * 60 * 60 * 1000)))
    return {
      id: doc._id.toString(),
      contractNumber: String(doc.contractNumber),
      customerId: doc.customerId.toString(),
      customerName: doc.customerSnapshot?.displayName ? String(doc.customerSnapshot.displayName) : null,
      vehicleId: doc.currentVehicleId ? doc.currentVehicleId.toString() : null,
      vehiclePlate: doc.currentPlate ? String(doc.currentPlate) : null,
      endsAt,
      daysOverdue,
      branchId: doc.branchId.toString(),
      status: String(doc.status),
    }
  })
}

export async function fleetStatusCounts(scope: ScopeFilter): Promise<Record<string, number>> {
  const rows = await Vehicle.aggregate([
    { $match: buildScopeMatch(scope) },
    { $group: { _id: '$status', count: { $sum: 1 } } },
  ])
  return Object.fromEntries(rows.map((row) => [String(row._id), row.count as number]))
}

export async function fleetUtilizationSnapshot(scope: ScopeFilter): Promise<{
  rented: number
  eligible: number
  available: number
  utilizationPercent: number | null
}> {
  const match = buildScopeMatch(scope)
  const [rented, eligible, available] = await Promise.all([
    Vehicle.countDocuments({ ...match, status: VEHICLE_STATUSES.RENTED }),
    Vehicle.countDocuments({ ...match, status: { $in: [...UTILIZATION_ELIGIBLE_STATUSES] } }),
    Vehicle.countDocuments({ ...match, status: VEHICLE_STATUSES.AVAILABLE }),
  ])
  const utilizationPercent =
    eligible === 0 ? null : Math.round((rented / eligible) * 10000) / 100
  return { rented, eligible, available, utilizationPercent }
}

/** Receivables from posted invoices with outstanding > 0 (finance source of truth for AR). */
export async function sumOutstandingReceivables(scope: ScopeFilter): Promise<{
  amount: string
  count: number
  currency: string | null
}> {
  const rows = await Invoice.aggregate([
    {
      $match: {
        ...buildScopeMatch(scope),
        status: DOC_STATUSES.POSTED,
        outstandingAmount: { $nin: ['0', '0.0', '0.00'] },
      },
    },
    {
      $group: {
        _id: '$currency',
        amount: decimalSum('outstandingAmount'),
        count: { $sum: 1 },
      },
    },
    { $sort: { count: -1 } },
  ])
  if (rows.length === 0) return { amount: '0.00', count: 0, currency: null }
  const primary = rows[0]!
  return {
    amount: moneyFromAgg(primary.amount),
    count: primary.count as number,
    currency: primary._id ? String(primary._id) : null,
  }
}

export async function sumCompletedPayments(
  scope: ScopeFilter,
  from: Date,
  toExclusive: Date,
): Promise<{ amount: string; count: number }> {
  const rows = await Payment.aggregate([
    {
      $match: {
        ...buildScopeMatch(scope),
        status: PAYMENT_STATUSES.COMPLETED,
        paymentDate: { $gte: from, $lt: toExclusive },
      },
    },
    {
      $group: {
        _id: null,
        amount: decimalSum('amount'),
        count: { $sum: 1 },
      },
    },
  ])
  const row = rows[0]
  return { amount: moneyFromAgg(row?.amount), count: (row?.count as number) ?? 0 }
}

export async function sumPendingPayments(
  scope: ScopeFilter,
  from: Date,
  toExclusive: Date,
): Promise<{ amount: string; count: number; currency: string | null }> {
  const rows = await Payment.aggregate([
    {
      $match: {
        ...buildScopeMatch(scope),
        status: PAYMENT_STATUSES.PENDING,
        paymentDate: { $gte: from, $lt: toExclusive },
      },
    },
    {
      $group: {
        _id: '$currency',
        amount: decimalSum('amount'),
        count: { $sum: 1 },
      },
    },
    { $sort: { count: -1 } },
  ])
  const primary = rows[0]
  return {
    amount: moneyFromAgg(primary?.amount),
    count: (primary?.count as number) ?? 0,
    currency: primary?._id ? String(primary._id) : null,
  }
}

export async function paymentTrend(
  scope: ScopeFilter,
  from: Date,
  toExclusive: Date,
  groupBy: 'DAY' | 'WEEK' | 'MONTH',
): Promise<{
  currency: string | null
  series: Array<{ period: string; paid: string; pending: string }>
}> {
  const dateFormat =
    groupBy === 'MONTH' ? '%Y-%m' : groupBy === 'WEEK' ? '%G-W%V' : '%Y-%m-%d'
  const rows = await Payment.aggregate([
    {
      $match: {
        ...buildScopeMatch(scope),
        status: { $in: [PAYMENT_STATUSES.COMPLETED, PAYMENT_STATUSES.PENDING] },
        paymentDate: { $gte: from, $lt: toExclusive },
      },
    },
    {
      $group: {
        _id: {
          currency: '$currency',
          period: trendDateToString(dateFormat, '$paymentDate', 'UTC'),
          status: '$status',
        },
        amount: decimalSum('amount'),
        count: { $sum: 1 },
      },
    },
    { $sort: { '_id.period': 1 } },
  ])

  const currencyCounts = new Map<string, number>()
  for (const row of rows) {
    const currency = String(row._id.currency)
    currencyCounts.set(currency, (currencyCounts.get(currency) ?? 0) + Number(row.count ?? 0))
  }
  const currency = [...currencyCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null
  const periods = new Map<string, { paid: string; pending: string }>()
  for (const row of rows) {
    if (String(row._id.currency) !== currency) continue
    const period = String(row._id.period)
    const values = periods.get(period) ?? { paid: '0.00', pending: '0.00' }
    if (row._id.status === PAYMENT_STATUSES.COMPLETED) values.paid = moneyFromAgg(row.amount)
    if (row._id.status === PAYMENT_STATUSES.PENDING) values.pending = moneyFromAgg(row.amount)
    periods.set(period, values)
  }
  return {
    currency,
    series: [...periods.entries()].map(([period, values]) => ({ period, ...values })),
  }
}

export async function recentBookings(scope: ScopeFilter, limit = 8) {
  const docs = await Booking.find(buildScopeMatch(scope)).sort({ createdAt: -1 }).limit(limit).lean()
  return docs.map((doc) => ({
    id: doc._id.toString(),
    bookingNumber: String(doc.bookingNumber),
    customerName: String(doc.customerDisplayName),
    vehiclePlate: doc.vehiclePlate ? String(doc.vehiclePlate) : null,
    status: String(doc.status),
    startsAt: doc.startsAt as Date,
    endsAt: doc.endsAt as Date,
    estimatedAmount: doc.pricing?.totalAmount ? String(doc.pricing.totalAmount) : null,
    currency: doc.pricing?.currency ? String(doc.pricing.currency) : null,
    createdAt: doc.createdAt as Date,
  }))
}

export async function recentPayments(scope: ScopeFilter, limit = 8) {
  const docs = await Payment.find(buildScopeMatch(scope)).sort({ paymentDate: -1 }).limit(limit).lean()
  return docs.map((doc) => ({
    id: doc._id.toString(),
    paymentNumber: doc.paymentNumber ? String(doc.paymentNumber) : null,
    customerName: String(doc.customerDisplayName),
    amount: String(doc.amount),
    currency: String(doc.currency),
    method: String(doc.method),
    status: String(doc.status),
    paymentDate: doc.paymentDate as Date,
  }))
}

export async function recentContracts(scope: ScopeFilter, limit = 8) {
  const docs = await Contract.find(buildLiveContractMatch(scope)).sort({ createdAt: -1 }).limit(limit).lean()
  return docs.map((doc) => ({
    id: doc._id.toString(),
    contractNumber: String(doc.contractNumber),
    customerId: doc.customerId.toString(),
    customerName: doc.customerSnapshot?.displayName ? String(doc.customerSnapshot.displayName) : null,
    vehicleId: doc.currentVehicleId ? doc.currentVehicleId.toString() : null,
    vehiclePlate: doc.currentPlate ? String(doc.currentPlate) : null,
    type: String(doc.type),
    status: String(doc.status),
    startsAt: doc.startsAt as Date,
    endsAt: doc.endsAt as Date,
    createdAt: doc.createdAt as Date,
  }))
}

export async function recentVehicles(scope: ScopeFilter, limit = 8) {
  const docs = await Vehicle.find(buildScopeMatch(scope)).sort({ createdAt: -1 }).limit(limit).lean()
  return docs.map((doc) => ({
    id: doc._id.toString(),
    plateNumber: String(doc.plateNumber),
    make: String(doc.make),
    model: String(doc.model),
    year: Number(doc.year),
    status: String(doc.status),
    createdAt: doc.createdAt as Date,
  }))
}

export async function recentCustomers(scope: ScopeFilter, limit = 8) {
  const docs = await Customer.find(buildScopeMatch(scope)).sort({ createdAt: -1 }).limit(limit).lean()
  return docs.map((doc) => ({
    id: doc._id.toString(),
    customerNumber: String(doc.customerNumber),
    displayName: String(doc.displayName),
    type: String(doc.type),
    status: String(doc.status),
    createdAt: doc.createdAt as Date,
  }))
}

export async function listBookingsReport(
  scope: ScopeFilter,
  filters: {
    from?: Date
    toExclusive?: Date
    status?: string
    customerId?: string
    vehicleId?: string
    skip: number
    take: number
    sort: string
    order: 'asc' | 'desc'
  },
) {
  const match: Record<string, unknown> = { ...buildScopeMatch(scope) }
  if (filters.from || filters.toExclusive) {
    match.createdAt = {
      ...(filters.from ? { $gte: filters.from } : {}),
      ...(filters.toExclusive ? { $lt: filters.toExclusive } : {}),
    }
  }
  if (filters.status) match.status = filters.status
  if (filters.customerId) match.customerId = oid(filters.customerId)
  if (filters.vehicleId) match.vehicleId = oid(filters.vehicleId)

  const sortField = ['bookingNumber', 'startsAt', 'endsAt', 'createdAt', 'status'].includes(filters.sort)
    ? filters.sort
    : 'createdAt'
  const [items, total] = await Promise.all([
    Booking.find(match)
      .sort({ [sortField]: filters.order === 'asc' ? 1 : -1 })
      .skip(filters.skip)
      .limit(filters.take)
      .lean(),
    Booking.countDocuments(match),
  ])
  return {
    total,
    items: items.map((doc) => ({
      id: doc._id.toString(),
      bookingNumber: String(doc.bookingNumber),
      customerId: doc.customerId.toString(),
      customerName: String(doc.customerDisplayName),
      vehicleId: doc.vehicleId ? doc.vehicleId.toString() : null,
      vehiclePlate: doc.vehiclePlate ? String(doc.vehiclePlate) : null,
      vehicleCategory: doc.vehicleCategory ? String(doc.vehicleCategory) : null,
      createdAt: doc.createdAt as Date,
      startsAt: doc.startsAt as Date,
      endsAt: doc.endsAt as Date,
      status: String(doc.status),
      branchId: doc.branchId.toString(),
      estimatedAmount: doc.pricing?.totalAmount ? String(doc.pricing.totalAmount) : null,
      currency: doc.pricing?.currency ? String(doc.pricing.currency) : null,
    })),
  }
}

export async function listVehiclesReport(
  scope: ScopeFilter,
  filters: {
    status?: string
    category?: string
    skip: number
    take: number
    sort: string
    order: 'asc' | 'desc'
  },
) {
  const match: Record<string, unknown> = { ...buildScopeMatch(scope) }
  if (filters.status) match.status = filters.status
  if (filters.category) match.category = filters.category
  const sortField = ['plateNumber', 'make', 'model', 'status', 'createdAt'].includes(filters.sort)
    ? filters.sort
    : 'plateNumber'
  const [items, total] = await Promise.all([
    Vehicle.find(match)
      .sort({ [sortField]: filters.order === 'asc' ? 1 : -1 })
      .skip(filters.skip)
      .limit(filters.take)
      .lean(),
    Vehicle.countDocuments(match),
  ])

  const vehicleIds = items.map((doc) => doc._id)
  const activeContracts =
    vehicleIds.length === 0
      ? []
      : await Contract.find({
          organizationId: oid(scope.organizationId),
          deletedAt: null,
          status: CONTRACT_STATUSES.ACTIVE,
          currentVehicleId: { $in: vehicleIds },
        })
          .select({ currentVehicleId: 1, contractNumber: 1, customerSnapshot: 1, customerId: 1 })
          .lean()

  const byVehicle = new Map(
    activeContracts.map((c) => [
      c.currentVehicleId?.toString() ?? '',
      {
        contractNumber: String(c.contractNumber),
        customerId: c.customerId.toString(),
        customerName: c.customerSnapshot?.displayName ? String(c.customerSnapshot.displayName) : null,
      },
    ]),
  )

  return {
    total,
    items: items.map((doc) => {
      const id = doc._id.toString()
      const contract = byVehicle.get(id)
      return {
        id,
        plateNumber: String(doc.plateNumber),
        make: String(doc.make),
        model: String(doc.model),
        year: Number(doc.year),
        category: String(doc.category),
        status: String(doc.status),
        branchId: doc.branchId.toString(),
        legalEntityId: doc.legalEntityId.toString(),
        currentContractNumber: contract?.contractNumber ?? null,
        currentCustomerId: contract?.customerId ?? null,
        currentCustomerName: contract?.customerName ?? null,
        available: doc.status === VEHICLE_STATUSES.AVAILABLE,
      }
    }),
  }
}

export async function fleetUtilizationByVehicle(
  scope: ScopeFilter,
  from: Date,
  toExclusive: Date,
  filters: { vehicleId?: string; category?: string; skip: number; take: number },
) {
  const vehicleMatch: Record<string, unknown> = {
    ...buildScopeMatch(scope),
    status: { $in: [...UTILIZATION_ELIGIBLE_STATUSES, VEHICLE_STATUSES.OUT_OF_SERVICE] },
  }
  if (filters.vehicleId) vehicleMatch._id = oid(filters.vehicleId)
  if (filters.category) vehicleMatch.category = filters.category

  const [vehicles, total] = await Promise.all([
    Vehicle.find(vehicleMatch).sort({ plateNumber: 1 }).skip(filters.skip).limit(filters.take).lean(),
    Vehicle.countDocuments(vehicleMatch),
  ])

  const vehicleIds = vehicles.map((v) => v._id)
  const rawAssignments =
    vehicleIds.length === 0
      ? []
      : await VehicleAssignment.find({
          organizationId: oid(scope.organizationId),
          vehicleId: { $in: vehicleIds },
          status: { $in: [ASSIGNMENT_STATUSES.ACTIVE, ASSIGNMENT_STATUSES.RELEASED] },
          startsAt: { $lt: toExclusive },
          $or: [{ endsAt: { $gt: from } }, { status: ASSIGNMENT_STATUSES.ACTIVE, endsAt: { $lte: from } }],
        }).lean()
  const assignmentContractIds = [
    ...new Set(rawAssignments.map((row) => (row.contractId ? String(row.contractId) : '')).filter(Boolean)),
  ]
  const assignmentContracts =
    assignmentContractIds.length === 0
      ? []
      : await Contract.find({ _id: { $in: assignmentContractIds.map((id) => oid(id)) } })
          .select({ status: 1, deletedAt: 1 })
          .lean()
  const hiddenContractIds = new Set(
    assignmentContracts
      .filter((contract) => contract.deletedAt || String(contract.status) === CONTRACT_STATUSES.CANCELLED)
      .map((contract) => contract._id.toString()),
  )
  const assignments = rawAssignments.filter(
    (row) => !row.contractId || !hiddenContractIds.has(String(row.contractId)),
  )

  const periodMs = toExclusive.getTime() - from.getTime()
  const availableDays = Math.max(1, Math.round(periodMs / (24 * 60 * 60 * 1000)))
  const now = new Date()

  const rentedMsByVehicle = new Map<string, number>()
  for (const a of assignments) {
    const plannedEnd = a.endsAt as Date
    const openPastEnd =
      String(a.status) === ASSIGNMENT_STATUSES.ACTIVE && plannedEnd.getTime() < now.getTime()
    const effectiveEnd = openPastEnd ? now : plannedEnd
    const start = Math.max((a.startsAt as Date).getTime(), from.getTime())
    const end = Math.min(effectiveEnd.getTime(), toExclusive.getTime())
    if (end <= start) continue
    const key = a.vehicleId.toString()
    rentedMsByVehicle.set(key, (rentedMsByVehicle.get(key) ?? 0) + (end - start))
  }

  const revenueRows =
    vehicleIds.length === 0
      ? []
      : await Invoice.aggregate([
          {
            $match: {
              ...buildScopeMatch(scope),
              status: DOC_STATUSES.POSTED,
              documentDate: { $gte: from, $lt: toExclusive },
              contractId: { $exists: true },
            },
          },
          {
            $lookup: {
              from: 'contracts',
              localField: 'contractId',
              foreignField: '_id',
              as: 'contract',
            },
          },
          { $unwind: '$contract' },
          {
            $match: {
              'contract.currentVehicleId': { $in: vehicleIds },
            },
          },
          {
            $group: {
              _id: '$contract.currentVehicleId',
              amount: decimalSum('totalAmount'),
            },
          },
        ])

  const revenueByVehicle = new Map(
    revenueRows.map((row) => [row._id.toString(), moneyFromAgg(row.amount)]),
  )

  return {
    total,
    availableDays,
    items: vehicles.map((v) => {
      const id = v._id.toString()
      const rentedMs = rentedMsByVehicle.get(id) ?? 0
      const rentedDays = Math.round((rentedMs / (24 * 60 * 60 * 1000)) * 100) / 100
      const utilizationPercent =
        availableDays === 0 ? null : Math.round((rentedDays / availableDays) * 10000) / 100
      return {
        vehicleId: id,
        plateNumber: String(v.plateNumber),
        category: String(v.category),
        status: String(v.status),
        branchId: v.branchId.toString(),
        availableDays,
        rentedDays,
        utilizationPercent,
        revenue: revenueByVehicle.get(id) ?? '0.00',
      }
    }),
  }
}

export async function listCustomersReport(
  scope: ScopeFilter,
  filters: { skip: number; take: number; search?: string },
) {
  const match: Record<string, unknown> = { ...buildScopeMatch(scope) }
  if (filters.search?.trim()) {
    const q = filters.search.trim()
    match.$or = [
      { displayName: { $regex: q, $options: 'i' } },
      { customerNumber: { $regex: q, $options: 'i' } },
      { email: { $regex: q, $options: 'i' } },
    ]
  }
  const [items, total] = await Promise.all([
    Customer.find(match).sort({ displayName: 1 }).skip(filters.skip).limit(filters.take).lean(),
    Customer.countDocuments(match),
  ])
  const customerIds = items.map((c) => c._id)

  const [bookingCounts, activeContracts, invoiceStats, paymentStats] = await Promise.all([
    customerIds.length === 0
      ? []
      : Booking.aggregate([
          { $match: { ...buildScopeMatch(scope), customerId: { $in: customerIds } } },
          { $group: { _id: '$customerId', count: { $sum: 1 } } },
        ]),
    customerIds.length === 0
      ? []
      : Contract.aggregate([
          {
            $match: {
              ...buildLiveContractMatch(scope),
              customerId: { $in: customerIds },
              status: CONTRACT_STATUSES.ACTIVE,
            },
          },
          { $group: { _id: '$customerId', count: { $sum: 1 } } },
        ]),
    customerIds.length === 0
      ? []
      : Invoice.aggregate([
          {
            $match: {
              ...buildScopeMatch(scope),
              customerId: { $in: customerIds },
              status: DOC_STATUSES.POSTED,
            },
          },
          {
            $group: {
              _id: '$customerId',
              invoiced: decimalSum('totalAmount'),
              outstanding: decimalSum('outstandingAmount'),
            },
          },
        ]),
    customerIds.length === 0
      ? []
      : Payment.aggregate([
          {
            $match: {
              ...buildScopeMatch(scope),
              customerId: { $in: customerIds },
              status: PAYMENT_STATUSES.COMPLETED,
            },
          },
          { $group: { _id: '$customerId', paid: decimalSum('amount') } },
        ]),
  ])

  const bookingsMap = new Map(bookingCounts.map((r) => [r._id.toString(), r.count as number]))
  const contractsMap = new Map(activeContracts.map((r) => [r._id.toString(), r.count as number]))
  const invoiceMap = new Map(
    invoiceStats.map((r) => [
      r._id.toString(),
      { invoiced: moneyFromAgg(r.invoiced), outstanding: moneyFromAgg(r.outstanding) },
    ]),
  )
  const paidMap = new Map(paymentStats.map((r) => [r._id.toString(), moneyFromAgg(r.paid)]))

  return {
    total,
    items: items.map((doc) => {
      const id = doc._id.toString()
      const inv = invoiceMap.get(id)
      return {
        id,
        customerNumber: doc.customerNumber ? String(doc.customerNumber) : null,
        displayName: String(doc.displayName),
        type: String(doc.type),
        activeContracts: contractsMap.get(id) ?? 0,
        totalBookings: bookingsMap.get(id) ?? 0,
        totalInvoiced: inv?.invoiced ?? '0.00',
        totalPaid: paidMap.get(id) ?? '0.00',
        outstandingBalance: inv?.outstanding ?? '0.00',
        lastActivityAt: (doc.updatedAt as Date) ?? null,
        branchId: doc.branchId.toString(),
      }
    }),
  }
}

export async function customerPerformance(
  scope: ScopeFilter,
  from: Date,
  toExclusive: Date,
): Promise<{
  newCustomers: number
  activeCustomers: number
  topByRevenue: Array<{ customerId: string; customerName: string; revenue: string }>
}> {
  const [newCustomers, activeCustomers, top] = await Promise.all([
    Customer.countDocuments({
      ...buildScopeMatch(scope),
      createdAt: { $gte: from, $lt: toExclusive },
    }),
    Contract.distinct('customerId', {
      ...buildLiveContractMatch(scope),
      status: CONTRACT_STATUSES.ACTIVE,
    }).then((ids) => ids.length),
    Invoice.aggregate([
      {
        $match: {
          ...buildScopeMatch(scope),
          status: DOC_STATUSES.POSTED,
          documentDate: { $gte: from, $lt: toExclusive },
        },
      },
      {
        $group: {
          _id: { customerId: '$customerId', name: '$customerDisplayName' },
          revenue: decimalSum('totalAmount'),
        },
      },
      { $sort: { revenue: -1 } },
      { $limit: 10 },
    ]),
  ])
  return {
    newCustomers,
    activeCustomers,
    topByRevenue: top.map((row) => ({
      customerId: row._id.customerId.toString(),
      customerName: String(row._id.name),
      revenue: moneyFromAgg(row.revenue),
    })),
  }
}

export async function listContractsReport(
  scope: ScopeFilter,
  filters: {
    from?: Date
    toExclusive?: Date
    status?: string
    customerId?: string
    vehicleId?: string
    skip: number
    take: number
    sort: string
    order: 'asc' | 'desc'
  },
) {
  const match: Record<string, unknown> = { ...buildLiveContractMatch(scope) }
  if (filters.from || filters.toExclusive) {
    match.startsAt = {
      ...(filters.from ? { $gte: filters.from } : {}),
      ...(filters.toExclusive ? { $lt: filters.toExclusive } : {}),
    }
  }
  if (filters.status) match.status = filters.status
  if (filters.customerId) match.customerId = oid(filters.customerId)
  if (filters.vehicleId) match.currentVehicleId = oid(filters.vehicleId)
  const sortField = ['contractNumber', 'startsAt', 'endsAt', 'createdAt', 'status'].includes(filters.sort)
    ? filters.sort
    : 'createdAt'
  const [items, total] = await Promise.all([
    Contract.find(match)
      .sort({ [sortField]: filters.order === 'asc' ? 1 : -1 })
      .skip(filters.skip)
      .limit(filters.take)
      .lean(),
    Contract.countDocuments(match),
  ])

  const contractIds = items.map((c) => c._id)
  const outstanding =
    contractIds.length === 0
      ? []
      : await Invoice.aggregate([
          {
            $match: {
              ...buildScopeMatch(scope),
              status: DOC_STATUSES.POSTED,
              contractId: { $in: contractIds },
              outstandingAmount: { $nin: ['0', '0.0', '0.00'] },
            },
          },
          { $group: { _id: '$contractId', outstanding: decimalSum('outstandingAmount') } },
        ])
  const outstandingMap = new Map(outstanding.map((r) => [r._id.toString(), moneyFromAgg(r.outstanding)]))

  return {
    total,
    items: items.map((doc) => ({
      id: doc._id.toString(),
      contractNumber: String(doc.contractNumber),
      customerId: doc.customerId.toString(),
      customerName: doc.customerSnapshot?.displayName ? String(doc.customerSnapshot.displayName) : null,
      vehicleId: doc.currentVehicleId ? doc.currentVehicleId.toString() : null,
      vehiclePlate: doc.currentPlate ? String(doc.currentPlate) : null,
      startsAt: doc.startsAt as Date,
      endsAt: doc.endsAt as Date,
      status: String(doc.status),
      branchId: doc.branchId.toString(),
      timezone: doc.timezone ? String(doc.timezone) : undefined,
      currency: doc.currency ? String(doc.currency) : null,
      outstandingBalance: outstandingMap.get(doc._id.toString()) ?? '0.00',
      extended: Boolean(doc.originalEndsAt && doc.endsAt && (doc.endsAt as Date) > (doc.originalEndsAt as Date)),
    })),
  }
}

export async function listPaymentsReport(
  scope: ScopeFilter,
  filters: {
    from?: Date
    toExclusive?: Date
    status?: string
    method?: string
    customerId?: string
    skip: number
    take: number
    sort: string
    order: 'asc' | 'desc'
  },
) {
  const match: Record<string, unknown> = { ...buildScopeMatch(scope) }
  if (filters.from || filters.toExclusive) {
    match.paymentDate = {
      ...(filters.from ? { $gte: filters.from } : {}),
      ...(filters.toExclusive ? { $lt: filters.toExclusive } : {}),
    }
  }
  if (filters.status) match.status = filters.status
  if (filters.method) match.method = filters.method
  if (filters.customerId) match.customerId = oid(filters.customerId)
  const sortField = ['paymentNumber', 'paymentDate', 'amount', 'createdAt', 'status'].includes(filters.sort)
    ? filters.sort
    : 'paymentDate'
  const [items, total] = await Promise.all([
    Payment.find(match)
      .sort({ [sortField]: filters.order === 'asc' ? 1 : -1 })
      .skip(filters.skip)
      .limit(filters.take)
      .lean(),
    Payment.countDocuments(match),
  ])
  return {
    total,
    items: items.map((doc) => ({
      id: doc._id.toString(),
      paymentNumber: doc.paymentNumber ? String(doc.paymentNumber) : null,
      customerId: doc.customerId.toString(),
      customerName: String(doc.customerDisplayName),
      amount: String(doc.amount),
      currency: String(doc.currency),
      method: String(doc.method),
      status: String(doc.status),
      paymentDate: doc.paymentDate as Date,
      branchId: doc.branchId.toString(),
      legalEntityId: doc.legalEntityId.toString(),
      journalId: doc.accountingJournalId ? doc.accountingJournalId.toString() : null,
    })),
  }
}

export async function listReceivablesAging(scope: ScopeFilter, asOf = new Date()) {
  const docs = await Invoice.find({
    ...buildScopeMatch(scope),
    status: DOC_STATUSES.POSTED,
    outstandingAmount: { $nin: ['0', '0.0', '0.00'] },
  })
    .sort({ dueDate: 1 })
    .limit(500)
    .lean()

  return docs.map((doc) => {
    const dueDate = doc.dueDate as Date
    const daysPastDue = Math.floor((asOf.getTime() - dueDate.getTime()) / (24 * 60 * 60 * 1000))
    let bucket = 'current'
    if (daysPastDue >= 91) bucket = '90_plus'
    else if (daysPastDue >= 61) bucket = '61_90'
    else if (daysPastDue >= 31) bucket = '31_60'
    else if (daysPastDue >= 1) bucket = '1_30'
    return {
      invoiceId: doc._id.toString(),
      documentNumber: doc.documentNumber ? String(doc.documentNumber) : null,
      customerId: doc.customerId.toString(),
      customerName: String(doc.customerDisplayName),
      dueDate,
      outstandingAmount: String(doc.outstandingAmount),
      currency: String(doc.currency),
      daysPastDue: Math.max(0, daysPastDue),
      agingBucket: bucket,
      branchId: doc.branchId.toString(),
      journalId: doc.accountingJournalId ? doc.accountingJournalId.toString() : null,
    }
  })
}

export async function receivablesSummaryByCustomer(scope: ScopeFilter, asOf = new Date()) {
  const rows = await listReceivablesAging(scope, asOf)
  const byCustomer = new Map<
    string,
    {
      customerId: string
      customerName: string
      outstanding: string
      overdue: string
      current: string
      buckets: Record<string, string>
    }
  >()

  for (const row of rows) {
    let entry = byCustomer.get(row.customerId)
    if (!entry) {
      entry = {
        customerId: row.customerId,
        customerName: row.customerName,
        outstanding: '0.00',
        overdue: '0.00',
        current: '0.00',
        buckets: { current: '0.00', '1_30': '0.00', '31_60': '0.00', '61_90': '0.00', '90_plus': '0.00' },
      }
      byCustomer.set(row.customerId, entry)
    }
    entry.outstanding = addMoney(entry.outstanding, row.outstandingAmount)
    entry.buckets[row.agingBucket] = addMoney(entry.buckets[row.agingBucket] ?? '0.00', row.outstandingAmount)
    if (row.agingBucket === 'current') entry.current = addMoney(entry.current, row.outstandingAmount)
    else entry.overdue = addMoney(entry.overdue, row.outstandingAmount)
  }
  return [...byCustomer.values()]
}

export async function listExpensesReport(
  scope: ScopeFilter,
  filters: {
    from?: Date
    toExclusive?: Date
    status?: string
    vendorId?: string
    vehicleId?: string
    category?: string
    skip: number
    take: number
  },
) {
  const match: Record<string, unknown> = { ...buildScopeMatch(scope), deletedAt: null }
  if (filters.from || filters.toExclusive) {
    match.expenseDate = {
      ...(filters.from ? { $gte: filters.from } : {}),
      ...(filters.toExclusive ? { $lt: filters.toExclusive } : {}),
    }
  }
  if (filters.status) match.status = filters.status
  if (filters.vendorId) match.vendorId = oid(filters.vendorId)
  if (filters.vehicleId) match.vehicleId = oid(filters.vehicleId)
  if (filters.category) match.categoryCode = filters.category
  const [items, total] = await Promise.all([
    Expense.find(match).sort({ expenseDate: -1 }).skip(filters.skip).limit(filters.take).lean(),
    Expense.countDocuments(match),
  ])
  return {
    total,
    items: items.map((doc) => ({
      id: doc._id.toString(),
      expenseNumber: doc.documentNumber ? String(doc.documentNumber) : null,
      vendorId: doc.vendorId ? doc.vendorId.toString() : null,
      vendorName: doc.vendorName ? String(doc.vendorName) : null,
      category: doc.categoryCode ? String(doc.categoryCode) : null,
      vehicleId: doc.vehicleId ? doc.vehicleId.toString() : null,
      amount: String(doc.totalAmount ?? doc.amount ?? '0.00'),
      currency: doc.currency ? String(doc.currency) : null,
      expenseDate: doc.expenseDate as Date,
      branchId: doc.branchId.toString(),
      status: doc.paymentStatus ? String(doc.paymentStatus) : String(doc.status),
      paidAmount: String(doc.paidAmount ?? '0.00'),
      outstandingAmount: String(doc.outstandingAmount ?? '0.00'),
      vehiclePlate: doc.vehiclePlate ? String(doc.vehiclePlate) : null,
    })),
  }
}

export async function listMaintenanceReport(
  scope: ScopeFilter,
  filters: {
    from?: Date
    toExclusive?: Date
    vehicleId?: string
    vendorId?: string
    skip: number
    take: number
  },
) {
  const match: Record<string, unknown> = { ...buildScopeMatch(scope) }
  if (filters.from || filters.toExclusive) {
    match.scheduledAt = {
      ...(filters.from ? { $gte: filters.from } : {}),
      ...(filters.toExclusive ? { $lt: filters.toExclusive } : {}),
    }
  }
  if (filters.vehicleId) match.vehicleId = oid(filters.vehicleId)
  if (filters.vendorId) match.vendorId = oid(filters.vendorId)
  const [items, total] = await Promise.all([
    WorkOrder.find(match).sort({ scheduledAt: -1 }).skip(filters.skip).limit(filters.take).lean(),
    WorkOrder.countDocuments(match),
  ])
  return {
    total,
    items: items.map((doc) => {
      let downtimeHours: number | null = null
      if (doc.downtimeStartsAt && doc.downtimeEndsAt) {
        downtimeHours =
          Math.round(
            (((doc.downtimeEndsAt as Date).getTime() - (doc.downtimeStartsAt as Date).getTime()) /
              (60 * 60 * 1000)) *
              100,
          ) / 100
      }
      return {
        id: doc._id.toString(),
        workOrderNumber: doc.documentNumber ? String(doc.documentNumber) : null,
        vehicleId: doc.vehicleId ? doc.vehicleId.toString() : null,
        vehiclePlate: doc.vehiclePlate ? String(doc.vehiclePlate) : null,
        vendorId: doc.vendorId ? doc.vendorId.toString() : null,
        vendorName: doc.vendorName ? String(doc.vendorName) : null,
        maintenanceType: doc.serviceType ? String(doc.serviceType) : null,
        cost: doc.actualCost ? String(doc.actualCost) : doc.estimatedCost ? String(doc.estimatedCost) : null,
        currency: doc.currency ? String(doc.currency) : null,
        scheduledAt: doc.scheduledAt as Date | undefined,
        completedAt: doc.completedAt as Date | undefined,
        downtimeHours,
        branchId: doc.branchId.toString(),
        status: String(doc.status),
      }
    }),
  }
}

export async function listFinesTollsReport(
  scope: ScopeFilter,
  filters: {
    from?: Date
    toExclusive?: Date
    kind?: 'FINE' | 'TOLL'
    skip: number
    take: number
  },
) {
  const match: Record<string, unknown> = { ...buildScopeMatch(scope) }
  if (filters.from || filters.toExclusive) {
    match.eventAt = {
      ...(filters.from ? { $gte: filters.from } : {}),
      ...(filters.toExclusive ? { $lt: filters.toExclusive } : {}),
    }
  }

  const mapFine = (doc: Record<string, unknown> & { _id: { toString(): string }; eventAt: Date; branchId: { toString(): string }; amount: unknown; status: unknown }) => ({
    id: doc._id.toString(),
    kind: 'FINE' as const,
    number: doc.documentNumber ? String(doc.documentNumber) : null,
    vehicleId: doc.vehicleId ? String(doc.vehicleId) : null,
    vehiclePlate: doc.vehiclePlate ? String(doc.vehiclePlate) : null,
    eventAt: doc.eventAt,
    amount: String(doc.amount),
    currency: doc.currency ? String(doc.currency) : null,
    responsibility: doc.assignmentResolution ? String(doc.assignmentResolution) : null,
    customerId: doc.customerId ? String(doc.customerId) : null,
    customerName: doc.customerName ? String(doc.customerName) : null,
    recoveryStatus: String(doc.status),
    disputeStatus: null as string | null,
    branchId: doc.branchId.toString(),
  })

  const mapToll = (doc: Record<string, unknown> & { _id: { toString(): string }; eventAt: Date; branchId: { toString(): string }; amount: unknown; status: unknown }) => ({
    ...mapFine(doc),
    kind: 'TOLL' as const,
  })

  if (filters.kind === 'TOLL') {
    const [items, total] = await Promise.all([
      Toll.find(match).sort({ eventAt: -1 }).skip(filters.skip).limit(filters.take).lean(),
      Toll.countDocuments(match),
    ])
    return { total, items: items.map((doc) => mapToll(doc as never)) }
  }

  if (filters.kind === 'FINE') {
    const [items, total] = await Promise.all([
      Fine.find(match).sort({ eventAt: -1 }).skip(filters.skip).limit(filters.take).lean(),
      Fine.countDocuments(match),
    ])
    return { total, items: items.map((doc) => mapFine(doc as never)) }
  }

  const take = filters.skip + filters.take
  const [fines, tolls, fineTotal, tollTotal] = await Promise.all([
    Fine.find(match).sort({ eventAt: -1 }).limit(take).lean(),
    Toll.find(match).sort({ eventAt: -1 }).limit(take).lean(),
    Fine.countDocuments(match),
    Toll.countDocuments(match),
  ])
  const merged = [...fines.map((doc) => mapFine(doc as never)), ...tolls.map((doc) => mapToll(doc as never))].sort(
    (a, b) => b.eventAt.getTime() - a.eventAt.getTime(),
  )
  return {
    total: fineTotal + tollTotal,
    items: merged.slice(filters.skip, filters.skip + filters.take),
  }
}

export async function finesTollsMetrics(scope: ScopeFilter, from: Date, toExclusive: Date) {
  const match = {
    ...buildScopeMatch(scope),
    eventAt: { $gte: from, $lt: toExclusive },
  }
  const [fineAgg, tollAgg] = await Promise.all([
    Fine.aggregate([
      { $match: match },
      {
        $group: {
          _id: '$status',
          amount: decimalSum('amount'),
          count: { $sum: 1 },
        },
      },
    ]),
    Toll.aggregate([
      { $match: match },
      {
        $group: {
          _id: '$status',
          amount: decimalSum('amount'),
          count: { $sum: 1 },
        },
      },
    ]),
  ])

  const reduce = (rows: Array<{ _id: string; amount: unknown; count: number }>, statuses?: string[]) => {
    let amount = '0.00'
    let count = 0
    for (const row of rows) {
      if (statuses && !statuses.includes(String(row._id))) continue
      amount = addMoney(amount, moneyFromAgg(row.amount))
      count += row.count
    }
    return { amount, count }
  }

  const fines = reduce(fineAgg as Array<{ _id: string; amount: unknown; count: number }>)
  const tolls = reduce(tollAgg as Array<{ _id: string; amount: unknown; count: number }>)
  const all = [
    ...(fineAgg as Array<{ _id: string; amount: unknown; count: number }>),
    ...(tollAgg as Array<{ _id: string; amount: unknown; count: number }>),
  ]
  return {
    totalFines: fines,
    totalTolls: tolls,
    recovered: reduce(all, ['RECOVERED', 'FULLY_RECOVERED']),
    unrecovered: reduce(all, ['RECOVERY_PENDING', 'APPROVED', 'ASSIGNED', 'CHARGED', 'INVOICED', 'PARTIALLY_RECOVERED']),
    disputed: reduce(all, ['DISPUTED']),
  }
}

export async function listRefundsReport(
  scope: ScopeFilter,
  filters: {
    from?: Date
    toExclusive?: Date
    status?: string
    skip: number
    take: number
  },
) {
  const match: Record<string, unknown> = { ...buildScopeMatch(scope) }
  if (filters.from || filters.toExclusive) {
    match.createdAt = {
      ...(filters.from ? { $gte: filters.from } : {}),
      ...(filters.toExclusive ? { $lt: filters.toExclusive } : {}),
    }
  }
  if (filters.status) match.status = filters.status
  const [items, total, byStatus] = await Promise.all([
    Refund.find(match).sort({ createdAt: -1 }).skip(filters.skip).limit(filters.take).lean(),
    Refund.countDocuments(match),
    Refund.aggregate([{ $match: match }, { $group: { _id: '$status', count: { $sum: 1 }, amount: decimalSum('amount') } }]),
  ])
  return {
    total,
    metrics: Object.fromEntries(
      byStatus.map((row) => [
        String(row._id),
        { count: row.count as number, amount: moneyFromAgg(row.amount) },
      ]),
    ),
    items: items.map((doc) => ({
      id: doc._id.toString(),
      refundNumber: doc.documentNumber ? String(doc.documentNumber) : null,
      customerId: doc.customerId ? doc.customerId.toString() : null,
      customerName: doc.customerName ? String(doc.customerName) : null,
      source: doc.sourceKind ? String(doc.sourceKind) : null,
      amount: String(doc.amount),
      currency: doc.currency ? String(doc.currency) : null,
      status: String(doc.status),
      createdAt: doc.createdAt as Date,
      branchId: doc.branchId.toString(),
    })),
  }
}

export async function eInvoiceStatusReport(scope: ScopeFilter, from?: Date, toExclusive?: Date) {
  const match: Record<string, unknown> = { ...buildScopeMatch(scope) }
  if (from || toExclusive) {
    match.issueDate = {
      ...(from ? { $gte: from } : {}),
      ...(toExclusive ? { $lt: toExclusive } : {}),
    }
  }
  const rows = await EInvoiceDocument.aggregate([
    { $match: match },
    {
      $group: {
        _id: '$status',
        count: { $sum: 1 },
        amount: decimalSum('totalAmount'),
      },
    },
  ])
  return rows.map((row) => ({
    status: String(row._id),
    count: row.count as number,
    amount: moneyFromAgg(row.amount),
  }))
}

export async function profitabilityFoundation(
  scope: ScopeFilter,
  from: Date,
  toExclusive: Date,
  dimension: 'branch' | 'customer' | 'vehicle' | 'vehicle_type',
) {
  if (dimension === 'branch' || dimension === 'customer') {
    const groupId = dimension === 'branch' ? '$branchId' : '$customerId'
    const nameField = dimension === 'customer' ? '$customerDisplayName' : null
    const rows = await Invoice.aggregate([
      {
        $match: {
          ...buildScopeMatch(scope),
          status: DOC_STATUSES.POSTED,
          documentDate: { $gte: from, $lt: toExclusive },
        },
      },
      {
        $group: {
          _id: groupId,
          name: nameField ? { $first: nameField } : { $first: { $toString: groupId } },
          revenue: decimalSum('totalAmount'),
        },
      },
      { $sort: { revenue: -1 } },
      { $limit: 50 },
    ])
    return rows.map((row) => ({
      dimensionId: row._id?.toString?.() ?? String(row._id),
      label: row.name ? String(row.name) : String(row._id),
      revenue: moneyFromAgg(row.revenue),
      directCosts: null as string | null,
      grossContribution: null as string | null,
      costsAvailable: false,
    }))
  }

  const vehicles = await Vehicle.find({
    ...buildScopeMatch(scope),
    deletedAt: null,
  })
    .select('_id plateNumber category')
    .lean()
  const expenseRows = await Expense.aggregate([
    {
      $match: {
        ...buildScopeMatch(scope),
        deletedAt: null,
        status: 'POSTED',
        vehicleId: { $ne: null },
        expenseDate: { $gte: from, $lt: toExclusive },
      },
    },
    { $group: { _id: '$vehicleId', costs: decimalSum('totalAmount') } },
  ])
  const costByVehicle = new Map(expenseRows.map((row) => [String(row._id), moneyFromAgg(row.costs)]))
  const contracts = await Contract.find({
    ...buildScopeMatch(scope),
    deletedAt: null,
    currentVehicleId: { $ne: null },
  })
    .select('_id currentVehicleId')
    .lean()
  const contractVehicle = new Map(contracts.map((row) => [String(row._id), String(row.currentVehicleId)]))
  const invoices = await Invoice.find({
    ...buildScopeMatch(scope),
    status: DOC_STATUSES.POSTED,
    documentDate: { $gte: from, $lt: toExclusive },
    contractId: { $in: contracts.map((row) => row._id) },
  })
    .select('contractId totalAmount')
    .lean()
  const revenueByVehicle = new Map<string, string>()
  for (const invoice of invoices) {
    const vehicleId = contractVehicle.get(String(invoice.contractId))
    if (!vehicleId) continue
    revenueByVehicle.set(
      vehicleId,
      addMoney(revenueByVehicle.get(vehicleId) ?? '0.00', normalizeMoney(String(invoice.totalAmount ?? '0.00'))),
    )
  }
  const rows = vehicles.map((vehicle) => {
    const id = String(vehicle._id)
    const revenue = revenueByVehicle.get(id) ?? '0.00'
    const directCosts = costByVehicle.get(id) ?? '0.00'
    return {
      dimensionId: id,
      label: String(vehicle.plateNumber ?? id),
      revenue,
      directCosts,
      grossContribution: subtractMoney(revenue, directCosts, true),
      costsAvailable: true,
    }
  })
  if (dimension === 'vehicle') return rows.sort((a, b) => Number(b.revenue) - Number(a.revenue)).slice(0, 50)
  const byType = new Map<string, { revenue: string; directCosts: string }>()
  for (const vehicle of vehicles) {
    const key = String(vehicle.category ?? 'unknown')
    const current = byType.get(key) ?? { revenue: '0.00', directCosts: '0.00' }
    const id = String(vehicle._id)
    byType.set(key, {
      revenue: addMoney(current.revenue, revenueByVehicle.get(id) ?? '0.00'),
      directCosts: addMoney(current.directCosts, costByVehicle.get(id) ?? '0.00'),
    })
  }
  return [...byType.entries()].map(([label, totals]) => ({
    dimensionId: label,
    label,
    revenue: totals.revenue,
    directCosts: totals.directCosts,
    grossContribution: subtractMoney(totals.revenue, totals.directCosts, true),
    costsAvailable: true,
  }))
}

export async function countNewCustomers(scope: ScopeFilter, from: Date, toExclusive: Date) {
  return Customer.countDocuments({
    ...buildScopeMatch(scope),
    createdAt: { $gte: from, $lt: toExclusive },
  })
}

function detailText(details: Record<string, unknown> | undefined, key: string): string | null {
  if (!details) return null
  const value = details[key]
  if (value == null) return null
  const text = String(value).trim()
  return text || null
}

function detailMoney(details: Record<string, unknown> | undefined, ...keys: string[]): string {
  if (!details) return '0.00'
  for (const key of keys) {
    const raw = details[key]
    if (raw == null || raw === '') continue
    const cleaned = String(raw).replace(/,/g, '').trim()
    if (!/^-?\d+(\.\d+)?$/.test(cleaned)) continue
    const amount = normalizeMoney(cleaned)
    if (amount !== '0.00') return amount
  }
  return '0.00'
}

function detailFlag(details: Record<string, unknown> | undefined, key: string): boolean {
  if (!details) return false
  const value = details[key]
  return value === true || value === 'true' || value === 1 || value === '1'
}

function moneyNumber(value: string): number {
  const n = Number(value)
  return Number.isFinite(n) ? n : 0
}

function roundMoneyNumber(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0.00'
  return (Math.round(value * 100) / 100).toFixed(2)
}

function rentalDayCount(startsAt: Date, endsAt: Date): number {
  return Math.max(1, Math.ceil((endsAt.getTime() - startsAt.getTime()) / (24 * 60 * 60 * 1000)))
}

function sumProtectionFees(details: Record<string, unknown> | undefined): string {
  if (!details) return '0.00'
  const fees =
    details.protectionFees && typeof details.protectionFees === 'object'
      ? (details.protectionFees as Record<string, unknown>)
      : {}
  const selected = Array.isArray(details.protection) ? details.protection.map(String) : Object.keys(fees)
  let total = '0.00'
  for (const code of selected) {
    const amount = detailMoney(fees as Record<string, unknown>, code)
    if (amount !== '0.00') total = addMoney(total, amount)
  }
  return total
}

function sumCustomAddonFees(details: Record<string, unknown> | undefined): string {
  if (!details?.customAddons || typeof details.customAddons !== 'object') return '0.00'
  const rows = details.customAddons as Record<string, { enabled?: boolean; fee?: string; qty?: string }>
  let total = '0.00'
  for (const row of Object.values(rows)) {
    if (!row?.enabled) continue
    const fee = detailMoney(row as unknown as Record<string, unknown>, 'fee')
    if (fee === '0.00') continue
    const qty = Math.max(1, Number.parseInt(row.qty || '1', 10) || 1)
    total = addMoney(total, roundMoneyNumber(moneyNumber(fee) * qty))
  }
  return total
}

function babySeatTotal(details: Record<string, unknown> | undefined): string {
  const direct = detailMoney(details, 'babySeatCharge')
  if (direct !== '0.00') return direct
  if (!detailFlag(details, 'babySeats') && detailMoney(details, 'babySeatFee') === '0.00') return '0.00'
  const unit = detailMoney(details, 'babySeatFee')
  const count = Math.max(1, Number(details?.babySeatCount) || 1)
  return unit === '0.00' ? '0.00' : roundMoneyNumber(moneyNumber(unit) * count)
}

export type SalesReportRow = {
  id: string
  contractNumber: string
  createdAt: Date
  source: string | null
  customerName: string | null
  vehicleLabel: string | null
  vehiclePlate: string | null
  startsAt: Date
  endsAt: Date
  days: number
  rentalType: string | null
  rent: string
  deliveryCharge: string
  collectionCharge: string
  babySeatCharge: string
  insurance: string
  protection: string
  cardoo: string
  fuelCharge: string
  salik: string
  parkingFee: string
  darb: string
  trafficFine: string
  trafficFineAdmin: string
  damageCharge: string
  extraKm: string
  otherCharges: string
  addonTotal: string
  amountWithoutVat: string
  amountWithVat: string
  invoiceAmount: string
  paidAmount: string
  creditAmount: string
  salesAgent: string | null
  staffDriver: string | null
  currency: string
  status: string
}

/**
 * Rental sales rows for [from, toExclusive) by contract createdAt (sale booking date).
 * Commercial amounts come from contract.details + posted invoice snapshot when present.
 */
export async function listSalesReport(
  scope: ScopeFilter,
  filters: {
    from?: Date
    toExclusive?: Date
    status?: string
    vehicleId?: string
    search?: string
    timezone?: string
    skip: number
    take: number
    sort: string
    order: 'asc' | 'desc'
  },
): Promise<{
  total: number
  items: SalesReportRow[]
  summary: {
    totalWithVat: string
    totalWithoutVat: string
    currency: string | null
    contractCount: number
  }
  trend: Array<{ period: string; amount: string }>
}> {
  const match: Record<string, unknown> = {
    ...buildLiveContractMatch(scope),
    status: { $nin: [CONTRACT_STATUSES.CANCELLED, CONTRACT_STATUSES.DRAFT] },
  }
  if (filters.from || filters.toExclusive) {
    match.createdAt = {
      ...(filters.from ? { $gte: filters.from } : {}),
      ...(filters.toExclusive ? { $lt: filters.toExclusive } : {}),
    }
  }
  if (filters.status) match.status = filters.status.toUpperCase()
  if (filters.vehicleId) match.currentVehicleId = oid(filters.vehicleId)
  if (filters.search?.trim()) {
    const pattern = filters.search.trim()
    match.$or = [
      { contractNumber: { $regex: pattern, $options: 'i' } },
      { 'customerSnapshot.displayName': { $regex: pattern, $options: 'i' } },
      { currentPlate: { $regex: pattern, $options: 'i' } },
      { 'details.salesAgentName': { $regex: pattern, $options: 'i' } },
      { 'details.source': { $regex: pattern, $options: 'i' } },
    ]
  }

  const sortField = ['contractNumber', 'createdAt', 'startsAt', 'endsAt', 'status'].includes(filters.sort)
    ? filters.sort
    : 'createdAt'

  const [docs, total] = await Promise.all([
    Contract.find(match)
      .sort({ [sortField]: filters.order === 'asc' ? 1 : -1 })
      .skip(filters.skip)
      .limit(filters.take)
      .lean(),
    Contract.countDocuments(match),
  ])

  const contractIds = docs.map((doc) => doc._id)
  const [invoices, charges] = await Promise.all([
    contractIds.length === 0
      ? Promise.resolve([])
      : Invoice.find({
          ...buildScopeMatch(scope),
          contractId: { $in: contractIds },
          status: { $in: [DOC_STATUSES.POSTED, DOC_STATUSES.DRAFT] },
        })
          .sort({ createdAt: 1 })
          .lean(),
    contractIds.length === 0
      ? Promise.resolve([])
      : ContractCharge.find({
          contractId: { $in: contractIds },
          supersededBy: { $exists: false },
        }).lean(),
  ])

  const invoiceByContract = new Map<
    string,
    { totalAmount: string; taxableAmount: string; paidAmount: string; creditedAmount: string; currency?: string }
  >()
  for (const invoice of invoices) {
    if (String(invoice.status) !== DOC_STATUSES.POSTED) continue
    const key = String(invoice.contractId)
    const existing = invoiceByContract.get(key) ?? {
      totalAmount: '0.00',
      taxableAmount: '0.00',
      paidAmount: '0.00',
      creditedAmount: '0.00',
    }
    invoiceByContract.set(key, {
      totalAmount: addMoney(existing.totalAmount, normalizeMoney(String(invoice.totalAmount ?? '0'))),
      taxableAmount: addMoney(
        existing.taxableAmount,
        normalizeMoney(String(invoice.taxableAmount || invoice.subtotal || '0')),
      ),
      paidAmount: addMoney(existing.paidAmount, normalizeMoney(String(invoice.paidAmount ?? '0'))),
      creditedAmount: addMoney(existing.creditedAmount, normalizeMoney(String(invoice.creditedAmount ?? '0'))),
      currency: invoice.currency ? String(invoice.currency) : existing.currency,
    })
  }

  const rentalChargeByContract = new Map<string, string>()
  const extensionChargeByContract = new Map<string, string>()
  for (const charge of charges) {
    const kind = String(charge.kind)
    const key = String(charge.contractId)
    if (kind === CHARGE_KINDS.RENTAL) {
      rentalChargeByContract.set(key, normalizeMoney(String(charge.totalAmount ?? '0')))
    }
    if (kind === CHARGE_KINDS.EXTENSION) {
      const current = extensionChargeByContract.get(key) ?? '0.00'
      extensionChargeByContract.set(key, addMoney(current, normalizeMoney(String(charge.totalAmount ?? '0'))))
    }
  }

  const items: SalesReportRow[] = docs.map((doc) => {
    const details = (doc.details ?? {}) as Record<string, unknown>
    const startsAt = doc.startsAt as Date
    const endsAt = doc.endsAt as Date
    const days =
      typeof details.rentalDays === 'number' && details.rentalDays > 0
        ? details.rentalDays
        : rentalDayCount(startsAt, endsAt)
    const dailyRate = detailMoney(details, 'dailyRate')
    const rentFromCharges = rentalChargeByContract.get(doc._id.toString()) ?? '0.00'
    const extensionRent = extensionChargeByContract.get(doc._id.toString()) ?? '0.00'
    const originalRent = detailMoney(details, 'originalNetAmount')
    const rentFromDetails =
      originalRent !== '0.00'
        ? addMoney(originalRent, extensionRent)
        : detailMoney(details, 'amountOverride', 'netAmount') ||
          (dailyRate !== '0.00' ? roundMoneyNumber(moneyNumber(dailyRate) * days) : '0.00')
    const rent =
      originalRent !== '0.00'
        ? rentFromDetails
        : rentFromCharges !== '0.00'
          ? addMoney(rentFromCharges, extensionRent)
          : rentFromDetails

    const deliveryCharge = detailFlag(details, 'deliver')
      ? detailMoney(details, 'deliveryFee', 'pickupCharge')
      : detailMoney(details, 'pickupCharge', 'deliveryFee')
    const collectionCharge = detailMoney(details, 'dropOffCharge')
    const babySeatCharge = babySeatTotal(details)
    const insurance = detailFlag(details, 'insurance')
      ? detailMoney(details, 'insuranceFee', 'insurance')
      : detailMoney(details, 'insuranceFee')
    const protection = sumProtectionFees(details)
    const cardoo =
      detailFlag(details, 'cardooRent') || detailMoney(details, 'cardooAmount', 'cardooFee') !== '0.00'
        ? detailMoney(details, 'cardooAmount', 'cardooFee')
        : '0.00'
    const fuelCharge = detailMoney(details, 'fuelCharges')
    const salik = detailMoney(details, 'salik', 'sheetSalik')
    const parkingFee = detailMoney(details, 'parkingSalik', 'sheetParkingSalik', 'parkingFee')
    const darb = detailMoney(details, 'darb', 'sheetDarb')
    const trafficFine = detailMoney(details, 'trafficFines', 'sheetTrafficFines')
    const trafficFineAdmin = detailMoney(details, 'trafficFineAdminFee')
    const damageCharge = detailMoney(details, 'damageCharges', 'damage')
    const extraKm = detailMoney(details, 'extraKmCharges', 'extraKmCharge')
    const otherCharges = detailMoney(details, 'otherCharges')
    const replacementCharge = detailMoney(details, 'replacementChargeAmount')
    const customAddons = sumCustomAddonFees(details)
    const addonTotal = [
      deliveryCharge,
      collectionCharge,
      babySeatCharge,
      insurance,
      protection,
      cardoo,
      fuelCharge,
      salik,
      parkingFee,
      darb,
      trafficFine,
      trafficFineAdmin,
      damageCharge,
      extraKm,
      otherCharges,
      replacementCharge,
      customAddons,
    ].reduce((sum, value) => addMoney(sum, value), '0.00')

    const discount = detailMoney(details, 'discount')
    let commercial = addMoney(rent, addonTotal)
    if (discount !== '0.00') {
      try {
        commercial = subtractMoney(commercial, discount, true)
      } catch {
        /* keep commercial */
      }
    }
    if (moneyNumber(commercial) < 0) commercial = '0.00'

    const invoice = invoiceByContract.get(doc._id.toString())
    const addVat = detailFlag(details, 'addVat')
    const containsVat = detailFlag(details, 'amountContainsVat')
    let amountWithVat = commercial
    let amountWithoutVat = commercial
    if (invoice) {
      amountWithVat = invoice.totalAmount
      amountWithoutVat = invoice.taxableAmount
    } else if (containsVat) {
      const vat = roundMoneyNumber(moneyNumber(commercial) * VAT_PORTION)
      amountWithVat = commercial
      try {
        amountWithoutVat = subtractMoney(commercial, vat, true)
      } catch {
        amountWithoutVat = roundMoneyNumber(moneyNumber(commercial) - moneyNumber(vat))
      }
    } else if (addVat) {
      const vat = roundMoneyNumber(moneyNumber(commercial) * VAT_PORTION)
      amountWithoutVat = commercial
      amountWithVat = addMoney(commercial, vat)
    }

    const plate = doc.currentPlate ? String(doc.currentPlate) : null
    const vehicleName = doc.currentVehicleName ? String(doc.currentVehicleName) : null
    const vehicleLabel = vehicleName
      ? plate
        ? `${vehicleName} (${plate})`
        : vehicleName
      : plate

    return {
      id: doc._id.toString(),
      contractNumber: String(doc.contractNumber),
      createdAt: doc.createdAt as Date,
      source: detailText(details, 'source'),
      customerName: doc.customerSnapshot?.displayName
        ? String(doc.customerSnapshot.displayName)
        : detailText(details, 'custName'),
      vehicleLabel,
      vehiclePlate: plate,
      startsAt,
      endsAt,
      days,
      rentalType: detailText(details, 'rentalPeriod') || String(doc.type || ''),
      rent,
      deliveryCharge,
      collectionCharge,
      babySeatCharge,
      insurance,
      protection,
      cardoo,
      fuelCharge,
      salik,
      parkingFee,
      darb,
      trafficFine,
      trafficFineAdmin,
      damageCharge,
      extraKm,
      otherCharges: addMoney(otherCharges, customAddons),
      addonTotal,
      amountWithoutVat,
      amountWithVat,
      invoiceAmount: invoice ? invoice.totalAmount : amountWithVat,
      paidAmount: invoice ? invoice.paidAmount : detailMoney(details, 'paidTotal', 'advancePaid'),
      creditAmount: invoice ? invoice.creditedAmount : '0.00',
      salesAgent: detailText(details, 'salesAgentName'),
      staffDriver: detailText(details, 'staffDriverName') || detailText(details, 'driverName'),
      currency: String(doc.currency || invoice?.currency || details.currency || 'AED'),
      status: String(doc.status),
    }
  })

  // Summary over the full filtered set (not only the current page).
  const summaryAgg = await Contract.aggregate([
    { $match: match },
    { $project: { _id: 1, createdAt: 1, currency: 1, details: 1, startsAt: 1, endsAt: 1 } },
  ])
  const allIds = summaryAgg.map((row) => row._id)
  const summaryInvoices =
    allIds.length === 0
      ? []
      : await Invoice.find({
          ...buildScopeMatch(scope),
          contractId: { $in: allIds },
          status: DOC_STATUSES.POSTED,
        }).lean()
  const postedByContract = new Map<string, { totalAmount: string; taxableAmount: string; currency?: string }>()
  for (const invoice of summaryInvoices) {
    const key = String(invoice.contractId)
    const existing = postedByContract.get(key) ?? { totalAmount: '0.00', taxableAmount: '0.00' }
    postedByContract.set(key, {
      totalAmount: addMoney(existing.totalAmount, normalizeMoney(String(invoice.totalAmount ?? '0'))),
      taxableAmount: addMoney(
        existing.taxableAmount,
        normalizeMoney(String(invoice.taxableAmount || invoice.subtotal || '0')),
      ),
      currency: invoice.currency ? String(invoice.currency) : existing.currency,
    })
  }

  let totalWithVat = '0.00'
  let totalWithoutVat = '0.00'
  let currency: string | null = null
  const trendMap = new Map<string, number>()

  for (const row of summaryAgg) {
    const details = (row.details ?? {}) as Record<string, unknown>
    const invoice = postedByContract.get(String(row._id))
    const days =
      typeof details.rentalDays === 'number' && details.rentalDays > 0
        ? details.rentalDays
        : rentalDayCount(row.startsAt as Date, row.endsAt as Date)
    const dailyRate = detailMoney(details, 'dailyRate')
    const rent =
      detailMoney(details, 'amountOverride', 'netAmount') !== '0.00'
        ? detailMoney(details, 'amountOverride', 'netAmount')
        : dailyRate !== '0.00'
          ? roundMoneyNumber(moneyNumber(dailyRate) * days)
          : '0.00'
    const addonBits = [
      detailMoney(details, 'deliveryFee', 'pickupCharge'),
      detailMoney(details, 'dropOffCharge'),
      babySeatTotal(details),
      detailMoney(details, 'insuranceFee'),
      sumProtectionFees(details),
      detailMoney(details, 'cardooAmount', 'cardooFee'),
      detailMoney(details, 'fuelCharges'),
      detailMoney(details, 'salik', 'sheetSalik'),
      detailMoney(details, 'parkingSalik', 'sheetParkingSalik', 'parkingFee'),
      detailMoney(details, 'darb', 'sheetDarb'),
      detailMoney(details, 'trafficFines', 'sheetTrafficFines'),
      detailMoney(details, 'trafficFineAdminFee'),
      detailMoney(details, 'damageCharges', 'damage'),
      detailMoney(details, 'extraKmCharges', 'extraKmCharge'),
      detailMoney(details, 'otherCharges'),
      detailMoney(details, 'replacementChargeAmount'),
      sumCustomAddonFees(details),
    ]
    let commercial = addonBits.reduce((sum, value) => addMoney(sum, value), rent)
    const discount = detailMoney(details, 'discount')
    if (discount !== '0.00') {
      try {
        commercial = subtractMoney(commercial, discount, true)
      } catch {
        /* ignore */
      }
    }

    let withVat = commercial
    let withoutVat = commercial
    if (invoice) {
      withVat = invoice.totalAmount
      withoutVat = invoice.taxableAmount
      currency = currency || invoice.currency || null
    } else if (detailFlag(details, 'amountContainsVat')) {
      const vat = roundMoneyNumber(moneyNumber(commercial) * VAT_PORTION)
      withVat = commercial
      withoutVat = roundMoneyNumber(Math.max(0, moneyNumber(commercial) - moneyNumber(vat)))
    } else if (detailFlag(details, 'addVat')) {
      const vat = roundMoneyNumber(moneyNumber(commercial) * VAT_PORTION)
      withoutVat = commercial
      withVat = addMoney(commercial, vat)
    }
    currency = currency || (row.currency ? String(row.currency) : null) || 'AED'
    totalWithVat = addMoney(totalWithVat, withVat)
    totalWithoutVat = addMoney(totalWithoutVat, withoutVat)

    const dayKey = formatFleetDate(row.createdAt as Date, filters.timezone || 'UTC') ?? (row.createdAt as Date).toISOString().slice(0, 10)
    trendMap.set(dayKey, (trendMap.get(dayKey) ?? 0) + moneyNumber(withVat))
  }

  const trend = [...trendMap.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([period, amount]) => ({ period, amount: roundMoneyNumber(amount) }))

  return {
    total,
    items,
    summary: {
      totalWithVat,
      totalWithoutVat,
      currency,
      contractCount: total,
    },
    trend,
  }
}
