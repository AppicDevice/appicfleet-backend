import { Router } from 'express'
import { PERMISSIONS } from '../constants/permissions.js'
import {
  activateInvestorHandler,
  activityHandler,
  closeAgreementHandler,
  createAgreementHandler,
  createInvestorHandler,
  createSettlementHandler,
  getAccessHandler,
  getInvestorHandler,
  getSettlementHandler,
  inviteInvestorHandler,
  listAgreementsHandler,
  listInvestorsHandler,
  listSettlementsHandler,
  paySettlementHandler,
  previewSettlementHandler,
  replaceAccessHandler,
  revokeInvestorHandler,
  statementHandler,
  suspendInvestorHandler,
  updateInvestorHandler,
} from '../controllers/investors/investor-admin.controller.js'
import {
  acceptInviteHandler,
  contractsHandler,
  exportHandler,
  filterOptionsHandler,
  financialHandler,
  fleetHandler,
  fleetVehicleHandler,
  overviewHandler,
  performanceHandler,
  portalSettlementHandler,
  portalSettlementsHandler,
  portalStatementHandler,
  profileHandler,
  reportDetailHandler,
  reportsHandler,
  updateProfileHandler,
} from '../controllers/investors/investor-portal.controller.js'
import { authenticate, requirePermission } from '../middlewares/auth.middleware.js'
import { requireActiveInvestor } from '../middlewares/investor.middleware.js'
import { validate } from '../middlewares/validation.middleware.js'
import {
  acceptInviteBodySchema,
  createInvestorAgreementBodySchema,
  createInvestorBodySchema,
  idParamsSchema,
  investorAgreementParamsSchema,
  investorExportQuerySchema,
  investorPortalQuerySchema,
  investorSettlementParamsSchema,
  investorSettlementPayBodySchema,
  investorSettlementPeriodBodySchema,
  listInvestorsQuerySchema,
  reasonBodySchema,
  replaceAccessBodySchema,
  reportKeyParamsSchema,
  updateInvestorBodySchema,
  updateInvestorProfileBodySchema,
  vehicleParamsSchema,
} from '../validations/investor.validation.js'

/** Admin investor management APIs. */
export const investorsAdminRouter = Router()
investorsAdminRouter.use(authenticate)

investorsAdminRouter.get(
  '/',
  requirePermission(PERMISSIONS.INVESTORS_VIEW),
  validate({ query: listInvestorsQuerySchema }),
  listInvestorsHandler,
)
investorsAdminRouter.post(
  '/',
  requirePermission(PERMISSIONS.INVESTORS_MANAGE),
  validate({ body: createInvestorBodySchema }),
  createInvestorHandler,
)
investorsAdminRouter.get(
  '/:id',
  requirePermission(PERMISSIONS.INVESTORS_VIEW),
  validate({ params: idParamsSchema }),
  getInvestorHandler,
)
investorsAdminRouter.patch(
  '/:id',
  requirePermission(PERMISSIONS.INVESTORS_MANAGE),
  validate({ params: idParamsSchema, body: updateInvestorBodySchema }),
  updateInvestorHandler,
)
investorsAdminRouter.post(
  '/:id/invite',
  requirePermission(PERMISSIONS.INVESTORS_INVITE),
  validate({ params: idParamsSchema }),
  inviteInvestorHandler,
)
investorsAdminRouter.post(
  '/:id/suspend',
  requirePermission(PERMISSIONS.INVESTORS_SUSPEND),
  validate({ params: idParamsSchema, body: reasonBodySchema }),
  suspendInvestorHandler,
)
investorsAdminRouter.post(
  '/:id/revoke',
  requirePermission(PERMISSIONS.INVESTORS_REVOKE),
  validate({ params: idParamsSchema, body: reasonBodySchema }),
  revokeInvestorHandler,
)
investorsAdminRouter.post(
  '/:id/activate',
  requirePermission(PERMISSIONS.INVESTORS_MANAGE),
  validate({ params: idParamsSchema }),
  activateInvestorHandler,
)
investorsAdminRouter.get(
  '/:id/access',
  requirePermission(PERMISSIONS.INVESTORS_VIEW),
  validate({ params: idParamsSchema }),
  getAccessHandler,
)
investorsAdminRouter.put(
  '/:id/access',
  requirePermission(PERMISSIONS.INVESTORS_MANAGE_ACCESS),
  validate({ params: idParamsSchema, body: replaceAccessBodySchema }),
  replaceAccessHandler,
)
investorsAdminRouter.get(
  '/:id/activity',
  requirePermission(PERMISSIONS.INVESTORS_VIEW),
  validate({ params: idParamsSchema }),
  activityHandler,
)
investorsAdminRouter.get(
  '/:id/agreements',
  requirePermission(PERMISSIONS.INVESTORS_VIEW),
  validate({ params: idParamsSchema }),
  listAgreementsHandler,
)
investorsAdminRouter.post(
  '/:id/agreements',
  requirePermission(PERMISSIONS.INVESTORS_MANAGE),
  validate({ params: idParamsSchema, body: createInvestorAgreementBodySchema }),
  createAgreementHandler,
)
investorsAdminRouter.post(
  '/:id/agreements/:agreementId/close',
  requirePermission(PERMISSIONS.INVESTORS_MANAGE),
  validate({ params: investorAgreementParamsSchema }),
  closeAgreementHandler,
)
investorsAdminRouter.get(
  '/:id/settlements',
  requirePermission(PERMISSIONS.INVESTORS_VIEW),
  validate({ params: idParamsSchema }),
  listSettlementsHandler,
)
investorsAdminRouter.post(
  '/:id/settlements/preview',
  requirePermission(PERMISSIONS.INVESTORS_VIEW),
  validate({ params: idParamsSchema, body: investorSettlementPeriodBodySchema }),
  previewSettlementHandler,
)
investorsAdminRouter.post(
  '/:id/settlements',
  requirePermission(PERMISSIONS.INVESTORS_MANAGE),
  validate({ params: idParamsSchema, body: investorSettlementPeriodBodySchema }),
  createSettlementHandler,
)
investorsAdminRouter.get(
  '/:id/settlements/:settlementId',
  requirePermission(PERMISSIONS.INVESTORS_VIEW),
  validate({ params: investorSettlementParamsSchema }),
  getSettlementHandler,
)
investorsAdminRouter.post(
  '/:id/settlements/:settlementId/pay',
  requirePermission(PERMISSIONS.INVESTORS_MANAGE),
  validate({ params: investorSettlementParamsSchema, body: investorSettlementPayBodySchema }),
  paySettlementHandler,
)
investorsAdminRouter.get(
  '/:id/statement',
  requirePermission(PERMISSIONS.INVESTORS_VIEW),
  validate({ params: idParamsSchema }),
  statementHandler,
)

