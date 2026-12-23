import { Router } from 'express'
import { z } from 'zod'
import { PERMISSIONS } from '../constants/permissions.js'
import {
  createSalikHandler,
  getLatestSalikHandler,
  getSalikHandler,
  listSalikHandler,
} from '../controllers/salik/salik.controller.js'
import { authenticateSalikRta, requireJwtPermission } from '../middlewares/integration-auth.middleware.js'
import { validate } from '../middlewares/validation.middleware.js'
import { idParamsSchema, objectIdSchema } from '../validations/common.validation.js'
import { createSalikBodySchema, listSalikQuerySchema } from '../validations/salik.validation.js'

const organizationQuerySchema = z.object({ organizationId: objectIdSchema.optional() })

export const salikRouter = Router()

salikRouter.post(
  '/',
  validate({ body: createSalikBodySchema, query: organizationQuerySchema }),
  createSalikHandler,
)
salikRouter.get(
  '/',
  authenticateSalikRta,
  requireJwtPermission(PERMISSIONS.TOLL_VIEW),
  validate({ query: listSalikQuerySchema }),
  listSalikHandler,
)
salikRouter.get(
  '/latest',
  authenticateSalikRta,
  requireJwtPermission(PERMISSIONS.TOLL_VIEW),
  validate({ query: organizationQuerySchema }),
  getLatestSalikHandler,
)
salikRouter.get(
  '/:id',
  authenticateSalikRta,
  requireJwtPermission(PERMISSIONS.TOLL_VIEW),
  validate({ params: idParamsSchema, query: organizationQuerySchema }),
  getSalikHandler,
)
