import { getRequestMeta } from '../../helpers/requestMeta.js'
import { sendSuccess } from '../../helpers/response.js'
import { requireAccess } from '../../middlewares/auth.middleware.js'
import { getValidated } from '../../middlewares/validation.middleware.js'
import {
  approveAccessGrant,
  createAccessGrant,
  listAccessGrantDirectory,
  revokeAccessGrant,
} from '../../services/configuration/access-grant.service.js'
import {
  activateWorkflowDefinition,
  createWorkflowDefinition,
  decideApprovalInstance,
  listApprovalInbox,
  listWorkflowDefinitions,
  startApprovalInstance,
} from '../../services/configuration/approval-workflow.service.js'
import {
  approveBusinessConfig,
  createBusinessConfigVersion,
  listBusinessConfigs,
  previewBusinessConfig,
  resolveBusinessConfig,
  submitBusinessConfigForApproval,
} from '../../services/configuration/business-config.service.js'
import {
  activateDynamicForm,
  createDynamicForm,
  evaluateFormFormula,
  getDynamicForm,
  listDynamicForms,
  updateDynamicFormFields,
} from '../../services/configuration/dynamic-form.service.js'
import type { ValidatedRequest } from '../../types/http.js'
import { asyncHandler } from '../../utils/asyncHandler.js'
import type { CustomerIdParams } from '../../validations/customer.validation.js'

export const listConfigsHandler = asyncHandler(async (req, res) => {
  const { query } = getValidated<ValidatedRequest<unknown, Record<string, unknown>>>(req)
  sendSuccess(res, 'Configuration versions loaded.', await listBusinessConfigs(requireAccess(req), query))
})

export const createConfigHandler = asyncHandler(async (req, res) => {
  const { body } = getValidated<ValidatedRequest<Record<string, unknown>>>(req)
  sendSuccess(
    res,
    'Configuration version created.',
    await createBusinessConfigVersion(requireAccess(req), body as never, getRequestMeta(req)),
    201,
  )
})

export const previewConfigHandler = asyncHandler(async (req, res) => {
  const { body } = getValidated<ValidatedRequest<Record<string, unknown>>>(req)
  sendSuccess(res, 'Configuration impact previewed.', await previewBusinessConfig(requireAccess(req), body as never))
})

export const resolveConfigHandler = asyncHandler(async (req, res) => {
  const { query } = getValidated<ValidatedRequest<unknown, Record<string, unknown>>>(req)
  sendSuccess(res, 'Configuration resolved.', await resolveBusinessConfig(requireAccess(req), query))
})

export const submitConfigHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, CustomerIdParams>>(req)
  sendSuccess(
    res,
    'Configuration submitted for approval.',
    await submitBusinessConfigForApproval(requireAccess(req), params.id, getRequestMeta(req)),
  )
})

export const approveConfigHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, CustomerIdParams>>(req)
  sendSuccess(
    res,
    'Configuration activated.',
    await approveBusinessConfig(requireAccess(req), params.id, getRequestMeta(req)),
  )
})

export const listGrantsHandler = asyncHandler(async (req, res) => {
  const { query } = getValidated<ValidatedRequest<unknown, Record<string, unknown>>>(req)
  sendSuccess(res, 'Access grants loaded.', await listAccessGrantDirectory(requireAccess(req), query))
})

export const createGrantHandler = asyncHandler(async (req, res) => {
  const { body } = getValidated<ValidatedRequest<Record<string, unknown>>>(req)
  sendSuccess(
    res,
    'Access grant created.',
    await createAccessGrant(requireAccess(req), body as never, getRequestMeta(req)),
    201,
  )
})

export const approveGrantHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, CustomerIdParams>>(req)
  sendSuccess(
    res,
    'Access grant approved.',
    await approveAccessGrant(requireAccess(req), params.id, getRequestMeta(req)),
  )
})

