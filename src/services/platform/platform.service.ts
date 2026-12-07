import { createHash, randomBytes } from 'node:crypto'
import { PERMISSIONS } from '../../constants/permissions.js'
import { THEME_PREFERENCES, type ThemePreferenceValue } from '../../constants/platform.js'
import {
  listAuditEvents,
  verifyAuditIntegrity,
} from '../../repositories/audit/audit-event.repository.js'
import {
  listRefreshSessions,
  revokeAllRefreshTokens,
  revokeRefreshSession,
} from '../../repositories/auth/refresh-token.repository.js'
import {
  activateTotpFactor,
  createSecurityIncident,
  enqueueOutboxEvent,
  listAuthFactorsForUser,
  listModuleRegistry,
  listOutboxEvents,
  listSecurityIncidents,
  listTenantRegistry,
  markOutboxFailed,
  markOutboxProcessed,
  resolveSecurityIncident,
  getThemePreference,
  upsertThemePreference,
  upsertTotpFactor,
} from '../../repositories/platform/platform.repository.js'
import type { AccessContext, RequestMeta } from '../../types/access.js'
import { forbiddenError, invalidField, notFound } from '../../utils/httpErrors.js'
import { assertPermission } from '../authorization/authorization.service.js'
import { recordAuditEvent, AUDIT_ACTIONS } from '../audit/audit.service.js'
import { isCrossTenantSubstitution } from './tenancy-rules.js'

function resolveOrgScope(ctx: AccessContext, requested?: string) {
  if (ctx.accessAllOrganizations) return requested
  if (requested && isCrossTenantSubstitution(requested, ctx.organizationId, false)) {
    throw forbiddenError('Cross-tenant access is not allowed.')
  }
  return ctx.organizationId ?? undefined
}

/** D091 — enqueue side-effect event (idempotent). */
export async function enqueuePlatformOutbox(
  ctx: AccessContext,
  body: {
    eventType: string
    aggregateType: string
    aggregateId: string
    payload?: Record<string, unknown>
    idempotencyKey: string
    organizationId?: string
  },
) {
  assertPermission(ctx, PERMISSIONS.PLATFORM_MANAGE)
  const organizationId = resolveOrgScope(ctx, body.organizationId)
  return enqueueOutboxEvent({
    organizationId,
    eventType: body.eventType,
    aggregateType: body.aggregateType,
    aggregateId: body.aggregateId,
    payload: body.payload,
    idempotencyKey: body.idempotencyKey,
  })
}

export async function listPlatformOutbox(
  ctx: AccessContext,
  query: { page?: number; pageSize?: number; status?: string; organizationId?: string },
) {
  assertPermission(ctx, PERMISSIONS.PLATFORM_VIEW)
  const organizationId = resolveOrgScope(ctx, query.organizationId)
  return listOutboxEvents({
    organizationId,
    status: query.status,
    page: query.page ?? 1,
    pageSize: Math.min(query.pageSize ?? 50, 100),
  })
}

export async function completeOutboxEvent(ctx: AccessContext, id: string, ok: boolean, error?: string) {
  assertPermission(ctx, PERMISSIONS.PLATFORM_MANAGE)
  const updated = ok ? await markOutboxProcessed(id) : await markOutboxFailed(id, error ?? 'Processing failed')
  if (!updated) throw notFound('Outbox event')
  return updated
}

export async function getModuleRegistry(ctx: AccessContext) {
  assertPermission(ctx, PERMISSIONS.PLATFORM_VIEW)
  return listModuleRegistry()
}

/** D012 — tenant registry (organizations + isolation mode). */
export async function getTenantRegistry(
  ctx: AccessContext,
  query: { page?: number; pageSize?: number },
) {
  assertPermission(ctx, PERMISSIONS.ORGANIZATIONS_VIEW)
  if (!ctx.accessAllOrganizations) {
    throw forbiddenError('Tenant registry is limited to platform operators.')
  }
  return listTenantRegistry(query.page ?? 1, Math.min(query.pageSize ?? 50, 100))
}

/** D080 — scoped audit investigation list (append-only; no mutate API). */
export async function getAuditDirectory(
  ctx: AccessContext,
  query: { page?: number; pageSize?: number; action?: string; entityType?: string; organizationId?: string },
) {
  assertPermission(ctx, PERMISSIONS.AUDIT_VIEW)
  const organizationId = resolveOrgScope(ctx, query.organizationId)
  return listAuditEvents({
    organizationId,
    action: query.action,
    entityType: query.entityType,
    page: query.page ?? 1,
    pageSize: Math.min(query.pageSize ?? 50, 100),
  })
}

export async function checkAuditIntegrity(
  ctx: AccessContext,
  query: { organizationId?: string; limit?: number },
) {
  assertPermission(ctx, PERMISSIONS.AUDIT_VIEW)
  const organizationId = resolveOrgScope(ctx, query.organizationId)
  return verifyAuditIntegrity(organizationId, Math.min(query.limit ?? 200, 500))
}

/** D092 — sessions (refresh tokens). */
export async function getMySessions(ctx: AccessContext) {
  return listRefreshSessions(ctx.userId)
}

export async function revokeMySession(ctx: AccessContext, sessionId: string, meta: RequestMeta) {
  const ok = await revokeRefreshSession(ctx.userId, sessionId)
  if (!ok) throw notFound('Session')
  await recordAuditEvent({
    action: AUDIT_ACTIONS.AUTH_LOGOUT,
    entityType: 'session',
    entityId: sessionId,
    actorUserId: ctx.userId,
    organizationId: ctx.organizationId,
    metadata: { kind: 'session_revoke' },
    meta,
  })
  return { revoked: true }
}

