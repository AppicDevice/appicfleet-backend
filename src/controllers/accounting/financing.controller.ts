import { getRequestMeta } from '../../helpers/requestMeta.js'
import { sendSuccess } from '../../helpers/response.js'
import { requireAccess } from '../../middlewares/auth.middleware.js'
import { getValidated } from '../../middlewares/validation.middleware.js'
import {
  createFinancingAgreement,
  createFinancingInvestor,
  getFinancingAgreement,
  listFinancingAgreements,
  listFinancingInvestors,
  previewFinancingPayment,
  recordFinancingPayment,
} from '../../services/accounting/financing.service.js'
import type { ValidatedRequest } from '../../types/http.js'
import { asyncHandler } from '../../utils/asyncHandler.js'
import type { CustomerIdParams } from '../../validations/customer.validation.js'
import type {
  CreateAgreementBody,
  CreateInvestorBody,
  ListFinancingQuery,
  RecordPaymentBody,
} from '../../validations/accounting-financing.validation.js'

export const listAgreementsHandler = asyncHandler(async (req, res) => {
  const { query } = getValidated<ValidatedRequest<unknown, ListFinancingQuery>>(req)
  sendSuccess(
    res,
    'Finance agreements loaded.',
    await listFinancingAgreements(requireAccess(req), query as Record<string, unknown>),
  )
})

export const getAgreementHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, CustomerIdParams>>(req)
  sendSuccess(
    res,
    'Finance agreement loaded.',
    await getFinancingAgreement(requireAccess(req), params.id),
  )
})

export const createAgreementHandler = asyncHandler(async (req, res) => {
  const { body } = getValidated<ValidatedRequest<CreateAgreementBody>>(req)
  sendSuccess(
    res,
    'Finance agreement created.',
    await createFinancingAgreement(requireAccess(req), body, getRequestMeta(req)),
    201,
  )
})

export const previewPaymentHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, CustomerIdParams>>(req)
  const paymentAmount = typeof req.query.paymentAmount === 'string' ? req.query.paymentAmount : '0.00'
  sendSuccess(
    res,
    'Payment preview calculated.',
    await previewFinancingPayment(requireAccess(req), params.id, paymentAmount),
  )
})

export const recordPaymentHandler = asyncHandler(async (req, res) => {
  const { params, body } = getValidated<
    ValidatedRequest<RecordPaymentBody, unknown, CustomerIdParams>
  >(req)
  sendSuccess(
    res,
    'Finance payment recorded.',
    await recordFinancingPayment(requireAccess(req), params.id, body, getRequestMeta(req)),
  )
})

export const listInvestorsHandler = asyncHandler(async (req, res) => {
  const { query } = getValidated<ValidatedRequest<unknown, ListFinancingQuery>>(req)
  sendSuccess(
    res,
    'Investor interests loaded.',
    await listFinancingInvestors(requireAccess(req), query as Record<string, unknown>),
  )
})

export const createInvestorHandler = asyncHandler(async (req, res) => {
  const { body } = getValidated<ValidatedRequest<CreateInvestorBody>>(req)
  sendSuccess(
    res,
    'Investor interest created.',
    await createFinancingInvestor(requireAccess(req), body, getRequestMeta(req)),
    201,
  )
})
