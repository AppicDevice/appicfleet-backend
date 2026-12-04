import { Router } from 'express'
import { PERMISSIONS } from '../constants/permissions.js'
import {
  createAddonHandler,
  getAddonHandler,
  listAddonsHandler,
  updateAddonHandler,
} from '../controllers/addons/addon.controller.js'
import { authenticate, requirePermission } from '../middlewares/auth.middleware.js'
import { validate } from '../middlewares/validation.middleware.js'
import {
  addonIdParamsSchema,
  createAddonBodySchema,
  listAddonsQuerySchema,
  updateAddonBodySchema,
} from '../validations/addon.validation.js'

export const addonRouter = Router()

addonRouter.use(authenticate)
addonRouter.get(
  '/',
  requirePermission(PERMISSIONS.ADDONS_VIEW),
  validate({ query: listAddonsQuerySchema }),
  listAddonsHandler,
)
addonRouter.post(
  '/',
  requirePermission(PERMISSIONS.ADDONS_MANAGE),
  validate({ body: createAddonBodySchema }),
  createAddonHandler,
)
addonRouter.get(
  '/:id',
  requirePermission(PERMISSIONS.ADDONS_VIEW),
  validate({ params: addonIdParamsSchema }),
  getAddonHandler,
)
addonRouter.patch(
  '/:id',
  requirePermission(PERMISSIONS.ADDONS_MANAGE),
  validate({ body: updateAddonBodySchema, params: addonIdParamsSchema }),
  updateAddonHandler,
)
