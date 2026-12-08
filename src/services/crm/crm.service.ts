import {
  CRM_QUOTE_STATUSES,
  DEFAULT_CRM_CURRENCY,
  FOLLOWUP_STATUSES,
  LEAD_SOURCES,
  LEAD_STAGES,
  type CrmQuoteStatus,
  type LeadSource,
  type LeadStage,
} from '../../constants/crm.js'
import { PERMISSIONS } from '../../constants/permissions.js'
import { toPublicEnum } from '../../constants/vehicles.js'
import {
  allocateCrmNumber,
  findCommissionByQuote,
  findFollowupById,
  insertCommission,
  insertFollowup,
  insertLead,
  insertQuote,
  listCommissionsForLead,
  listFollowupsForLead,
  listLeads,
  listQuotes,
  listQuotesForLead,
  listSalesTargets,
  transitionFollowup,
  transitionQuote,
  updateLead,
  upsertSalesTarget,
  type LeadRecord,
} from '../../repositories/crm/crm.repository.js'
import { findBranchById } from '../../repositories/branches/branch.repository.js'
import type { AccessContext, RequestMeta } from '../../types/access.js'
import { conflict, invalidField, notFound } from '../../utils/httpErrors.js'
import { normalizeMoney } from '../../utils/money.js'
import { resolvePagination, toPaginated } from '../../utils/pagination.js'
import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES, recordAuditEvent } from '../audit/audit.service.js'
import {
  assertPermission,
  hasBranchAccess,
  hasOrganizationAccess,
} from '../authorization/authorization.service.js'
import { hasVehicleLegalEntityScope } from '../vehicles/vehicle-access.js'
import {
  canAccessLead,
  isOrganizationWide,
  loadAccessibleLead,
  loadAccessibleQuote,
  resolveCrmOrganization,
} from './crm-access.js'
import {
  canTransitionFollowup,
  canTransitionLead,
  canTransitionQuote,
  computeCommissionAmount,
  computeQuoteLineTotal,
  sumQuoteLines,
} from './crm-rules.js'
import {
  toCommissionResource,
  toFollowupResource,
  toLeadResource,
  toQuoteResource,
  toTargetResource,
  type LeadDetail,
} from './crm.mapper.js'

async function assertBranchScope(
  ctx: AccessContext,
  organizationId: string,
  branchId: string,
  legalEntityId?: string,
) {
  if (!hasOrganizationAccess(ctx, organizationId)) throw notFound('Organization was not found.')
  if (!hasBranchAccess(ctx, branchId, organizationId)) throw notFound('Branch was not found.')
  const branch = await findBranchById(branchId)
  if (!branch || branch.organizationId !== organizationId) throw notFound('Branch was not found.')
  const entityId = legalEntityId ?? branch.legalEntityId
  if (!entityId) throw invalidField('legalEntityId', 'Legal entity is required.')
  if (!hasVehicleLegalEntityScope(ctx, entityId, organizationId)) {
    throw notFound('Legal entity was not found.')
  }
  return { branch, legalEntityId: entityId }
}

async function leadDetail(lead: LeadRecord): Promise<LeadDetail> {
  const [quotes, followups, commissions] = await Promise.all([
    listQuotesForLead(lead.id),
    listFollowupsForLead(lead.id),
    listCommissionsForLead(lead.id),
  ])
  return {
    ...toLeadResource(lead),
    quotes: quotes.map(toQuoteResource),
    followups: followups.map(toFollowupResource),
    commissions: commissions.map(toCommissionResource),
  }
}

