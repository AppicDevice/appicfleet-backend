import { Router } from 'express'
import { z } from 'zod'
import { PERMISSIONS } from '../constants/permissions.js'
import {
  getIntegrationCredentialHandler,
  issueIntegrationApiKeyHandler,
} from '../controllers/integrations/integration.controller.js'
import { authenticate, requirePermission } from '../middlewares/auth.middleware.js'
import { validate } from '../middlewares/validation.middleware.js'
import { objectIdSchema } from '../validations/common.validation.js'

export const integrationRouter = Router()

integrationRouter.use(authenticate)

integrationRouter.get(
  '/api-key',
  requirePermission(PERMISSIONS.ORGANIZATIONS_MANAGE),
  validate({ query: z.object({ organizationId: objectIdSchema.optional() }) }),
  getIntegrationCredentialHandler,
)
integrationRouter.post(
  '/api-key',
  requirePermission(PERMISSIONS.ORGANIZATIONS_MANAGE),
  validate({ body: z.object({ organizationId: objectIdSchema.optional() }) }),
  issueIntegrationApiKeyHandler,
)
