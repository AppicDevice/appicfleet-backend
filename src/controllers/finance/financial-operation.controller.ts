import { getValidated } from '../../middlewares/validation.middleware.js'
import { requireAccess } from '../../middlewares/auth.middleware.js'
import { sendSuccess } from '../../helpers/response.js'
import {
  getFinancialOperation,
  lookupFinancialOperation,
} from '../../services/finance/financial-operation.service.js'
import type { ValidatedRequest } from '../../types/http.js'
import { asyncHandler } from '../../utils/asyncHandler.js'

export const getFinancialOperationHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, { id: string }>>(req)
  sendSuccess(res, 'Financial operation loaded.', await getFinancialOperation(requireAccess(req), params.id))
})

export const lookupFinancialOperationHandler = asyncHandler(async (req, res) => {
  const { query } = getValidated<
    ValidatedRequest<unknown, { operationType: string; sourceId: string; organizationId?: string }>
  >(req)
  sendSuccess(res, 'Financial operation loaded.', await lookupFinancialOperation(requireAccess(req), query))
})