export async function listLeadDirectory(
  ctx: AccessContext,
  query: {
    page?: number
    pageSize?: number
    search?: string
    stage?: string
    source?: string
    branchId?: string
    ownerUserId?: string
    customerId?: string
    organizationId?: string
    sort?: string
    order?: 'asc' | 'desc'
  },
) {
  assertPermission(ctx, PERMISSIONS.CRM_LEAD_VIEW)
  const organizationId = resolveCrmOrganization(ctx, query.organizationId)
  const { skip, take, page, pageSize } = resolvePagination(query)
  const stage = query.stage?.toUpperCase() as LeadStage | undefined
  const source = query.source?.toUpperCase() as LeadSource | undefined
  if (stage && !(Object.values(LEAD_STAGES) as string[]).includes(stage)) {
    throw invalidField('stage', 'Unsupported lead stage.')
  }
  if (source && !(Object.values(LEAD_SOURCES) as string[]).includes(source)) {
    throw invalidField('source', 'Unsupported lead source.')
  }
  const result = await listLeads({
    organizationId,
    branchIds: isOrganizationWide(ctx) ? undefined : [...ctx.branchIds],
    legalEntityIds: isOrganizationWide(ctx) ? undefined : [...ctx.legalEntityIds],
    skip,
    take,
    search: query.search,
    stage,
    source,
    branchId: query.branchId,
    ownerUserId: query.ownerUserId,
    customerId: query.customerId,
    sort: (query.sort as 'leadNumber' | 'createdAt' | 'stage' | 'contactName' | 'expectedValue') ?? 'createdAt',
    order: query.order ?? 'desc',
  })
  return toPaginated(
    result.items.filter((row) => canAccessLead(ctx, row)).map(toLeadResource),
    result.total,
    page,
    pageSize,
  )
}

export async function getLead(ctx: AccessContext, id: string) {
  assertPermission(ctx, PERMISSIONS.CRM_LEAD_VIEW)
  const lead = await loadAccessibleLead(ctx, id)
  return leadDetail(lead)
}

export async function createLead(
  ctx: AccessContext,
  body: {
    organizationId?: string
    branchId: string
    legalEntityId?: string
    source?: string
    contactName: string
    email?: string
    phone?: string
    companyName?: string
    customerId?: string
    ownerUserId?: string
    currency?: string
    expectedValue?: string
    notes?: string
    websiteReady?: boolean
    externalReference?: string
  },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.CRM_LEAD_CREATE)
  const organizationId = resolveCrmOrganization(ctx, body.organizationId)
  const { legalEntityId } = await assertBranchScope(
    ctx,
    organizationId,
    body.branchId,
    body.legalEntityId,
  )
  const source = (body.source ?? LEAD_SOURCES.MANUAL).toUpperCase()
  if (!(Object.values(LEAD_SOURCES) as string[]).includes(source)) {
    throw invalidField('source', 'Unsupported lead source.')
  }
  if (body.expectedValue) {
    try {
      normalizeMoney(body.expectedValue)
    } catch {
      throw invalidField('expectedValue', 'Expected value must be a money amount.')
    }
  }
  const leadNumber = await allocateCrmNumber(organizationId, 'lead', 'LD')
  const lead = await insertLead({
    organizationId,
    legalEntityId,
    branchId: body.branchId,
    leadNumber,
    source: source as LeadSource,
    contactName: body.contactName.trim(),
    email: body.email?.trim(),
    phone: body.phone?.trim(),
    companyName: body.companyName?.trim(),
    customerId: body.customerId,
    ownerUserId: body.ownerUserId ?? ctx.userId,
    currency: body.currency ?? DEFAULT_CRM_CURRENCY,
    expectedValue: body.expectedValue ? normalizeMoney(body.expectedValue) : undefined,
    notes: body.notes,
    websiteReady: body.websiteReady,
    externalReference: body.externalReference?.trim(),
    createdBy: ctx.userId,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.CRM_LEAD_CREATE,
    entityType: AUDIT_ENTITY_TYPES.CRM_LEAD,
    entityId: lead.id,
    actorUserId: ctx.userId,
    organizationId,
    branchId: lead.branchId,
    metadata: { leadNumber, stage: lead.stage, source: lead.source },
    meta,
  })
  return leadDetail(lead)
}

