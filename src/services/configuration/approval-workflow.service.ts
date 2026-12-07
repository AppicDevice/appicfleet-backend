import {
  APPROVAL_DECISION_STATUSES,
  APPROVAL_INSTANCE_STATUSES,
  WORKFLOW_MODULE_KEYS,
  WORKFLOW_VERSION_STATUSES,
  type WorkflowModuleKey,
} from '../../constants/configuration.js'
import { PERMISSIONS } from '../../constants/permissions.js'
import { toPublicEnum } from '../../constants/vehicles.js'
import {
  findActiveWorkflow,
  findApprovalByIdempotencyKey,
  findApprovalInstanceById,
  findWorkflowVersionById,
  insertApprovalInstance,
  insertWorkflowVersion,
  listApprovalInstances,
  listWorkflowVersions,
  nextWorkflowVersionNumber,
  updateApprovalInstance,
  updateWorkflowVersion,
} from '../../repositories/configuration/configuration.repository.js'
import type { AccessContext, RequestMeta } from '../../types/access.js'
import { conflict, invalidField, notFound } from '../../utils/httpErrors.js'
import { resolvePagination, toPaginated } from '../../utils/pagination.js'
import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES, recordAuditEvent } from '../audit/audit.service.js'
import { assertOrganizationAccess, assertPermission, resolveOrganizationScope } from '../authorization/authorization.service.js'
import { isSelfApproval, normalizeWorkflowMode, requiresReapproval } from './configuration-rules.js'

type StepInput = {
  stepKey: string
  name: string
  mode: string
  approverRoleCodes?: string[]
  approverUserIds?: string[]
  minApprovals?: number
  amountLimit?: string
}

