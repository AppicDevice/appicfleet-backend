import { getRequestMeta } from '../../helpers/requestMeta.js'
import { sendSuccess } from '../../helpers/response.js'
import { requireAccess } from '../../middlewares/auth.middleware.js'
import { getValidated } from '../../middlewares/validation.middleware.js'
import {
  listAccountDirectory,
  runChartOfAccountsAction,
} from '../../services/accounting/account.service.js'
import { listMappings } from '../../services/accounting/settings.service.js'
import type { ValidatedRequest } from '../../types/http.js'
import { asyncHandler } from '../../utils/asyncHandler.js'
import type {
  ChartActionBody,
  ChartActionParams,
  ListChartQuery,
} from '../../validations/accounting-chart.validation.js'

/** D002 — enriched chart of accounts directory. */
export const listChartOfAccountsHandler = asyncHandler(async (req, res) => {
  const { query } = getValidated<ValidatedRequest<unknown, ListChartQuery>>(req)
  sendSuccess(
    res,
    'Chart of accounts loaded.',
    await listAccountDirectory(requireAccess(req), query as Record<string, unknown>),
  )
})

export const chartActionHandler = asyncHandler(async (req, res) => {
  const { params, body } = getValidated<
    ValidatedRequest<ChartActionBody, unknown, ChartActionParams>
  >(req)
  const result = await runChartOfAccountsAction(
    requireAccess(req),
    params.action,
    body as Record<string, unknown>,
    getRequestMeta(req),
  )
  sendSuccess(res, 'Chart of accounts action completed.', result)
})

export const listChartMappingsHandler = asyncHandler(async (req, res) => {
  const legalEntityId =
    typeof req.query.legalEntityId === 'string' ? req.query.legalEntityId : undefined
  const organizationId =
    typeof req.query.organizationId === 'string' ? req.query.organizationId : undefined
  const asOf = typeof req.query.asOf === 'string' ? req.query.asOf : undefined
  const includeHistory = req.query.includeHistory === 'true'
  if (!legalEntityId) {
    sendSuccess(res, 'Account mappings loaded.', [])
    return
  }
  sendSuccess(
    res,
    'Account mappings loaded.',
    await listMappings(requireAccess(req), {
      organizationId,
      legalEntityId,
      asOf,
      includeHistory,
    }),
  )
})
