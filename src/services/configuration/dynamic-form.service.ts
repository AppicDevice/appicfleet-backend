import { FORM_SCHEMA_STATUSES } from '../../constants/configuration.js'
import { PERMISSIONS } from '../../constants/permissions.js'
import { toPublicEnum } from '../../constants/vehicles.js'
import {
  findFormSchemaById,
  insertFormSchema,
  listFormSchemas,
  nextFormSchemaVersion,
  updateFormSchema,
} from '../../repositories/configuration/configuration.repository.js'
import type { AccessContext, RequestMeta } from '../../types/access.js'
import { conflict, invalidField, notFound } from '../../utils/httpErrors.js'
import { resolvePagination, toPaginated } from '../../utils/pagination.js'
import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES, recordAuditEvent } from '../audit/audit.service.js'
import { assertOrganizationAccess, assertPermission, resolveOrganizationScope } from '../authorization/authorization.service.js'
import {
  assertStatutoryFieldsRetained,
  evaluateSafeFormula,
  hasFieldDependencyCycle,
  isSupportedFieldType,
} from './configuration-rules.js'

type FieldInput = {
  key: string
  fieldType: string
  labelEn: string
  labelAr?: string
  required?: boolean
  statutory?: boolean
  options?: string[]
  dependsOn?: string[]
  visibleWhen?: unknown
  formula?: string
  sortOrder?: number
}

function toResource(row: NonNullable<Awaited<ReturnType<typeof findFormSchemaById>>>) {
  return {
    id: row.id,
    organizationId: row.organizationId,
    code: row.code,
    nameEn: row.nameEn,
    nameAr: row.nameAr,
    moduleKey: row.moduleKey,
    version: row.version,
    status: toPublicEnum(row.status),
    fields: row.fields.map((field) => ({
      ...field,
      fieldType: toPublicEnum(field.fieldType),
    })),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

function normalizeFields(fields: FieldInput[]) {
  if (!fields.length) throw invalidField('fields', 'At least one field is required.')
  const normalized = fields.map((field, index) => {
    const fieldType = field.fieldType.toUpperCase()
    if (!isSupportedFieldType(fieldType)) {
      throw invalidField(`fields.${index}.fieldType`, 'Unsupported field type.')
    }
    if (field.formula) {
      try {
        const sample = evaluateSafeFormula(field.formula, { a: 1, b: 1, value: 1 })
        if (sample === null && !/^[A-Za-z_]/.test(field.formula)) {
          throw new Error('unsafe')
        }
      } catch {
        // Allow formulas that reference field keys; syntax still restricted at eval time.
        if (!/^[\w\s+\-*/().]+$/.test(field.formula)) {
          throw invalidField(`fields.${index}.formula`, 'Formula contains unsupported characters.')
        }
      }
    }
    return {
      key: field.key.trim(),
      fieldType,
      labelEn: field.labelEn.trim(),
      labelAr: field.labelAr?.trim(),
      required: Boolean(field.required),
      statutory: Boolean(field.statutory),
      options: field.options ?? [],
      dependsOn: field.dependsOn ?? [],
      visibleWhen: field.visibleWhen,
      formula: field.formula,
      sortOrder: field.sortOrder ?? index,
    }
  })
  if (hasFieldDependencyCycle(normalized)) {
    throw invalidField('fields', 'Field dependency cycles are not allowed.')
  }
  return normalized
}

export async function listDynamicForms(ctx: AccessContext, query: Record<string, unknown>) {
  assertPermission(ctx, PERMISSIONS.FORMS_VIEW)
  const organizationId = resolveOrganizationScope(ctx, query.organizationId as string | undefined)
  assertOrganizationAccess(ctx, organizationId)
  const pagination = resolvePagination(query)
  const page = await listFormSchemas({
    organizationId,
    moduleKey: query.moduleKey as string | undefined,
    status: query.status ? (String(query.status).toUpperCase() as never) : undefined,
    skip: pagination.skip,
    take: pagination.take,
  })
  return toPaginated(page.items.map(toResource), pagination.page, pagination.limit, page.total)
}

export async function getDynamicForm(ctx: AccessContext, id: string) {
  assertPermission(ctx, PERMISSIONS.FORMS_VIEW)
  const form = await findFormSchemaById(id)
  if (!form) throw notFound('Form schema was not found.')
  assertOrganizationAccess(ctx, form.organizationId)
  return toResource(form)
}

export async function createDynamicForm(
  ctx: AccessContext,
  body: {
    organizationId?: string
    code: string
    nameEn: string
    nameAr?: string
    moduleKey: string
    fields: FieldInput[]
  },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.FORMS_MANAGE)
  const organizationId = resolveOrganizationScope(ctx, body.organizationId)
  assertOrganizationAccess(ctx, organizationId)
  const fields = normalizeFields(body.fields)
  const version = await nextFormSchemaVersion(organizationId, body.code.trim().toUpperCase())
  const created = await insertFormSchema({
    organizationId,
    code: body.code.trim().toUpperCase(),
    nameEn: body.nameEn.trim(),
    nameAr: body.nameAr?.trim(),
    moduleKey: body.moduleKey.trim().toUpperCase(),
    version,
    status: FORM_SCHEMA_STATUSES.DRAFT,
    fields,
    createdBy: ctx.userId,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.ORGANIZATION_UPDATE,
    entityType: AUDIT_ENTITY_TYPES.ORGANIZATION,
    entityId: created.id,
    actorUserId: ctx.userId,
    organizationId,
    metadata: { kind: 'form_schema_create', code: created.code, version: created.version },
    meta,
  })
  return toResource(created)
}

export async function updateDynamicFormFields(
  ctx: AccessContext,
  id: string,
  body: { fields: FieldInput[]; nameEn?: string; nameAr?: string },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.FORMS_MANAGE)
  const existing = await findFormSchemaById(id)
  if (!existing) throw notFound('Form schema was not found.')
  assertOrganizationAccess(ctx, existing.organizationId)
  if (existing.status === FORM_SCHEMA_STATUSES.ARCHIVED) {
    throw conflict('Archived form schemas cannot be edited.')
  }
  const fields = normalizeFields(body.fields)
  const statutoryIssue = assertStatutoryFieldsRetained(existing.fields, fields)
  if (statutoryIssue) throw invalidField('fields', statutoryIssue)

  const updated = await updateFormSchema(id, {
    fields,
    nameEn: body.nameEn?.trim() ?? existing.nameEn,
    nameAr: body.nameAr === undefined ? existing.nameAr : body.nameAr?.trim(),
    updatedBy: ctx.userId,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.ORGANIZATION_UPDATE,
    entityType: AUDIT_ENTITY_TYPES.ORGANIZATION,
    entityId: id,
    actorUserId: ctx.userId,
    organizationId: existing.organizationId,
    metadata: { kind: 'form_schema_update' },
    meta,
  })
  return toResource(updated!)
}

