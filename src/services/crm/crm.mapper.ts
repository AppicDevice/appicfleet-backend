import { toPublicEnum } from '../../constants/vehicles.js'
import type {
  CommissionRecord,
  CrmQuoteRecord,
  FollowupRecord,
  LeadRecord,
  SalesTargetRecord,
} from '../../repositories/crm/crm.repository.js'

export function toLeadResource(lead: LeadRecord) {
  return {
    id: lead.id,
    organizationId: lead.organizationId,
    legalEntityId: lead.legalEntityId,
    branchId: lead.branchId,
    leadNumber: lead.leadNumber,
    stage: toPublicEnum(lead.stage),
    source: toPublicEnum(lead.source),
    contactName: lead.contactName,
    email: lead.email,
    phone: lead.phone,
    companyName: lead.companyName,
    customerId: lead.customerId,
    ownerUserId: lead.ownerUserId,
    currency: lead.currency,
    expectedValue: lead.expectedValue,
    notes: lead.notes,
    lostReason: lead.lostReason,
    websiteReady: lead.websiteReady,
    externalReference: lead.externalReference,
    createdAt: lead.createdAt.toISOString(),
    updatedAt: lead.updatedAt.toISOString(),
  }
}

export function toQuoteResource(quote: CrmQuoteRecord) {
  return {
    id: quote.id,
    organizationId: quote.organizationId,
    legalEntityId: quote.legalEntityId,
    branchId: quote.branchId,
    leadId: quote.leadId,
    quoteNumber: quote.quoteNumber,
    status: toPublicEnum(quote.status),
    currency: quote.currency,
    lines: quote.lines,
    totalAmount: quote.totalAmount,
    validUntil: quote.validUntil?.toISOString(),
    notes: quote.notes,
    /** Always false — acceptance must never post a journal. */
    postsJournalOnAccept: false,
    sentAt: quote.sentAt?.toISOString(),
    acceptedAt: quote.acceptedAt?.toISOString(),
    acceptedBy: quote.acceptedBy,
    rejectedAt: quote.rejectedAt?.toISOString(),
    rejectionReason: quote.rejectionReason,
    bookingId: quote.bookingId,
    createdAt: quote.createdAt.toISOString(),
    updatedAt: quote.updatedAt.toISOString(),
  }
}

export function toFollowupResource(row: FollowupRecord) {
  return {
    id: row.id,
    organizationId: row.organizationId,
    legalEntityId: row.legalEntityId,
    branchId: row.branchId,
    leadId: row.leadId,
    status: toPublicEnum(row.status),
    dueAt: row.dueAt.toISOString(),
    notes: row.notes,
    assignedUserId: row.assignedUserId,
    completedAt: row.completedAt?.toISOString(),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

export function toTargetResource(row: SalesTargetRecord) {
  return {
    id: row.id,
    organizationId: row.organizationId,
    legalEntityId: row.legalEntityId,
    branchId: row.branchId,
    periodKey: row.periodKey,
    ownerUserId: row.ownerUserId,
    currency: row.currency,
    targetAmount: row.targetAmount,
    notes: row.notes,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

export function toCommissionResource(row: CommissionRecord) {
  return {
    id: row.id,
    organizationId: row.organizationId,
    legalEntityId: row.legalEntityId,
    branchId: row.branchId,
    leadId: row.leadId,
    quoteId: row.quoteId,
    ownerUserId: row.ownerUserId,
    currency: row.currency,
    amount: row.amount,
    status: toPublicEnum(row.status),
    notes: row.notes,
    /** Soft CRM accrual only — never a GL journal. */
    isJournalEntry: false,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

export type LeadDetail = ReturnType<typeof toLeadResource> & {
  quotes: ReturnType<typeof toQuoteResource>[]
  followups: ReturnType<typeof toFollowupResource>[]
  commissions: ReturnType<typeof toCommissionResource>[]
}
