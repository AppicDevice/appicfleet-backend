import { getRequestMeta } from '../../helpers/requestMeta.js'
import { sendSuccess } from '../../helpers/response.js'
import { requireAccess } from '../../middlewares/auth.middleware.js'
import { getValidated } from '../../middlewares/validation.middleware.js'
import {
  approveJournal,
  listJournalApprovals,
  rejectJournal,
  submitJournalForApproval,
} from '../../services/accounting/journal-approval.service.js'
import type { ValidatedRequest } from '../../types/http.js'
import { asyncHandler } from '../../utils/asyncHandler.js'
import type { CustomerIdParams } from '../../validations/customer.validation.js'

export const listApprovalsHandler = asyncHandler(async (req, res) => {
  sendSuccess(
    res,
    'Journal approvals loaded.',
    await listJournalApprovals(requireAccess(req), req.query as Record<string, unknown>),
  )
})

export const submitApprovalHandler = asyncHandler(async (req, res) => {
  const { params, body } = getValidated<
    ValidatedRequest<{ reason?: string }, unknown, CustomerIdParams>
  >(req)
  sendSuccess(
    res,
    'Journal submitted for approval.',
    await submitJournalForApproval(
      requireAccess(req),
      params.id,
      body?.reason,
      getRequestMeta(req),
    ),
  )
})

export const approveJournalHandler = asyncHandler(async (req, res) => {
  const { params, body } = getValidated<
    ValidatedRequest<{ reason?: string }, unknown, CustomerIdParams>
  >(req)
  sendSuccess(
    res,
    'Journal approved and posted.',
    await approveJournal(requireAccess(req), params.id, body?.reason, getRequestMeta(req)),
  )
})

export const rejectJournalHandler = asyncHandler(async (req, res) => {
  const { params, body } = getValidated<
    ValidatedRequest<{ reason: string }, unknown, CustomerIdParams>
  >(req)
  sendSuccess(
    res,
    'Journal approval rejected.',
    await rejectJournal(requireAccess(req), params.id, body.reason, getRequestMeta(req)),
  )
})
