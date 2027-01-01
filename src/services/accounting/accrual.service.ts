import {
  ACCOUNT_ROLES,
  DEFAULT_CURRENCY,
  JOURNAL_TYPES,
  REVENUE_RECOGNITION_POLICIES,
  REVENUE_SCHEDULE_STATUSES,
  SOURCE_MODULES,
} from '../../constants/accounting.js'
import { CHARGE_KINDS, CONTRACT_STATUSES } from '../../constants/contracts.js'
import { PERMISSIONS } from '../../constants/permissions.js'
import { toPublicEnum } from '../../constants/vehicles.js'
import {
  findMappedAccountId,
  listJournalLines,
  listJournalLinesByJournalIds,
  listPostedJournals,
} from '../../repositories/accounting/accounting.repository.js'
import { findContractById, listCharges } from '../../repositories/contracts/contract.repository.js'
import { listDeposits, listPostedInvoices } from '../../repositories/finance/finance.repository.js'
import {
  findRecognitionOverlap,
  findRevenueScheduleByContractId,
  findRevenueScheduleById,
  insertRecognition,
  insertRevenueSchedule,
  listAllRevenueSchedules,
  listRecognitions,
  listRevenueSchedules,
  updateRevenueSchedule,
} from '../../repositories/accounting/accrual.repository.js'
import type { AccessContext, RequestMeta } from '../../types/access.js'
import { addMoney, allocateMoneyByDays, compareMoney, normalizeMoney, subtractMoney } from '../../utils/money.js'
import { conflict, invalidField, notFound } from '../../utils/httpErrors.js'
import { resolvePagination, toPaginated } from '../../utils/pagination.js'
import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES, recordAuditEvent } from '../audit/audit.service.js'
import { assertPermission, hasBranchAccess } from '../authorization/authorization.service.js'
import { rentalDurationDays } from '../pricing/rental-pricing.service.js'
import { resolveAccountingOrganization } from './accounting-access.js'
import { createJournalDraft, postJournal, type JournalLineBody } from './posting.service.js'

const RENTAL_CHARGE_KINDS = new Set<string>([
  CHARGE_KINDS.RENTAL,
  CHARGE_KINDS.EXTENSION,
  CHARGE_KINDS.AMENDMENT,
  CHARGE_KINDS.VEHICLE_ADJUSTMENT,
])

function dayCountInclusive(start: Date, end: Date): number {
  const ms = Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate()) -
    Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate())
  return Math.floor(ms / 86_400_000) + 1
}

function clampRange(start: Date, end: Date, from: Date, to: Date) {
  const periodStart = start > from ? start : from
  const periodEnd = end < to ? end : to
  if (periodStart > periodEnd) return null
  return { periodStart, periodEnd, days: dayCountInclusive(periodStart, periodEnd) }
}

function minMoney(left: string, right: string) {
  return compareMoney(left, right) <= 0 ? left : right
}

function maxMoney(left: string, right: string) {
  return compareMoney(left, right) >= 0 ? left : right
}

function periodStatus(startDate: Date, endDate: Date, status: string) {
  if (status === REVENUE_SCHEDULE_STATUSES.CANCELLED) return 'cancelled'
  const now = new Date()
  if (now < startDate) return 'future'
  if (now > endDate) return 'completed'
  return 'current'
}

function toScheduleResource(schedule: Awaited<ReturnType<typeof findRevenueScheduleById>>) {
  if (!schedule) return null
  return {
    id: schedule.id,
    organizationId: schedule.organizationId,
    legalEntityId: schedule.legalEntityId,
    branchId: schedule.branchId,
    contractId: schedule.contractId,
    vehicleId: schedule.vehicleId,
    assignmentId: schedule.assignmentId,
    description: schedule.description,
    currency: schedule.currency,
    totalAmount: schedule.totalAmount,
    recognizedAmount: schedule.recognizedAmount,
    remainingAmount: subtractMoney(schedule.totalAmount, schedule.recognizedAmount, true),
    dailyAmount: allocateMoneyByDays(schedule.totalAmount, schedule.totalDays, 1),
    startDate: schedule.startDate.toISOString(),
    endDate: schedule.endDate.toISOString(),
    totalDays: schedule.totalDays,
    recognitionPolicy: toPublicEnum(schedule.recognitionPolicy),
    periodStatus: periodStatus(schedule.startDate, schedule.endDate, schedule.status),
    status: toPublicEnum(schedule.status),
    createdAt: schedule.createdAt.toISOString(),
    updatedAt: schedule.updatedAt.toISOString(),
  }
}

