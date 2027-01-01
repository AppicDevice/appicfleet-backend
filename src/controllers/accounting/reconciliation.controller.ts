import { sendSuccess } from '../../helpers/response.js'
import { requireAccess } from '../../middlewares/auth.middleware.js'
import { getValidated } from '../../middlewares/validation.middleware.js'
import { reconcileAccountingControls } from '../../services/accounting/accounting-reconciliation.service.js'
import type { ValidatedRequest } from '../../types/http.js'
import { asyncHandler } from '../../utils/asyncHandler.js'
import type { ReconciliationQuery } from '../../validations/accounting.validation.js'

export const accountingReconciliationHandler = asyncHandler(async (req, res) => {
  const { query } = getValidated<ValidatedRequest<unknown, ReconciliationQuery>>(req)
  sendSuccess(
    res,
    'Accounting reconciliation loaded.',
    await reconcileAccountingControls(requireAccess(req), query),
  )
})