/** Investor portal APIs (authenticated investor only). */
export const investorPortalRouter = Router()

investorPortalRouter.post(
  '/invitations/accept',
  validate({ body: acceptInviteBodySchema }),
  acceptInviteHandler,
)

investorPortalRouter.use(authenticate, requireActiveInvestor)

investorPortalRouter.get('/overview', requirePermission(PERMISSIONS.INVESTOR_VIEW_OVERVIEW), validate({ query: investorPortalQuerySchema }), overviewHandler)
investorPortalRouter.get('/fleet', requirePermission(PERMISSIONS.INVESTOR_VIEW_FLEET), validate({ query: investorPortalQuerySchema }), fleetHandler)
investorPortalRouter.get('/fleet/:vehicleId', requirePermission(PERMISSIONS.INVESTOR_VIEW_FLEET), validate({ params: vehicleParamsSchema }), fleetVehicleHandler)
investorPortalRouter.get('/performance', requirePermission(PERMISSIONS.INVESTOR_VIEW_PERFORMANCE), validate({ query: investorPortalQuerySchema }), performanceHandler)
investorPortalRouter.get('/financial-summary', requirePermission(PERMISSIONS.INVESTOR_VIEW_FINANCIAL), validate({ query: investorPortalQuerySchema }), financialHandler)
investorPortalRouter.get('/statement', requirePermission(PERMISSIONS.INVESTOR_VIEW_FINANCIAL), portalStatementHandler)
investorPortalRouter.get('/settlements', requirePermission(PERMISSIONS.INVESTOR_VIEW_FINANCIAL), portalSettlementsHandler)
investorPortalRouter.get('/settlements/:id', requirePermission(PERMISSIONS.INVESTOR_VIEW_FINANCIAL), validate({ params: idParamsSchema }), portalSettlementHandler)
investorPortalRouter.get('/contracts', requirePermission(PERMISSIONS.INVESTOR_VIEW_CONTRACTS), validate({ query: investorPortalQuerySchema }), contractsHandler)
investorPortalRouter.get('/reports', requirePermission(PERMISSIONS.INVESTOR_VIEW_REPORTS), reportsHandler)
investorPortalRouter.get('/reports/export', requirePermission(PERMISSIONS.INVESTOR_EXPORT), validate({ query: investorExportQuerySchema }), exportHandler)
investorPortalRouter.get('/reports/:key', requirePermission(PERMISSIONS.INVESTOR_VIEW_REPORTS), validate({ params: reportKeyParamsSchema, query: investorPortalQuerySchema }), reportDetailHandler)
investorPortalRouter.get('/profile', requirePermission(PERMISSIONS.INVESTOR_PORTAL), profileHandler)
investorPortalRouter.patch('/profile', requirePermission(PERMISSIONS.PROFILE_UPDATE), validate({ body: updateInvestorProfileBodySchema }), updateProfileHandler)
investorPortalRouter.get('/filter-options', requirePermission(PERMISSIONS.INVESTOR_PORTAL), filterOptionsHandler)