/**
 * Preview recognition for a date window (D004 acceptance helper).
 * Example: total 2500, 30 days, take first 9 → 750.00.
 */
export function previewAccrualAmount(totalAmount: string, totalDays: number, takeDays: number) {
  return allocateMoneyByDays(normalizeMoney(totalAmount), totalDays, takeDays)
}

async function journalAccountNet(
  organizationId: string,
  legalEntityId: string,
  accountId: string,
  contractId?: string,
) {
  const posted = await listPostedJournals(organizationId, legalEntityId)
  const lines = await listJournalLinesByJournalIds(posted.map((journal) => journal.id))
  let credit = '0.00'
  let debit = '0.00'
  for (const line of lines) {
    if (line.accountId !== accountId) continue
    if (contractId && line.contractId && line.contractId !== contractId) continue
    if (contractId && !line.contractId) continue
    credit = addMoney(credit, normalizeMoney(line.credit))
    debit = addMoney(debit, normalizeMoney(line.debit))
  }
  return { credit, debit, netCredit: subtractMoney(credit, debit, true) }
}

async function invoiceDirectRentalRevenue(schedule: NonNullable<Awaited<ReturnType<typeof findRevenueScheduleById>>>) {
  if (!schedule.contractId) return '0.00'
  const revenueId = await findMappedAccountId(schedule.organizationId, schedule.legalEntityId, ACCOUNT_ROLES.RENTAL_REVENUE)
  if (!revenueId) return '0.00'
  const invoices = (await listPostedInvoices({ organizationId: schedule.organizationId })).filter(
    (invoice) => invoice.contractId === schedule.contractId && invoice.legalEntityId === schedule.legalEntityId,
  )
  let credited = '0.00'
  for (const invoice of invoices) {
    if (!invoice.accountingJournalId) continue
    const lines = await listJournalLines(invoice.accountingJournalId)
    for (const line of lines) {
      if (line.accountId === revenueId) credited = addMoney(credited, normalizeMoney(line.credit))
    }
  }
  return credited
}

export async function listAccrualSchedules(ctx: AccessContext, query: Record<string, unknown>) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_VIEW)
  const organizationId = resolveAccountingOrganization(ctx, query.organizationId as string | undefined)
  const pagination = resolvePagination(query)
  const page = await listRevenueSchedules({
    organizationId,
    legalEntityId: query.legalEntityId as string | undefined,
    skip: pagination.skip,
    take: pagination.take,
  })
  return toPaginated(
    page.items.map((row) => toScheduleResource(row)!),
    pagination.page,
    pagination.limit,
    page.total,
  )
}

