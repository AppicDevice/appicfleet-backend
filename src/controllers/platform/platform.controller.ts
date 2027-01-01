import { getRequestMeta } from '../../helpers/requestMeta.js'
import { sendSuccess } from '../../helpers/response.js'
import { requireAccess } from '../../middlewares/auth.middleware.js'
import { getValidated } from '../../middlewares/validation.middleware.js'
import {
  activateEnrolledTotp,
  checkAuditIntegrity,
  closeSecurityIncident,
  completeOutboxEvent,
  enqueuePlatformOutbox,
  enrollTotpFactor,
  getAuditDirectory,
  getDesignTokens,
  getModuleRegistry,
  getMyAuthFactors,
  getMySessions,
  getMyTheme,
  getSecurityIncidents,
  getTenantRegistry,
  listPlatformOutbox,
  reportSecurityIncident,
  revokeAllMySessions,
  revokeMySession,
  saveMyTheme,
} from '../../services/platform/platform.service.js'
import {
  listIntegrationFailures,
  reconcileLedgerLinks,
  retryIntegrationFailure,
} from '../../services/integration/integration.service.js'
import type { ValidatedRequest } from '../../types/http.js'
import { asyncHandler } from '../../utils/asyncHandler.js'

type IdParams = { id: string }

export const listOutboxHandler = asyncHandler(async (req, res) => {
  const { query } = getValidated<ValidatedRequest<unknown, Record<string, unknown>>>(req)
  sendSuccess(res, 'Outbox events loaded.', await listPlatformOutbox(requireAccess(req), query))
})

export const enqueueOutboxHandler = asyncHandler(async (req, res) => {
  const { body } = getValidated<ValidatedRequest<Record<string, unknown>>>(req)
  sendSuccess(
    res,
    'Outbox event enqueued.',
    await enqueuePlatformOutbox(requireAccess(req), body as never),
    201,
  )
})

export const completeOutboxHandler = asyncHandler(async (req, res) => {
  const { params, body } = getValidated<ValidatedRequest<{ ok: boolean; error?: string }, unknown, IdParams>>(req)
  sendSuccess(
    res,
    'Outbox event updated.',
    await completeOutboxEvent(requireAccess(req), params.id, body.ok, body.error),
  )
})

export const listModulesHandler = asyncHandler(async (req, res) => {
  sendSuccess(res, 'Module registry loaded.', await getModuleRegistry(requireAccess(req)))
})

export const listIntegrationFailuresHandler = asyncHandler(async (req, res) => {
  const { query } = getValidated<ValidatedRequest<unknown, Record<string, unknown>>>(req)
  sendSuccess(res, 'Integration failures loaded.', await listIntegrationFailures(requireAccess(req), query))
})

export const retryIntegrationFailureHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, IdParams>>(req)
  sendSuccess(
    res,
    'Integration retry queued.',
    await retryIntegrationFailure(requireAccess(req), params.id, getRequestMeta(req)),
  )
})

export const reconcileLedgerLinksHandler = asyncHandler(async (req, res) => {
  const { query } = getValidated<ValidatedRequest<unknown, { organizationId?: string }>>(req)
  sendSuccess(res, 'Ledger reconciliation loaded.', await reconcileLedgerLinks(requireAccess(req), query.organizationId))
})

export const listTenantsHandler = asyncHandler(async (req, res) => {
  const { query } = getValidated<ValidatedRequest<unknown, Record<string, unknown>>>(req)
  sendSuccess(res, 'Tenant registry loaded.', await getTenantRegistry(requireAccess(req), query))
})

export const listAuditHandler = asyncHandler(async (req, res) => {
  const { query } = getValidated<ValidatedRequest<unknown, Record<string, unknown>>>(req)
  sendSuccess(res, 'Audit events loaded.', await getAuditDirectory(requireAccess(req), query))
})

export const verifyAuditHandler = asyncHandler(async (req, res) => {
  const { query } = getValidated<ValidatedRequest<unknown, Record<string, unknown>>>(req)
  sendSuccess(res, 'Audit integrity checked.', await checkAuditIntegrity(requireAccess(req), query))
})

export const listSessionsHandler = asyncHandler(async (req, res) => {
  sendSuccess(res, 'Sessions loaded.', await getMySessions(requireAccess(req)))
})

export const revokeSessionHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, IdParams>>(req)
  sendSuccess(
    res,
    'Session revoked.',
    await revokeMySession(requireAccess(req), params.id, getRequestMeta(req)),
  )
})

export const revokeAllSessionsHandler = asyncHandler(async (req, res) => {
  sendSuccess(
    res,
    'All sessions revoked.',
    await revokeAllMySessions(requireAccess(req), getRequestMeta(req)),
  )
})

export const listFactorsHandler = asyncHandler(async (req, res) => {
  sendSuccess(res, 'Auth factors loaded.', await getMyAuthFactors(requireAccess(req)))
})

export const enrollTotpHandler = asyncHandler(async (req, res) => {
  const { body } = getValidated<ValidatedRequest<{ label?: string }>>(req)
  sendSuccess(
    res,
    'TOTP enrollment started.',
    await enrollTotpFactor(requireAccess(req), body.label),
    201,
  )
})

export const activateTotpHandler = asyncHandler(async (req, res) => {
  const { body } = getValidated<ValidatedRequest<{ factorId: string }>>(req)
  sendSuccess(res, 'TOTP factor activated.', await activateEnrolledTotp(requireAccess(req), body.factorId))
})

export const listIncidentsHandler = asyncHandler(async (req, res) => {
  const { query } = getValidated<ValidatedRequest<unknown, Record<string, unknown>>>(req)
  sendSuccess(res, 'Security incidents loaded.', await getSecurityIncidents(requireAccess(req), query))
})

export const createIncidentHandler = asyncHandler(async (req, res) => {
  const { body } = getValidated<ValidatedRequest<Record<string, unknown>>>(req)
  sendSuccess(
    res,
    'Security incident reported.',
    await reportSecurityIncident(requireAccess(req), body as never, getRequestMeta(req)),
    201,
  )
})

export const resolveIncidentHandler = asyncHandler(async (req, res) => {
  const { params, body } = getValidated<
    ValidatedRequest<{ resolution: string }, unknown, IdParams>
  >(req)
  sendSuccess(
    res,
    'Security incident resolved.',
    await closeSecurityIncident(requireAccess(req), params.id, body.resolution, getRequestMeta(req)),
  )
})

export const designTokensHandler = asyncHandler(async (req, res) => {
  sendSuccess(res, 'Design tokens loaded.', await getDesignTokens(requireAccess(req)))
})

export const getThemeHandler = asyncHandler(async (req, res) => {
  sendSuccess(res, 'Theme preference loaded.', await getMyTheme(requireAccess(req)))
})

export const saveThemeHandler = asyncHandler(async (req, res) => {
  const { body } = getValidated<ValidatedRequest<{ theme: string; density?: 'comfortable' | 'compact' }>>(req)
  sendSuccess(res, 'Theme preference saved.', await saveMyTheme(requireAccess(req), body))
})
