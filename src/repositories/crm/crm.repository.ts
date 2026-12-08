import type { FilterQuery, SortOrder } from 'mongoose'
import {
  COMMISSION_STATUSES,
  CRM_QUOTE_STATUSES,
  FOLLOWUP_STATUSES,
  LEAD_STAGES,
  type CommissionStatus,
  type CrmQuoteSortField,
  type CrmQuoteStatus,
  type FollowupStatus,
  type LeadSortField,
  type LeadSource,
  type LeadStage,
} from '../../constants/crm.js'
import { rethrowDatabaseError } from '../../exceptions/mongooseError.js'
import {
  CrmCommission,
  CrmCounter,
  CrmFollowup,
  CrmLead,
  CrmQuote,
  CrmSalesTarget,
} from '../../models/crm.model.js'
import { escapeRegex, toObjectId } from '../object-id.js'

function oid(value?: string) {
  return value ? toObjectId(value) : undefined
}

function sid(value: { toString(): string } | undefined | null): string | undefined {
  return value ? value.toString() : undefined
}

type LeanId = { _id: { toString(): string }; toString(): string }

export type LeadRecord = {
  id: string
  organizationId: string
  legalEntityId: string
  branchId: string
  leadNumber: string
  stage: LeadStage
  source: LeadSource
  contactName: string
  email?: string
  phone?: string
  companyName?: string
  customerId?: string
  ownerUserId?: string
  currency: string
  expectedValue?: string
  notes?: string
  lostReason?: string
  websiteReady: boolean
  externalReference?: string
  createdBy: string
  createdAt: Date
  updatedAt: Date
}

export type QuoteLine = {
  description: string
  quantity: number
  unitAmount: string
  totalAmount: string
}

export type CrmQuoteRecord = {
  id: string
  organizationId: string
  legalEntityId: string
  branchId: string
  leadId: string
  quoteNumber: string
  status: CrmQuoteStatus
  currency: string
  lines: QuoteLine[]
  totalAmount: string
  validUntil?: Date
  notes?: string
  postsJournalOnAccept: boolean
  sentAt?: Date
  acceptedAt?: Date
  acceptedBy?: string
  rejectedAt?: Date
  rejectionReason?: string
  bookingId?: string
  createdBy: string
  createdAt: Date
  updatedAt: Date
}

export type FollowupRecord = {
  id: string
  organizationId: string
  legalEntityId: string
  branchId: string
  leadId: string
  status: FollowupStatus
  dueAt: Date
  notes: string
  assignedUserId?: string
  completedAt?: Date
  createdBy: string
  createdAt: Date
  updatedAt: Date
}

export type SalesTargetRecord = {
  id: string
  organizationId: string
  legalEntityId: string
  branchId: string
  periodKey: string
  ownerUserId: string
  currency: string
  targetAmount: string
  notes?: string
  createdBy: string
  createdAt: Date
  updatedAt: Date
}

export type CommissionRecord = {
  id: string
  organizationId: string
  legalEntityId: string
  branchId: string
  leadId: string
  quoteId?: string
  ownerUserId: string
  currency: string
  amount: string
  status: CommissionStatus
  notes?: string
  isJournalEntry: boolean
  createdBy: string
  createdAt: Date
  updatedAt: Date
}

function toLead(doc: Record<string, unknown>): LeadRecord {
  const id = (doc._id as LeanId).toString()
  return {
    id,
    organizationId: String(doc.organizationId),
    legalEntityId: String(doc.legalEntityId),
    branchId: String(doc.branchId),
    leadNumber: String(doc.leadNumber),
    stage: doc.stage as LeadStage,
    source: doc.source as LeadSource,
    contactName: String(doc.contactName),
    email: doc.email ? String(doc.email) : undefined,
    phone: doc.phone ? String(doc.phone) : undefined,
    companyName: doc.companyName ? String(doc.companyName) : undefined,
    customerId: sid(doc.customerId as LeanId | undefined),
    ownerUserId: sid(doc.ownerUserId as LeanId | undefined),
    currency: String(doc.currency ?? 'AED'),
    expectedValue: doc.expectedValue ? String(doc.expectedValue) : undefined,
    notes: doc.notes ? String(doc.notes) : undefined,
    lostReason: doc.lostReason ? String(doc.lostReason) : undefined,
    websiteReady: Boolean(doc.websiteReady),
    externalReference: doc.externalReference ? String(doc.externalReference) : undefined,
    createdBy: String(doc.createdBy),
    createdAt: doc.createdAt as Date,
    updatedAt: doc.updatedAt as Date,
  }
}