export async function getRevenueConcepts(
  ctx: AccessContext,
  query: { organizationId?: string; legalEntityId: string },
) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_VIEW)
  const organizationId = resolveAccountingOrganization(ctx, query.organizationId)
  const invoices = (await listPostedInvoices({ organizationId })).filter(
    (row) => row.legalEntityId === query.legalEntityId,
  )
  const invoiceAmount = invoices.reduce((sum, row) => addMoney(sum, normalizeMoney(row.totalAmount)), '0.00')
  const accountsReceivable = invoices.reduce(
    (sum, row) => addMoney(sum, normalizeMoney(row.outstandingAmount)),
    '0.00',
  )
  const cashReceived = invoices.reduce((sum, row) => addMoney(sum, normalizeMoney(row.paidAmount)), '0.00')
  const schedules = await listAllRevenueSchedules(organizationId, query.legalEntityId)
  const recognizedRevenue = schedules.reduce(
    (sum, row) => addMoney(sum, normalizeMoney(row.recognizedAmount)),
    '0.00',
  )
  const deposits = await listDeposits({
    organizationId,
    legalEntityId: query.legalEntityId,
    skip: 0,
    take: 10000,
    sort: 'createdAt',
  })
  const customerDepositLiability = deposits.items.reduce(
    (sum, row) => addMoney(sum, normalizeMoney(row.remainingAmount)),
    '0.00',
  )
  const refundAccountId = await findMappedAccountId(
    organizationId,
    query.legalEntityId,
    ACCOUNT_ROLES.REFUND_LIABILITY,
  )
  const deferredAccountId = await findMappedAccountId(
    organizationId,
    query.legalEntityId,
    ACCOUNT_ROLES.DEFERRED_REVENUE,
  )
  const refundPayable = refundAccountId
    ? (await journalAccountNet(organizationId, query.legalEntityId, refundAccountId)).netCredit
    : '0.00'
  const deferredRevenue = deferredAccountId
    ? (await journalAccountNet(organizationId, query.legalEntityId, deferredAccountId)).netCredit
    : '0.00'
  return {
    invoiceAmount,
    recognizedRevenue,
    cashReceived,
    accountsReceivable,
    customerDepositLiability,
    refundPayable: compareMoney(refundPayable, '0.00') > 0 ? refundPayable : '0.00',
    deferredRevenue: compareMoney(deferredRevenue, '0.00') > 0 ? deferredRevenue : '0.00',
  }
}

export async function getAccrualSchedule(ctx: AccessContext, id: string) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_VIEW)
  const schedule = await findRevenueScheduleById(id)
  if (!schedule) throw notFound('Revenue schedule was not found.')
  const recognitions = await listRecognitions(schedule.id)
  const invoices = schedule.contractId
    ? (await listPostedInvoices({ organizationId: schedule.organizationId })).filter(
        (invoice) => invoice.contractId === schedule.contractId,
      )
    : []
  const invoiceAmount = invoices.reduce((sum, row) => addMoney(sum, normalizeMoney(row.totalAmount)), '0.00')
  const cashReceived = invoices.reduce((sum, row) => addMoney(sum, normalizeMoney(row.paidAmount)), '0.00')
  const accountsReceivable = invoices.reduce(
    (sum, row) => addMoney(sum, normalizeMoney(row.outstandingAmount)),
    '0.00',
  )
  return {
    ...toScheduleResource(schedule),
    invoiceAmount,
    cashReceived,
    accountsReceivable,
    recognitions: recognitions.map((row) => ({
      id: row.id,
      periodStart: row.periodStart.toISOString(),
      periodEnd: row.periodEnd.toISOString(),
      days: row.days,
      amount: row.amount,
      journalId: row.journalId,
      status: toPublicEnum(row.status),
      createdAt: row.createdAt.toISOString(),
    })),
  }
}

