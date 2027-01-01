import { getRequestMeta } from '../../helpers/requestMeta.js'
import { sendSuccess } from '../../helpers/response.js'
import { requireAccess } from '../../middlewares/auth.middleware.js'
import { getValidated } from '../../middlewares/validation.middleware.js'
import {
  activateFinancingAgreement,
  createFinancingAgreement,
  createFinancingInvestor,
  getFinancingAgreement,
  listFinancingAgreements,
  listFinancingInvestors,
  previewFinancingPayment,
  recordFinancingPayment,
  settleInvestorInterest,
} from '../../services/accounting/financing.service.js'
import type { ValidatedRequest } from '../../types/http.js'
import { asyncHandler } from '../../utils/asyncHandler.js'
import type { CustomerIdParams } from '../../validations/customer.validation.js'
import type {
  CreateAgreementBody,
  CreateInvestorBody,
  ListFinancingQuery,
  PreviewPaymentQuery,
  RecordPaymentBody,
  SettleInvestorBody,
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

export const activateAgreementHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, CustomerIdParams>>(req)
  sendSuccess(
    res,
    'Finance agreement activated.',
    await activateFinancingAgreement(requireAccess(req), params.id, getRequestMeta(req)),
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
  const { params, query } = getValidated<
    ValidatedRequest<unknown, PreviewPaymentQuery, CustomerIdParams>
  >(req)
  sendSuccess(
    res,
    'Payment preview calculated.',
    await previewFinancingPayment(requireAccess(req), params.id, query.paymentAmount, {
      paymentDate: query.paymentDate,
      kind: query.kind,
    }),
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

export const settleInvestorHandler = asyncHandler(async (req, res) => {
  const { params, body } = getValidated<
    ValidatedRequest<SettleInvestorBody, unknown, CustomerIdParams>
  >(req)
  sendSuccess(
    res,
    'Investor settlement posted.',
    await settleInvestorInterest(requireAccess(req), params.id, body, getRequestMeta(req)),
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
