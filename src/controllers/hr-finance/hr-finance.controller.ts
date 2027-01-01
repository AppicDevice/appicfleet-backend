import { getRequestMeta } from '../../helpers/requestMeta.js'
import { sendSuccess } from '../../helpers/response.js'
import { requireAccess } from '../../middlewares/auth.middleware.js'
import { getValidated } from '../../middlewares/validation.middleware.js'
import {
  approveCommission,
  approveEncashment,
  approveRecovery,
  approveSettlement,
  assignCommissionPlan,
  cancelRecovery,
  createCommissionPlan,
  createEncashment,
  createManualCommission,
  createRecovery,
  createSettlement,
  disputeRecovery,
  generatePeriodCommission,
  listCommissionAssignmentsService,
  listCommissionPlansService,
  listCommissionsService,
  listEncashmentsService,
  listPayrollInputLocksService,
  listRecoveriesService,
  listSettlementsService,
  lockPayrollInputs,
  postSettlement,
  previewSettlementService,
  repayRecovery,
  saveCommissionAttribution,
} from '../../services/hr-finance/hr-finance.service.js'
import type { ValidatedRequest } from '../../types/http.js'
import { asyncHandler } from '../../utils/asyncHandler.js'

export const listCommissionPlansHandler = asyncHandler(async (req, res) => {
  const { query } = getValidated<ValidatedRequest<unknown, Record<string, unknown>>>(req)
  sendSuccess(res, 'Commission plans loaded.', await listCommissionPlansService(requireAccess(req), query))
})

export const createCommissionPlanHandler = asyncHandler(async (req, res) => {
  const { body } = getValidated<ValidatedRequest<Record<string, unknown>>>(req)
  sendSuccess(res, 'Commission plan created.', await createCommissionPlan(requireAccess(req), body, getRequestMeta(req)), 201)
})

export const assignCommissionHandler = asyncHandler(async (req, res) => {
  const { body } = getValidated<ValidatedRequest<Record<string, unknown>>>(req)
  sendSuccess(res, 'Commission plan assigned.', await assignCommissionPlan(requireAccess(req), body, getRequestMeta(req)), 201)
})

export const listCommissionAssignmentsHandler = asyncHandler(async (req, res) => {
  const { query } = getValidated<ValidatedRequest<unknown, Record<string, unknown>>>(req)
  sendSuccess(res, 'Commission assignments loaded.', await listCommissionAssignmentsService(requireAccess(req), query))
})

export const saveAttributionHandler = asyncHandler(async (req, res) => {
  const { body } = getValidated<ValidatedRequest<Record<string, unknown>>>(req)
  sendSuccess(res, 'Commission attribution saved.', await saveCommissionAttribution(requireAccess(req), body, getRequestMeta(req)))
})

export const generateCommissionHandler = asyncHandler(async (req, res) => {
  const { body } = getValidated<ValidatedRequest<Record<string, unknown>>>(req)
  sendSuccess(res, 'Commission generated.', await generatePeriodCommission(requireAccess(req), body, getRequestMeta(req)))
})

export const createManualCommissionHandler = asyncHandler(async (req, res) => {
  const { body } = getValidated<ValidatedRequest<Record<string, unknown>>>(req)
  sendSuccess(res, 'Manual commission created.', await createManualCommission(requireAccess(req), body, getRequestMeta(req)), 201)
})

export const listCommissionsHandler = asyncHandler(async (req, res) => {
  const { query } = getValidated<ValidatedRequest<unknown, Record<string, unknown>>>(req)
  sendSuccess(res, 'Commission entries loaded.', await listCommissionsService(requireAccess(req), query))
})

export const approveCommissionHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, { id: string }>>(req)
  sendSuccess(res, 'Commission approved.', await approveCommission(requireAccess(req), params.id, getRequestMeta(req)))
})

export const listRecoveriesHandler = asyncHandler(async (req, res) => {
  const { query } = getValidated<ValidatedRequest<unknown, Record<string, unknown>>>(req)
  sendSuccess(res, 'Employee recoveries loaded.', await listRecoveriesService(requireAccess(req), query))
})

