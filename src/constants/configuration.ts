/** D071–D074 configuration engines (shared constants). */

export const CONFIG_SCOPES = {
  COUNTRY: 'COUNTRY',
  ORGANIZATION: 'ORGANIZATION',
  LEGAL_ENTITY: 'LEGAL_ENTITY',
  BRANCH: 'BRANCH',
} as const
export type ConfigScope = (typeof CONFIG_SCOPES)[keyof typeof CONFIG_SCOPES]

export const CONFIG_VERSION_STATUSES = {
  DRAFT: 'DRAFT',
  PENDING_APPROVAL: 'PENDING_APPROVAL',
  ACTIVE: 'ACTIVE',
  SUPERSEDED: 'SUPERSEDED',
  REJECTED: 'REJECTED',
} as const
export type ConfigVersionStatus =
  (typeof CONFIG_VERSION_STATUSES)[keyof typeof CONFIG_VERSION_STATUSES]

/** Mandatory legal/security keys that cannot be disabled (D071 acceptance). */
export const PROTECTED_CONFIG_KEYS = [
  'security.rls_required',
  'security.audit_required',
  'accounting.balanced_posting_required',
  'accounting.unique_source_required',
  'auth.no_self_approval',
] as const

export const ACCESS_GRANT_STATUSES = {
  ACTIVE: 'ACTIVE',
  REVOKED: 'REVOKED',
  EXPIRED: 'EXPIRED',
  PENDING_APPROVAL: 'PENDING_APPROVAL',
} as const
export type AccessGrantStatus = (typeof ACCESS_GRANT_STATUSES)[keyof typeof ACCESS_GRANT_STATUSES]

export const FIELD_TYPES = {
  TEXT: 'TEXT',
  NUMBER: 'NUMBER',
  BOOLEAN: 'BOOLEAN',
  DATE: 'DATE',
  SELECT: 'SELECT',
  MONEY: 'MONEY',
} as const
export type FieldType = (typeof FIELD_TYPES)[keyof typeof FIELD_TYPES]

export const FORM_SCHEMA_STATUSES = {
  DRAFT: 'DRAFT',
  ACTIVE: 'ACTIVE',
  ARCHIVED: 'ARCHIVED',
} as const
export type FormSchemaStatus = (typeof FORM_SCHEMA_STATUSES)[keyof typeof FORM_SCHEMA_STATUSES]

export const WORKFLOW_MODULE_KEYS = {
  JOURNAL: 'JOURNAL',
  LPO: 'LPO',
  CONTRACT: 'CONTRACT',
  REFUND: 'REFUND',
  CONFIG: 'CONFIG',
  ACCESS_GRANT: 'ACCESS_GRANT',
  GENERIC: 'GENERIC',
} as const
export type WorkflowModuleKey = (typeof WORKFLOW_MODULE_KEYS)[keyof typeof WORKFLOW_MODULE_KEYS]

export const WORKFLOW_STEP_MODES = {
  SINGLE: 'SINGLE',
  SEQUENTIAL: 'SEQUENTIAL',
  PARALLEL: 'PARALLEL',
} as const
export type WorkflowStepMode = (typeof WORKFLOW_STEP_MODES)[keyof typeof WORKFLOW_STEP_MODES]

export const WORKFLOW_VERSION_STATUSES = {
  DRAFT: 'DRAFT',
  ACTIVE: 'ACTIVE',
  SUPERSEDED: 'SUPERSEDED',
  ARCHIVED: 'ARCHIVED',
} as const
export type WorkflowVersionStatus =
  (typeof WORKFLOW_VERSION_STATUSES)[keyof typeof WORKFLOW_VERSION_STATUSES]

export const APPROVAL_INSTANCE_STATUSES = {
  PENDING: 'PENDING',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED',
  CANCELLED: 'CANCELLED',
  REVALIDATION_REQUIRED: 'REVALIDATION_REQUIRED',
} as const
export type ApprovalInstanceStatus =
  (typeof APPROVAL_INSTANCE_STATUSES)[keyof typeof APPROVAL_INSTANCE_STATUSES]

export const APPROVAL_DECISION_STATUSES = {
  PENDING: 'PENDING',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED',
} as const
