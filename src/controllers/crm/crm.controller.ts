import { getRequestMeta } from '../../helpers/requestMeta.js'
import { sendSuccess } from '../../helpers/response.js'
import { requireAccess } from '../../middlewares/auth.middleware.js'
import { getValidated } from '../../middlewares/validation.middleware.js'
import {
  acceptCrmQuote,
  completeFollowup,
  createCrmQuote,
  createFollowup,
  createLead,
  getCrmQuote,
  getLead,
  listCrmQuotes,
  listLeadDirectory,
  listTargetDirectory,
  moveLeadStage,
  rejectCrmQuote,
  saveSalesTarget,
  sendCrmQuote,
  updateLeadFields,
} from '../../services/crm/crm.service.js'
import type { ValidatedRequest } from '../../types/http.js'
import { asyncHandler } from '../../utils/asyncHandler.js'
import type { CustomerIdParams } from '../../validations/customer.validation.js'
import type {
  CreateFollowupBody,
  CreateLeadBody,
  CreateQuoteBody,
  ListLeadsQuery,
  ListQuotesQuery,
  ListTargetsQuery,
  MoveLeadStageBody,
  RejectQuoteBody,
  UpdateLeadBody,
  UpsertTargetBody,
} from '../../validations/crm.validation.js'

export const listLeadsHandler = asyncHandler(async (req, res) => {
  const { query } = getValidated<ValidatedRequest<unknown, ListLeadsQuery>>(req)
  sendSuccess(res, 'Leads loaded successfully.', await listLeadDirectory(requireAccess(req), query))
})

export const getLeadHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, CustomerIdParams>>(req)
  sendSuccess(res, 'Lead loaded successfully.', await getLead(requireAccess(req), params.id))
})

export const createLeadHandler = asyncHandler(async (req, res) => {
  const { body } = getValidated<ValidatedRequest<CreateLeadBody>>(req)
  const lead = await createLead(requireAccess(req), body, getRequestMeta(req))
  sendSuccess(res, 'Lead created successfully.', lead, 201)
})

export const updateLeadHandler = asyncHandler(async (req, res) => {
  const { body, params } = getValidated<ValidatedRequest<UpdateLeadBody, unknown, CustomerIdParams>>(req)
  sendSuccess(
    res,
    'Lead updated successfully.',
    await updateLeadFields(requireAccess(req), params.id, body, getRequestMeta(req)),
  )
})

export const moveLeadStageHandler = asyncHandler(async (req, res) => {
  const { body, params } = getValidated<ValidatedRequest<MoveLeadStageBody, unknown, CustomerIdParams>>(req)
  sendSuccess(
    res,
    'Lead stage updated successfully.',
    await moveLeadStage(requireAccess(req), params.id, body.stage, body.lostReason, getRequestMeta(req)),
  )
})

export const createQuoteHandler = asyncHandler(async (req, res) => {
  const { body, params } = getValidated<ValidatedRequest<CreateQuoteBody, unknown, CustomerIdParams>>(req)
  const quote = await createCrmQuote(requireAccess(req), params.id, body, getRequestMeta(req))
  sendSuccess(res, 'Quote created successfully.', quote, 201)
})

export const listQuotesHandler = asyncHandler(async (req, res) => {
  const { query } = getValidated<ValidatedRequest<unknown, ListQuotesQuery>>(req)
  sendSuccess(res, 'Quotes loaded successfully.', await listCrmQuotes(requireAccess(req), query))
})

export const getQuoteHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, CustomerIdParams>>(req)
  sendSuccess(res, 'Quote loaded successfully.', await getCrmQuote(requireAccess(req), params.id))
})

export const sendQuoteHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, CustomerIdParams>>(req)
  sendSuccess(
    res,
    'Quote sent successfully.',
    await sendCrmQuote(requireAccess(req), params.id, getRequestMeta(req)),
  )
})

export const acceptQuoteHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, CustomerIdParams>>(req)
  sendSuccess(
    res,
    'Quote accepted successfully. No journal was posted.',
    await acceptCrmQuote(requireAccess(req), params.id, getRequestMeta(req)),
  )
})

export const rejectQuoteHandler = asyncHandler(async (req, res) => {
  const { body, params } = getValidated<ValidatedRequest<RejectQuoteBody, unknown, CustomerIdParams>>(req)
  sendSuccess(
    res,
    'Quote rejected successfully.',
    await rejectCrmQuote(requireAccess(req), params.id, body.reason, getRequestMeta(req)),
  )
})

export const createFollowupHandler = asyncHandler(async (req, res) => {
  const { body, params } = getValidated<ValidatedRequest<CreateFollowupBody, unknown, CustomerIdParams>>(req)
  const row = await createFollowup(requireAccess(req), params.id, body, getRequestMeta(req))
  sendSuccess(res, 'Follow-up created successfully.', row, 201)
})

export const completeFollowupHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, CustomerIdParams>>(req)
  sendSuccess(
    res,
    'Follow-up completed successfully.',
    await completeFollowup(requireAccess(req), params.id, getRequestMeta(req)),
  )
})

export const upsertTargetHandler = asyncHandler(async (req, res) => {
  const { body } = getValidated<ValidatedRequest<UpsertTargetBody>>(req)
  sendSuccess(
    res,
    'Sales target saved successfully.',
    await saveSalesTarget(requireAccess(req), body, getRequestMeta(req)),
  )
})

export const listTargetsHandler = asyncHandler(async (req, res) => {
  const { query } = getValidated<ValidatedRequest<unknown, ListTargetsQuery>>(req)
  sendSuccess(res, 'Sales targets loaded successfully.', await listTargetDirectory(requireAccess(req), query))
})
