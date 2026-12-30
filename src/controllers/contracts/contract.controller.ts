import { getRequestMeta } from '../../helpers/requestMeta.js'
import { sendSuccess } from '../../helpers/response.js'
import { requireAccess } from '../../middlewares/auth.middleware.js'
import { getValidated } from '../../middlewares/validation.middleware.js'
import {
  getContractClosure,
  issueFinalStatement,
  updateContractClosure,
} from '../../services/contracts/contract-closure.service.js'
import {
  abortContractCreate,
  activateContract,
  addTerms,
  amendPricing,
  applySignatureCallback,
  approveContract,
  cancelContract,
  completeContract,
  convertBookingToContract,
  createDraft,
  deleteContract,
  generateDeferredContractCreatePdfs,
  extendContract,
  getContract,
  getContractRegisterStats,
  listContractDirectory,
  quoteForCaller,
  recordHandover,
  recordReturn,
  regenerateContractDocuments,
  rejectContract,
  replaceVehicle,
  restoreOriginalVehicle,
  restoreContract,
  resumeContract,
  signContract,
  submitForApproval,
  suspendContract,
  terminateContract,
  updateDraft,
} from '../../services/contracts/contract.service.js'
import { downloadAgreementHistoryPdf } from '../../services/contracts/contract-agreement-history.service.js'
import { reconcileContractRentalInvoices } from '../../services/finance/rental-invoice-reconciliation.service.js'
import {
  listExtensionFinancialDiscrepancies,
  listReplacementFinancialDiscrepancies,
  reconcileContractFinancialReport,
} from '../../services/contracts/contract-financial-summary.service.js'
import { listContractTimezoneReview } from '../../services/contracts/contract-timezone-review.service.js'
import {
  createContractDamage,
  downloadContractDamageImage,
} from '../../services/contracts/contract-damage.service.js'
import {
  downloadContractDocument,
  removeContractDocument,
  uploadContractDocument,
} from '../../services/contracts/contract-document.service.js'
import { previewContractDocumentOcr } from '../../services/contracts/contract-ocr.service.js'
import { previewMulkiyaOcr } from '../../services/contracts/mulkiya-ocr.service.js'
import { previewVatCertificateOcr } from '../../services/contracts/vat-certificate-ocr.service.js'
import { previewTradeLicenseOcr } from '../../services/contracts/trade-license-ocr.service.js'
import type { ValidatedRequest } from '../../types/http.js'
import { asyncHandler } from '../../utils/asyncHandler.js'
import type { CustomerIdParams } from '../../validations/customer.validation.js'
import type {
  AbortContractCreateBody,
  AmendPricingBody,
  ContractAgreementHistoryParams,
  ContractDamageParams,
  ContractDocumentOcrBody,
  ContractStatsQuery,
  ContractDocumentParams,
  CreateContractBody,
  CreateContractDamageBody,
  ExtendContractBody,
  HandoverBody,
  ListContractsQuery,
  MulkiyaOcrBody,
  VatCertificateOcrBody,
  TradeLicenseOcrBody,
  QuoteQuery,
  ReplaceVehicleBody,
  RestoreOriginalVehicleBody,
  ReturnBody,
  SignatureBody,
  SignatureCallbackBody,
  UpdateClosureBody,
  UpdateContractBody,
  UploadContractDocumentBody,
} from '../../validations/contract.validation.js'

const reasonOf = (body: { reason: string }) => body.reason

export const getContractStatsHandler = asyncHandler(async (req, res) => {
  const { query } = getValidated<ValidatedRequest<unknown, ContractStatsQuery>>(req)
  const stats = await getContractRegisterStats(requireAccess(req), query)
  sendSuccess(res, 'Contract stats loaded successfully.', stats)
})

export const listContractsHandler = asyncHandler(async (req, res) => {
  const { query } = getValidated<ValidatedRequest<unknown, ListContractsQuery>>(req)
  const page = await listContractDirectory(requireAccess(req), query)
  sendSuccess(res, 'Contracts loaded successfully.', page)
})

