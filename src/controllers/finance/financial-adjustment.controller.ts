import { getRequestMeta } from '../../helpers/requestMeta.js'
import { sendSuccess } from '../../helpers/response.js'
import { requireAccess } from '../../middlewares/auth.middleware.js'
import { getValidated } from '../../middlewares/validation.middleware.js'
import {
  allocateAdjustment,
  approveAdjustment,
  cancelAdjustment,
  createAdjustment,
  getAdjustment,
  getAdjustmentAuditHistory,
  getAdjustmentDashboard,
  issueAdjustment,
  listAdjustmentDirectory,
  listApprovalQueue,
  listEligibleInvoiceLines,
  listEligibleInvoices,
  listReasons,
  postAdjustment,
  recordSupplierCreditNote,
  rejectAdjustment,
  requestAdjustmentRefund,
  requestClarification,
  submitAdjustment,
  updateAdjustmentDraft,
} from '../../services/finance/financial-adjustment.service.js'
import type { ValidatedRequest } from '../../types/http.js'
import { asyncHandler } from '../../utils/asyncHandler.js'
import type {
  CreateAdjustmentBody,
  ListAdjustmentsQuery,
  UpdateAdjustmentBody,
} from '../../validations/financial-adjustment.validation.js'

export const listAdjustmentsHandler = asyncHandler(async (req, res) => {
  const { query } = getValidated<ValidatedRequest<unknown, ListAdjustmentsQuery>>(req)
  sendSuccess(res, 'Financial adjustments loaded successfully.', await listAdjustmentDirectory(requireAccess(req), query))
})

export const dashboardHandler = asyncHandler(async (req, res) => {
  const { query } = getValidated<ValidatedRequest<unknown, ListAdjustmentsQuery>>(req)
  sendSuccess(res, 'Financial adjustment dashboard loaded successfully.', await getAdjustmentDashboard(requireAccess(req), query))
})

export const approvalQueueHandler = asyncHandler(async (req, res) => {
  const { query } = getValidated<ValidatedRequest<unknown, ListAdjustmentsQuery>>(req)
  sendSuccess(res, 'Approval queue loaded successfully.', await listApprovalQueue(requireAccess(req), query))
})

export const reasonsHandler = asyncHandler(async (req, res) => {
  sendSuccess(res, 'Adjustment reasons loaded successfully.', await listReasons(requireAccess(req)))
})

export const eligibleInvoicesHandler = asyncHandler(async (req, res) => {
  const { query } = getValidated<ValidatedRequest<unknown, ListAdjustmentsQuery>>(req)
  sendSuccess(res, 'Eligible invoices loaded successfully.', await listEligibleInvoices(requireAccess(req), query))
})

export const eligibleLinesHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, { invoiceId: string }>>(req)
  sendSuccess(res, 'Eligible invoice lines loaded successfully.', await listEligibleInvoiceLines(requireAccess(req), params.invoiceId))
})

export const getAdjustmentHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, { id: string }>>(req)
  sendSuccess(res, 'Financial adjustment loaded successfully.', await getAdjustment(requireAccess(req), params.id))
})

export const createAdjustmentHandler = asyncHandler(async (req, res) => {
  const { body } = getValidated<ValidatedRequest<CreateAdjustmentBody>>(req)
  sendSuccess(
    res,
    'Financial adjustment draft saved successfully.',
    await createAdjustment(requireAccess(req), body, getRequestMeta(req)),
    201,
  )
})

export const updateAdjustmentHandler = asyncHandler(async (req, res) => {
  const { params, body } = getValidated<ValidatedRequest<UpdateAdjustmentBody, unknown, { id: string }>>(req)
  sendSuccess(res, 'Financial adjustment updated successfully.', await updateAdjustmentDraft(requireAccess(req), params.id, body, getRequestMeta(req)))
})

export const submitAdjustmentHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, { id: string }>>(req)
  sendSuccess(res, 'Financial adjustment submitted successfully.', await submitAdjustment(requireAccess(req), params.id, getRequestMeta(req)))
})