export async function updateLeadFields(
  ctx: AccessContext,
  id: string,
  body: {
    contactName?: string
    email?: string
    phone?: string
    companyName?: string
    customerId?: string | null
    ownerUserId?: string
    currency?: string
    expectedValue?: string
    notes?: string
    websiteReady?: boolean
  },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.CRM_LEAD_UPDATE)
  const lead = await loadAccessibleLead(ctx, id)
  const patch: Record<string, unknown> = {}
  if (body.contactName !== undefined) patch.contactName = body.contactName.trim()
  if (body.email !== undefined) patch.email = body.email.trim() || undefined
  if (body.phone !== undefined) patch.phone = body.phone.trim() || undefined
  if (body.companyName !== undefined) patch.companyName = body.companyName.trim() || undefined
  if (body.customerId !== undefined) patch.customerId = body.customerId || null
  if (body.ownerUserId !== undefined) patch.ownerUserId = body.ownerUserId
  if (body.currency !== undefined) patch.currency = body.currency.toUpperCase()
  if (body.expectedValue !== undefined) {
    patch.expectedValue = body.expectedValue ? normalizeMoney(body.expectedValue) : undefined
  }
  if (body.notes !== undefined) patch.notes = body.notes
  if (body.websiteReady !== undefined) patch.websiteReady = body.websiteReady
  const saved = await updateLead(lead.id, lead.organizationId, patch)
  if (!saved) throw conflict('Lead could not be updated.')
  await recordAuditEvent({
    action: AUDIT_ACTIONS.CRM_LEAD_UPDATE,
    entityType: AUDIT_ENTITY_TYPES.CRM_LEAD,
    entityId: lead.id,
    actorUserId: ctx.userId,
    organizationId: lead.organizationId,
    branchId: lead.branchId,
    metadata: { fields: Object.keys(patch) },
    meta,
  })
  return leadDetail(saved)
}

export async function moveLeadStage(
  ctx: AccessContext,
  id: string,
  stageInput: string,
  lostReason: string | undefined,
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.CRM_LEAD_UPDATE)
  const lead = await loadAccessibleLead(ctx, id)
  const stage = stageInput.toUpperCase() as LeadStage
  if (!(Object.values(LEAD_STAGES) as string[]).includes(stage)) {
    throw invalidField('stage', 'Unsupported lead stage.')
  }
  if (!canTransitionLead(lead.stage, stage)) {
    throw invalidField(
      'stage',
      `Lead cannot move from ${toPublicEnum(lead.stage)} to ${toPublicEnum(stage)}.`,
    )
  }
  if (stage === LEAD_STAGES.LOST && !lostReason?.trim()) {
    throw invalidField('lostReason', 'A lost reason is required.')
  }
  const saved = await updateLead(lead.id, lead.organizationId, {
    stage,
    lostReason: stage === LEAD_STAGES.LOST ? lostReason?.trim() : undefined,
  })
  if (!saved) throw conflict('Lead stage could not be updated.')
  await recordAuditEvent({
    action: AUDIT_ACTIONS.CRM_LEAD_STAGE,
    entityType: AUDIT_ENTITY_TYPES.CRM_LEAD,
    entityId: lead.id,
    actorUserId: ctx.userId,
    organizationId: lead.organizationId,
    branchId: lead.branchId,
    metadata: { from: lead.stage, to: stage },
    meta,
  })
  return leadDetail(saved)
}