export const quoteHandler = asyncHandler(async (req, res) => {
  const { query } = getValidated<ValidatedRequest<unknown, QuoteQuery>>(req)
  const quote = await quoteForCaller(requireAccess(req), query)
  sendSuccess(res, 'Contract quote loaded successfully.', quote)
})

export const documentOcrHandler = asyncHandler(async (req, res) => {
  const { body } = getValidated<ValidatedRequest<ContractDocumentOcrBody>>(req)
  const result = await previewContractDocumentOcr(requireAccess(req), body)
  sendSuccess(res, 'Document OCR completed successfully.', result)
})

export const mulkiyaOcrHandler = asyncHandler(async (req, res) => {
  const { body } = getValidated<ValidatedRequest<MulkiyaOcrBody>>(req)
  const result = await previewMulkiyaOcr(requireAccess(req), body)
  sendSuccess(res, 'Mulkiya OCR completed successfully.', result)
})

export const vatCertificateOcrHandler = asyncHandler(async (req, res) => {
  const { body } = getValidated<ValidatedRequest<VatCertificateOcrBody>>(req)
  const result = await previewVatCertificateOcr(requireAccess(req), body)
  sendSuccess(res, 'VAT certificate OCR completed successfully.', result)
})

export const tradeLicenseOcrHandler = asyncHandler(async (req, res) => {
  const { body } = getValidated<ValidatedRequest<TradeLicenseOcrBody>>(req)
  const result = await previewTradeLicenseOcr(requireAccess(req), body)
  sendSuccess(res, 'Trade license OCR completed successfully.', result)
})

function watchClientAbort(req: { aborted?: boolean; on: (event: string, listener: () => void) => void }, res: { writableEnded: boolean; on: (event: string, listener: () => void) => void }) {
  let cancelled = false
  const mark = () => {
    if (!res.writableEnded) cancelled = true
  }
  req.on('aborted', mark)
  res.on('close', mark)
  return () => cancelled || Boolean(req.aborted)
}

export const createContractHandler = asyncHandler(async (req, res) => {
  const { body } = getValidated<ValidatedRequest<CreateContractBody>>(req)
  const access = requireAccess(req)
  const meta = getRequestMeta(req)
  const clientGone = watchClientAbort(req, res)
  const contract = await createDraft(access, body, meta, { isCancelled: clientGone })
  if (clientGone()) {
    await abortContractCreate(
      access,
      { organizationId: body.organizationId, createKey: body.createKey, contractId: contract.id },
      meta,
    )
    return
  }
  const activated = contract.status === 'active'
  sendSuccess(
    res,
    activated
      ? 'Contract saved and activated successfully.'
      : 'Contract draft saved successfully. Add a signature to activate.',
    contract,
    201,
  )
  void generateDeferredContractCreatePdfs(access, contract, meta)
})

export const abortContractCreateHandler = asyncHandler(async (req, res) => {
  const { body } = getValidated<ValidatedRequest<AbortContractCreateBody>>(req)
  const result = await abortContractCreate(requireAccess(req), body, getRequestMeta(req))
  sendSuccess(res, 'Contract create rolled back.', result)
})

export const uploadContractDocumentHandler = asyncHandler(async (req, res) => {
  const { body, params } =
    getValidated<ValidatedRequest<UploadContractDocumentBody, unknown, CustomerIdParams>>(req)
  const document = await uploadContractDocument(requireAccess(req), params.id, body, getRequestMeta(req))
  sendSuccess(res, 'Contract document uploaded successfully.', document, 201)
})

function asciiFilename(filename: string): string {
  return filename.replace(/[^A-Za-z0-9._-]/g, '_')
}