export async function activateDynamicForm(ctx: AccessContext, id: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.FORMS_MANAGE)
  const existing = await findFormSchemaById(id)
  if (!existing) throw notFound('Form schema was not found.')
  assertOrganizationAccess(ctx, existing.organizationId)
  const updated = await updateFormSchema(id, {
    status: FORM_SCHEMA_STATUSES.ACTIVE,
    updatedBy: ctx.userId,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.ORGANIZATION_UPDATE,
    entityType: AUDIT_ENTITY_TYPES.ORGANIZATION,
    entityId: id,
    actorUserId: ctx.userId,
    organizationId: existing.organizationId,
    metadata: { kind: 'form_schema_activate' },
    meta,
  })
  return toResource(updated!)
}

export async function evaluateFormFormula(
  ctx: AccessContext,
  id: string,
  body: { fieldKey: string; variables: Record<string, number> },
) {
  assertPermission(ctx, PERMISSIONS.FORMS_VIEW)
  const form = await findFormSchemaById(id)
  if (!form) throw notFound('Form schema was not found.')
  assertOrganizationAccess(ctx, form.organizationId)
  const field = form.fields.find((row) => row.key === body.fieldKey)
  if (!field?.formula) throw invalidField('fieldKey', 'Field has no formula.')
  try {
    const value = evaluateSafeFormula(field.formula, body.variables ?? {})
    if (value === null) throw new Error('unsafe')
    return { fieldKey: body.fieldKey, value }
  } catch {
    throw invalidField('variables', 'Formula could not be evaluated safely.')
  }
}