function toQuote(doc: Record<string, unknown>): CrmQuoteRecord {
  const lines = (doc.lines as QuoteLine[] | undefined) ?? []
  return {
    id: (doc._id as LeanId).toString(),
    organizationId: String(doc.organizationId),
    legalEntityId: String(doc.legalEntityId),
    branchId: String(doc.branchId),
    leadId: String(doc.leadId),
    quoteNumber: String(doc.quoteNumber),
    status: doc.status as CrmQuoteStatus,
    currency: String(doc.currency),
    lines: lines.map((line) => ({
      description: line.description,
      quantity: Number(line.quantity),
      unitAmount: String(line.unitAmount),
      totalAmount: String(line.totalAmount),
    })),
    totalAmount: String(doc.totalAmount),
    validUntil: doc.validUntil as Date | undefined,
    notes: doc.notes ? String(doc.notes) : undefined,
    postsJournalOnAccept: Boolean(doc.postsJournalOnAccept),
    sentAt: doc.sentAt as Date | undefined,
    acceptedAt: doc.acceptedAt as Date | undefined,
    acceptedBy: sid(doc.acceptedBy as LeanId | undefined),
    rejectedAt: doc.rejectedAt as Date | undefined,
    rejectionReason: doc.rejectionReason ? String(doc.rejectionReason) : undefined,
    bookingId: sid(doc.bookingId as LeanId | undefined),
    createdBy: String(doc.createdBy),
    createdAt: doc.createdAt as Date,
    updatedAt: doc.updatedAt as Date,
  }
}

function toFollowup(doc: Record<string, unknown>): FollowupRecord {
  return {
    id: (doc._id as LeanId).toString(),
    organizationId: String(doc.organizationId),
    legalEntityId: String(doc.legalEntityId),
    branchId: String(doc.branchId),
    leadId: String(doc.leadId),
    status: doc.status as FollowupStatus,
    dueAt: doc.dueAt as Date,
    notes: String(doc.notes),
    assignedUserId: sid(doc.assignedUserId as LeanId | undefined),
    completedAt: doc.completedAt as Date | undefined,
    createdBy: String(doc.createdBy),
    createdAt: doc.createdAt as Date,
    updatedAt: doc.updatedAt as Date,
  }
}

function toTarget(doc: Record<string, unknown>): SalesTargetRecord {
  return {
    id: (doc._id as LeanId).toString(),
    organizationId: String(doc.organizationId),
    legalEntityId: String(doc.legalEntityId),
    branchId: String(doc.branchId),
    periodKey: String(doc.periodKey),
    ownerUserId: String(doc.ownerUserId),
    currency: String(doc.currency),
    targetAmount: String(doc.targetAmount),
    notes: doc.notes ? String(doc.notes) : undefined,
    createdBy: String(doc.createdBy),
    createdAt: doc.createdAt as Date,
    updatedAt: doc.updatedAt as Date,
  }
}

function toCommission(doc: Record<string, unknown>): CommissionRecord {
  return {
    id: (doc._id as LeanId).toString(),
    organizationId: String(doc.organizationId),
    legalEntityId: String(doc.legalEntityId),
    branchId: String(doc.branchId),
    leadId: String(doc.leadId),
    quoteId: sid(doc.quoteId as LeanId | undefined),
    ownerUserId: String(doc.ownerUserId),
    currency: String(doc.currency),
    amount: String(doc.amount),
    status: doc.status as CommissionStatus,
    notes: doc.notes ? String(doc.notes) : undefined,
    isJournalEntry: Boolean(doc.isJournalEntry),
    createdBy: String(doc.createdBy),
    createdAt: doc.createdAt as Date,
    updatedAt: doc.updatedAt as Date,
  }
}

export async function allocateCrmNumber(
  organizationId: string,
  name: 'lead' | 'quote',
  prefix: string,
): Promise<string> {
  const orgId = toObjectId(organizationId)
  if (!orgId) throw new Error('organizationId is required')
  const counter = await CrmCounter.findOneAndUpdate(
    { organizationId: orgId, name },
    { $inc: { seq: 1 } },
    { upsert: true, new: true },
  ).lean()
  const seq = Number(counter?.seq ?? 1)
  return `${prefix}-${String(seq).padStart(5, '0')}`
}