export const createRecoveryHandler = asyncHandler(async (req, res) => {
  const { body } = getValidated<ValidatedRequest<Record<string, unknown>>>(req)
  sendSuccess(res, 'Employee recovery created.', await createRecovery(requireAccess(req), body, getRequestMeta(req)), 201)
})

export const disputeRecoveryHandler = asyncHandler(async (req, res) => {
  const { params, body } = getValidated<ValidatedRequest<Record<string, unknown>, unknown, { id: string }>>(req)
  sendSuccess(res, 'Recovery disputed.', await disputeRecovery(requireAccess(req), params.id, body, getRequestMeta(req)))
})

export const approveRecoveryHandler = asyncHandler(async (req, res) => {
  const { params, body } = getValidated<ValidatedRequest<Record<string, unknown>, unknown, { id: string }>>(req)
  sendSuccess(res, 'Recovery approved.', await approveRecovery(requireAccess(req), params.id, body ?? {}, getRequestMeta(req)))
})

export const cancelRecoveryHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, { id: string }>>(req)
  sendSuccess(res, 'Recovery cancelled.', await cancelRecovery(requireAccess(req), params.id, getRequestMeta(req)))
})

export const repayRecoveryHandler = asyncHandler(async (req, res) => {
  const { params, body } = getValidated<ValidatedRequest<Record<string, unknown>, unknown, { id: string }>>(req)
  sendSuccess(res, 'Recovery repayment recorded.', await repayRecovery(requireAccess(req), params.id, body, getRequestMeta(req)))
})

export const listEncashmentsHandler = asyncHandler(async (req, res) => {
  const { query } = getValidated<ValidatedRequest<unknown, Record<string, unknown>>>(req)
  sendSuccess(res, 'Leave encashments loaded.', await listEncashmentsService(requireAccess(req), query))
})

export const createEncashmentHandler = asyncHandler(async (req, res) => {
  const { body } = getValidated<ValidatedRequest<Record<string, unknown>>>(req)
  sendSuccess(res, 'Leave encashment created.', await createEncashment(requireAccess(req), body, getRequestMeta(req)), 201)
})

export const approveEncashmentHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, { id: string }>>(req)
  sendSuccess(res, 'Leave encashment approved.', await approveEncashment(requireAccess(req), params.id, getRequestMeta(req)))
})

export const listSettlementsHandler = asyncHandler(async (req, res) => {
  const { query } = getValidated<ValidatedRequest<unknown, Record<string, unknown>>>(req)
  sendSuccess(res, 'Final settlements loaded.', await listSettlementsService(requireAccess(req), query))
})

export const previewSettlementHandler = asyncHandler(async (req, res) => {
  const { query } = getValidated<
    ValidatedRequest<
      unknown,
      { organizationId?: string; employeeId: string; payrollAlreadySettled?: boolean; lastWorkingDate?: string }
    >
  >(req)
  sendSuccess(res, 'Final settlement preview loaded.', await previewSettlementService(requireAccess(req), query))
})

export const createSettlementHandler = asyncHandler(async (req, res) => {
  const { body } = getValidated<ValidatedRequest<Record<string, unknown>>>(req)
  sendSuccess(res, 'Final settlement created.', await createSettlement(requireAccess(req), body, getRequestMeta(req)), 201)
})

export const approveSettlementHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, { id: string }>>(req)
  sendSuccess(res, 'Final settlement approved.', await approveSettlement(requireAccess(req), params.id, getRequestMeta(req)))
})

export const postSettlementHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, { id: string }>>(req)
  sendSuccess(res, 'Final settlement posted.', await postSettlement(requireAccess(req), params.id, getRequestMeta(req)))
})

export const listPayrollLocksHandler = asyncHandler(async (req, res) => {
  const { query } = getValidated<ValidatedRequest<unknown, Record<string, unknown>>>(req)
  sendSuccess(res, 'Payroll input locks loaded.', await listPayrollInputLocksService(requireAccess(req), query))
})

export const lockPayrollInputsHandler = asyncHandler(async (req, res) => {
  const { body } = getValidated<ValidatedRequest<Record<string, unknown>>>(req)
  sendSuccess(res, 'Payroll inputs locked.', await lockPayrollInputs(requireAccess(req), body, getRequestMeta(req)), 201)
})