export const revokeGrantHandler = asyncHandler(async (req, res) => {
  const { params, body } = getValidated<ValidatedRequest<{ reason: string }, unknown, CustomerIdParams>>(req)
  sendSuccess(
    res,
    'Access grant revoked.',
    await revokeAccessGrant(requireAccess(req), params.id, body.reason, getRequestMeta(req)),
  )
})

export const listFormsHandler = asyncHandler(async (req, res) => {
  const { query } = getValidated<ValidatedRequest<unknown, Record<string, unknown>>>(req)
  sendSuccess(res, 'Form schemas loaded.', await listDynamicForms(requireAccess(req), query))
})

export const getFormHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, CustomerIdParams>>(req)
  sendSuccess(res, 'Form schema loaded.', await getDynamicForm(requireAccess(req), params.id))
})

export const createFormHandler = asyncHandler(async (req, res) => {
  const { body } = getValidated<ValidatedRequest<Record<string, unknown>>>(req)
  sendSuccess(
    res,
    'Form schema created.',
    await createDynamicForm(requireAccess(req), body as never, getRequestMeta(req)),
    201,
  )
})

export const updateFormHandler = asyncHandler(async (req, res) => {
  const { params, body } = getValidated<ValidatedRequest<Record<string, unknown>, unknown, CustomerIdParams>>(req)
  sendSuccess(
    res,
    'Form schema updated.',
    await updateDynamicFormFields(requireAccess(req), params.id, body as never, getRequestMeta(req)),
  )
})

export const activateFormHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, CustomerIdParams>>(req)
  sendSuccess(
    res,
    'Form schema activated.',
    await activateDynamicForm(requireAccess(req), params.id, getRequestMeta(req)),
  )
})

export const evaluateFormHandler = asyncHandler(async (req, res) => {
  const { params, body } = getValidated<ValidatedRequest<Record<string, unknown>, unknown, CustomerIdParams>>(req)
  sendSuccess(res, 'Formula evaluated.', await evaluateFormFormula(requireAccess(req), params.id, body as never))
})

export const listWorkflowsHandler = asyncHandler(async (req, res) => {
  const { query } = getValidated<ValidatedRequest<unknown, Record<string, unknown>>>(req)
  sendSuccess(res, 'Workflows loaded.', await listWorkflowDefinitions(requireAccess(req), query))
})

export const createWorkflowHandler = asyncHandler(async (req, res) => {
  const { body } = getValidated<ValidatedRequest<Record<string, unknown>>>(req)
  sendSuccess(
    res,
    'Workflow created.',
    await createWorkflowDefinition(requireAccess(req), body as never, getRequestMeta(req)),
    201,
  )
})

export const activateWorkflowHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, CustomerIdParams>>(req)
  sendSuccess(
    res,
    'Workflow activated.',
    await activateWorkflowDefinition(requireAccess(req), params.id, getRequestMeta(req)),
  )
})

export const listApprovalInstancesHandler = asyncHandler(async (req, res) => {
  const { query } = getValidated<ValidatedRequest<unknown, Record<string, unknown>>>(req)
  sendSuccess(res, 'Approval instances loaded.', await listApprovalInbox(requireAccess(req), query))
})

export const startApprovalHandler = asyncHandler(async (req, res) => {
  const { body } = getValidated<ValidatedRequest<Record<string, unknown>>>(req)
  sendSuccess(
    res,
    'Approval instance started.',
    await startApprovalInstance(requireAccess(req), body as never, getRequestMeta(req)),
    201,
  )
})

export const decideApprovalHandler = asyncHandler(async (req, res) => {
  const { params, body } = getValidated<ValidatedRequest<Record<string, unknown>, unknown, CustomerIdParams>>(req)
  sendSuccess(
    res,
    'Approval decision recorded.',
    await decideApprovalInstance(requireAccess(req), params.id, body as never, getRequestMeta(req)),
  )
})
