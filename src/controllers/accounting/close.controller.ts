import { getRequestMeta } from '../../helpers/requestMeta.js'
import { sendSuccess } from '../../helpers/response.js'
import { requireAccess } from '../../middlewares/auth.middleware.js'
import { getValidated } from '../../middlewares/validation.middleware.js'
import {
  addCloseReconciliation,
  approveFinancialClose,
  getFinancialCloseRun,
  listFinancialCloseRuns,
  startFinancialClose,
  submitFinancialClose,
  unlockFiscalPeriod,
  updateCloseChecklist,
} from '../../services/accounting/financial-close.service.js'
import type { ValidatedRequest } from '../../types/http.js'
import { asyncHandler } from '../../utils/asyncHandler.js'
import type { CustomerIdParams } from '../../validations/customer.validation.js'
import type {
  CloseChecklistBody,
  CloseReconciliationBody,
  ListCloseRunsQuery,
  StartCloseBody,
} from '../../validations/accounting-close.validation.js'

type UnlockBody = { reason: string }

export const listCloseRunsHandler = asyncHandler(async (req, res) => {
  const { query } = getValidated<ValidatedRequest<unknown, ListCloseRunsQuery>>(req)
  sendSuccess(
    res,
    'Financial close runs loaded.',
    await listFinancialCloseRuns(requireAccess(req), query as Record<string, unknown>),
  )
})

export const getCloseRunHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, CustomerIdParams>>(req)
  sendSuccess(res, 'Financial close run loaded.', await getFinancialCloseRun(requireAccess(req), params.id))
})

export const startCloseRunHandler = asyncHandler(async (req, res) => {
  const { body } = getValidated<ValidatedRequest<StartCloseBody>>(req)
  sendSuccess(
    res,
    'Financial close started.',
    await startFinancialClose(requireAccess(req), body, getRequestMeta(req)),
    201,
  )
})

export const updateChecklistHandler = asyncHandler(async (req, res) => {
  const { params, body } = getValidated<
    ValidatedRequest<CloseChecklistBody, unknown, CustomerIdParams>
  >(req)
  sendSuccess(
    res,
    'Close checklist updated.',
    await updateCloseChecklist(requireAccess(req), params.id, body, getRequestMeta(req)),
  )
})

export const addReconciliationHandler = asyncHandler(async (req, res) => {
  const { params, body } = getValidated<
    ValidatedRequest<CloseReconciliationBody, unknown, CustomerIdParams>
  >(req)
  sendSuccess(
    res,
    'Reconciliation saved.',
    await addCloseReconciliation(requireAccess(req), params.id, body, getRequestMeta(req)),
  )
})

export const submitCloseRunHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, CustomerIdParams>>(req)
  sendSuccess(
    res,
    'Close run submitted for approval.',
    await submitFinancialClose(requireAccess(req), params.id, getRequestMeta(req)),
  )
})

export const approveCloseRunHandler = asyncHandler(async (req, res) => {
  const { params, body } = getValidated<
    ValidatedRequest<{ reason?: string }, unknown, CustomerIdParams>
  >(req)
  sendSuccess(
    res,
    'Close run approved and period locked.',
    await approveFinancialClose(requireAccess(req), params.id, body.reason, getRequestMeta(req)),
  )
})

export const unlockPeriodHandler = asyncHandler(async (req, res) => {
  const { params, body } = getValidated<ValidatedRequest<UnlockBody, unknown, CustomerIdParams>>(req)
  sendSuccess(
    res,
    'Fiscal period unlocked.',
    await unlockFiscalPeriod(requireAccess(req), params.id, body.reason, getRequestMeta(req)),
  )
})