export async function insertLead(input: {
  organizationId: string
  legalEntityId: string
  branchId: string
  leadNumber: string
  stage?: LeadStage
  source: LeadSource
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
  createdBy: string
}): Promise<LeadRecord> {
  try {
    const doc = await CrmLead.create({
      organizationId: oid(input.organizationId),
      legalEntityId: oid(input.legalEntityId),
      branchId: oid(input.branchId),
      leadNumber: input.leadNumber,
      stage: input.stage ?? LEAD_STAGES.NEW,
      source: input.source,
      contactName: input.contactName,
      email: input.email,
      phone: input.phone,
      companyName: input.companyName,
      customerId: oid(input.customerId),
      ownerUserId: oid(input.ownerUserId),
      currency: (input.currency ?? 'AED').toUpperCase(),
      expectedValue: input.expectedValue,
      notes: input.notes,
      websiteReady: Boolean(input.websiteReady),
      externalReference: input.externalReference,
      createdBy: oid(input.createdBy),
    })
    return toLead(doc.toObject() as Record<string, unknown>)
  } catch (error) {
    rethrowDatabaseError(error, 'The lead could not be saved.')
  }
}

export async function findLeadById(id: string): Promise<LeadRecord | null> {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const doc = await CrmLead.findById(objectId).lean()
  return doc ? toLead(doc as Record<string, unknown>) : null
}

export async function updateLead(
  id: string,
  organizationId: string,
  patch: Record<string, unknown>,
): Promise<LeadRecord | null> {
  const objectId = toObjectId(id)
  const orgId = toObjectId(organizationId)
  if (!objectId || !orgId) return null
  const $set: Record<string, unknown> = { ...patch }
  if (typeof patch.customerId === 'string') $set.customerId = oid(patch.customerId)
  if (typeof patch.ownerUserId === 'string') $set.ownerUserId = oid(patch.ownerUserId)
  if (patch.customerId === null) $set.customerId = undefined
  const doc = await CrmLead.findOneAndUpdate(
    { _id: objectId, organizationId: orgId },
    { $set },
    { new: true },
  ).lean()
  return doc ? toLead(doc as Record<string, unknown>) : null
}

export async function listLeads(input: {
  organizationId: string
  branchIds?: string[]
  legalEntityIds?: string[]
  skip: number
  take: number
  search?: string
  stage?: LeadStage
  source?: LeadSource
  branchId?: string
  ownerUserId?: string
  customerId?: string
  sort: LeadSortField
  order?: 'asc' | 'desc'
}): Promise<{ items: LeadRecord[]; total: number }> {
  const organizationId = toObjectId(input.organizationId)
  if (!organizationId) return { items: [], total: 0 }
  const filter: FilterQuery<unknown> = { organizationId }
  if (input.branchIds) {
    filter.branchId = { $in: input.branchIds.map((id) => toObjectId(id)).filter(Boolean) }
  }
  if (input.legalEntityIds) {
    filter.legalEntityId = { $in: input.legalEntityIds.map((id) => toObjectId(id)).filter(Boolean) }
  }
  if (input.branchId) filter.branchId = oid(input.branchId)
  if (input.stage) filter.stage = input.stage
  if (input.source) filter.source = input.source
  if (input.ownerUserId) filter.ownerUserId = oid(input.ownerUserId)
  if (input.customerId) filter.customerId = oid(input.customerId)
  if (input.search) {
    const rx = { $regex: escapeRegex(input.search), $options: 'i' }
    filter.$or = [
      { leadNumber: rx },
      { contactName: rx },
      { companyName: rx },
      { email: rx },
      { phone: rx },
      { externalReference: rx },
    ]
  }
  const sort: Record<string, SortOrder> = { [input.sort]: input.order === 'asc' ? 1 : -1 }
  const [items, total] = await Promise.all([
    CrmLead.find(filter).sort(sort).skip(input.skip).limit(input.take).lean(),
    CrmLead.countDocuments(filter),
  ])
  return { items: items.map((doc) => toLead(doc as Record<string, unknown>)), total }
}

