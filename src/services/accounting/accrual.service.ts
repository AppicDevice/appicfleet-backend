import {
  DEFAULT_CURRENCY,
  JOURNAL_TYPES,
  REVENUE_SCHEDULE_STATUSES,
  SOURCE_MODULES,
} from '../../constants/accounting.js'
import { PERMISSIONS } from '../../constants/permissions.js'
import { toPublicEnum } from '../../constants/vehicles.js'
import { findMappedAccountId } from '../../repositories/accounting/accounting.repository.js'
import {
  findRecognitionOverlap,
  findRevenueScheduleById,
  insertRecognition,
  insertRevenueSchedule,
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
import { resolveAccountingOrganization } from './accounting-access.js'
import { createJournalDraft, postJournal } from './posting.service.js'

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
    startDate: schedule.startDate.toISOString(),
    endDate: schedule.endDate.toISOString(),
    totalDays: schedule.totalDays,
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

export async function getAccrualSchedule(ctx: AccessContext, id: string) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_VIEW)
  const schedule = await findRevenueScheduleById(id)
  if (!schedule) throw notFound('Revenue schedule was not found.')
  const recognitions = await listRecognitions(schedule.id)
  return {
    ...toScheduleResource(schedule),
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
  const periodStart = new Date(preview.periodStart!)
  const periodEnd = new Date(preview.periodEnd!)
  const overlap = await findRecognitionOverlap(schedule.id, periodStart, periodEnd)
  if (overlap) throw conflict('Recognition already exists for an overlapping period.')

  const arAccountId = await findMappedAccountId(
    schedule.organizationId,
    schedule.legalEntityId,
    'ACCOUNTS_RECEIVABLE',
  )
  const revenueAccountId = await findMappedAccountId(
    schedule.organizationId,
    schedule.legalEntityId,
    'RENTAL_REVENUE',
  )
  if (!arAccountId || !revenueAccountId) {
    throw conflict('Map ACCOUNTS_RECEIVABLE and RENTAL_REVENUE before recognizing accrual revenue.')
  }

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
      lines: [
        { accountId: arAccountId, debit: preview.amount, credit: '0.00', description: 'Accrued rental receivable' },
        { accountId: revenueAccountId, debit: '0.00', credit: preview.amount, description: 'Earned rental revenue' },
      ],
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
    amount: preview.amount,
    journalId: postedJournalId,
    status: recognitionStatus,
    createdBy: ctx.userId,
  })

  const recognizedAmount = addMoney(schedule.recognizedAmount, preview.amount)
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
    metadata: { amount: preview.amount, days: preview.days, recognitionId: recognition.id, journalId: postedJournalId },
    meta,
  })

  return getAccrualSchedule(ctx, schedule.id)
}
