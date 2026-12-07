import { ACCESS_GRANT_STATUSES } from '../../constants/configuration.js'
import { PERMISSIONS } from '../../constants/permissions.js'
import { toPublicEnum } from '../../constants/vehicles.js'
import {
  findAccessGrantById,
  insertAccessGrant,
  listAccessGrants,
  updateAccessGrant,
} from '../../repositories/configuration/configuration.repository.js'
import type { AccessContext, RequestMeta } from '../../types/access.js'
import { conflict, invalidField, notFound } from '../../utils/httpErrors.js'
import { resolvePagination, toPaginated } from '../../utils/pagination.js'
import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES, recordAuditEvent } from '../audit/audit.service.js'
import {
  assertCanGrantPermissions,
  assertOrganizationAccess,
  assertPermission,
  resolveOrganizationScope,
} from '../authorization/authorization.service.js'
import { isGrantExpired, isSelfApproval } from './configuration-rules.js'

function toResource(row: NonNullable<Awaited<ReturnType<typeof findAccessGrantById>>>) {
  return {
    id: row.id,
    organizationId: row.organizationId,
    granteeUserId: row.granteeUserId,
    grantedByUserId: row.grantedByUserId,
    permissionKeys: row.permissionKeys,
    legalEntityIds: row.legalEntityIds,
    branchIds: row.branchIds,
    recordType: row.recordType,
    recordIds: row.recordIds,
    fieldKeys: row.fieldKeys,
    startsAt: row.startsAt.toISOString(),
    endsAt: row.endsAt?.toISOString(),
    status: toPublicEnum(row.status),
    reason: row.reason,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

export async function listAccessGrantDirectory(ctx: AccessContext, query: Record<string, unknown>) {
  assertPermission(ctx, PERMISSIONS.ROLES_VIEW)
  const organizationId = resolveOrganizationScope(ctx, query.organizationId as string | undefined)
  assertOrganizationAccess(ctx, organizationId)
  const pagination = resolvePagination(query)
  const page = await listAccessGrants({
    organizationId,
    granteeUserId: query.granteeUserId as string | undefined,
    status: query.status ? (String(query.status).toUpperCase() as never) : undefined,
    skip: pagination.skip,
    take: pagination.take,
  })
  return toPaginated(page.items.map(toResource), pagination.page, pagination.limit, page.total)
}

export async function createAccessGrant(
  ctx: AccessContext,
  body: {
    organizationId?: string
    granteeUserId: string
    permissionKeys: string[]
    legalEntityIds?: string[]
    branchIds?: string[]
    recordType?: string
    recordIds?: string[]
    fieldKeys?: string[]
    startsAt: Date
    endsAt?: Date
    reason?: string
  },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.ROLES_MANAGE)
  const organizationId = resolveOrganizationScope(ctx, body.organizationId)
  assertOrganizationAccess(ctx, organizationId)
  if (isSelfApproval(ctx.userId, body.granteeUserId)) {
    throw invalidField('granteeUserId', 'Users cannot grant temporary access to themselves.')
  }
  assertCanGrantPermissions(ctx, body.permissionKeys)
  if (body.endsAt && body.endsAt.getTime() <= body.startsAt.getTime()) {
    throw invalidField('endsAt', 'Access grant end must be after start.')
  }

  const created = await insertAccessGrant({
    organizationId,
    granteeUserId: body.granteeUserId,
    grantedByUserId: ctx.userId,
    permissionKeys: body.permissionKeys,
    legalEntityIds: body.legalEntityIds ?? [],
    branchIds: body.branchIds ?? [],
    recordType: body.recordType,
    recordIds: body.recordIds ?? [],
    fieldKeys: body.fieldKeys ?? [],
    startsAt: body.startsAt,
    endsAt: body.endsAt,
    status: ACCESS_GRANT_STATUSES.PENDING_APPROVAL,
    reason: body.reason,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.PERMISSION_CHANGE,
    entityType: AUDIT_ENTITY_TYPES.ROLE,
    entityId: created.id,
    actorUserId: ctx.userId,
    organizationId,
    metadata: { kind: 'access_grant_create', granteeUserId: body.granteeUserId },
    meta,
  })
  return toResource(created)
}

export async function approveAccessGrant(ctx: AccessContext, id: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.ROLES_MANAGE)
  const existing = await findAccessGrantById(id)
  if (!existing) throw notFound('Access grant was not found.')
  assertOrganizationAccess(ctx, existing.organizationId)
  if (isSelfApproval(ctx.userId, existing.granteeUserId) || isSelfApproval(ctx.userId, existing.grantedByUserId)) {
    throw conflict('Self-approval of access grants is not allowed.')
  }
  if (existing.status !== ACCESS_GRANT_STATUSES.PENDING_APPROVAL) {
    throw conflict('Only pending access grants can be approved.')
  }
  if (isGrantExpired(existing.endsAt)) {
    await updateAccessGrant(id, { status: ACCESS_GRANT_STATUSES.EXPIRED })
    throw conflict('Access grant has already expired.')
  }
  const updated = await updateAccessGrant(id, {
    status: ACCESS_GRANT_STATUSES.ACTIVE,
    approvedAt: new Date(),
    approvedBy: ctx.userId,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.PERMISSION_CHANGE,
    entityType: AUDIT_ENTITY_TYPES.ROLE,
    entityId: id,
    actorUserId: ctx.userId,
    organizationId: existing.organizationId,
    metadata: { kind: 'access_grant_approve' },
    meta,
  })
  return toResource(updated!)
}

/** Revoked access stops immediately (D072 acceptance). */
export async function revokeAccessGrant(
  ctx: AccessContext,
  id: string,
  reason: string,
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.ROLES_MANAGE)
  if (!reason.trim()) throw invalidField('reason', 'Revocation reason is required.')
  const existing = await findAccessGrantById(id)
  if (!existing) throw notFound('Access grant was not found.')
  assertOrganizationAccess(ctx, existing.organizationId)
  if (existing.status === ACCESS_GRANT_STATUSES.REVOKED) return toResource(existing)
  const updated = await updateAccessGrant(id, {
    status: ACCESS_GRANT_STATUSES.REVOKED,
    revokedAt: new Date(),
    revokedBy: ctx.userId,
    revokeReason: reason.trim(),
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.PERMISSION_CHANGE,
    entityType: AUDIT_ENTITY_TYPES.ROLE,
    entityId: id,
    actorUserId: ctx.userId,
    organizationId: existing.organizationId,
    metadata: { kind: 'access_grant_revoke', reason },
    meta,
  })
  return toResource(updated!)
}
