import {
  DEFAULT_CURRENCY,
  JOURNAL_TYPES,
  RECURRING_JOURNAL_FREQUENCIES,
  RECURRING_JOURNAL_STATUSES,
  SOURCE_MODULES,
  type JournalType,
  type RecurringJournalFrequency,
  type RecurringJournalStatus,
} from '../../constants/accounting.js'
import { PERMISSIONS } from '../../constants/permissions.js'
import { toPublicEnum } from '../../constants/vehicles.js'
import {
  findRecurringTemplateById,
  insertRecurringTemplate,
  listDueRecurringTemplates,
  listRecurringTemplates,
  updateRecurringTemplate,
} from '../../repositories/accounting/recurring-journal.repository.js'
import type { AccessContext, RequestMeta } from '../../types/access.js'
import { normalizeMoney } from '../../utils/money.js'
import { conflict, invalidField, notFound } from '../../utils/httpErrors.js'
import { resolvePagination, toPaginated } from '../../utils/pagination.js'
import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES, recordAuditEvent } from '../audit/audit.service.js'
import { assertPermission, hasBranchAccess } from '../authorization/authorization.service.js'
import {
  buildRecurringRunSourceKey,
  nextMonthlyRunDate,
  toOccurrenceDayKey,
} from './accounting-control-rules.js'
import { isJournalBalanced, journalDifference, sumCredits, sumDebits, validateJournalLineAmounts } from './accounting-rules.js'
import { resolveAccountingOrganization } from './accounting-access.js'
import { assertAccountingPostingScope } from './architecture.service.js'
import { createJournalDraft, postJournal, type JournalLineBody } from './posting.service.js'

export type RecurringTemplateBody = {
  organizationId?: string
  legalEntityId: string
  branchId: string
  name: string
  description: string
  journalType?: string
  frequency?: string
  dayOfMonth?: number
  currency?: string
  autoPost?: boolean
  nextRunDate: Date
  lines: JournalLineBody[]
}

function toResource(template: NonNullable<Awaited<ReturnType<typeof findRecurringTemplateById>>>) {
  return {
    id: template.id,
    organizationId: template.organizationId,
    legalEntityId: template.legalEntityId,
    branchId: template.branchId,
    name: template.name,
    description: template.description,
    journalType: toPublicEnum(template.journalType),
    frequency: toPublicEnum(template.frequency),
    dayOfMonth: template.dayOfMonth,
    currency: template.currency,
    lines: template.lines,
    nextRunDate: template.nextRunDate.toISOString(),
    lastRunAt: template.lastRunAt?.toISOString(),
    lastJournalId: template.lastJournalId,
    autoPost: template.autoPost,
    status: toPublicEnum(template.status),
    createdAt: template.createdAt.toISOString(),
    updatedAt: template.updatedAt.toISOString(),
  }
}

function validateTemplateLines(lines: JournalLineBody[]) {
  if (lines.length < 2) throw invalidField('lines', 'At least two journal lines are required.')
  const resolved = lines.map((line, index) => {
    const debit = normalizeMoney(line.debit ?? '0.00')
    const credit = normalizeMoney(line.credit ?? '0.00')
    const issue = validateJournalLineAmounts({ debit, credit })
    if (issue === 'BOTH_DEBIT_AND_CREDIT') {
      throw invalidField(`lines.${index}`, 'A line cannot have both debit and credit.')
    }
    if (issue === 'ZERO_LINE' || issue === 'INVALID_AMOUNT') {
      throw invalidField(`lines.${index}`, 'Each line needs a positive debit or credit amount.')
    }
    return { ...line, debit, credit }
  })
  if (!isJournalBalanced(resolved)) {
    throw invalidField('lines', `Template lines are not balanced. Difference ${journalDifference(resolved)}.`)
  }
  return resolved
}

export async function listRecurringJournalTemplates(ctx: AccessContext, query: Record<string, unknown>) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_VIEW)
  const organizationId = resolveAccountingOrganization(ctx, query.organizationId as string | undefined)
  const pagination = resolvePagination(query)
  const page = await listRecurringTemplates({
    organizationId,
    legalEntityId: query.legalEntityId as string | undefined,
    status: query.status
      ? (String(query.status).toUpperCase() as RecurringJournalStatus)
      : undefined,
    skip: pagination.skip,
    take: pagination.take,
  })
  return toPaginated(page.items.map(toResource), pagination.page, pagination.limit, page.total)
}

export async function getRecurringJournalTemplate(ctx: AccessContext, id: string) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_VIEW)
  const template = await findRecurringTemplateById(id)
  if (!template) throw notFound('Recurring journal template was not found.')
  resolveAccountingOrganization(ctx, template.organizationId)
  return toResource(template)
}