export async function insertQuote(input: {
  organizationId: string
  legalEntityId: string
  branchId: string
  leadId: string
  quoteNumber: string
  currency: string
  lines: QuoteLine[]
  totalAmount: string
  validUntil?: Date
  notes?: string
  createdBy: string
}): Promise<CrmQuoteRecord> {
  try {
    const doc = await CrmQuote.create({
      organizationId: oid(input.organizationId),
      legalEntityId: oid(input.legalEntityId),
      branchId: oid(input.branchId),
      leadId: oid(input.leadId),
      quoteNumber: input.quoteNumber,
      status: CRM_QUOTE_STATUSES.DRAFT,
      currency: input.currency.toUpperCase(),
      lines: input.lines,
      totalAmount: input.totalAmount,
      validUntil: input.validUntil,
      notes: input.notes,
      postsJournalOnAccept: false,
      createdBy: oid(input.createdBy),
    })
    return toQuote(doc.toObject() as Record<string, unknown>)
  } catch (error) {
    rethrowDatabaseError(error, 'The quote could not be saved.')
  }
}

export async function findQuoteById(id: string): Promise<CrmQuoteRecord | null> {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const doc = await CrmQuote.findById(objectId).lean()
  return doc ? toQuote(doc as Record<string, unknown>) : null
}

export async function listQuotesForLead(leadId: string): Promise<CrmQuoteRecord[]> {
  const id = toObjectId(leadId)
  if (!id) return []
  const docs = await CrmQuote.find({ leadId: id }).sort({ createdAt: -1 }).lean()
  return docs.map((doc) => toQuote(doc as Record<string, unknown>))
}

export async function listQuotes(input: {
  organizationId: string
  branchIds?: string[]
  legalEntityIds?: string[]
  skip: number
  take: number
  search?: string
  status?: CrmQuoteStatus
  leadId?: string
  branchId?: string
  sort: CrmQuoteSortField
  order?: 'asc' | 'desc'
}): Promise<{ items: CrmQuoteRecord[]; total: number }> {
  const organizationId = toObjectId(input.organizationId)
  if (!organizationId) return { items: [], total: 0 }
  const filter: FilterQuery<unknown> = { organizationId }
  if (input.branchIds) {
    filter.branchId = { $in: input.branchIds.map((id) => toObjectId(id)).filter(Boolean) }
  }
  if (input.legalEntityIds) {
    filter.legalEntityId = { $in: input.legalEntityIds.map((id) => toObjectId(id)).filter(Boolean) }
  }
  if (input.branchId) filter.branchId = oid(input.branchId)
  if (input.status) filter.status = input.status
  if (input.leadId) filter.leadId = oid(input.leadId)
  if (input.search) {
    filter.quoteNumber = { $regex: escapeRegex(input.search), $options: 'i' }
  }
  const sort: Record<string, SortOrder> = { [input.sort]: input.order === 'asc' ? 1 : -1 }
  const [items, total] = await Promise.all([
    CrmQuote.find(filter).sort(sort).skip(input.skip).limit(input.take).lean(),
    CrmQuote.countDocuments(filter),
  ])
  return { items: items.map((doc) => toQuote(doc as Record<string, unknown>)), total }
}

export async function transitionQuote(
  id: string,
  from: CrmQuoteStatus,
  to: CrmQuoteStatus,
  meta: Record<string, unknown> = {},
): Promise<CrmQuoteRecord | null> {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const $set: Record<string, unknown> = { status: to, ...meta }
  if (typeof meta.acceptedBy === 'string') $set.acceptedBy = oid(meta.acceptedBy as string)
  const doc = await CrmQuote.findOneAndUpdate(
    { _id: objectId, status: from },
    { $set },
    { new: true },
  ).lean()
  return doc ? toQuote(doc as Record<string, unknown>) : null
}

export async function insertFollowup(input: {
  organizationId: string
  legalEntityId: string
  branchId: string
  leadId: string
  dueAt: Date
  notes: string
  assignedUserId?: string
  createdBy: string
}): Promise<FollowupRecord> {
  const doc = await CrmFollowup.create({
    organizationId: oid(input.organizationId),
    legalEntityId: oid(input.legalEntityId),
    branchId: oid(input.branchId),
    leadId: oid(input.leadId),
    status: FOLLOWUP_STATUSES.OPEN,
    dueAt: input.dueAt,
    notes: input.notes,
    assignedUserId: oid(input.assignedUserId),
    createdBy: oid(input.createdBy),
  })
  return toFollowup(doc.toObject() as Record<string, unknown>)
}

export async function listFollowupsForLead(leadId: string): Promise<FollowupRecord[]> {
  const id = toObjectId(leadId)
  if (!id) return []
  const docs = await CrmFollowup.find({ leadId: id }).sort({ dueAt: 1 }).lean()
  return docs.map((doc) => toFollowup(doc as Record<string, unknown>))
}

