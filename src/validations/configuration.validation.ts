import { z } from 'zod'
import {
  ACCESS_GRANT_STATUSES,
  APPROVAL_INSTANCE_STATUSES,
  CONFIG_SCOPES,
  CONFIG_VERSION_STATUSES,
  FIELD_TYPES,
  FORM_SCHEMA_STATUSES,
  WORKFLOW_MODULE_KEYS,
  WORKFLOW_STEP_MODES,
  WORKFLOW_VERSION_STATUSES,
} from '../constants/configuration.js'
import { objectIdSchema, paginationQuerySchema } from './common.validation.js'
import { enumInput, instantSchema, optionalText } from './vehicle.validation.js'

const scopeInput = enumInput(Object.values(CONFIG_SCOPES))
const configStatusInput = enumInput(Object.values(CONFIG_VERSION_STATUSES))
const grantStatusInput = enumInput(Object.values(ACCESS_GRANT_STATUSES))
const fieldTypeInput = enumInput(Object.values(FIELD_TYPES))
const formStatusInput = enumInput(Object.values(FORM_SCHEMA_STATUSES))
const moduleKeyInput = enumInput(Object.values(WORKFLOW_MODULE_KEYS))
const stepModeInput = enumInput(Object.values(WORKFLOW_STEP_MODES))
const workflowStatusInput = enumInput(Object.values(WORKFLOW_VERSION_STATUSES))
const instanceStatusInput = enumInput(Object.values(APPROVAL_INSTANCE_STATUSES))

export const listConfigQuerySchema = paginationQuerySchema.extend({
  organizationId: objectIdSchema.optional(),
  key: z.string().trim().max(120).optional(),
  status: configStatusInput.optional(),
})

export const createConfigBodySchema = z.object({
  organizationId: objectIdSchema.optional(),
  legalEntityId: objectIdSchema.optional(),
  branchId: objectIdSchema.optional(),
  countryCode: z.string().trim().length(2).optional(),
  scope: scopeInput,
  key: z.string().trim().min(1).max(120),
  values: z.record(z.string(), z.unknown()),
  effectiveFrom: instantSchema,
  effectiveTo: instantSchema.optional(),
  changeReason: optionalText(500),
})

export const previewConfigBodySchema = z.object({
  organizationId: objectIdSchema.optional(),
  key: z.string().trim().min(1).max(120),
  countryCode: z.string().trim().length(2).optional(),
  legalEntityId: objectIdSchema.optional(),
  branchId: objectIdSchema.optional(),
  candidateValues: z.record(z.string(), z.unknown()),
})

export const resolveConfigQuerySchema = z.object({
  organizationId: objectIdSchema.optional(),
  key: z.string().trim().min(1).max(120),
  countryCode: z.string().trim().length(2).optional(),
  legalEntityId: objectIdSchema.optional(),
  branchId: objectIdSchema.optional(),
})

export const listGrantsQuerySchema = paginationQuerySchema.extend({
  organizationId: objectIdSchema.optional(),
  granteeUserId: objectIdSchema.optional(),
  status: grantStatusInput.optional(),
})

export const createGrantBodySchema = z.object({
  organizationId: objectIdSchema.optional(),
  granteeUserId: objectIdSchema,
  permissionKeys: z.array(z.string().trim().min(1)).min(1).max(200),
  legalEntityIds: z.array(objectIdSchema).max(50).optional(),
  branchIds: z.array(objectIdSchema).max(100).optional(),
  recordType: z.string().trim().max(64).optional(),
  recordIds: z.array(objectIdSchema).max(100).optional(),
  fieldKeys: z.array(z.string().trim().min(1)).max(100).optional(),
  startsAt: instantSchema,
  endsAt: instantSchema.optional(),
  reason: optionalText(500),
})

export const revokeGrantBodySchema = z.object({
  reason: z.string().trim().min(1).max(500),
})

const fieldSchema = z.object({
  key: z.string().trim().min(1).max(64),
  fieldType: fieldTypeInput,
  labelEn: z.string().trim().min(1).max(160),
  labelAr: optionalText(160),
  required: z.boolean().optional(),
  statutory: z.boolean().optional(),
  options: z.array(z.string()).max(50).optional(),
  dependsOn: z.array(z.string()).max(20).optional(),
  visibleWhen: z.unknown().optional(),
  formula: optionalText(240),
  sortOrder: z.number().int().min(0).optional(),
})

export const listFormsQuerySchema = paginationQuerySchema.extend({
  organizationId: objectIdSchema.optional(),
  moduleKey: z.string().trim().max(64).optional(),
  status: formStatusInput.optional(),
})

export const createFormBodySchema = z.object({
  organizationId: objectIdSchema.optional(),
  code: z.string().trim().min(1).max(48),
  nameEn: z.string().trim().min(1).max(160),
  nameAr: optionalText(160),
  moduleKey: z.string().trim().min(1).max(64),
  fields: z.array(fieldSchema).min(1).max(100),
})

export const updateFormBodySchema = z.object({
  nameEn: z.string().trim().min(1).max(160).optional(),
  nameAr: optionalText(160),
  fields: z.array(fieldSchema).min(1).max(100),
})

export const evaluateFormulaBodySchema = z.object({
  fieldKey: z.string().trim().min(1).max(64),
  variables: z.record(z.string(), z.number()),
})

const stepSchema = z.object({
  stepKey: z.string().trim().min(1).max(64),
  name: z.string().trim().min(1).max(120),
  mode: stepModeInput,
  approverRoleCodes: z.array(z.string()).max(20).optional(),
  approverUserIds: z.array(objectIdSchema).max(20).optional(),
  minApprovals: z.number().int().min(1).max(20).optional(),
  amountLimit: z.string().trim().max(20).optional(),
})

export const listWorkflowsQuerySchema = paginationQuerySchema.extend({
  organizationId: objectIdSchema.optional(),
  moduleKey: moduleKeyInput.optional(),
  status: workflowStatusInput.optional(),
})

export const createWorkflowBodySchema = z.object({
  organizationId: objectIdSchema.optional(),
  moduleKey: moduleKeyInput,
  name: z.string().trim().min(1).max(160),
  steps: z.array(stepSchema).min(1).max(20),
})

export const listApprovalsQuerySchema = paginationQuerySchema.extend({
  organizationId: objectIdSchema.optional(),
  moduleKey: moduleKeyInput.optional(),
  status: instanceStatusInput.optional(),
})

export const startApprovalBodySchema = z.object({
  organizationId: objectIdSchema.optional(),
  moduleKey: moduleKeyInput,
  entityType: z.string().trim().min(1).max(64),
  entityId: objectIdSchema,
  idempotencyKey: z.string().trim().min(8).max(160),
  payloadSnapshot: z.unknown(),
  subjectUserId: objectIdSchema.optional(),
})

export const decideApprovalBodySchema = z.object({
  decision: z.enum(['approve', 'reject']),
  reason: optionalText(500),
  payloadSnapshot: z.unknown().optional(),
})
