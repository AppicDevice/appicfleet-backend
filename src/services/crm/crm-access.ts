import type { LeadRecord, CrmQuoteRecord } from '../../repositories/crm/crm.repository.js'
import { findLeadById, findQuoteById } from '../../repositories/crm/crm.repository.js'
import type { AccessContext } from '../../types/access.js'
import { notFound } from '../../utils/httpErrors.js'
import { hasBranchAccess, hasOrganizationAccess } from '../authorization/authorization.service.js'
import {
  hasVehicleLegalEntityScope,
  isOrganizationWide,
  resolveVehicleOrganization,
} from '../vehicles/vehicle-access.js'

export { isOrganizationWide }

export function resolveCrmOrganization(ctx: AccessContext, requested?: string): string {
  return resolveVehicleOrganization(ctx, requested)
}

export function canAccessLead(ctx: AccessContext, lead: LeadRecord): boolean {
  return (
    hasOrganizationAccess(ctx, lead.organizationId) &&
    hasBranchAccess(ctx, lead.branchId, lead.organizationId) &&
    hasVehicleLegalEntityScope(ctx, lead.legalEntityId, lead.organizationId)
  )
}

export async function loadAccessibleLead(ctx: AccessContext, id: string): Promise<LeadRecord> {
  const lead = await findLeadById(id)
  if (!lead || !canAccessLead(ctx, lead)) throw notFound('Lead was not found.')
  return lead
}

export async function loadAccessibleQuote(ctx: AccessContext, id: string): Promise<CrmQuoteRecord> {
  const quote = await findQuoteById(id)
  if (!quote) throw notFound('Quote was not found.')
  const lead = await findLeadById(quote.leadId)
  if (!lead || !canAccessLead(ctx, lead)) throw notFound('Quote was not found.')
  return quote
}