export async function createAccrualSchedule(
  ctx: AccessContext,
  body: {
    organizationId?: string
    legalEntityId: string
    branchId: string
    description: string
    totalAmount: string
    startDate: Date
    endDate: Date
    contractId?: string
    vehicleId?: string
    assignmentId?: string
    currency?: string
    activate?: boolean
  },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_MANAGE_ACCRUALS)
  const organizationId = resolveAccountingOrganization(ctx, body.organizationId)
  if (!hasBranchAccess(ctx, body.branchId, organizationId)) throw notFound('Branch was not found.')
  if (body.endDate < body.startDate) throw invalidField('endDate', 'End date must be on or after start date.')
  const totalDays = dayCountInclusive(body.startDate, body.endDate)
  if (totalDays < 1) throw invalidField('endDate', 'Schedule must cover at least one day.')
  if (body.contractId) {
    const existing = await findRevenueScheduleByContractId(organizationId, body.contractId)
    if (existing) throw conflict('A revenue schedule already exists for this contract.')
  }

  const schedule = await insertRevenueSchedule({
    organizationId,
    legalEntityId: body.legalEntityId,
    branchId: body.branchId,
    contractId: body.contractId,
    vehicleId: body.vehicleId,
    assignmentId: body.assignmentId,
    description: body.description.trim(),
    currency: (body.currency ?? DEFAULT_CURRENCY).toUpperCase(),
    totalAmount: normalizeMoney(body.totalAmount),
    startDate: body.startDate,
    endDate: body.endDate,
    totalDays,
    recognitionPolicy: REVENUE_RECOGNITION_POLICIES.STRAIGHT_LINE,
    status: body.activate ? REVENUE_SCHEDULE_STATUSES.ACTIVE : REVENUE_SCHEDULE_STATUSES.DRAFT,
    createdBy: ctx.userId,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.ACCRUAL_SCHEDULE_CREATE,
    entityType: AUDIT_ENTITY_TYPES.REVENUE_SCHEDULE,
    entityId: schedule.id,
    actorUserId: ctx.userId,
    organizationId,
    metadata: { totalAmount: schedule.totalAmount, totalDays },
    meta,
  })
  return toScheduleResource(schedule)
}

export async function previewAccrualRecognition(
  ctx: AccessContext,
  id: string,
  body: { from: Date; to: Date },
) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_VIEW)
  const schedule = await findRevenueScheduleById(id)
  if (!schedule) throw notFound('Revenue schedule was not found.')
  const range = clampRange(schedule.startDate, schedule.endDate, body.from, body.to)
  if (!range) {
    return {
      days: 0,
      amount: '0.00',
      cumulativeThroughTo: schedule.recognizedAmount,
      remainingAfter: subtractMoney(schedule.totalAmount, schedule.recognizedAmount, true),
    }
  }
  const earnedThroughTo = allocateMoneyByDays(
    schedule.totalAmount,
    schedule.totalDays,
    dayCountInclusive(schedule.startDate, range.periodEnd),
  )
  const already = schedule.recognizedAmount
  const amount =
    compareMoney(earnedThroughTo, already) > 0
      ? subtractMoney(earnedThroughTo, already, true)
      : '0.00'
  return {
    days: range.days,
    amount,
    periodStart: range.periodStart.toISOString(),
    periodEnd: range.periodEnd.toISOString(),
    cumulativeThroughTo: earnedThroughTo,
    remainingAfter: subtractMoney(schedule.totalAmount, addMoney(already, amount), true),
  }
}