export const downloadContractDocumentHandler = asyncHandler(async (req, res) => {
  const { params } =
    getValidated<ValidatedRequest<unknown, unknown, ContractDocumentParams>>(req)
  const file = await downloadContractDocument(requireAccess(req), params.id, params.documentId)
  res.setHeader('Content-Type', file.mimeType)
  res.setHeader('Content-Length', String(file.bytes.length))
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${asciiFilename(file.filename)}"; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
  )
  res.setHeader('Cache-Control', 'private, no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.status(200).end(file.bytes)
})

export const removeContractDocumentHandler = asyncHandler(async (req, res) => {
  const { params } =
    getValidated<ValidatedRequest<unknown, unknown, ContractDocumentParams>>(req)
  const result = await removeContractDocument(
    requireAccess(req),
    params.id,
    params.documentId,
    getRequestMeta(req),
  )
  sendSuccess(res, 'Contract document removed successfully.', result)
})

export const createContractDamageHandler = asyncHandler(async (req, res) => {
  const { body, params } =
    getValidated<ValidatedRequest<CreateContractDamageBody, unknown, CustomerIdParams>>(req)
  const damage = await createContractDamage(requireAccess(req), params.id, body, getRequestMeta(req))
  sendSuccess(res, 'Contract damage recorded successfully.', damage, 201)
})

export const downloadContractDamageHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, ContractDamageParams>>(req)
  const file = await downloadContractDamageImage(requireAccess(req), params.id, params.damageId)
  res.setHeader('Content-Type', file.mimeType)
  res.setHeader('Content-Length', String(file.bytes.length))
  res.setHeader(
    'Content-Disposition',
    `inline; filename="${asciiFilename(file.filename)}"; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
  )
  res.setHeader('Cache-Control', 'private, no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.status(200).end(file.bytes)
})

export const downloadAgreementHistoryHandler = asyncHandler(async (req, res) => {
  const { params } =
    getValidated<ValidatedRequest<unknown, unknown, ContractAgreementHistoryParams>>(req)
  const file = await downloadAgreementHistoryPdf(requireAccess(req), params.id, params.historyId)
  res.setHeader('Content-Type', file.mimeType)
  res.setHeader('Content-Length', String(file.bytes.length))
  res.setHeader(
    'Content-Disposition',
    `inline; filename="${asciiFilename(file.filename)}"; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
  )
  res.setHeader('Cache-Control', 'private, no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.status(200).end(file.bytes)
})

export const convertFromBookingHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, CustomerIdParams>>(req)
  const contract = await convertBookingToContract(requireAccess(req), params.id, getRequestMeta(req))
  sendSuccess(res, 'Booking converted to an active contract.', contract, contract.bookingId ? 200 : 201)
})

export const signatureCallbackHandler = asyncHandler(async (req, res) => {
  const { body } = getValidated<ValidatedRequest<SignatureCallbackBody>>(req)
  const result = await applySignatureCallback(requireAccess(req), body, getRequestMeta(req))
  sendSuccess(res, result.duplicate ? 'Signature event already processed.' : 'Signature event processed.', result)
})

export const getContractHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, CustomerIdParams>>(req)
  const contract = await getContract(requireAccess(req), params.id)
  sendSuccess(res, 'Contract loaded successfully.', contract)
})

export const getContractPricingReconciliationHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, CustomerIdParams>>(req)
  const report = await reconcileContractRentalInvoices(requireAccess(req), params.id)
  sendSuccess(res, 'Rental invoice reconciliation loaded.', report)
})

export const getContractFinancialReconciliationHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, CustomerIdParams>>(req)
  const report = await reconcileContractFinancialReport(requireAccess(req), params.id)
  sendSuccess(res, 'Contract financial reconciliation loaded.', report)
})

export const listExtensionFinancialDiscrepanciesHandler = asyncHandler(async (req, res) => {
  const organizationId = typeof req.query.organizationId === 'string' ? req.query.organizationId : undefined
  const report = await listExtensionFinancialDiscrepancies(requireAccess(req), organizationId)
  sendSuccess(res, 'Extension financial discrepancy report loaded.', report)
})

