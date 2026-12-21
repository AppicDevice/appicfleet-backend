import { Router } from 'express'
import { PERMISSIONS } from '../constants/permissions.js'
import {
  allocateAdjustmentHandler,
  approvalQueueHandler,
  approveAdjustmentHandler,
  auditHistoryHandler,
  cancelAdjustmentHandler,
  clarifyAdjustmentHandler,
  createAdjustmentHandler,
  dashboardHandler,
  downloadAdjustmentPdfHandler,
  eligibleInvoicesHandler,
  eligibleLinesHandler,
  getAdjustmentHandler,
  issueAdjustmentHandler,
  listAdjustmentsHandler,
  postAdjustmentHandler,
  reasonsHandler,
  refundAdjustmentHandler,
  rejectAdjustmentHandler,
  submitAdjustmentHandler,
  supplierCreditHandler,
  updateAdjustmentHandler,
} from '../controllers/finance/financial-adjustment.controller.js'
import { authenticate, requirePermission } from '../middlewares/auth.middleware.js'
import { validate } from '../middlewares/validation.middleware.js'
import { idParamsSchema, objectIdSchema } from '../validations/common.validation.js'
import {
  allocateBodySchema,
  approveBodySchema,
  createAdjustmentBodySchema,
  listAdjustmentsQuerySchema,
  reasonBodySchema,
  refundFromAdjustmentBodySchema,
  supplierCreditBodySchema,
  updateAdjustmentBodySchema,
} from '../validations/financial-adjustment.validation.js'
import { z } from 'zod'

export const financialAdjustmentRouter = Router()
financialAdjustmentRouter.use(authenticate)

financialAdjustmentRouter.get(
  '/',
  requirePermission(PERMISSIONS.FINANCIAL_ADJUSTMENT_VIEW),
  validate({ query: listAdjustmentsQuerySchema }),
  listAdjustmentsHandler,
)
financialAdjustmentRouter.get(
  '/dashboard',
  requirePermission(PERMISSIONS.FINANCIAL_ADJUSTMENT_VIEW),
  validate({ query: listAdjustmentsQuerySchema }),
  dashboardHandler,
)
financialAdjustmentRouter.get(
  '/approval-queue',
  requirePermission(PERMISSIONS.FINANCIAL_ADJUSTMENT_VIEW),
  validate({ query: listAdjustmentsQuerySchema }),
  approvalQueueHandler,
)
financialAdjustmentRouter.get(
  '/reasons',
  requirePermission(PERMISSIONS.FINANCIAL_ADJUSTMENT_VIEW),
  reasonsHandler,
)
financialAdjustmentRouter.get(
  '/eligible-invoices',
  requirePermission(PERMISSIONS.FINANCIAL_ADJUSTMENT_VIEW),
  validate({ query: listAdjustmentsQuerySchema }),
  eligibleInvoicesHandler,
)
financialAdjustmentRouter.get(
  '/invoices/:invoiceId/eligible-lines',
  requirePermission(PERMISSIONS.FINANCIAL_ADJUSTMENT_VIEW),
  validate({ params: z.object({ invoiceId: objectIdSchema }) }),
  eligibleLinesHandler,
)
financialAdjustmentRouter.post(
  '/',
  requirePermission(PERMISSIONS.FINANCIAL_ADJUSTMENT_CREATE),
  validate({ body: createAdjustmentBodySchema }),
  createAdjustmentHandler,
)
financialAdjustmentRouter.get(
  '/:id/pdf',
  requirePermission(PERMISSIONS.FINANCIAL_ADJUSTMENT_VIEW),
  validate({ params: idParamsSchema }),
  downloadAdjustmentPdfHandler,
)
financialAdjustmentRouter.get(
  '/:id',
  requirePermission(PERMISSIONS.FINANCIAL_ADJUSTMENT_VIEW),
  validate({ params: idParamsSchema }),
  getAdjustmentHandler,
)
financialAdjustmentRouter.patch(
  '/:id',
  requirePermission(PERMISSIONS.FINANCIAL_ADJUSTMENT_EDIT_DRAFT),
  validate({ params: idParamsSchema, body: updateAdjustmentBodySchema }),
  updateAdjustmentHandler,
)
financialAdjustmentRouter.post(
  '/:id/submit',
  requirePermission(PERMISSIONS.FINANCIAL_ADJUSTMENT_SUBMIT),
  validate({ params: idParamsSchema }),
  submitAdjustmentHandler,
)
financialAdjustmentRouter.post(
  '/:id/approve',
  requirePermission(PERMISSIONS.FINANCIAL_ADJUSTMENT_APPROVE),
  validate({ params: idParamsSchema, body: approveBodySchema }),
  approveAdjustmentHandler,
)
financialAdjustmentRouter.post(
  '/:id/reject',
  requirePermission(PERMISSIONS.FINANCIAL_ADJUSTMENT_REJECT),
  validate({ params: idParamsSchema, body: reasonBodySchema }),
  rejectAdjustmentHandler,
)
financialAdjustmentRouter.post(
  '/:id/clarify',
  requirePermission(PERMISSIONS.FINANCIAL_ADJUSTMENT_APPROVE),
  validate({ params: idParamsSchema, body: reasonBodySchema }),
  clarifyAdjustmentHandler,
)
financialAdjustmentRouter.post(
  '/:id/issue',
  requirePermission(PERMISSIONS.FINANCIAL_ADJUSTMENT_ISSUE),
  validate({ params: idParamsSchema }),
  issueAdjustmentHandler,
)
financialAdjustmentRouter.post(
  '/:id/post',
  requirePermission(PERMISSIONS.FINANCIAL_ADJUSTMENT_POST),
  validate({ params: idParamsSchema }),
  postAdjustmentHandler,
)
financialAdjustmentRouter.post(
  '/:id/allocate',
  requirePermission(PERMISSIONS.FINANCIAL_ADJUSTMENT_ALLOCATE),
  validate({ params: idParamsSchema, body: allocateBodySchema }),
  allocateAdjustmentHandler,
)
financialAdjustmentRouter.post(
  '/:id/refund-request',
  requirePermission(PERMISSIONS.FINANCIAL_ADJUSTMENT_REFUND),
  validate({ params: idParamsSchema, body: refundFromAdjustmentBodySchema }),
  refundAdjustmentHandler,
)
financialAdjustmentRouter.post(
  '/:id/record-supplier-credit-note',
  requirePermission(PERMISSIONS.FINANCIAL_ADJUSTMENT_ISSUE),
  validate({ params: idParamsSchema, body: supplierCreditBodySchema }),
  supplierCreditHandler,
)
financialAdjustmentRouter.post(
  '/:id/cancel',
  requirePermission(PERMISSIONS.FINANCIAL_ADJUSTMENT_EDIT_DRAFT),
  validate({ params: idParamsSchema, body: reasonBodySchema }),
  cancelAdjustmentHandler,
)
financialAdjustmentRouter.get(
  '/:id/audit-history',
  requirePermission(PERMISSIONS.FINANCIAL_ADJUSTMENT_VIEW_AUDIT),
  validate({ params: idParamsSchema }),
  auditHistoryHandler,
)
financialAdjustmentRouter.get(
  '/:id/accounting-entries',
  requirePermission(PERMISSIONS.FINANCIAL_ADJUSTMENT_VIEW),
  validate({ params: idParamsSchema }),
  getAdjustmentHandler,
)