export async function recognizeAccrual(
  ctx: AccessContext,
  id: string,
  body: { from: Date; to: Date; post?: boolean },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_MANAGE_ACCRUALS)
  const schedule = await findRevenueScheduleById(id)
  if (!schedule) throw notFound('Revenue schedule was not found.')
  if (
    schedule.status !== REVENUE_SCHEDULE_STATUSES.ACTIVE &&
    schedule.status !== REVENUE_SCHEDULE_STATUSES.DRAFT
  ) {
    throw conflict('Schedule cannot recognize revenue in its current status.')
  }

  const preview = await previewAccrualRecognition(ctx, id, body)
  if (preview.days === 0 || preview.amount === '0.00') {
    throw conflict('No unrecognized revenue in the selected window.')
  }

  const directRevenue = await invoiceDirectRentalRevenue(schedule)
  const alreadyCovered = maxMoney(schedule.recognizedAmount, directRevenue)
  let recognizable =
    compareMoney(preview.cumulativeThroughTo, alreadyCovered) > 0
      ? subtractMoney(preview.cumulativeThroughTo, alreadyCovered, true)
      : '0.00'
  if (compareMoney(recognizable, preview.amount) > 0) recognizable = preview.amount
  if (recognizable === '0.00') {
    throw conflict('Invoice postings already recognized this rental revenue. Accrual was not duplicated.')
  }
  const periodStart = new Date(preview.periodStart!)
  const periodEnd = new Date(preview.periodEnd!)
  const overlap = await findRecognitionOverlap(schedule.id, periodStart, periodEnd)
  if (overlap) throw conflict('Recognition already exists for an overlapping period.')

  const deferredAccountId = await findMappedAccountId(
    schedule.organizationId,
    schedule.legalEntityId,
    ACCOUNT_ROLES.DEFERRED_REVENUE,
  )
  const arAccountId = await findMappedAccountId(
    schedule.organizationId,
    schedule.legalEntityId,
    ACCOUNT_ROLES.ACCOUNTS_RECEIVABLE,
  )
  const revenueAccountId = await findMappedAccountId(
    schedule.organizationId,
    schedule.legalEntityId,
    ACCOUNT_ROLES.RENTAL_REVENUE,
  )
  if (!revenueAccountId) {
    throw conflict('Map RENTAL_REVENUE before recognizing accrual revenue.')
  }

  let availableDeferred = '0.00'
  if (deferredAccountId && schedule.contractId) {
    const deferred = await journalAccountNet(
      schedule.organizationId,
      schedule.legalEntityId,
      deferredAccountId,
      schedule.contractId,
    )
    availableDeferred = compareMoney(deferred.netCredit, '0.00') > 0 ? deferred.netCredit : '0.00'
  }
  const fromDeferred = deferredAccountId ? minMoney(recognizable, availableDeferred) : '0.00'
  const fromUnbilled = subtractMoney(recognizable, fromDeferred, true)
  if (compareMoney(fromUnbilled, '0.00') > 0 && !arAccountId) {
    throw conflict('Map ACCOUNTS_RECEIVABLE before recognizing unbilled rental revenue.')
  }
  if (compareMoney(fromDeferred, '0.00') > 0 && !deferredAccountId) {
    throw conflict('Map DEFERRED_REVENUE before recognizing invoiced rental revenue.')
  }

  const lines: JournalLineBody[] = []
  if (compareMoney(fromDeferred, '0.00') > 0) {
    lines.push({
      accountId: deferredAccountId!,
      debit: fromDeferred,
      credit: '0.00',
      description: 'Release deferred rental revenue',
      contractId: schedule.contractId,
    })
  }
  if (compareMoney(fromUnbilled, '0.00') > 0) {
    lines.push({
      accountId: arAccountId!,
      debit: fromUnbilled,
      credit: '0.00',
      description: 'Accrued rental receivable',
      contractId: schedule.contractId,
    })
  }
  lines.push({
    accountId: revenueAccountId,
    debit: '0.00',
    credit: recognizable,
    description: 'Earned rental revenue',
    contractId: schedule.contractId,
  })

  const journal = await createJournalDraft(
    ctx,
    {
      organizationId: schedule.organizationId,
      legalEntityId: schedule.legalEntityId,
      branchId: schedule.branchId,
      journalType: JOURNAL_TYPES.SYSTEM,
      accountingDate: periodEnd,
      description: `Accrual revenue: ${schedule.description} (${preview.days} days)`,
      sourceModule: SOURCE_MODULES.ACCOUNTING,
      sourceType: 'REVENUE_ACCRUAL',
      sourceId: schedule.id,
      sourceIdempotencyKey: `accrual:${schedule.id}:${periodStart.toISOString()}:${periodEnd.toISOString()}`,
      currency: schedule.currency,
      lines,
    },
    meta,
  )

  let postedJournalId = journal.id
  let recognitionStatus = 'PENDING'
  if (body.post !== false) {
    const posted = await postJournal(ctx, journal.id, meta)
    postedJournalId = posted.id
    recognitionStatus = 'POSTED'
  }

  const recognition = await insertRecognition({
    organizationId: schedule.organizationId,
    scheduleId: schedule.id,
    periodStart,
    periodEnd,
    days: preview.days,
    amount: recognizable,
    journalId: postedJournalId,
    status: recognitionStatus,
    createdBy: ctx.userId,
  })

  const recognizedAmount = addMoney(schedule.recognizedAmount, recognizable)
  const completed = compareMoney(recognizedAmount, schedule.totalAmount) >= 0
  await updateRevenueSchedule(schedule.id, {
    recognizedAmount,
    status: completed ? REVENUE_SCHEDULE_STATUSES.COMPLETED : REVENUE_SCHEDULE_STATUSES.ACTIVE,
    updatedBy: ctx.userId,
  })

  await recordAuditEvent({
    action: AUDIT_ACTIONS.ACCRUAL_RECOGNIZE,
    entityType: AUDIT_ENTITY_TYPES.REVENUE_SCHEDULE,
    entityId: schedule.id,
    actorUserId: ctx.userId,
    organizationId: schedule.organizationId,
    metadata: { amount: recognizable, days: preview.days, recognitionId: recognition.id, journalId: postedJournalId },
    meta,
  })

  return getAccrualSchedule(ctx, schedule.id)
}