export const listReplacementFinancialDiscrepanciesHandler = asyncHandler(async (req, res) => {
  const organizationId = typeof req.query.organizationId === 'string' ? req.query.organizationId : undefined
  const report = await listReplacementFinancialDiscrepancies(requireAccess(req), organizationId)
  sendSuccess(res, 'Replacement financial discrepancy report loaded.', report)
})

export const listContractTimezoneReviewHandler = asyncHandler(async (req, res) => {
  const organizationId = typeof req.query.organizationId === 'string' ? req.query.organizationId : undefined
  const report = await listContractTimezoneReview(requireAccess(req), { organizationId })
  sendSuccess(res, 'Contract timezone review loaded.', report)
})

export const updateContractHandler = asyncHandler(async (req, res) => {
  const { body, params } = getValidated<ValidatedRequest<UpdateContractBody, unknown, CustomerIdParams>>(req)
  const contract = await updateDraft(requireAccess(req), params.id, body, getRequestMeta(req))
  sendSuccess(res, 'Contract saved successfully.', contract)
})

export const submitContractHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, CustomerIdParams>>(req)
  const contract = await submitForApproval(requireAccess(req), params.id, getRequestMeta(req))
  sendSuccess(res, 'Contract submitted for approval.', contract)
})

export const approveContractHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, CustomerIdParams>>(req)
  const contract = await approveContract(requireAccess(req), params.id, getRequestMeta(req))
  sendSuccess(res, 'Contract approved successfully.', contract)
})

export const rejectContractHandler = asyncHandler(async (req, res) => {
  const { body, params } = getValidated<ValidatedRequest<{ reason: string }, unknown, CustomerIdParams>>(req)
  const contract = await rejectContract(requireAccess(req), params.id, reasonOf(body), getRequestMeta(req))
  sendSuccess(res, 'Contract rejected successfully.', contract)
})

export const activateContractHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, CustomerIdParams>>(req)
  const contract = await activateContract(requireAccess(req), params.id, getRequestMeta(req))
  sendSuccess(res, 'Contract activated successfully.', contract)
})

export const suspendContractHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, CustomerIdParams>>(req)
  const contract = await suspendContract(requireAccess(req), params.id, getRequestMeta(req))
  sendSuccess(res, 'Contract suspended successfully.', contract)
})

export const resumeContractHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, CustomerIdParams>>(req)
  const contract = await resumeContract(requireAccess(req), params.id, getRequestMeta(req))
  sendSuccess(res, 'Contract resumed successfully.', contract)
})

export const completeContractHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, CustomerIdParams>>(req)
  const contract = await completeContract(requireAccess(req), params.id, getRequestMeta(req))
  sendSuccess(res, 'Contract completed successfully.', contract)
})

export const cancelContractHandler = asyncHandler(async (req, res) => {
  const { body, params } = getValidated<ValidatedRequest<{ reason: string }, unknown, CustomerIdParams>>(req)
  const contract = await cancelContract(requireAccess(req), params.id, reasonOf(body), getRequestMeta(req))
  sendSuccess(res, 'Contract cancelled successfully.', contract)
})

export const deleteContractHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, CustomerIdParams>>(req)
  await deleteContract(requireAccess(req), params.id, getRequestMeta(req))
  sendSuccess(res, 'Contract moved to trash successfully.', null)
})

export const restoreContractHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, CustomerIdParams>>(req)
  const contract = await restoreContract(requireAccess(req), params.id, getRequestMeta(req))
  sendSuccess(res, 'Contract restored successfully.', contract)
})

export const terminateContractHandler = asyncHandler(async (req, res) => {
  const { body, params } = getValidated<ValidatedRequest<{ reason: string }, unknown, CustomerIdParams>>(req)
  const contract = await terminateContract(requireAccess(req), params.id, reasonOf(body), getRequestMeta(req))
  sendSuccess(res, 'Contract terminated successfully.', contract)
})

