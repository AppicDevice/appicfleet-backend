import { Router } from 'express'
import { PERMISSIONS } from '../constants/permissions.js'
import {
  abortContractCreateHandler,
  activateContractHandler,
  amendPricingHandler,
  approveContractHandler,
  cancelContractHandler,
  completeContractHandler,
  convertFromBookingHandler,
  createContractDamageHandler,
  createContractHandler,
  deleteContractHandler,
  documentOcrHandler,
  downloadAgreementHistoryHandler,
  downloadContractDamageHandler,
  mulkiyaOcrHandler,
  vatCertificateOcrHandler,
  tradeLicenseOcrHandler,
  downloadContractDocumentHandler,
  extendContractHandler,
  getContractClosureHandler,
  getContractHandler,
  getContractPricingReconciliationHandler,
  getContractFinancialReconciliationHandler,
  listExtensionFinancialDiscrepanciesHandler,
  listReplacementFinancialDiscrepanciesHandler,
  listContractTimezoneReviewHandler,
  getContractStatsHandler,
  handoverHandler,
  issueFinalStatementHandler,
  listContractsHandler,
  quoteHandler,
  regenerateDocumentsHandler,
  rejectContractHandler,
  removeContractDocumentHandler,
  replaceVehicleHandler,
  restoreOriginalVehicleHandler,
  restoreContractHandler,
  resumeContractHandler,
  returnHandler,
  signHandler,
  signatureCallbackHandler,
  submitContractHandler,
  suspendContractHandler,
  terminateContractHandler,
  termsHandler,
  updateContractClosureHandler,
  updateContractHandler,
  uploadContractDocumentHandler,
} from '../controllers/contracts/contract.controller.js'
import {
  contractAssistantCreateHandler,
  contractAssistantStatusHandler,
  contractAssistantTurnHandler,
} from '../controllers/contracts/contract-assistant.controller.js'
import { authenticate, requirePermission } from '../middlewares/auth.middleware.js'
import { validate } from '../middlewares/validation.middleware.js'
import { idParamsSchema } from '../validations/common.validation.js'
import {
  abortContractCreateBodySchema,
  amendPricingBodySchema,
  contractAssistantCreateBodySchema,
  contractAssistantTurnBodySchema,
  contractDocumentOcrBodySchema,
  mulkiyaOcrBodySchema,
  vatCertificateOcrBodySchema,
  tradeLicenseOcrBodySchema,
  createContractBodySchema,
  createContractDamageBodySchema,
  contractAgreementHistoryParamsSchema,
  contractDamageParamsSchema,
  contractDocumentParamsSchema,
  contractStatsQuerySchema,
  extendContractBodySchema,
  handoverBodySchema,
  listContractsQuerySchema,
  quoteQuerySchema,
  reasonBodySchema,
  replaceVehicleBodySchema,
  restoreOriginalVehicleBodySchema,
  returnBodySchema,
  signatureBodySchema,
  signatureCallbackBodySchema,
  termsBodySchema,
  updateClosureBodySchema,
  updateContractBodySchema,
  uploadContractDocumentBodySchema,
} from '../validations/contract.validation.js'

export const contractRouter = Router()

contractRouter.use(authenticate)