export async function createCrmQuote(
  ctx: AccessContext,
  leadId: string,
  body: {
    currency?: string
    lines: Array<{ description: string; quantity: number; unitAmount: string }>
    validUntil?: Date
    notes?: string
  },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.CRM_QUOTE_CREATE)
  const lead = await loadAccessibleLead(ctx, leadId)
  if (lead.stage === LEAD_STAGES.LOST || lead.stage === LEAD_STAGES.DISQUALIFIED) {
    throw invalidField('stage', 'Quotes cannot be created on a closed lead.')
  }
  if (!body.lines?.length) throw invalidField('lines', 'At least one quote line is required.')
  const lines = body.lines.map((line) => {
    const unitAmount = normalizeMoney(line.unitAmount)
    const quantity = Number(line.quantity)
    if (!Number.isInteger(quantity) || quantity < 0) {
      throw invalidField('quantity', 'Quantity must be a non-negative integer.')
    }
    return {
      description: line.description.trim(),
      quantity,
      unitAmount,
      totalAmount: computeQuoteLineTotal(quantity, unitAmount),
    }
  })
  const totalAmount = sumQuoteLines(lines)
  const quoteNumber = await allocateCrmNumber(lead.organizationId, 'quote', 'QT')
  const quote = await insertQuote({
    organizationId: lead.organizationId,
    legalEntityId: lead.legalEntityId,
    branchId: lead.branchId,
    leadId: lead.id,
    quoteNumber,
    currency: (body.currency ?? lead.currency ?? DEFAULT_CRM_CURRENCY).toUpperCase(),
    lines,
    totalAmount,
    validUntil: body.validUntil,
    notes: body.notes,
    createdBy: ctx.userId,
  })
  if (lead.stage === LEAD_STAGES.NEW || lead.stage === LEAD_STAGES.CONTACTED || lead.stage === LEAD_STAGES.QUALIFIED) {
    await updateLead(lead.id, lead.organizationId, { stage: LEAD_STAGES.PROPOSAL })
  }
  await recordAuditEvent({
    action: AUDIT_ACTIONS.CRM_QUOTE_CREATE,
    entityType: AUDIT_ENTITY_TYPES.CRM_QUOTE,
    entityId: quote.id,
    actorUserId: ctx.userId,
    organizationId: lead.organizationId,
    branchId: lead.branchId,
    metadata: { quoteNumber, leadId: lead.id, totalAmount, postsJournalOnAccept: false },
    meta,
  })
  return toQuoteResource(quote)
}

export async function listCrmQuotes(
  ctx: AccessContext,
  query: {
    page?: number
    pageSize?: number
    search?: string
    status?: string
    leadId?: string
    branchId?: string
    organizationId?: string
    sort?: string
    order?: 'asc' | 'desc'
  },
) {
  assertPermission(ctx, PERMISSIONS.CRM_QUOTE_VIEW)
  const organizationId = resolveCrmOrganization(ctx, query.organizationId)
  const { skip, take, page, pageSize } = resolvePagination(query)
  const status = query.status?.toUpperCase() as CrmQuoteStatus | undefined
  if (status && !(Object.values(CRM_QUOTE_STATUSES) as string[]).includes(status)) {
    throw invalidField('status', 'Unsupported quote status.')
  }
  const result = await listQuotes({
    organizationId,
    branchIds: isOrganizationWide(ctx) ? undefined : [...ctx.branchIds],
    legalEntityIds: isOrganizationWide(ctx) ? undefined : [...ctx.legalEntityIds],
    skip,
    take,
    search: query.search,
    status,
    leadId: query.leadId,
    branchId: query.branchId,
    sort: (query.sort as 'quoteNumber' | 'createdAt' | 'status' | 'totalAmount') ?? 'createdAt',
    order: query.order ?? 'desc',
  })
  return toPaginated(result.items.map(toQuoteResource), result.total, page, pageSize)
}

export async function getCrmQuote(ctx: AccessContext, id: string) {
  assertPermission(ctx, PERMISSIONS.CRM_QUOTE_VIEW)
  const quote = await loadAccessibleQuote(ctx, id)
  return toQuoteResource(quote)
}

export async function sendCrmQuote(ctx: AccessContext, id: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.CRM_QUOTE_SEND)
  const quote = await loadAccessibleQuote(ctx, id)
  if (!canTransitionQuote(quote.status, CRM_QUOTE_STATUSES.SENT)) {
    throw invalidField('status', `Quote cannot be sent from ${toPublicEnum(quote.status)}.`)
  }
  const saved = await transitionQuote(quote.id, quote.status, CRM_QUOTE_STATUSES.SENT, {
    sentAt: new Date(),
  })
  if (!saved) throw conflict('Quote could not be sent.')
  await recordAuditEvent({
    action: AUDIT_ACTIONS.CRM_QUOTE_SEND,
    entityType: AUDIT_ENTITY_TYPES.CRM_QUOTE,
    entityId: quote.id,
    actorUserId: ctx.userId,
    organizationId: quote.organizationId,
    branchId: quote.branchId,
    metadata: { quoteNumber: quote.quoteNumber },
    meta,
  })
  return toQuoteResource(saved)
}

