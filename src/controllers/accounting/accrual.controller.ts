import { getRequestMeta } from '../../helpers/requestMeta.js'
import { sendSuccess } from '../../helpers/response.js'
import { requireAccess } from '../../middlewares/auth.middleware.js'
import { getValidated } from '../../middlewares/validation.middleware.js'
import {
  createAccrualSchedule,
  getAccrualSchedule,
  getRevenueConcepts,
  listAccrualSchedules,
  previewAccrualRecognition,
  recognizeAccrual,
} from '../../services/accounting/accrual.service.js'
import type { ValidatedRequest } from '../../types/http.js'
import { asyncHandler } from '../../utils/asyncHandler.js'
import type { CustomerIdParams } from '../../validations/customer.validation.js'
import type {
  CreateAccrualBody,
  ListAccrualsQuery,
  RecognizeAccrualBody,
  RevenueConceptsQuery,
} from '../../validations/accounting-accrual.validation.js'

export const revenueConceptsHandler = asyncHandler(async (req, res) => {
  const { query } = getValidated<ValidatedRequest<unknown, RevenueConceptsQuery>>(req)
  sendSuccess(res, 'Revenue concepts loaded.', await getRevenueConcepts(requireAccess(req), query))
})

export const listAccrualsHandler = asyncHandler(async (req, res) => {
  const { query } = getValidated<ValidatedRequest<unknown, ListAccrualsQuery>>(req)
  sendSuccess(
    res,
    'Accrual schedules loaded.',
    await listAccrualSchedules(requireAccess(req), query as Record<string, unknown>),
  )
})

export const getAccrualHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, CustomerIdParams>>(req)
  sendSuccess(res, 'Accrual schedule loaded.', await getAccrualSchedule(requireAccess(req), params.id))
})

export const createAccrualHandler = asyncHandler(async (req, res) => {
  const { body } = getValidated<ValidatedRequest<CreateAccrualBody>>(req)
  sendSuccess(
    res,
    'Accrual schedule created.',
    await createAccrualSchedule(requireAccess(req), body, getRequestMeta(req)),
    201,
  )
})

export const previewAccrualHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, CustomerIdParams>>(req)
  const from = typeof req.query.from === 'string' ? new Date(req.query.from) : new Date()
  const to = typeof req.query.to === 'string' ? new Date(req.query.to) : new Date()
  sendSuccess(
    res,
    'Accrual preview calculated.',
    await previewAccrualRecognition(requireAccess(req), params.id, { from, to }),
  )
})

export const recognizeAccrualHandler = asyncHandler(async (req, res) => {
  const { params, body } = getValidated<
    ValidatedRequest<RecognizeAccrualBody, unknown, CustomerIdParams>
  >(req)
  sendSuccess(
    res,
    'Accrual revenue recognized.',
    await recognizeAccrual(requireAccess(req), params.id, body, getRequestMeta(req)),
  )
})
