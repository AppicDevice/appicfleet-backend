import {
  CONFIG_SCOPES,
  CONFIG_VERSION_STATUSES,
  type ConfigScope,
} from '../../constants/configuration.js'
import { PERMISSIONS } from '../../constants/permissions.js'
import { toPublicEnum } from '../../constants/vehicles.js'
import {
  insertConfigOverride,
  insertConfigVersion,
  listActiveConfigLayers,
  listConfigVersions,
  nextConfigVersionNumber,
  updateConfigVersion,
  findConfigVersionById,
} from '../../repositories/configuration/configuration.repository.js'
import type { AccessContext, RequestMeta } from '../../types/access.js'
import { conflict, invalidField, notFound } from '../../utils/httpErrors.js'
import { resolvePagination, toPaginated } from '../../utils/pagination.js'
import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES, recordAuditEvent } from '../audit/audit.service.js'
import { assertOrganizationAccess, assertPermission, resolveOrganizationScope } from '../authorization/authorization.service.js'
import {
  assertConfigValuesAllowed,
  mergeConfigLayers,
  previewConfigImpact,
} from './configuration-rules.js'

function toResource(row: Awaited<ReturnType<typeof findConfigVersionById>>) {
  if (!row) return null
  return {
    id: row.id,
    organizationId: row.organizationId,
    legalEntityId: row.legalEntityId,
    branchId: row.branchId,
    countryCode: row.countryCode,
    scope: toPublicEnum(row.scope),
    key: row.key,
    version: row.version,
    values: row.values,
    status: toPublicEnum(row.status),
    effectiveFrom: row.effectiveFrom.toISOString(),
    effectiveTo: row.effectiveTo?.toISOString(),
    changeReason: row.changeReason,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

export async function listBusinessConfigs(ctx: AccessContext, query: Record<string, unknown>) {
  assertPermission(ctx, PERMISSIONS.CONFIG_VIEW)
  const organizationId = resolveOrganizationScope(ctx, query.organizationId as string | undefined)
  assertOrganizationAccess(ctx, organizationId)
  const pagination = resolvePagination(query)
  const page = await listConfigVersions({
    organizationId,
    key: query.key as string | undefined,
    status: query.status ? (String(query.status).toUpperCase() as never) : undefined,
    skip: pagination.skip,
    take: pagination.take,
  })
  return toPaginated(page.items.map((row) => toResource(row)!), pagination.page, pagination.limit, page.total)
}

export async function createBusinessConfigVersion(
  ctx: AccessContext,
  body: {
    organizationId?: string
    legalEntityId?: string
    branchId?: string
    countryCode?: string
    scope: string
    key: string
    values: Record<string, unknown>
    effectiveFrom: Date
    effectiveTo?: Date
    changeReason?: string
  },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.CONFIG_MANAGE)
  const organizationId = resolveOrganizationScope(ctx, body.organizationId)
  assertOrganizationAccess(ctx, organizationId)
  const scope = body.scope.toUpperCase() as ConfigScope
  if (!(Object.values(CONFIG_SCOPES) as string[]).includes(scope)) {
    throw invalidField('scope', 'Unsupported configuration scope.')
  }
  const blocked = assertConfigValuesAllowed(body.values ?? {})
  if (blocked) throw invalidField('values', blocked)

  const version = await nextConfigVersionNumber(organizationId, body.key.trim(), scope)
  const created = await insertConfigVersion({
    organizationId,
    legalEntityId: body.legalEntityId,
    branchId: body.branchId,
    countryCode: body.countryCode?.toUpperCase(),
    scope,
    key: body.key.trim(),
    version,
    values: body.values ?? {},
    status: CONFIG_VERSION_STATUSES.DRAFT,
    effectiveFrom: body.effectiveFrom,
    effectiveTo: body.effectiveTo,
    changeReason: body.changeReason,
    createdBy: ctx.userId,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.ORGANIZATION_UPDATE,
    entityType: AUDIT_ENTITY_TYPES.ORGANIZATION,
    entityId: created.id,
    actorUserId: ctx.userId,
    organizationId,
    metadata: { kind: 'config_version_create', key: created.key, version: created.version },
    meta,
  })
  return toResource(created)
}

export async function previewBusinessConfig(
  ctx: AccessContext,
  body: {
    organizationId?: string
    key: string
    countryCode?: string
    legalEntityId?: string
    branchId?: string
    candidateValues: Record<string, unknown>
  },
) {
  assertPermission(ctx, PERMISSIONS.CONFIG_VIEW)
  const organizationId = resolveOrganizationScope(ctx, body.organizationId)
  assertOrganizationAccess(ctx, organizationId)
  const blocked = assertConfigValuesAllowed(body.candidateValues ?? {})
  if (blocked) throw invalidField('candidateValues', blocked)

  const layers = await listActiveConfigLayers({
    organizationId,
    key: body.key,
    countryCode: body.countryCode,
    legalEntityId: body.legalEntityId,
    branchId: body.branchId,
  })
  const current = mergeConfigLayers(layers.map((row) => ({ scope: row.scope, values: row.values })))
  const next = { ...current, ...body.candidateValues }
  return {
    key: body.key,
    current,
    candidate: next,
    changes: previewConfigImpact(current, next),
  }
}

export async function resolveBusinessConfig(
  ctx: AccessContext,
  query: Record<string, unknown>,
) {
  assertPermission(ctx, PERMISSIONS.CONFIG_VIEW)
  const organizationId = resolveOrganizationScope(ctx, query.organizationId as string | undefined)
  assertOrganizationAccess(ctx, organizationId)
  const key = String(query.key ?? '')
  if (!key) throw invalidField('key', 'Configuration key is required.')
  const layers = await listActiveConfigLayers({
    organizationId,
    key,
    countryCode: query.countryCode as string | undefined,
    legalEntityId: query.legalEntityId as string | undefined,
    branchId: query.branchId as string | undefined,
  })
  return {
    key,
    values: mergeConfigLayers(layers.map((row) => ({ scope: row.scope, values: row.values }))),
    layers: layers.map((row) => ({
      id: row.id,
      scope: toPublicEnum(row.scope),
      version: row.version,
      values: row.values,
    })),
  }
}

export async function submitBusinessConfigForApproval(ctx: AccessContext, id: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.CONFIG_MANAGE)
  const existing = await findConfigVersionById(id)
  if (!existing) throw notFound('Configuration version was not found.')
  assertOrganizationAccess(ctx, existing.organizationId)
  if (existing.status !== CONFIG_VERSION_STATUSES.DRAFT) {
    throw conflict('Only draft configuration versions can be submitted.')
  }
  const updated = await updateConfigVersion(id, {
    status: CONFIG_VERSION_STATUSES.PENDING_APPROVAL,
    updatedBy: ctx.userId,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.ORGANIZATION_UPDATE,
    entityType: AUDIT_ENTITY_TYPES.ORGANIZATION,
    entityId: id,
    actorUserId: ctx.userId,
    organizationId: existing.organizationId,
    metadata: { kind: 'config_version_submit' },
    meta,
  })
  return toResource(updated)
}