/**
 * D032 acceptance anchor: quote acceptance does NOT post a journal.
 * Updates CRM quote + optional soft commission accrual only.
 */
export async function acceptCrmQuote(ctx: AccessContext, id: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.CRM_QUOTE_ACCEPT)
  const quote = await loadAccessibleQuote(ctx, id)
  if (quote.status === CRM_QUOTE_STATUSES.ACCEPTED) return toQuoteResource(quote)
  if (!canTransitionQuote(quote.status, CRM_QUOTE_STATUSES.ACCEPTED)) {
    throw invalidField('status', `Quote cannot be accepted from ${toPublicEnum(quote.status)}.`)
  }
  if (quote.postsJournalOnAccept) {
    throw conflict('Misconfigured quote: journal posting on accept is forbidden.')
  }

  const saved = await transitionQuote(quote.id, quote.status, CRM_QUOTE_STATUSES.ACCEPTED, {
    acceptedAt: new Date(),
    acceptedBy: ctx.userId,
  })
  if (!saved) throw conflict('Quote could not be accepted.')

  const lead = await loadAccessibleLead(ctx, quote.leadId)
  if (canTransitionLead(lead.stage, LEAD_STAGES.WON) || lead.stage === LEAD_STAGES.PROPOSAL) {
    await updateLead(lead.id, lead.organizationId, { stage: LEAD_STAGES.WON })
  }

  const ownerUserId = lead.ownerUserId ?? ctx.userId
  const existingCommission = await findCommissionByQuote(quote.id)
  if (!existingCommission && ownerUserId) {
    await insertCommission({
      organizationId: quote.organizationId,
      legalEntityId: quote.legalEntityId,
      branchId: quote.branchId,
      leadId: quote.leadId,
      quoteId: quote.id,
      ownerUserId,
      currency: quote.currency,
      amount: computeCommissionAmount(quote.totalAmount),
      notes: 'CRM soft accrual on quote accept — not a journal entry.',
      createdBy: ctx.userId,
    })
  }

  await recordAuditEvent({
    action: AUDIT_ACTIONS.CRM_QUOTE_ACCEPT,
    entityType: AUDIT_ENTITY_TYPES.CRM_QUOTE,
    entityId: quote.id,
    actorUserId: ctx.userId,
    organizationId: quote.organizationId,
    branchId: quote.branchId,
    metadata: {
      quoteNumber: quote.quoteNumber,
      totalAmount: quote.totalAmount,
      postsJournal: false,
      journalPosted: false,
    },
    meta,
  })

  // Explicit non-posting: do not call emitAccountingSourceEvent / journal APIs here.
  return toQuoteResource(saved)
}

export async function rejectCrmQuote(
  ctx: AccessContext,
  id: string,
  reason: string,
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.CRM_QUOTE_UPDATE)
  const quote = await loadAccessibleQuote(ctx, id)
  if (!canTransitionQuote(quote.status, CRM_QUOTE_STATUSES.REJECTED)) {
    throw invalidField('status', `Quote cannot be rejected from ${toPublicEnum(quote.status)}.`)
  }
  const saved = await transitionQuote(quote.id, quote.status, CRM_QUOTE_STATUSES.REJECTED, {
    rejectedAt: new Date(),
    rejectionReason: reason.trim(),
  })
  if (!saved) throw conflict('Quote could not be rejected.')
  await recordAuditEvent({
    action: AUDIT_ACTIONS.CRM_QUOTE_REJECT,
    entityType: AUDIT_ENTITY_TYPES.CRM_QUOTE,
    entityId: quote.id,
    actorUserId: ctx.userId,
    organizationId: quote.organizationId,
    branchId: quote.branchId,
    metadata: { reason },
    meta,
  })
  return toQuoteResource(saved)
}