export async function revokeAllMySessions(ctx: AccessContext, meta: RequestMeta) {
  await revokeAllRefreshTokens(ctx.userId)
  await recordAuditEvent({
    action: AUDIT_ACTIONS.AUTH_LOGOUT,
    entityType: 'session',
    entityId: ctx.userId,
    actorUserId: ctx.userId,
    organizationId: ctx.organizationId,
    metadata: { kind: 'session_revoke_all' },
    meta,
  })
  return { revoked: true }
}

export async function getMyAuthFactors(ctx: AccessContext) {
  return listAuthFactorsForUser(ctx.userId)
}

/** Privileged MFA enrollment scaffold (TOTP secret returned once). */
export async function enrollTotpFactor(ctx: AccessContext, label = 'Authenticator') {
  const secret = randomBytes(20).toString('hex')
  const secretHash = createHash('sha256').update(secret).digest('hex')
  const factor = await upsertTotpFactor(ctx.userId, secretHash, label)
  return {
    factor,
    /** Client must store this once; server keeps only the hash until full TOTP verify ships. */
    enrollmentSecret: secret,
    note: 'Verify with POST /platform/security/factors/totp/activate after scanning (step-up MFA staged).',
  }
}

export async function activateEnrolledTotp(ctx: AccessContext, factorId: string) {
  const factor = await activateTotpFactor(ctx.userId, factorId)
  if (!factor) throw notFound('TOTP factor')
  return factor
}

export async function reportSecurityIncident(
  ctx: AccessContext,
  body: { title: string; severity: string; summary: string; organizationId?: string },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.SECURITY_MANAGE)
  const organizationId = resolveOrgScope(ctx, body.organizationId)
  const created = await createSecurityIncident({
    organizationId,
    title: body.title,
    severity: body.severity,
    summary: body.summary,
    reportedBy: ctx.userId,
  })
  await recordAuditEvent({
    action: 'security.incident_create',
    entityType: 'security_incident',
    entityId: created.id,
    actorUserId: ctx.userId,
    organizationId: organizationId ?? null,
    metadata: { severity: body.severity },
    meta,
  })
  return created
}

export async function getSecurityIncidents(
  ctx: AccessContext,
  query: { page?: number; pageSize?: number; organizationId?: string },
) {
  assertPermission(ctx, PERMISSIONS.SECURITY_VIEW)
  const organizationId = resolveOrgScope(ctx, query.organizationId)
  return listSecurityIncidents({
    organizationId,
    page: query.page ?? 1,
    pageSize: Math.min(query.pageSize ?? 50, 100),
  })
}

export async function closeSecurityIncident(
  ctx: AccessContext,
  id: string,
  resolution: string,
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.SECURITY_MANAGE)
  if (!resolution.trim()) throw invalidField('resolution', 'Resolution is required.')
  const updated = await resolveSecurityIncident(id, resolution.trim())
  if (!updated) throw notFound('Security incident')
  await recordAuditEvent({
    action: 'security.incident_resolve',
    entityType: 'security_incident',
    entityId: id,
    actorUserId: ctx.userId,
    organizationId: updated.organizationId,
    metadata: { resolution },
    meta,
  })
  return updated
}

/** D079 — theme preference + published design tokens. */
export async function getDesignTokens(_ctx: AccessContext) {
  return {
    themes: ['light', 'dark'] as const,
    tokens: [
      { key: 'ui-canvas', cssVar: '--ui-canvas', group: 'color' },
      { key: 'ui-surface', cssVar: '--ui-surface', group: 'color' },
      { key: 'ui-ink', cssVar: '--ui-ink', group: 'color' },
      { key: 'ui-muted', cssVar: '--ui-muted', group: 'color' },
      { key: 'ui-line', cssVar: '--ui-line', group: 'color' },
      { key: 'ui-brand', cssVar: '--ui-brand', group: 'color' },
      { key: 'ui-danger', cssVar: '--ui-danger', group: 'color' },
      { key: 'ui-success', cssVar: '--ui-success', group: 'color' },
      { key: 'radius-md', cssVar: '--radius-md', group: 'radius' },
      { key: 'shadow-card', cssVar: '--shadow-card', group: 'shadow' },
      { key: 'font-family-sans', cssVar: '--font-family-sans', group: 'typography' },
      { key: 'duration-normal', cssVar: '--duration-normal', group: 'motion' },
    ],
    rtl: true,
    accessibility: ['focus-visible', 'color-contrast', 'reduced-motion'],
  }
}

export async function getMyTheme(ctx: AccessContext) {
  const existing = await getThemePreference(ctx.userId)
  return (
    existing ?? {
      id: null,
      userId: ctx.userId,
      organizationId: ctx.organizationId,
      theme: 'system' as ThemePreferenceValue,
      density: 'comfortable',
    }
  )
}

export async function saveMyTheme(
  ctx: AccessContext,
  body: { theme: string; density?: 'comfortable' | 'compact' },
) {
  if (!THEME_PREFERENCES.includes(body.theme as ThemePreferenceValue)) {
    throw invalidField('theme', 'Theme must be system, light, or dark.')
  }
  return upsertThemePreference({
    userId: ctx.userId,
    organizationId: ctx.organizationId,
    theme: body.theme as ThemePreferenceValue,
    density: body.density,
  })
}
