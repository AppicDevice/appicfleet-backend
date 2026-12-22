import { Router } from 'express'
import { PERMISSIONS } from '../constants/permissions.js'
import {
  approveCommissionHandler,
  approveEncashmentHandler,
  approveRecoveryHandler,
  approveSettlementHandler,
  assignCommissionHandler,
  cancelRecoveryHandler,
  createCommissionPlanHandler,
  createEncashmentHandler,
  createManualCommissionHandler,
  createRecoveryHandler,
  createSettlementHandler,
  disputeRecoveryHandler,
  generateCommissionHandler,
  listCommissionAssignmentsHandler,
  listCommissionPlansHandler,
  listCommissionsHandler,
  listEncashmentsHandler,
  listPayrollLocksHandler,
  listRecoveriesHandler,
  listSettlementsHandler,
  lockPayrollInputsHandler,
  postSettlementHandler,
  previewSettlementHandler,
  repayRecoveryHandler,
  saveAttributionHandler,
} from '../controllers/hr-finance/hr-finance.controller.js'
import { authenticate, requireAnyPermission, requirePermission } from '../middlewares/auth.middleware.js'
import { validate } from '../middlewares/validation.middleware.js'
import { idParamsSchema } from '../validations/common.validation.js'
import {
  assignCommissionBodySchema,
  attributionBodySchema,
  createCommissionPlanBodySchema,
  createEncashmentBodySchema,
  createRecoveryBodySchema,
  createSettlementBodySchema,
  generateCommissionBodySchema,
  listHrFinanceQuerySchema,
  settlementPreviewQuerySchema,
  lockPayrollInputsBodySchema,
  manualCommissionBodySchema,
  recoveryActionBodySchema,
} from '../validations/hr-finance.validation.js'

export const hrFinanceRouter = Router()
hrFinanceRouter.use(authenticate)

hrFinanceRouter.get('/commission-plans', requirePermission(PERMISSIONS.HR_COMMISSION_VIEW), validate({ query: listHrFinanceQuerySchema }), listCommissionPlansHandler)
hrFinanceRouter.post('/commission-plans', requirePermission(PERMISSIONS.HR_COMMISSION_MANAGE), validate({ body: createCommissionPlanBodySchema }), createCommissionPlanHandler)
hrFinanceRouter.get('/commission-assignments', requirePermission(PERMISSIONS.HR_COMMISSION_VIEW), validate({ query: listHrFinanceQuerySchema }), listCommissionAssignmentsHandler)
hrFinanceRouter.post('/commission-assignments', requirePermission(PERMISSIONS.HR_COMMISSION_MANAGE), validate({ body: assignCommissionBodySchema }), assignCommissionHandler)
hrFinanceRouter.post('/commission-attributions', requirePermission(PERMISSIONS.HR_COMMISSION_MANAGE), validate({ body: attributionBodySchema }), saveAttributionHandler)
hrFinanceRouter.post('/commissions/generate', requirePermission(PERMISSIONS.HR_COMMISSION_MANAGE), validate({ body: generateCommissionBodySchema }), generateCommissionHandler)
hrFinanceRouter.post('/commissions/manual', requirePermission(PERMISSIONS.HR_COMMISSION_MANAGE), validate({ body: manualCommissionBodySchema }), createManualCommissionHandler)
hrFinanceRouter.get('/commissions', requirePermission(PERMISSIONS.HR_COMMISSION_VIEW), validate({ query: listHrFinanceQuerySchema }), listCommissionsHandler)
hrFinanceRouter.post('/commissions/:id/approve', requirePermission(PERMISSIONS.HR_COMMISSION_APPROVE), validate({ params: idParamsSchema }), approveCommissionHandler)

hrFinanceRouter.get('/recoveries', requirePermission(PERMISSIONS.HR_RECOVERY_VIEW), validate({ query: listHrFinanceQuerySchema }), listRecoveriesHandler)
hrFinanceRouter.post('/recoveries', requirePermission(PERMISSIONS.HR_RECOVERY_MANAGE), validate({ body: createRecoveryBodySchema }), createRecoveryHandler)
hrFinanceRouter.post('/recoveries/:id/dispute', requirePermission(PERMISSIONS.HR_RECOVERY_MANAGE), validate({ params: idParamsSchema, body: recoveryActionBodySchema }), disputeRecoveryHandler)
hrFinanceRouter.post('/recoveries/:id/approve', requirePermission(PERMISSIONS.HR_RECOVERY_APPROVE), validate({ params: idParamsSchema, body: recoveryActionBodySchema }), approveRecoveryHandler)
hrFinanceRouter.post('/recoveries/:id/cancel', requirePermission(PERMISSIONS.HR_RECOVERY_APPROVE), validate({ params: idParamsSchema }), cancelRecoveryHandler)
hrFinanceRouter.post('/recoveries/:id/repay', requirePermission(PERMISSIONS.HR_RECOVERY_MANAGE), validate({ params: idParamsSchema, body: recoveryActionBodySchema }), repayRecoveryHandler)

hrFinanceRouter.get('/encashments', requirePermission(PERMISSIONS.LEAVE_VIEW), validate({ query: listHrFinanceQuerySchema }), listEncashmentsHandler)
hrFinanceRouter.post('/encashments', requirePermission(PERMISSIONS.HR_ENCASHMENT_MANAGE), validate({ body: createEncashmentBodySchema }), createEncashmentHandler)
hrFinanceRouter.post('/encashments/:id/approve', requirePermission(PERMISSIONS.LEAVE_APPROVE), validate({ params: idParamsSchema }), approveEncashmentHandler)

hrFinanceRouter.get('/settlements', requirePermission(PERMISSIONS.HR_SETTLEMENT_VIEW), validate({ query: listHrFinanceQuerySchema }), listSettlementsHandler)
hrFinanceRouter.get('/settlements/preview', requireAnyPermission([PERMISSIONS.HR_SETTLEMENT_VIEW, PERMISSIONS.HR_SETTLEMENT_MANAGE]), validate({ query: settlementPreviewQuerySchema }), previewSettlementHandler)
hrFinanceRouter.post('/settlements', requirePermission(PERMISSIONS.HR_SETTLEMENT_MANAGE), validate({ body: createSettlementBodySchema }), createSettlementHandler)
hrFinanceRouter.post('/settlements/:id/approve', requirePermission(PERMISSIONS.HR_SETTLEMENT_APPROVE), validate({ params: idParamsSchema }), approveSettlementHandler)
hrFinanceRouter.post('/settlements/:id/post', requirePermission(PERMISSIONS.HR_SETTLEMENT_APPROVE), validate({ params: idParamsSchema }), postSettlementHandler)

hrFinanceRouter.get('/payroll-locks', requirePermission(PERMISSIONS.ATTENDANCE_VIEW), validate({ query: listHrFinanceQuerySchema }), listPayrollLocksHandler)
hrFinanceRouter.post('/payroll-locks', requirePermission(PERMISSIONS.ATTENDANCE_APPROVE), validate({ body: lockPayrollInputsBodySchema }), lockPayrollInputsHandler)
