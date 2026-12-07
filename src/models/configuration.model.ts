import { Schema, model } from 'mongoose'
import {
  ACCESS_GRANT_STATUSES,
  APPROVAL_DECISION_STATUSES,
  APPROVAL_INSTANCE_STATUSES,
  CONFIG_SCOPES,
  CONFIG_VERSION_STATUSES,
  FIELD_TYPES,
  FORM_SCHEMA_STATUSES,
  WORKFLOW_MODULE_KEYS,
  WORKFLOW_STEP_MODES,
  WORKFLOW_VERSION_STATUSES,
} from '../constants/configuration.js'

/** D071 — versioned configuration package. */
const configVersionSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    legalEntityId: { type: Schema.Types.ObjectId, ref: 'LegalEntity' },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch' },
    countryCode: { type: String, trim: true, uppercase: true, maxlength: 2 },
    scope: { type: String, required: true, enum: Object.values(CONFIG_SCOPES) },
    key: { type: String, required: true, trim: true, maxlength: 120 },
    version: { type: Number, required: true, min: 1 },
    values: { type: Schema.Types.Mixed, required: true, default: {} },
    status: {
      type: String,
      required: true,
      enum: Object.values(CONFIG_VERSION_STATUSES),
      default: CONFIG_VERSION_STATUSES.DRAFT,
    },
    effectiveFrom: { type: Date, required: true },
    effectiveTo: { type: Date },
    changeReason: { type: String, trim: true, maxlength: 500 },
    approvedAt: { type: Date },
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true, collection: 'config_versions' },
)
configVersionSchema.index({ organizationId: 1, key: 1, scope: 1, version: 1 }, { unique: true })
configVersionSchema.index({ organizationId: 1, status: 1, effectiveFrom: 1 })
configVersionSchema.index({ organizationId: 1, legalEntityId: 1, branchId: 1, key: 1 })

/** D071 — scoped override layer referencing a config version. */
const configOverrideSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    configVersionId: { type: Schema.Types.ObjectId, ref: 'ConfigVersion', required: true },
    scope: { type: String, required: true, enum: Object.values(CONFIG_SCOPES) },
    countryCode: { type: String, trim: true, uppercase: true, maxlength: 2 },
    legalEntityId: { type: Schema.Types.ObjectId, ref: 'LegalEntity' },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch' },
    values: { type: Schema.Types.Mixed, required: true, default: {} },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true, collection: 'config_overrides' },
)
configOverrideSchema.index({ organizationId: 1, configVersionId: 1, scope: 1 })
configOverrideSchema.index({ organizationId: 1, branchId: 1 })

/** D072 — temporary / scoped access grant. */
const accessGrantSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    granteeUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    grantedByUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    permissionKeys: { type: [String], default: [] },
    legalEntityIds: [{ type: Schema.Types.ObjectId, ref: 'LegalEntity' }],
    branchIds: [{ type: Schema.Types.ObjectId, ref: 'Branch' }],
    recordType: { type: String, trim: true, maxlength: 64 },
    recordIds: [{ type: Schema.Types.ObjectId }],
    fieldKeys: { type: [String], default: [] },
    startsAt: { type: Date, required: true },
    endsAt: { type: Date },
    status: {
      type: String,
      required: true,
      enum: Object.values(ACCESS_GRANT_STATUSES),
      default: ACCESS_GRANT_STATUSES.PENDING_APPROVAL,
    },
    reason: { type: String, trim: true, maxlength: 500 },
    approvedAt: { type: Date },
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    revokedAt: { type: Date },
    revokedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    revokeReason: { type: String, trim: true, maxlength: 500 },
  },
  { timestamps: true, collection: 'access_grants' },
)
accessGrantSchema.index({ organizationId: 1, granteeUserId: 1, status: 1 })
accessGrantSchema.index({ organizationId: 1, endsAt: 1, status: 1 })

/** D073 — dynamic form schema with bilingual labels. */
const fieldDefinitionSchema = new Schema(
  {
    key: { type: String, required: true, trim: true, maxlength: 64 },
    fieldType: { type: String, required: true, enum: Object.values(FIELD_TYPES) },
    labelEn: { type: String, required: true, trim: true, maxlength: 160 },
    labelAr: { type: String, trim: true, maxlength: 160 },
    required: { type: Boolean, default: false },
    statutory: { type: Boolean, default: false },
    options: { type: [String], default: [] },
    dependsOn: { type: [String], default: [] },
    visibleWhen: { type: Schema.Types.Mixed },
    formula: { type: String, trim: true, maxlength: 240 },
    sortOrder: { type: Number, default: 0 },
  },
  { _id: false },
)

const formSchemaSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    code: { type: String, required: true, trim: true, uppercase: true, maxlength: 48 },
    nameEn: { type: String, required: true, trim: true, maxlength: 160 },
    nameAr: { type: String, trim: true, maxlength: 160 },
    moduleKey: { type: String, required: true, trim: true, maxlength: 64 },
    version: { type: Number, required: true, min: 1, default: 1 },
    status: {
      type: String,
      required: true,
      enum: Object.values(FORM_SCHEMA_STATUSES),
      default: FORM_SCHEMA_STATUSES.DRAFT,
    },
    fields: { type: [fieldDefinitionSchema], default: [] },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true, collection: 'form_schemas' },
)
formSchemaSchema.index({ organizationId: 1, code: 1, version: 1 }, { unique: true })
formSchemaSchema.index({ organizationId: 1, moduleKey: 1, status: 1 })

/** D074 — workflow version definition. */
const workflowStepSchema = new Schema(
  {
    stepKey: { type: String, required: true, trim: true, maxlength: 64 },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    mode: { type: String, required: true, enum: Object.values(WORKFLOW_STEP_MODES) },
    approverRoleCodes: { type: [String], default: [] },
    approverUserIds: [{ type: Schema.Types.ObjectId, ref: 'User' }],
    minApprovals: { type: Number, min: 1, default: 1 },
    amountLimit: { type: String, trim: true, maxlength: 20 },
  },
  { _id: false },
)

const workflowVersionSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    moduleKey: { type: String, required: true, enum: Object.values(WORKFLOW_MODULE_KEYS) },
    name: { type: String, required: true, trim: true, maxlength: 160 },
    version: { type: Number, required: true, min: 1 },
    status: {
      type: String,
      required: true,
      enum: Object.values(WORKFLOW_VERSION_STATUSES),
      default: WORKFLOW_VERSION_STATUSES.DRAFT,
    },
    steps: { type: [workflowStepSchema], default: [] },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true, collection: 'workflow_versions' },
)
workflowVersionSchema.index({ organizationId: 1, moduleKey: 1, version: 1 }, { unique: true })
workflowVersionSchema.index({ organizationId: 1, moduleKey: 1, status: 1 })

/** D074 — runtime approval instance. */
const approvalDecisionSchema = new Schema(
  {
    stepKey: { type: String, required: true },
    actorUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    status: { type: String, required: true, enum: Object.values(APPROVAL_DECISION_STATUSES) },
    reason: { type: String, trim: true, maxlength: 500 },
    decidedAt: { type: Date },
  },
  { _id: false },
)

const approvalInstanceSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    workflowVersionId: { type: Schema.Types.ObjectId, ref: 'WorkflowVersion', required: true },
    moduleKey: { type: String, required: true, enum: Object.values(WORKFLOW_MODULE_KEYS) },
    entityType: { type: String, required: true, trim: true, maxlength: 64 },
    entityId: { type: Schema.Types.ObjectId, required: true },
    idempotencyKey: { type: String, required: true, trim: true, maxlength: 160 },
    payloadSnapshot: { type: Schema.Types.Mixed, required: true },
    status: {
      type: String,
      required: true,
      enum: Object.values(APPROVAL_INSTANCE_STATUSES),
      default: APPROVAL_INSTANCE_STATUSES.PENDING,
    },
    currentStepKey: { type: String, trim: true, maxlength: 64 },
    decisions: { type: [approvalDecisionSchema], default: [] },
    subjectUserId: { type: Schema.Types.ObjectId, ref: 'User' },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true, collection: 'approval_instances' },
)
approvalInstanceSchema.index(
  { organizationId: 1, idempotencyKey: 1 },
  { unique: true },
)
approvalInstanceSchema.index({ organizationId: 1, moduleKey: 1, status: 1 })
approvalInstanceSchema.index({ organizationId: 1, entityType: 1, entityId: 1 })

export const ConfigVersion = model('ConfigVersion', configVersionSchema)
export const ConfigOverride = model('ConfigOverride', configOverrideSchema)
export const AccessGrant = model('AccessGrant', accessGrantSchema)
export const FormSchema = model('FormSchema', formSchemaSchema)
export const WorkflowVersion = model('WorkflowVersion', workflowVersionSchema)
export const ApprovalInstance = model('ApprovalInstance', approvalInstanceSchema)
