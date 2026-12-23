import { sendSuccess } from '../../helpers/response.js'
import { requireAccess } from '../../middlewares/auth.middleware.js'
import { getValidated } from '../../middlewares/validation.middleware.js'
import {
  getIntegrationCredentialStatus,
  issueIntegrationApiKey,
} from '../../services/integrations/integration.service.js'
import type { ValidatedRequest } from '../../types/http.js'
import { asyncHandler } from '../../utils/asyncHandler.js'

export const issueIntegrationApiKeyHandler = asyncHandler(async (req, res) => {
  const { body } = getValidated<ValidatedRequest<{ organizationId?: string }>>(req)
  sendSuccess(
    res,
    'Integration API key issued successfully.',
    await issueIntegrationApiKey(requireAccess(req), body.organizationId),
    201,
  )
})

export const getIntegrationCredentialHandler = asyncHandler(async (req, res) => {
  const { query } = getValidated<ValidatedRequest<unknown, { organizationId?: string }>>(req)
  sendSuccess(
    res,
    'Integration credential loaded successfully.',
    await getIntegrationCredentialStatus(requireAccess(req), query.organizationId),
  )
})