export const extendContractHandler = asyncHandler(async (req, res) => {
  const { body, params } = getValidated<ValidatedRequest<ExtendContractBody, unknown, CustomerIdParams>>(req)
  const contract = await extendContract(requireAccess(req), params.id, body, getRequestMeta(req))
  sendSuccess(res, 'Contract extended successfully.', contract)
})

export const amendPricingHandler = asyncHandler(async (req, res) => {
  const { body, params } = getValidated<ValidatedRequest<AmendPricingBody, unknown, CustomerIdParams>>(req)
  const contract = await amendPricing(requireAccess(req), params.id, body, getRequestMeta(req))
  sendSuccess(res, 'Pricing amendment saved successfully.', contract)
})

export const replaceVehicleHandler = asyncHandler(async (req, res) => {
  const { body, params } = getValidated<ValidatedRequest<ReplaceVehicleBody, unknown, CustomerIdParams>>(req)
  const contract = await replaceVehicle(requireAccess(req), params.id, body, getRequestMeta(req))
  sendSuccess(res, 'Vehicle replaced on the same contract.', contract)
})

export const restoreOriginalVehicleHandler = asyncHandler(async (req, res) => {
  const { body, params } = getValidated<ValidatedRequest<RestoreOriginalVehicleBody, unknown, CustomerIdParams>>(req)
  const contract = await restoreOriginalVehicle(requireAccess(req), params.id, body, getRequestMeta(req))
  sendSuccess(res, 'Original vehicle restored on the same contract.', contract)
})

export const handoverHandler = asyncHandler(async (req, res) => {
  const { body, params } = getValidated<ValidatedRequest<HandoverBody, unknown, CustomerIdParams>>(req)
  const contract = await recordHandover(requireAccess(req), params.id, body, getRequestMeta(req))
  sendSuccess(res, 'Handover recorded successfully.', contract)
})

export const returnHandler = asyncHandler(async (req, res) => {
  const { body, params } = getValidated<ValidatedRequest<ReturnBody, unknown, CustomerIdParams>>(req)
  const contract = await recordReturn(requireAccess(req), params.id, body, getRequestMeta(req))
  sendSuccess(res, 'Return recorded successfully.', contract)
})

export const termsHandler = asyncHandler(async (req, res) => {
  const { body, params } = getValidated<ValidatedRequest<{ content: string }, unknown, CustomerIdParams>>(req)
  const contract = await addTerms(requireAccess(req), params.id, body.content, getRequestMeta(req))
  sendSuccess(res, 'Terms version saved successfully.', contract)
})

export const signHandler = asyncHandler(async (req, res) => {
  const { body, params } = getValidated<ValidatedRequest<SignatureBody, unknown, CustomerIdParams>>(req)
  const contract = await signContract(requireAccess(req), params.id, body, getRequestMeta(req))
  sendSuccess(res, 'Signature recorded successfully.', contract)
})

export const regenerateDocumentsHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, CustomerIdParams>>(req)
  const contract = await regenerateContractDocuments(
    requireAccess(req),
    params.id,
    getRequestMeta(req),
  )
  sendSuccess(res, 'Contract PDF and invoice regenerated successfully.', contract)
})

export const getContractClosureHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, CustomerIdParams>>(req)
  const closure = await getContractClosure(requireAccess(req), params.id)
  sendSuccess(res, 'Contract closure loaded successfully.', closure)
})

export const updateContractClosureHandler = asyncHandler(async (req, res) => {
  const { body, params } = getValidated<ValidatedRequest<UpdateClosureBody, unknown, CustomerIdParams>>(req)
  const closure = await updateContractClosure(requireAccess(req), params.id, body, getRequestMeta(req))
  sendSuccess(res, 'Contract closure updated successfully.', closure)
})

export const issueFinalStatementHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, CustomerIdParams>>(req)
  const statement = await issueFinalStatement(requireAccess(req), params.id, getRequestMeta(req))
  sendSuccess(res, 'Final statement issued successfully (not a tax invoice).', statement, 201)
})
