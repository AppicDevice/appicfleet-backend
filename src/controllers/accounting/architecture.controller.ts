import { getRequestMeta } from '../../helpers/requestMeta.js'
import { sendSuccess } from '../../helpers/response.js'
import { requireAccess } from '../../middlewares/auth.middleware.js'
import { getValidated } from '../../middlewares/validation.middleware.js'
import {
  listAccountingArchitecture,
  runAccountingArchitectureAction,
} from '../../services/accounting/architecture.service.js'
import type { ValidatedRequest } from '../../types/http.js'
import { asyncHandler } from '../../utils/asyncHandler.js'
import type {
  ArchitectureActionBody,
  ArchitectureActionParams,
  ListArchitectureQuery,
} from '../../validations/accounting-architecture.validation.js'

export const listArchitectureHandler = asyncHandler(async (req, res) => {
  const { query } = getValidated<ValidatedRequest<unknown, ListArchitectureQuery>>(req)
  sendSuccess(
    res,
    'Accounting architecture loaded.',
    await listAccountingArchitecture(requireAccess(req), query),
  )
})

export const architectureActionHandler = asyncHandler(async (req, res) => {
  const { params, body } = getValidated<
    ValidatedRequest<ArchitectureActionBody, unknown, ArchitectureActionParams>
  >(req)
  const result = await runAccountingArchitectureAction(
    requireAccess(req),
    params.action,
    body as Record<string, unknown>,
    getRequestMeta(req),
  )
  sendSuccess(res, 'Accounting architecture action completed.', result)
})