export async function findFollowupById(id: string): Promise<FollowupRecord | null> {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const doc = await CrmFollowup.findById(objectId).lean()
  return doc ? toFollowup(doc as Record<string, unknown>) : null
}

export async function transitionFollowup(
  id: string,
  from: FollowupStatus,
  to: FollowupStatus,
  meta: Record<string, unknown> = {},
): Promise<FollowupRecord | null> {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const doc = await CrmFollowup.findOneAndUpdate(
    { _id: objectId, status: from },
    { $set: { status: to, ...meta } },
    { new: true },
  ).lean()
  return doc ? toFollowup(doc as Record<string, unknown>) : null
}

export async function upsertSalesTarget(input: {
  organizationId: string
  legalEntityId: string
  branchId: string
  periodKey: string
  ownerUserId: string
  currency: string
  targetAmount: string
  notes?: string
  createdBy: string
}): Promise<SalesTargetRecord> {
  try {
    const doc = await CrmSalesTarget.findOneAndUpdate(
      {
        organizationId: oid(input.organizationId),
        ownerUserId: oid(input.ownerUserId),
        periodKey: input.periodKey,
      },
      {
        $set: {
          legalEntityId: oid(input.legalEntityId),
          branchId: oid(input.branchId),
          currency: input.currency.toUpperCase(),
          targetAmount: input.targetAmount,
          notes: input.notes,
        },
        $setOnInsert: {
          createdBy: oid(input.createdBy),
        },
      },
      { upsert: true, new: true },
    ).lean()
    return toTarget(doc as Record<string, unknown>)
  } catch (error) {
    rethrowDatabaseError(error, 'The sales target could not be saved.')
  }
}

export async function listSalesTargets(input: {
  organizationId: string
  branchIds?: string[]
  skip: number
  take: number
  periodKey?: string
  ownerUserId?: string
  branchId?: string
}): Promise<{ items: SalesTargetRecord[]; total: number }> {
  const organizationId = toObjectId(input.organizationId)
  if (!organizationId) return { items: [], total: 0 }
  const filter: FilterQuery<unknown> = { organizationId }
  if (input.branchIds) {
    filter.branchId = { $in: input.branchIds.map((id) => toObjectId(id)).filter(Boolean) }
  }
  if (input.branchId) filter.branchId = oid(input.branchId)
  if (input.periodKey) filter.periodKey = input.periodKey
  if (input.ownerUserId) filter.ownerUserId = oid(input.ownerUserId)
  const [items, total] = await Promise.all([
    CrmSalesTarget.find(filter).sort({ periodKey: -1 }).skip(input.skip).limit(input.take).lean(),
    CrmSalesTarget.countDocuments(filter),
  ])
  return { items: items.map((doc) => toTarget(doc as Record<string, unknown>)), total }
}

export async function insertCommission(input: {
  organizationId: string
  legalEntityId: string
  branchId: string
  leadId: string
  quoteId?: string
  ownerUserId: string
  currency: string
  amount: string
  notes?: string
  createdBy: string
}): Promise<CommissionRecord> {
  const doc = await CrmCommission.create({
    organizationId: oid(input.organizationId),
    legalEntityId: oid(input.legalEntityId),
    branchId: oid(input.branchId),
    leadId: oid(input.leadId),
    quoteId: oid(input.quoteId),
    ownerUserId: oid(input.ownerUserId),
    currency: input.currency.toUpperCase(),
    amount: input.amount,
    status: COMMISSION_STATUSES.ACCRUED,
    notes: input.notes,
    isJournalEntry: false,
    createdBy: oid(input.createdBy),
  })
  return toCommission(doc.toObject() as Record<string, unknown>)
}

export async function listCommissionsForLead(leadId: string): Promise<CommissionRecord[]> {
  const id = toObjectId(leadId)
  if (!id) return []
  const docs = await CrmCommission.find({ leadId: id }).sort({ createdAt: -1 }).lean()
  return docs.map((doc) => toCommission(doc as Record<string, unknown>))
}

export async function findCommissionByQuote(quoteId: string): Promise<CommissionRecord | null> {
  const id = toObjectId(quoteId)
  if (!id) return null
  const doc = await CrmCommission.findOne({ quoteId: id }).lean()
  return doc ? toCommission(doc as Record<string, unknown>) : null
}