export const approveAdjustmentHandler = asyncHandler(async (req, res) => {
  const { params, body } = getValidated<ValidatedRequest<{ comments?: string }, unknown, { id: string }>>(req)
  sendSuccess(res, 'Financial adjustment approved successfully.', await approveAdjustment(requireAccess(req), params.id, body.comments, getRequestMeta(req)))
})

export const rejectAdjustmentHandler = asyncHandler(async (req, res) => {
  const { params, body } = getValidated<ValidatedRequest<{ reason: string }, unknown, { id: string }>>(req)
  sendSuccess(res, 'Financial adjustment rejected successfully.', await rejectAdjustment(requireAccess(req), params.id, body.reason, getRequestMeta(req)))
})

export const clarifyAdjustmentHandler = asyncHandler(async (req, res) => {
  const { params, body } = getValidated<ValidatedRequest<{ reason: string }, unknown, { id: string }>>(req)
  sendSuccess(res, 'Clarification requested successfully.', await requestClarification(requireAccess(req), params.id, body.reason, getRequestMeta(req)))
})

export const issueAdjustmentHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, { id: string }>>(req)
  sendSuccess(res, 'Financial adjustment issued successfully.', await issueAdjustment(requireAccess(req), params.id, getRequestMeta(req)))
})

export const postAdjustmentHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, { id: string }>>(req)
  sendSuccess(res, 'Financial adjustment posted successfully.', await postAdjustment(requireAccess(req), params.id, getRequestMeta(req)))
})

export const allocateAdjustmentHandler = asyncHandler(async (req, res) => {
  const { params, body } = getValidated<
    ValidatedRequest<{ targetDocumentType: string; targetDocumentId: string; amount: string }, unknown, { id: string }>
  >(req)
  sendSuccess(res, 'Credit allocated successfully.', await allocateAdjustment(requireAccess(req), params.id, body, getRequestMeta(req)))
})

export const refundAdjustmentHandler = asyncHandler(async (req, res) => {
  const { params, body } = getValidated<
    ValidatedRequest<{ amount: string; reason: string; idempotencyKey: string }, unknown, { id: string }>
  >(req)
  sendSuccess(res, 'Refund request created successfully.', await requestAdjustmentRefund(requireAccess(req), params.id, body, getRequestMeta(req)), 201)
})

export const supplierCreditHandler = asyncHandler(async (req, res) => {
  const { params, body } = getValidated<
    ValidatedRequest<{ supplierDocumentNumber: string; acknowledgementStatus?: string }, unknown, { id: string }>
  >(req)
  sendSuccess(res, 'Supplier credit note recorded successfully.', await recordSupplierCreditNote(requireAccess(req), params.id, body, getRequestMeta(req)))
})

export const cancelAdjustmentHandler = asyncHandler(async (req, res) => {
  const { params, body } = getValidated<ValidatedRequest<{ reason: string }, unknown, { id: string }>>(req)
  sendSuccess(res, 'Financial adjustment cancelled successfully.', await cancelAdjustment(requireAccess(req), params.id, body.reason, getRequestMeta(req)))
})

export const auditHistoryHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, { id: string }>>(req)
  sendSuccess(res, 'Audit history loaded successfully.', await getAdjustmentAuditHistory(requireAccess(req), params.id))
})

export const downloadAdjustmentPdfHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, { id: string }>>(req)
  const adjustment = await getAdjustment(requireAccess(req), params.id)
  if (adjustment.issuedDocumentType !== 'credit_note' || !adjustment.issuedDocumentId) {
    res.status(404).json({ success: false, message: 'Credit note PDF is not available for this adjustment.' })
    return
  }
  const { downloadCreditNotePdf } = await import('../../services/pdf/credit-note-pdf.service.js')
  const file = await downloadCreditNotePdf(requireAccess(req), adjustment.issuedDocumentId)
  res.setHeader('Content-Type', file.mimeType)
  res.setHeader('Content-Length', String(file.bytes.length))
  res.setHeader('Content-Disposition', `inline; filename="${file.filename.replace(/"/g, '')}"`)
  res.setHeader('Cache-Control', 'private, no-store')
  res.status(200).end(file.bytes)
})