contractRouter.get('/', requirePermission(PERMISSIONS.CONTRACT_VIEW), validate({ query: listContractsQuerySchema }), listContractsHandler)
contractRouter.get(
  '/stats',
  requirePermission(PERMISSIONS.CONTRACT_VIEW),
  validate({ query: contractStatsQuerySchema }),
  getContractStatsHandler,
)
contractRouter.get('/quote', requirePermission(PERMISSIONS.CONTRACT_VIEW), validate({ query: quoteQuerySchema }), quoteHandler)
contractRouter.get(
  '/extension-financial-discrepancies',
  requirePermission(PERMISSIONS.CONTRACT_VIEW),
  listExtensionFinancialDiscrepanciesHandler,
)
contractRouter.get(
  '/replacement-financial-discrepancies',
  requirePermission(PERMISSIONS.CONTRACT_VIEW),
  listReplacementFinancialDiscrepanciesHandler,
)
contractRouter.get(
  '/timezone-review',
  requirePermission(PERMISSIONS.CONTRACT_VIEW),
  listContractTimezoneReviewHandler,
)
contractRouter.post(
  '/document-ocr',
  requirePermission(PERMISSIONS.CONTRACT_VIEW),
  validate({ body: contractDocumentOcrBodySchema }),
  documentOcrHandler,
)
contractRouter.post(
  '/mulkiya-ocr',
  requirePermission(PERMISSIONS.CONTRACT_VIEW),
  validate({ body: mulkiyaOcrBodySchema }),
  mulkiyaOcrHandler,
)
contractRouter.post(
  '/vat-certificate-ocr',
  requirePermission(PERMISSIONS.CONTRACT_VIEW),
  validate({ body: vatCertificateOcrBodySchema }),
  vatCertificateOcrHandler,
)
contractRouter.post(
  '/trade-license-ocr',
  requirePermission(PERMISSIONS.CONTRACT_VIEW),
  validate({ body: tradeLicenseOcrBodySchema }),
  tradeLicenseOcrHandler,
)
contractRouter.get(
  '/ai-assistant/status',
  requirePermission(PERMISSIONS.CONTRACT_CREATE),
  contractAssistantStatusHandler,
)
contractRouter.post(
  '/ai-assistant/turn',
  requirePermission(PERMISSIONS.CONTRACT_CREATE),
  validate({ body: contractAssistantTurnBodySchema }),
  contractAssistantTurnHandler,
)
contractRouter.post(
  '/ai-assistant/create',
  requirePermission(PERMISSIONS.CONTRACT_CREATE),
  validate({ body: contractAssistantCreateBodySchema }),
  contractAssistantCreateHandler,
)
contractRouter.post(
  '/create-abort',
  requirePermission(PERMISSIONS.CONTRACT_CREATE),
  validate({ body: abortContractCreateBodySchema }),
  abortContractCreateHandler,
)
contractRouter.post('/', requirePermission(PERMISSIONS.CONTRACT_CREATE), validate({ body: createContractBodySchema }), createContractHandler)
contractRouter.post(
  '/from-booking/:id',
  requirePermission(PERMISSIONS.CONTRACT_CREATE),
  validate({ params: idParamsSchema }),
  convertFromBookingHandler,
)
contractRouter.post(
  '/signatures/callback',
  requirePermission(PERMISSIONS.CONTRACT_UPDATE),
  validate({ body: signatureCallbackBodySchema }),
  signatureCallbackHandler,
)
contractRouter.post(
  '/:id/documents',
  validate({ params: idParamsSchema, body: uploadContractDocumentBodySchema }),
  uploadContractDocumentHandler,
)
contractRouter.get(
  '/:id/documents/:documentId/content',
  requirePermission(PERMISSIONS.CONTRACT_VIEW_SENSITIVE),
  validate({ params: contractDocumentParamsSchema }),
  downloadContractDocumentHandler,
)
contractRouter.delete(
  '/:id/documents/:documentId',
  validate({ params: contractDocumentParamsSchema }),
  removeContractDocumentHandler,
)
contractRouter.post(
  '/:id/damages',
  validate({ params: idParamsSchema, body: createContractDamageBodySchema }),
  createContractDamageHandler,
)
contractRouter.get(
  '/:id/damages/:damageId/content',
  requirePermission(PERMISSIONS.CONTRACT_VIEW),
  validate({ params: contractDamageParamsSchema }),
  downloadContractDamageHandler,
)
contractRouter.get(
  '/:id/agreement-history/:historyId/content',
  requirePermission(PERMISSIONS.CONTRACT_VIEW),
  validate({ params: contractAgreementHistoryParamsSchema }),
  downloadAgreementHistoryHandler,
)
contractRouter.get(
  '/:id/pricing-reconciliation',
  requirePermission(PERMISSIONS.CONTRACT_VIEW),
  validate({ params: idParamsSchema }),
  getContractPricingReconciliationHandler,
)
contractRouter.get(
  '/:id/financial-reconciliation',
  requirePermission(PERMISSIONS.CONTRACT_VIEW),
  validate({ params: idParamsSchema }),
  getContractFinancialReconciliationHandler,
)
contractRouter.get('/:id', requirePermission(PERMISSIONS.CONTRACT_VIEW), validate({ params: idParamsSchema }), getContractHandler)
contractRouter.patch(
  '/:id',
  requirePermission(PERMISSIONS.CONTRACT_UPDATE),
  validate({ params: idParamsSchema, body: updateContractBodySchema }),
  updateContractHandler,
)
contractRouter.post('/:id/submit', requirePermission(PERMISSIONS.CONTRACT_UPDATE), validate({ params: idParamsSchema }), submitContractHandler)
contractRouter.post('/:id/approve', requirePermission(PERMISSIONS.CONTRACT_APPROVE), validate({ params: idParamsSchema }), approveContractHandler)
contractRouter.post(
  '/:id/reject',
  requirePermission(PERMISSIONS.CONTRACT_APPROVE),
  validate({ params: idParamsSchema, body: reasonBodySchema }),
  rejectContractHandler,
)
contractRouter.post('/:id/activate', requirePermission(PERMISSIONS.CONTRACT_ACTIVATE), validate({ params: idParamsSchema }), activateContractHandler)
contractRouter.post('/:id/suspend', requirePermission(PERMISSIONS.CONTRACT_UPDATE), validate({ params: idParamsSchema }), suspendContractHandler)
contractRouter.post('/:id/resume', requirePermission(PERMISSIONS.CONTRACT_ACTIVATE), validate({ params: idParamsSchema }), resumeContractHandler)
contractRouter.post('/:id/complete', requirePermission(PERMISSIONS.CONTRACT_UPDATE), validate({ params: idParamsSchema }), completeContractHandler)
contractRouter.get(
  '/:id/closure',
  requirePermission(PERMISSIONS.CONTRACT_VIEW),
  validate({ params: idParamsSchema }),
  getContractClosureHandler,
)
contractRouter.patch(
  '/:id/closure',
  requirePermission(PERMISSIONS.CONTRACT_UPDATE),
  validate({ params: idParamsSchema, body: updateClosureBodySchema }),
  updateContractClosureHandler,
)
contractRouter.post(
  '/:id/final-statement',
  requirePermission(PERMISSIONS.CONTRACT_UPDATE),
  validate({ params: idParamsSchema }),
  issueFinalStatementHandler,
)
contractRouter.post(
  '/:id/cancel',
  requirePermission(PERMISSIONS.CONTRACT_CANCEL),
  validate({ params: idParamsSchema, body: reasonBodySchema }),
  cancelContractHandler,
)
contractRouter.delete(
  '/:id',
  requirePermission(PERMISSIONS.CONTRACT_DELETE),
  validate({ params: idParamsSchema }),
  deleteContractHandler,
)
contractRouter.post(
  '/:id/restore',
  requirePermission(PERMISSIONS.CONTRACT_DELETE),
  validate({ params: idParamsSchema }),
  restoreContractHandler,
)
contractRouter.post(
  '/:id/terminate',
  requirePermission(PERMISSIONS.CONTRACT_CANCEL),
  validate({ params: idParamsSchema, body: reasonBodySchema }),
  terminateContractHandler,
)
contractRouter.post(
  '/:id/extend',
  requirePermission(PERMISSIONS.CONTRACT_EXTEND),
  validate({ params: idParamsSchema, body: extendContractBodySchema }),
  extendContractHandler,
)
contractRouter.post(
  '/:id/amend-pricing',
  requirePermission(PERMISSIONS.CONTRACT_AMEND_PRICING),
  validate({ params: idParamsSchema, body: amendPricingBodySchema }),
  amendPricingHandler,
)
contractRouter.post(
  '/:id/replace-vehicle',
  requirePermission(PERMISSIONS.CONTRACT_REPLACE_VEHICLE),
  validate({ params: idParamsSchema, body: replaceVehicleBodySchema }),
  replaceVehicleHandler,
)
contractRouter.post(
  '/:id/restore-original-vehicle',
  requirePermission(PERMISSIONS.CONTRACT_REPLACE_VEHICLE),
  validate({ params: idParamsSchema, body: restoreOriginalVehicleBodySchema }),
  restoreOriginalVehicleHandler,
)
contractRouter.post(
  '/:id/handover',
  requirePermission(PERMISSIONS.CONTRACT_HANDOVER),
  validate({ params: idParamsSchema, body: handoverBodySchema }),
  handoverHandler,
)
contractRouter.post(
  '/:id/return',
  requirePermission(PERMISSIONS.CONTRACT_RETURN),
  validate({ params: idParamsSchema, body: returnBodySchema }),
  returnHandler,
)
contractRouter.post(
  '/:id/terms',
  requirePermission(PERMISSIONS.CONTRACT_UPDATE),
  validate({ params: idParamsSchema, body: termsBodySchema }),
  termsHandler,
)
contractRouter.post(
  '/:id/sign',
  requirePermission(PERMISSIONS.CONTRACT_UPDATE),
  validate({ params: idParamsSchema, body: signatureBodySchema }),
  signHandler,
)
contractRouter.post(
  '/:id/generate-documents',
  requirePermission(PERMISSIONS.CONTRACT_UPDATE),
  validate({ params: idParamsSchema }),
  regenerateDocumentsHandler,
)
