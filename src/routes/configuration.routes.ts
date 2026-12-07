import { Router } from 'express'
import { PERMISSIONS } from '../constants/permissions.js'
import {
  activateFormHandler,
  activateWorkflowHandler,
  approveConfigHandler,
  approveGrantHandler,
  createConfigHandler,
  createFormHandler,
  createGrantHandler,
  createWorkflowHandler,
  decideApprovalHandler,
  evaluateFormHandler,
  getFormHandler,
  listApprovalInstancesHandler,
  listConfigsHandler,
  listFormsHandler,
  listGrantsHandler,
  listWorkflowsHandler,
  previewConfigHandler,
  resolveConfigHandler,
  revokeGrantHandler,
  startApprovalHandler,
  submitConfigHandler,
  updateFormHandler,
} from '../controllers/configuration/configuration.controller.js'
import { authenticate, requirePermission } from '../middlewares/auth.middleware.js'
import { validate } from '../middlewares/validation.middleware.js'
import { idParamsSchema } from '../validations/common.validation.js'
import {
  createConfigBodySchema,
  createFormBodySchema,
  createGrantBodySchema,
  createWorkflowBodySchema,
  decideApprovalBodySchema,
  evaluateFormulaBodySchema,
  listApprovalsQuerySchema,
  listConfigQuerySchema,
  listFormsQuerySchema,
  listGrantsQuerySchema,
  listWorkflowsQuerySchema,
  previewConfigBodySchema,
  resolveConfigQuerySchema,
  revokeGrantBodySchema,
  startApprovalBodySchema,
  updateFormBodySchema,
} from '../validations/configuration.validation.js'

export const configurationRouter = Router()
configurationRouter.use(authenticate)

/** D071 — Business configuration */
configurationRouter.get(
  '/configs',
  requirePermission(PERMISSIONS.CONFIG_VIEW),
  validate({ query: listConfigQuerySchema }),
  listConfigsHandler,
)
configurationRouter.post(
  '/configs',
  requirePermission(PERMISSIONS.CONFIG_MANAGE),
  validate({ body: createConfigBodySchema }),
  createConfigHandler,
)
configurationRouter.post(
  '/configs/preview',
  requirePermission(PERMISSIONS.CONFIG_VIEW),
  validate({ body: previewConfigBodySchema }),
  previewConfigHandler,
)
configurationRouter.get(
  '/configs/resolve',
  requirePermission(PERMISSIONS.CONFIG_VIEW),
  validate({ query: resolveConfigQuerySchema }),
  resolveConfigHandler,
)
configurationRouter.post(
  '/configs/:id/submit',
  requirePermission(PERMISSIONS.CONFIG_MANAGE),
  validate({ params: idParamsSchema }),
  submitConfigHandler,
)
configurationRouter.post(
  '/configs/:id/approve',
  requirePermission(PERMISSIONS.CONFIG_MANAGE),
  validate({ params: idParamsSchema }),
  approveConfigHandler,
)

/** D072 — temporary access grants (roles API remains under /roles) */
configurationRouter.get(
  '/access-grants',
  requirePermission(PERMISSIONS.ROLES_VIEW),
  validate({ query: listGrantsQuerySchema }),
  listGrantsHandler,
)
configurationRouter.post(
  '/access-grants',
  requirePermission(PERMISSIONS.ROLES_MANAGE),
  validate({ body: createGrantBodySchema }),
  createGrantHandler,
)
configurationRouter.post(
  '/access-grants/:id/approve',
  requirePermission(PERMISSIONS.ROLES_MANAGE),
  validate({ params: idParamsSchema }),
  approveGrantHandler,
)
configurationRouter.post(
  '/access-grants/:id/revoke',
  requirePermission(PERMISSIONS.ROLES_MANAGE),
  validate({ params: idParamsSchema, body: revokeGrantBodySchema }),
  revokeGrantHandler,
)

/** D073 — Dynamic forms */
configurationRouter.get(
  '/forms',
  requirePermission(PERMISSIONS.FORMS_VIEW),
  validate({ query: listFormsQuerySchema }),
  listFormsHandler,
)
configurationRouter.post(
  '/forms',
  requirePermission(PERMISSIONS.FORMS_MANAGE),
  validate({ body: createFormBodySchema }),
  createFormHandler,
)
configurationRouter.get(
  '/forms/:id',
  requirePermission(PERMISSIONS.FORMS_VIEW),
  validate({ params: idParamsSchema }),
  getFormHandler,
)
configurationRouter.patch(
  '/forms/:id',
  requirePermission(PERMISSIONS.FORMS_MANAGE),
  validate({ params: idParamsSchema, body: updateFormBodySchema }),
  updateFormHandler,
)
configurationRouter.post(
  '/forms/:id/activate',
  requirePermission(PERMISSIONS.FORMS_MANAGE),
  validate({ params: idParamsSchema }),
  activateFormHandler,
)
configurationRouter.post(
  '/forms/:id/evaluate',
  requirePermission(PERMISSIONS.FORMS_VIEW),
  validate({ params: idParamsSchema, body: evaluateFormulaBodySchema }),
  evaluateFormHandler,
)

/** D074 — Approval workflows */
configurationRouter.get(
  '/workflows',
  requirePermission(PERMISSIONS.WORKFLOWS_VIEW),
  validate({ query: listWorkflowsQuerySchema }),
  listWorkflowsHandler,
)
configurationRouter.post(
  '/workflows',
  requirePermission(PERMISSIONS.WORKFLOWS_MANAGE),
  validate({ body: createWorkflowBodySchema }),
  createWorkflowHandler,
)
configurationRouter.post(
  '/workflows/:id/activate',
  requirePermission(PERMISSIONS.WORKFLOWS_MANAGE),
  validate({ params: idParamsSchema }),
  activateWorkflowHandler,
)
configurationRouter.get(
  '/approvals',
  requirePermission(PERMISSIONS.WORKFLOWS_VIEW),
  validate({ query: listApprovalsQuerySchema }),
  listApprovalInstancesHandler,
)
configurationRouter.post(
  '/approvals',
  requirePermission(PERMISSIONS.WORKFLOWS_MANAGE),
  validate({ body: startApprovalBodySchema }),
  startApprovalHandler,
)
configurationRouter.post(
  '/approvals/:id/decide',
  requirePermission(PERMISSIONS.WORKFLOWS_MANAGE),
  validate({ params: idParamsSchema, body: decideApprovalBodySchema }),
  decideApprovalHandler,
)