export async function createFollowup(
  ctx: AccessContext,
  leadId: string,
  body: { dueAt: Date; notes: string; assignedUserId?: string },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.CRM_FOLLOWUP_MANAGE)
  const lead = await loadAccessibleLead(ctx, leadId)
  const row = await insertFollowup({
    organizationId: lead.organizationId,
    legalEntityId: lead.legalEntityId,
    branchId: lead.branchId,
    leadId: lead.id,
    dueAt: body.dueAt,
    notes: body.notes.trim(),
    assignedUserId: body.assignedUserId ?? lead.ownerUserId ?? ctx.userId,
    createdBy: ctx.userId,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.CRM_FOLLOWUP_CREATE,
    entityType: AUDIT_ENTITY_TYPES.CRM_FOLLOWUP,
    entityId: row.id,
    actorUserId: ctx.userId,
    organizationId: lead.organizationId,
    branchId: lead.branchId,
    metadata: { leadId: lead.id, dueAt: body.dueAt.toISOString() },
    meta,
  })
  return toFollowupResource(row)
}

export async function completeFollowup(ctx: AccessContext, id: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.CRM_FOLLOWUP_MANAGE)
  const existing = await findFollowupById(id)
  if (!existing) throw notFound('Follow-up was not found.')
  await loadAccessibleLead(ctx, existing.leadId)
  if (!canTransitionFollowup(existing.status, FOLLOWUP_STATUSES.DONE)) {
    throw invalidField('status', `Follow-up cannot be completed from ${toPublicEnum(existing.status)}.`)
  }
  const saved = await transitionFollowup(existing.id, existing.status, FOLLOWUP_STATUSES.DONE, {
    completedAt: new Date(),
  })
  if (!saved) throw conflict('Follow-up could not be completed.')
  await recordAuditEvent({
    action: AUDIT_ACTIONS.CRM_FOLLOWUP_COMPLETE,
    entityType: AUDIT_ENTITY_TYPES.CRM_FOLLOWUP,
    entityId: existing.id,
    actorUserId: ctx.userId,
    organizationId: existing.organizationId,
    branchId: existing.branchId,
    metadata: {},
    meta,
  })
  return toFollowupResource(saved)
}

export async function saveSalesTarget(
  ctx: AccessContext,
  body: {
    organizationId?: string
    branchId: string
    legalEntityId?: string
    periodKey: string
    ownerUserId: string
    currency?: string
    targetAmount: string
    notes?: string
  },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.CRM_TARGET_MANAGE)
  const organizationId = resolveCrmOrganization(ctx, body.organizationId)
  const { legalEntityId } = await assertBranchScope(
    ctx,
    organizationId,
    body.branchId,
    body.legalEntityId,
  )
  if (!/^\d{4}-\d{2}$/.test(body.periodKey)) {
    throw invalidField('periodKey', 'Period must be YYYY-MM.')
  }
  const target = await upsertSalesTarget({
    organizationId,
    legalEntityId,
    branchId: body.branchId,
    periodKey: body.periodKey,
    ownerUserId: body.ownerUserId,
    currency: body.currency ?? DEFAULT_CRM_CURRENCY,
    targetAmount: normalizeMoney(body.targetAmount),
    notes: body.notes,
    createdBy: ctx.userId,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.CRM_TARGET_UPSERT,
    entityType: AUDIT_ENTITY_TYPES.CRM_TARGET,
    entityId: target.id,
    actorUserId: ctx.userId,
    organizationId,
    branchId: body.branchId,
    metadata: { periodKey: body.periodKey, ownerUserId: body.ownerUserId },
    meta,
  })
  return toTargetResource(target)
}

export async function listTargetDirectory(
  ctx: AccessContext,
  query: {
    page?: number
    pageSize?: number
    periodKey?: string
    ownerUserId?: string
    branchId?: string
    organizationId?: string
  },
) {
  assertPermission(ctx, PERMISSIONS.CRM_LEAD_VIEW)
  const organizationId = resolveCrmOrganization(ctx, query.organizationId)
  const { skip, take, page, pageSize } = resolvePagination(query)
  const result = await listSalesTargets({
    organizationId,
    branchIds: isOrganizationWide(ctx) ? undefined : [...ctx.branchIds],
    skip,
    take,
    periodKey: query.periodKey,
    ownerUserId: query.ownerUserId,
    branchId: query.branchId,
  })
  return toPaginated(result.items.map(toTargetResource), result.total, page, pageSize)
}
