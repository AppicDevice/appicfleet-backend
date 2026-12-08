import { Router } from 'express'
import { PERMISSIONS } from '../constants/permissions.js'
import {
  acceptQuoteHandler,
  completeFollowupHandler,
  createFollowupHandler,
  createLeadHandler,
  createQuoteHandler,
  getLeadHandler,
  getQuoteHandler,
  listLeadsHandler,
  listQuotesHandler,
  listTargetsHandler,
  moveLeadStageHandler,
  rejectQuoteHandler,
  sendQuoteHandler,
  updateLeadHandler,
  upsertTargetHandler,
} from '../controllers/crm/crm.controller.js'
import { authenticate, requirePermission } from '../middlewares/auth.middleware.js'
import { validate } from '../middlewares/validation.middleware.js'
import { idParamsSchema } from '../validations/common.validation.js'
import {
  createFollowupBodySchema,
  createLeadBodySchema,
  createQuoteBodySchema,
  listLeadsQuerySchema,
  listQuotesQuerySchema,
  listTargetsQuerySchema,
  moveLeadStageBodySchema,
  rejectQuoteBodySchema,
  updateLeadBodySchema,
  upsertTargetBodySchema,
} from '../validations/crm.validation.js'

export const crmRouter = Router()

crmRouter.use(authenticate)

crmRouter.get(
  '/leads',
  requirePermission(PERMISSIONS.CRM_LEAD_VIEW),
  validate({ query: listLeadsQuerySchema }),
  listLeadsHandler,
)
crmRouter.post(
  '/leads',
  requirePermission(PERMISSIONS.CRM_LEAD_CREATE),
  validate({ body: createLeadBodySchema }),
  createLeadHandler,
)
crmRouter.get(
  '/leads/:id',
  requirePermission(PERMISSIONS.CRM_LEAD_VIEW),
  validate({ params: idParamsSchema }),
  getLeadHandler,
)
crmRouter.patch(
  '/leads/:id',
  requirePermission(PERMISSIONS.CRM_LEAD_UPDATE),
  validate({ params: idParamsSchema, body: updateLeadBodySchema }),
  updateLeadHandler,
)
crmRouter.post(
  '/leads/:id/stage',
  requirePermission(PERMISSIONS.CRM_LEAD_UPDATE),
  validate({ params: idParamsSchema, body: moveLeadStageBodySchema }),
  moveLeadStageHandler,
)
crmRouter.post(
  '/leads/:id/quotes',
  requirePermission(PERMISSIONS.CRM_QUOTE_CREATE),
  validate({ params: idParamsSchema, body: createQuoteBodySchema }),
  createQuoteHandler,
)
crmRouter.post(
  '/leads/:id/followups',
  requirePermission(PERMISSIONS.CRM_FOLLOWUP_MANAGE),
  validate({ params: idParamsSchema, body: createFollowupBodySchema }),
  createFollowupHandler,
)

crmRouter.get(
  '/quotes',
  requirePermission(PERMISSIONS.CRM_QUOTE_VIEW),
  validate({ query: listQuotesQuerySchema }),
  listQuotesHandler,
)
crmRouter.get(
  '/quotes/:id',
  requirePermission(PERMISSIONS.CRM_QUOTE_VIEW),
  validate({ params: idParamsSchema }),
  getQuoteHandler,
)
crmRouter.post(
  '/quotes/:id/send',
  requirePermission(PERMISSIONS.CRM_QUOTE_SEND),
  validate({ params: idParamsSchema }),
  sendQuoteHandler,
)
crmRouter.post(
  '/quotes/:id/accept',
  requirePermission(PERMISSIONS.CRM_QUOTE_ACCEPT),
  validate({ params: idParamsSchema }),
  acceptQuoteHandler,
)
crmRouter.post(
  '/quotes/:id/reject',
  requirePermission(PERMISSIONS.CRM_QUOTE_UPDATE),
  validate({ params: idParamsSchema, body: rejectQuoteBodySchema }),
  rejectQuoteHandler,
)

crmRouter.post(
  '/followups/:id/complete',
  requirePermission(PERMISSIONS.CRM_FOLLOWUP_MANAGE),
  validate({ params: idParamsSchema }),
  completeFollowupHandler,
)

crmRouter.get(
  '/targets',
  requirePermission(PERMISSIONS.CRM_LEAD_VIEW),
  validate({ query: listTargetsQuerySchema }),
  listTargetsHandler,
)
crmRouter.post(
  '/targets',
  requirePermission(PERMISSIONS.CRM_TARGET_MANAGE),
  validate({ body: upsertTargetBodySchema }),
  upsertTargetHandler,
)