async function eligibleRentalAmount(contractId: string) {
  const charges = await listCharges(contractId)
  return charges
    .filter((row) => !row.supersededBy && RENTAL_CHARGE_KINDS.has(String(row.kind)))
    .reduce((sum, row) => addMoney(sum, normalizeMoney(String(row.totalAmount ?? '0.00'))), '0.00')
}

export async function syncContractRevenueSchedule(
  ctx: AccessContext,
  contractId: string,
  options?: { cancelled?: boolean; terminatedAt?: Date },
) {
  const contract = await findContractById(contractId)
  if (!contract) return null
  const startDate = contract.startsAt
  let endDate = options?.terminatedAt ?? contract.endsAt
  if (endDate < startDate) endDate = startDate
  const totalDays = Math.max(1, rentalDurationDays(startDate, endDate) || dayCountInclusive(startDate, endDate))
  const totalAmount = await eligibleRentalAmount(contract.id)
  const existing = await findRevenueScheduleByContractId(contract.organizationId, contract.id)
  const cancelled =
    options?.cancelled ||
    contract.status === CONTRACT_STATUSES.CANCELLED ||
    compareMoney(totalAmount, '0.00') <= 0

  if (!existing) {
    if (cancelled || compareMoney(totalAmount, '0.00') <= 0) return null
    return insertRevenueSchedule({
      organizationId: contract.organizationId,
      legalEntityId: contract.legalEntityId,
      branchId: contract.branchId,
      contractId: contract.id,
      vehicleId: contract.currentVehicleId,
      description: `Rental revenue ${contract.contractNumber}`,
      currency: (contract.currency ?? DEFAULT_CURRENCY).toUpperCase(),
      totalAmount,
      startDate,
      endDate,
      totalDays,
      recognitionPolicy: REVENUE_RECOGNITION_POLICIES.STRAIGHT_LINE,
      status: REVENUE_SCHEDULE_STATUSES.ACTIVE,
      createdBy: ctx.userId,
    })
  }

  const recognized = existing.recognizedAmount
  const nextTotal = compareMoney(totalAmount, recognized) < 0 ? recognized : totalAmount
  await updateRevenueSchedule(existing.id, {
    startDate,
    endDate,
    totalDays,
    totalAmount: nextTotal,
    description: `Rental revenue ${contract.contractNumber}`,
    status: cancelled
      ? compareMoney(recognized, '0.00') > 0
        ? REVENUE_SCHEDULE_STATUSES.COMPLETED
        : REVENUE_SCHEDULE_STATUSES.CANCELLED
      : compareMoney(recognized, nextTotal) >= 0
        ? REVENUE_SCHEDULE_STATUSES.COMPLETED
        : REVENUE_SCHEDULE_STATUSES.ACTIVE,
    updatedBy: ctx.userId,
  })
  return findRevenueScheduleById(existing.id)
}
