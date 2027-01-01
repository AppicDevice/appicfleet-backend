import { getRequestMeta } from '../../helpers/requestMeta.js'
import { sendSuccess } from '../../helpers/response.js'
import { requireAccess } from '../../middlewares/auth.middleware.js'
import { getValidated } from '../../middlewares/validation.middleware.js'
import {
  activateInvestor,
  createInvestor,
  getInvestorAccess,
  getInvestorActivity,
  getInvestorAdmin,
  inviteInvestor,
  listInvestorDirectory,
  replaceInvestorAccess,
  revokeInvestor,
  suspendInvestor,
  updateInvestorProfile,
} from '../../services/investors/investor-admin.service.js'
import {
  closeInvestorAgreement,
  createInvestorAgreement,
  createInvestorSettlement,
  getAdminInvestorSettlement,
  getAdminInvestorStatement,
  listAdminInvestorAgreements,
  listAdminInvestorSettlements,
  payInvestorSettlement,
  previewInvestorSettlement,
} from '../../services/investors/investor-agreement.service.js'
import type { ValidatedRequest } from '../../types/http.js'
import { asyncHandler } from '../../utils/asyncHandler.js'

export const listInvestorsHandler = asyncHandler(async (req, res) => {
  const { query } = getValidated<ValidatedRequest<unknown, Record<string, unknown>>>(req)
  sendSuccess(res, 'Investors loaded.', await listInvestorDirectory(requireAccess(req), query as never))
})

export const createInvestorHandler = asyncHandler(async (req, res) => {
  const { body } = getValidated<ValidatedRequest<Record<string, unknown>>>(req)
  sendSuccess(res, 'Investor created.', await createInvestor(requireAccess(req), body as never, getRequestMeta(req)), 201)
})

export const getInvestorHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, { id: string }>>(req)
  sendSuccess(res, 'Investor loaded.', await getInvestorAdmin(requireAccess(req), params.id))
})

export const updateInvestorHandler = asyncHandler(async (req, res) => {
  const { params, body } = getValidated<ValidatedRequest<Record<string, unknown>, unknown, { id: string }>>(req)
  sendSuccess(
    res,
    'Investor updated.',
    await updateInvestorProfile(requireAccess(req), params.id, body as never, getRequestMeta(req)),
  )
})

export const inviteInvestorHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, { id: string }>>(req)
  sendSuccess(res, 'Investor invitation created.', await inviteInvestor(requireAccess(req), params.id, getRequestMeta(req)))
})

export const suspendInvestorHandler = asyncHandler(async (req, res) => {
  const { params, body } = getValidated<ValidatedRequest<{ reason?: string }, unknown, { id: string }>>(req)
  sendSuccess(
    res,
    'Investor suspended.',
    await suspendInvestor(requireAccess(req), params.id, body.reason, getRequestMeta(req)),
  )
})

export const revokeInvestorHandler = asyncHandler(async (req, res) => {
  const { params, body } = getValidated<ValidatedRequest<{ reason?: string }, unknown, { id: string }>>(req)
  sendSuccess(
    res,
    'Investor revoked.',
    await revokeInvestor(requireAccess(req), params.id, body.reason, getRequestMeta(req)),
  )
})

export const activateInvestorHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, { id: string }>>(req)
  sendSuccess(
    res,
    'Investor activated.',
    await activateInvestor(requireAccess(req), params.id, getRequestMeta(req)),
  )
})

export const getAccessHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, { id: string }>>(req)
  sendSuccess(res, 'Investor access loaded.', await getInvestorAccess(requireAccess(req), params.id))
})

export const replaceAccessHandler = asyncHandler(async (req, res) => {
  const { params, body } = getValidated<ValidatedRequest<Record<string, unknown>, unknown, { id: string }>>(req)
  sendSuccess(
    res,
    'Investor access updated.',
    await replaceInvestorAccess(requireAccess(req), params.id, body as never, getRequestMeta(req)),
  )
})

export const activityHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, { id: string }>>(req)
  sendSuccess(res, 'Investor activity loaded.', await getInvestorActivity(requireAccess(req), params.id))
})

export const listAgreementsHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, { id: string }>>(req)
  sendSuccess(res, 'Investor agreements loaded.', await listAdminInvestorAgreements(requireAccess(req), params.id))
})

export const createAgreementHandler = asyncHandler(async (req, res) => {
  const { params, body } = getValidated<ValidatedRequest<Record<string, unknown>, unknown, { id: string }>>(req)
  sendSuccess(
    res,
    'Investor agreement created.',
    await createInvestorAgreement(requireAccess(req), params.id, body as never, getRequestMeta(req)),
    201,
  )
})

export const closeAgreementHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, { id: string; agreementId: string }>>(req)
  sendSuccess(
    res,
    'Investor agreement closed.',
    await closeInvestorAgreement(requireAccess(req), params.id, params.agreementId, getRequestMeta(req)),
  )
})

export const previewSettlementHandler = asyncHandler(async (req, res) => {
  const { params, body } = getValidated<ValidatedRequest<Record<string, unknown>, unknown, { id: string }>>(req)
  sendSuccess(
    res,
    'Investor settlement preview loaded.',
    await previewInvestorSettlement(requireAccess(req), params.id, body as never),
  )
})

export const createSettlementHandler = asyncHandler(async (req, res) => {
  const { params, body } = getValidated<ValidatedRequest<Record<string, unknown>, unknown, { id: string }>>(req)
  sendSuccess(
    res,
    'Investor settlement posted.',
    await createInvestorSettlement(requireAccess(req), params.id, body as never, getRequestMeta(req)),
    201,
  )
})

export const listSettlementsHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, { id: string }>>(req)
  sendSuccess(res, 'Investor settlements loaded.', await listAdminInvestorSettlements(requireAccess(req), params.id))
})

export const getSettlementHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, { id: string; settlementId: string }>>(req)
  sendSuccess(
    res,
    'Investor settlement loaded.',
    await getAdminInvestorSettlement(requireAccess(req), params.id, params.settlementId),
  )
})

export const paySettlementHandler = asyncHandler(async (req, res) => {
  const { params, body } = getValidated<
    ValidatedRequest<Record<string, unknown>, unknown, { id: string; settlementId: string }>
  >(req)
  sendSuccess(
    res,
    'Investor settlement payment recorded.',
    await payInvestorSettlement(requireAccess(req), params.id, params.settlementId, body as never, getRequestMeta(req)),
  )
})

export const statementHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, { id: string }>>(req)
  sendSuccess(res, 'Investor statement loaded.', await getAdminInvestorStatement(requireAccess(req), params.id))
})