export async function createRecurringJournalTemplate(
  ctx: AccessContext,
  body: RecurringTemplateBody,
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_CREATE)
  const organizationId = resolveAccountingOrganization(ctx, body.organizationId)
  if (!hasBranchAccess(ctx, body.branchId, organizationId)) throw notFound('Branch was not found.')
  await assertAccountingPostingScope(ctx, {
    organizationId,
    legalEntityId: body.legalEntityId,
    branchId: body.branchId,
  })

  const journalType = (body.journalType ?? JOURNAL_TYPES.GENERAL).toUpperCase() as JournalType
  if (!(Object.values(JOURNAL_TYPES) as string[]).includes(journalType)) {
    throw invalidField('journalType', 'Unsupported journal type.')
  }
  if (journalType === JOURNAL_TYPES.OPENING_BALANCE || journalType === JOURNAL_TYPES.REVERSAL) {
    throw invalidField('journalType', 'Opening balance and reversal types cannot be recurring.')
  }

  const frequency = (body.frequency ?? RECURRING_JOURNAL_FREQUENCIES.MONTHLY).toUpperCase() as RecurringJournalFrequency
  if (!(Object.values(RECURRING_JOURNAL_FREQUENCIES) as string[]).includes(frequency)) {
    throw invalidField('frequency', 'Unsupported recurring frequency.')
  }

  const lines = validateTemplateLines(body.lines)
  const template = await insertRecurringTemplate({
    organizationId,
    legalEntityId: body.legalEntityId,
    branchId: body.branchId,
    name: body.name.trim(),
    description: body.description.trim(),
    journalType,
    frequency,
    dayOfMonth: body.dayOfMonth ?? 1,
    currency: (body.currency ?? DEFAULT_CURRENCY).toUpperCase(),
    lines: lines.map((line) => ({
      accountId: line.accountId,
      debit: line.debit!,
      credit: line.credit!,
      description: line.description,
    })),
    nextRunDate: body.nextRunDate,
    autoPost: Boolean(body.autoPost),
    status: RECURRING_JOURNAL_STATUSES.ACTIVE,
    createdBy: ctx.userId,
  })

  await recordAuditEvent({
    action: AUDIT_ACTIONS.JOURNAL_CREATE,
    entityType: AUDIT_ENTITY_TYPES.JOURNAL,
    entityId: template.id,
    actorUserId: ctx.userId,
    organizationId,
    branchId: body.branchId,
    metadata: {
      kind: 'recurring_template',
      name: template.name,
      totalDebit: sumDebits(lines),
      totalCredit: sumCredits(lines),
    },
    meta,
  })
  return toResource(template)
}

export async function setRecurringJournalStatus(
  ctx: AccessContext,
  id: string,
  status: string,
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_EDIT)
  const template = await findRecurringTemplateById(id)
  if (!template) throw notFound('Recurring journal template was not found.')
  resolveAccountingOrganization(ctx, template.organizationId)
  const next = status.toUpperCase() as RecurringJournalStatus
  if (!(Object.values(RECURRING_JOURNAL_STATUSES) as string[]).includes(next)) {
    throw invalidField('status', 'Unsupported recurring status.')
  }
  const updated = await updateRecurringTemplate(id, { status: next, updatedBy: ctx.userId })
  if (!updated) throw conflict('Recurring template could not be updated.')
  await recordAuditEvent({
    action: AUDIT_ACTIONS.JOURNAL_UPDATE,
    entityType: AUDIT_ENTITY_TYPES.JOURNAL,
    entityId: updated.id,
    actorUserId: ctx.userId,
    organizationId: updated.organizationId,
    branchId: updated.branchId,
    metadata: { kind: 'recurring_template_status', status: next },
    meta,
  })
  return toResource(updated)
}

/**
 * Run one occurrence through the central posting engine (draft → optional post/approval).
 * Idempotent via recurring:{templateId}:{occurrenceDay}.
 */
export async function runRecurringJournalTemplate(
  ctx: AccessContext,
  id: string,
  body: { accountingDate?: Date; force?: boolean } | undefined,
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_CREATE)
  const template = await findRecurringTemplateById(id)
  if (!template) throw notFound('Recurring journal template was not found.')
  resolveAccountingOrganization(ctx, template.organizationId)
  if (template.status !== RECURRING_JOURNAL_STATUSES.ACTIVE && !body?.force) {
    throw conflict('Only active recurring templates can be run.')
  }

  const accountingDate = body?.accountingDate ?? template.nextRunDate
  const occurrenceKey = toOccurrenceDayKey(accountingDate)
  const sourceKey = buildRecurringRunSourceKey(template.id, occurrenceKey)

  const draft = await createJournalDraft(
    ctx,
    {
      organizationId: template.organizationId,
      legalEntityId: template.legalEntityId,
      branchId: template.branchId,
      journalType: template.journalType,
      accountingDate,
      description: `${template.name} (${occurrenceKey})`,
      reference: `REC-${template.id.slice(-6)}-${occurrenceKey}`,
      currency: template.currency,
      sourceModule: SOURCE_MODULES.ACCOUNTING,
      sourceType: 'RECURRING_JOURNAL',
      sourceId: template.id,
      sourceIdempotencyKey: sourceKey,
      lines: template.lines.map((line) => ({
        accountId: line.accountId,
        debit: line.debit,
        credit: line.credit,
        description: line.description ?? template.description,
      })),
    },
    meta,
  )

  let journal = draft
  if (template.autoPost) {
    journal = await postJournal(ctx, String((draft as { id: string }).id), meta)
  }

  const nextRun =
    template.frequency === RECURRING_JOURNAL_FREQUENCIES.PERIOD_END
      ? nextMonthlyRunDate(accountingDate, 28)
      : nextMonthlyRunDate(accountingDate, template.dayOfMonth)

  const updated = await updateRecurringTemplate(template.id, {
    lastRunAt: new Date(),
    lastJournalId: String((journal as { id: string }).id),
    nextRunDate: nextRun,
    updatedBy: ctx.userId,
  })

  return {
    template: updated ? toResource(updated) : toResource(template),
    journal,
  }
}

export async function runDueRecurringJournals(ctx: AccessContext, query: Record<string, unknown>, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_CREATE)
  const organizationId = resolveAccountingOrganization(ctx, query.organizationId as string | undefined)
  const asOf = query.asOf instanceof Date ? query.asOf : new Date()
  const due = await listDueRecurringTemplates(organizationId, asOf, 50)
  const results = []
  for (const template of due) {
    results.push(await runRecurringJournalTemplate(ctx, template.id, { accountingDate: template.nextRunDate }, meta))
  }
  return { ran: results.length, results }
}
