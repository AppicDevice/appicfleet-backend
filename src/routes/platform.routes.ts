import { Router } from 'express'
import { PERMISSIONS } from '../constants/permissions.js'
import {
  activateTotpHandler,
  completeOutboxHandler,
  createIncidentHandler,
  designTokensHandler,
  enqueueOutboxHandler,
  enrollTotpHandler,
  getThemeHandler,
  listAuditHandler,
  listFactorsHandler,
  listIncidentsHandler,
  listIntegrationFailuresHandler,
  listModulesHandler,
  listOutboxHandler,
  reconcileLedgerLinksHandler,
  retryIntegrationFailureHandler,
  listSessionsHandler,
  listTenantsHandler,
  resolveIncidentHandler,
  revokeAllSessionsHandler,
  revokeSessionHandler,
  saveThemeHandler,
  verifyAuditHandler,
} from '../controllers/platform/platform.controller.js'
import { authenticate, requirePermission } from '../middlewares/auth.middleware.js'
import { validate } from '../middlewares/validation.middleware.js'
import { idParamsSchema } from '../validations/common.validation.js'
import {
  activateTotpBodySchema,
  auditIntegrityQuerySchema,
  completeOutboxBodySchema,
  createIncidentBodySchema,
  enqueueOutboxBodySchema,
  enrollTotpBodySchema,
  listAuditQuerySchema,
  listIncidentsQuerySchema,
  listOutboxQuerySchema,
  listTenantsQuerySchema,
  resolveIncidentBodySchema,
  themeBodySchema,
} from '../validations/platform.validation.js'

export const platformRouter = Router()
platformRouter.use(authenticate)

/** D091 — outbox + module registry */
platformRouter.get(
  '/outbox',
  requirePermission(PERMISSIONS.PLATFORM_VIEW),
  validate({ query: listOutboxQuerySchema }),
  listOutboxHandler,
)
platformRouter.post(
  '/outbox',
  requirePermission(PERMISSIONS.PLATFORM_MANAGE),
  validate({ body: enqueueOutboxBodySchema }),
  enqueueOutboxHandler,
)
platformRouter.post(
  '/outbox/:id/complete',
  requirePermission(PERMISSIONS.PLATFORM_MANAGE),
  validate({ params: idParamsSchema, body: completeOutboxBodySchema }),
  completeOutboxHandler,
)
platformRouter.get('/modules', requirePermission(PERMISSIONS.PLATFORM_VIEW), listModulesHandler)
platformRouter.get(
  '/integrations/failures',
  requirePermission(PERMISSIONS.PLATFORM_VIEW),
  validate({ query: listOutboxQuerySchema }),
  listIntegrationFailuresHandler,
)
platformRouter.post(
  '/integrations/failures/:id/retry',
  requirePermission(PERMISSIONS.PLATFORM_MANAGE),
  validate({ params: idParamsSchema }),
  retryIntegrationFailureHandler,
)
platformRouter.get(
  '/integrations/reconciliation',
  requirePermission(PERMISSIONS.PLATFORM_VIEW),
  validate({ query: listOutboxQuerySchema }),
  reconcileLedgerLinksHandler,
)

/** D012 — tenant registry (platform operators) */
platformRouter.get(
  '/tenancy/tenants',
  requirePermission(PERMISSIONS.ORGANIZATIONS_VIEW),
  validate({ query: listTenantsQuerySchema }),
  listTenantsHandler,
)

/** D080 — audit read + integrity (no mutate) */
platformRouter.get(
  '/audit/events',
  requirePermission(PERMISSIONS.AUDIT_VIEW),
  validate({ query: listAuditQuerySchema }),
  listAuditHandler,
)
platformRouter.get(
  '/audit/integrity',
  requirePermission(PERMISSIONS.AUDIT_VIEW),
  validate({ query: auditIntegrityQuerySchema }),
  verifyAuditHandler,
)

/** D092 — sessions, factors, incidents */
platformRouter.get('/security/sessions', listSessionsHandler)
platformRouter.post('/security/sessions/revoke-all', revokeAllSessionsHandler)
platformRouter.post('/security/sessions/:id/revoke', validate({ params: idParamsSchema }), revokeSessionHandler)
platformRouter.get('/security/factors', listFactorsHandler)
platformRouter.post(
  '/security/factors/totp/enroll',
  validate({ body: enrollTotpBodySchema }),
  enrollTotpHandler,
)
platformRouter.post(
  '/security/factors/totp/activate',
  validate({ body: activateTotpBodySchema }),
  activateTotpHandler,
)
platformRouter.get(
  '/security/incidents',
  requirePermission(PERMISSIONS.SECURITY_VIEW),
  validate({ query: listIncidentsQuerySchema }),
  listIncidentsHandler,
)
platformRouter.post(
  '/security/incidents',
  requirePermission(PERMISSIONS.SECURITY_MANAGE),
  validate({ body: createIncidentBodySchema }),
  createIncidentHandler,
)
platformRouter.post(
  '/security/incidents/:id/resolve',
  requirePermission(PERMISSIONS.SECURITY_MANAGE),
  validate({ params: idParamsSchema, body: resolveIncidentBodySchema }),
  resolveIncidentHandler,
)

/** D079 — design tokens + theme preference */
platformRouter.get('/design/tokens', designTokensHandler)
platformRouter.get('/design/theme', getThemeHandler)
platformRouter.put('/design/theme', validate({ body: themeBodySchema }), saveThemeHandler)
