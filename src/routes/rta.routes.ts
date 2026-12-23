import { Router } from 'express'
import { z } from 'zod'
import { PERMISSIONS } from '../constants/permissions.js'
import {
  createRtaHandler,
  getLatestRtaHandler,
  getRtaHandler,
  listRtaHandler,
} from '../controllers/rta/rta.controller.js'
import { authenticateSalikRta, requireJwtPermission } from '../middlewares/integration-auth.middleware.js'
import { validate } from '../middlewares/validation.middleware.js'
import { idParamsSchema, objectIdSchema } from '../validations/common.validation.js'
import { createRtaBodySchema, listRtaQuerySchema } from '../validations/rta.validation.js'

const organizationQuerySchema = z.object({ organizationId: objectIdSchema.optional() })

export const rtaRouter = Router()

rtaRouter.post(
  '/',
  validate({ body: createRtaBodySchema, query: organizationQuerySchema }),
  createRtaHandler,
)
rtaRouter.get(
  '/',
  authenticateSalikRta,
  requireJwtPermission(PERMISSIONS.FINE_VIEW),
  validate({ query: listRtaQuerySchema }),
  listRtaHandler,
)
rtaRouter.get(
  '/latest',
  authenticateSalikRta,
  requireJwtPermission(PERMISSIONS.FINE_VIEW),
  validate({ query: organizationQuerySchema }),
  getLatestRtaHandler,
)
rtaRouter.get(
  '/:id',
  authenticateSalikRta,
  requireJwtPermission(PERMISSIONS.FINE_VIEW),
  validate({ params: idParamsSchema, query: organizationQuerySchema }),
  getRtaHandler,
)