export async function approveBusinessConfig(ctx: AccessContext, id: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.CONFIG_MANAGE)
  const existing = await findConfigVersionById(id)
  if (!existing) throw notFound('Configuration version was not found.')
  assertOrganizationAccess(ctx, existing.organizationId)
  if (existing.status !== CONFIG_VERSION_STATUSES.PENDING_APPROVAL && existing.status !== CONFIG_VERSION_STATUSES.DRAFT) {
    throw conflict('Configuration version cannot be activated from its current status.')
  }
  const blocked = assertConfigValuesAllowed(existing.values)
  if (blocked) throw invalidField('values', blocked)

  // Supersede prior active versions for same org/key/scope.
  const prior = await listConfigVersions({
    organizationId: existing.organizationId,
    key: existing.key,
    status: CONFIG_VERSION_STATUSES.ACTIVE,
    skip: 0,
    take: 100,
  })
  for (const row of prior.items) {
    if (row.scope === existing.scope && row.id !== existing.id) {
      await updateConfigVersion(row.id, {
        status: CONFIG_VERSION_STATUSES.SUPERSEDED,
        effectiveTo: new Date(),
        updatedBy: ctx.userId,
      })
    }
  }

  const updated = await updateConfigVersion(id, {
    status: CONFIG_VERSION_STATUSES.ACTIVE,
    approvedAt: new Date(),
    approvedBy: ctx.userId,
    updatedBy: ctx.userId,
  })
  await insertConfigOverride({
    organizationId: existing.organizationId,
    configVersionId: existing.id,
    scope: existing.scope,
    countryCode: existing.countryCode,
    legalEntityId: existing.legalEntityId,
    branchId: existing.branchId,
    values: existing.values,
    createdBy: ctx.userId,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.ORGANIZATION_UPDATE,
    entityType: AUDIT_ENTITY_TYPES.ORGANIZATION,
    entityId: id,
    actorUserId: ctx.userId,
    organizationId: existing.organizationId,
    metadata: { kind: 'config_version_activate' },
    meta,
  })
  return toResource(updated)
}