function toWorkflowResource(row: NonNullable<Awaited<ReturnType<typeof findWorkflowVersionById>>>) {
  return {
    id: row.id,
    organizationId: row.organizationId,
    moduleKey: toPublicEnum(row.moduleKey),
    name: row.name,
    version: row.version,
    status: toPublicEnum(row.status),
    steps: row.steps.map((step) => ({
      ...step,
      mode: toPublicEnum(step.mode),
    })),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

function toInstanceResource(row: NonNullable<Awaited<ReturnType<typeof findApprovalInstanceById>>>) {
  return {
    id: row.id,
    organizationId: row.organizationId,
    workflowVersionId: row.workflowVersionId,
    moduleKey: toPublicEnum(row.moduleKey),
    entityType: row.entityType,
    entityId: row.entityId,
    idempotencyKey: row.idempotencyKey,
    payloadSnapshot: row.payloadSnapshot,
    status: toPublicEnum(row.status),
    currentStepKey: row.currentStepKey,
    decisions: row.decisions.map((decision) => ({
      ...decision,
      status: toPublicEnum(decision.status),
      decidedAt: decision.decidedAt?.toISOString(),
    })),
    subjectUserId: row.subjectUserId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

function normalizeSteps(steps: StepInput[]) {
  if (!steps.length) throw invalidField('steps', 'At least one workflow step is required.')
  return steps.map((step, index) => {
    const mode = normalizeWorkflowMode(step.mode)
    if (!mode) throw invalidField(`steps.${index}.mode`, 'Unsupported step mode.')
    return {
      stepKey: step.stepKey.trim(),
      name: step.name.trim(),
      mode,
      approverRoleCodes: (step.approverRoleCodes ?? []).map((code) => code.toUpperCase()),
      approverUserIds: step.approverUserIds ?? [],
      minApprovals: Math.max(1, step.minApprovals ?? 1),
      amountLimit: step.amountLimit,
    }
  })
}

export async function listWorkflowDefinitions(ctx: AccessContext, query: Record<string, unknown>) {
  assertPermission(ctx, PERMISSIONS.WORKFLOWS_VIEW)
  const organizationId = resolveOrganizationScope(ctx, query.organizationId as string | undefined)
  assertOrganizationAccess(ctx, organizationId)
  const pagination = resolvePagination(query)
  const page = await listWorkflowVersions({
    organizationId,
    moduleKey: query.moduleKey
      ? (String(query.moduleKey).toUpperCase() as WorkflowModuleKey)
      : undefined,
    status: query.status ? (String(query.status).toUpperCase() as never) : undefined,
    skip: pagination.skip,
    take: pagination.take,
  })
  return toPaginated(page.items.map(toWorkflowResource), pagination.page, pagination.limit, page.total)
}

export async function createWorkflowDefinition(
  ctx: AccessContext,
  body: {
    organizationId?: string
    moduleKey: string
    name: string
    steps: StepInput[]
  },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.WORKFLOWS_MANAGE)
  const organizationId = resolveOrganizationScope(ctx, body.organizationId)
  assertOrganizationAccess(ctx, organizationId)
  const moduleKey = body.moduleKey.toUpperCase() as WorkflowModuleKey
  if (!(Object.values(WORKFLOW_MODULE_KEYS) as string[]).includes(moduleKey)) {
    throw invalidField('moduleKey', 'Unsupported workflow module.')
  }
  const steps = normalizeSteps(body.steps)
  const version = await nextWorkflowVersionNumber(organizationId, moduleKey)
  const created = await insertWorkflowVersion({
    organizationId,
    moduleKey,
    name: body.name.trim(),
    version,
    status: WORKFLOW_VERSION_STATUSES.DRAFT,
    steps,
    createdBy: ctx.userId,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.ORGANIZATION_UPDATE,
    entityType: AUDIT_ENTITY_TYPES.ORGANIZATION,
    entityId: created.id,
    actorUserId: ctx.userId,
    organizationId,
    metadata: { kind: 'workflow_version_create', moduleKey, version },
    meta,
  })
  return toWorkflowResource(created)
}

export async function activateWorkflowDefinition(ctx: AccessContext, id: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.WORKFLOWS_MANAGE)
  const existing = await findWorkflowVersionById(id)
  if (!existing) throw notFound('Workflow version was not found.')
  assertOrganizationAccess(ctx, existing.organizationId)
  const active = await listWorkflowVersions({
    organizationId: existing.organizationId,
    moduleKey: existing.moduleKey,
    status: WORKFLOW_VERSION_STATUSES.ACTIVE,
    skip: 0,
    take: 50,
  })
  for (const row of active.items) {
    if (row.id !== existing.id) {
      await updateWorkflowVersion(row.id, {
        status: WORKFLOW_VERSION_STATUSES.SUPERSEDED,
        updatedBy: ctx.userId,
      })
    }
  }
  const updated = await updateWorkflowVersion(id, {
    status: WORKFLOW_VERSION_STATUSES.ACTIVE,
    updatedBy: ctx.userId,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.ORGANIZATION_UPDATE,
    entityType: AUDIT_ENTITY_TYPES.ORGANIZATION,
    entityId: id,
    actorUserId: ctx.userId,
    organizationId: existing.organizationId,
    metadata: { kind: 'workflow_version_activate' },
    meta,
  })
  return toWorkflowResource(updated!)
}

export async function listApprovalInbox(ctx: AccessContext, query: Record<string, unknown>) {
  assertPermission(ctx, PERMISSIONS.WORKFLOWS_VIEW)
  const organizationId = resolveOrganizationScope(ctx, query.organizationId as string | undefined)
  assertOrganizationAccess(ctx, organizationId)
  const pagination = resolvePagination(query)
  const page = await listApprovalInstances({
    organizationId,
    moduleKey: query.moduleKey
      ? (String(query.moduleKey).toUpperCase() as WorkflowModuleKey)
      : undefined,
    status: query.status ? (String(query.status).toUpperCase() as never) : undefined,
    skip: pagination.skip,
    take: pagination.take,
  })
  return toPaginated(page.items.map(toInstanceResource), pagination.page, pagination.limit, page.total)
}

/**
 * Start (or return existing) approval instance — idempotent via idempotencyKey (D074).
 */
export async function startApprovalInstance(
  ctx: AccessContext,
  body: {
    organizationId?: string
    moduleKey: string
    entityType: string
    entityId: string
    idempotencyKey: string
    payloadSnapshot: unknown
    subjectUserId?: string
  },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.WORKFLOWS_MANAGE)
  const organizationId = resolveOrganizationScope(ctx, body.organizationId)
  assertOrganizationAccess(ctx, organizationId)
  const moduleKey = body.moduleKey.toUpperCase() as WorkflowModuleKey
  if (!(Object.values(WORKFLOW_MODULE_KEYS) as string[]).includes(moduleKey)) {
    throw invalidField('moduleKey', 'Unsupported workflow module.')
  }
  if (!body.idempotencyKey || body.idempotencyKey.trim().length < 8) {
    throw invalidField('idempotencyKey', 'Idempotency key is required.')
  }

  const existing = await findApprovalByIdempotencyKey(organizationId, body.idempotencyKey.trim())
  if (existing) {
    if (requiresReapproval(existing.payloadSnapshot, body.payloadSnapshot)) {
      const refreshed = await updateApprovalInstance(existing.id, {
        status: APPROVAL_INSTANCE_STATUSES.REVALIDATION_REQUIRED,
        payloadSnapshot: body.payloadSnapshot,
        decisions: [],
        currentStepKey: existing.currentStepKey,
      })
      return toInstanceResource(refreshed!)
    }
    return toInstanceResource(existing)
  }

  const workflow = await findActiveWorkflow(organizationId, moduleKey)
  if (!workflow || !workflow.steps.length) {
    throw conflict('No active approval workflow is configured for this module.')
  }
  const firstStep = workflow.steps[0]!
  const created = await insertApprovalInstance({
    organizationId,
    workflowVersionId: workflow.id,
    moduleKey,
    entityType: body.entityType.trim(),
    entityId: body.entityId,
    idempotencyKey: body.idempotencyKey.trim(),
    payloadSnapshot: body.payloadSnapshot,
    status: APPROVAL_INSTANCE_STATUSES.PENDING,
    currentStepKey: firstStep.stepKey,
    decisions: [],
    subjectUserId: body.subjectUserId,
    createdBy: ctx.userId,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.ORGANIZATION_UPDATE,
    entityType: AUDIT_ENTITY_TYPES.ORGANIZATION,
    entityId: created.id,
    actorUserId: ctx.userId,
    organizationId,
    metadata: { kind: 'approval_instance_start', moduleKey },
    meta,
  })
  return toInstanceResource(created)
}

export async function decideApprovalInstance(
  ctx: AccessContext,
  id: string,
  body: { decision: 'approve' | 'reject'; reason?: string; payloadSnapshot?: unknown },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.WORKFLOWS_MANAGE)
  const existing = await findApprovalInstanceById(id)
  if (!existing) throw notFound('Approval instance was not found.')
  assertOrganizationAccess(ctx, existing.organizationId)
  if (isSelfApproval(ctx.userId, existing.subjectUserId) || isSelfApproval(ctx.userId, existing.createdBy)) {
    throw conflict('Self-approval is not allowed.')
  }
  if (
    existing.status !== APPROVAL_INSTANCE_STATUSES.PENDING &&
    existing.status !== APPROVAL_INSTANCE_STATUSES.REVALIDATION_REQUIRED
  ) {
    throw conflict('Approval instance is not awaiting a decision.')
  }
  if (
    body.payloadSnapshot !== undefined &&
    requiresReapproval(existing.payloadSnapshot, body.payloadSnapshot)
  ) {
    await updateApprovalInstance(id, {
      status: APPROVAL_INSTANCE_STATUSES.REVALIDATION_REQUIRED,
      payloadSnapshot: body.payloadSnapshot,
      decisions: [],
    })
    throw conflict('Material change detected; reapproval is required.')
  }

  const workflow = await findWorkflowVersionById(existing.workflowVersionId)
  if (!workflow) throw conflict('Workflow version is missing.')
  const stepKey = existing.currentStepKey ?? workflow.steps[0]?.stepKey
  if (!stepKey) throw conflict('Workflow has no steps.')

  const decisionStatus =
    body.decision === 'approve' ? APPROVAL_DECISION_STATUSES.APPROVED : APPROVAL_DECISION_STATUSES.REJECTED
  const decisions = [
    ...existing.decisions,
    {
      stepKey,
      actorUserId: ctx.userId,
      status: decisionStatus,
      reason: body.reason,
      decidedAt: new Date(),
    },
  ]

  if (body.decision === 'reject') {
    const rejected = await updateApprovalInstance(id, {
      status: APPROVAL_INSTANCE_STATUSES.REJECTED,
      decisions,
    })
    await recordAuditEvent({
      action: AUDIT_ACTIONS.ORGANIZATION_UPDATE,
      entityType: AUDIT_ENTITY_TYPES.ORGANIZATION,
      entityId: id,
      actorUserId: ctx.userId,
      organizationId: existing.organizationId,
      metadata: { kind: 'approval_instance_reject' },
      meta,
    })
    return toInstanceResource(rejected!)
  }

  const stepIndex = workflow.steps.findIndex((step) => step.stepKey === stepKey)
  const step = workflow.steps[stepIndex]
  const approvalsForStep = decisions.filter(
    (row) => row.stepKey === stepKey && row.status === APPROVAL_DECISION_STATUSES.APPROVED,
  ).length
  const needsMore = Boolean(step && approvalsForStep < step.minApprovals)
  if (needsMore) {
    const pending = await updateApprovalInstance(id, {
      decisions,
      status: APPROVAL_INSTANCE_STATUSES.PENDING,
    })
    return toInstanceResource(pending!)
  }

  const nextStep = workflow.steps[stepIndex + 1]
  if (nextStep) {
    const advanced = await updateApprovalInstance(id, {
      decisions,
      currentStepKey: nextStep.stepKey,
      status: APPROVAL_INSTANCE_STATUSES.PENDING,
    })
    return toInstanceResource(advanced!)
  }

  const approved = await updateApprovalInstance(id, {
    decisions,
    status: APPROVAL_INSTANCE_STATUSES.APPROVED,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.ORGANIZATION_UPDATE,
    entityType: AUDIT_ENTITY_TYPES.ORGANIZATION,
    entityId: id,
    actorUserId: ctx.userId,
    organizationId: existing.organizationId,
    metadata: { kind: 'approval_instance_approve' },
    meta,
  })
  return toInstanceResource(approved!)
}
