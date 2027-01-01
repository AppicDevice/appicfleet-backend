import {
  EINVOICE_ENVIRONMENTS,
  EINVOICE_FAILURE_CLASSES,
  EINVOICE_PROVIDERS,
  EINVOICE_STATUSES,
  TAX_SOURCE_TYPES,
  type EInvoiceEnvironment,
} from '../../constants/tax.js'
import { PERMISSIONS } from '../../constants/permissions.js'
import { DOC_STATUSES } from '../../constants/finance.js'
import {
  countSubmissions,
  findEInvoiceBySource,
  findTaxConfiguration,
  insertEInvoiceDocument,
  insertEInvoiceSubmission,
  listEInvoiceSubmissions,
  listEInvoices,
  listTaxStatusEvents,
  recordTaxStatusEvent,
  transitionEInvoice,
} from '../../repositories/tax/tax.repository.js'
import { emitAccountingSourceEvent } from '../../repositories/procurement/procurement.repository.js'
import { findCreditNoteById, listCreditNoteLines, listInvoiceLines } from '../../repositories/finance/finance.repository.js'
import { findLegalEntityById } from '../../repositories/legal-entities/legal-entity.repository.js'
import { findOrganizationById } from '../../repositories/organizations/organization.repository.js'
import type { AccessContext } from '../../types/access.js'
import type { RequestMeta } from '../../types/http.js'
import { conflict, invalidField, notFound } from '../../utils/httpErrors.js'
import { addMoney } from '../../utils/money.js'
import { resolvePagination, toPaginated } from '../../utils/pagination.js'
import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES, recordAuditEvent } from '../audit/audit.service.js'
import { assertAnyPermission, assertPermission } from '../authorization/authorization.service.js'
import { loadAccessibleInvoice } from '../finance/finance-access.js'
import { canTransitionEInvoice, isRetryableEInvoiceStatus } from '../tax/tax-rules.js'
import { loadAccessibleEInvoice, resolveTaxOrganization } from '../tax/tax-access.js'
import { toEInvoiceResource, toEInvoiceSubmissionResource } from '../tax/tax.mapper.js'
import { getEInvoiceProvider, type InternalEInvoiceModel } from './einvoice-provider.js'
import { validateInternalEInvoice } from './einvoice-validation.js'

async function resolveSupplierParty(organizationId: string, legalEntityId: string) {
  const [config, legalEntity, organization] = await Promise.all([
    findTaxConfiguration(organizationId, legalEntityId),
    findLegalEntityById(legalEntityId),
    findOrganizationById(organizationId),
  ])
  const name =
    (config?.registeredName ? String(config.registeredName).trim() : '') ||
    legalEntity?.legalName?.trim() ||
    legalEntity?.displayName?.trim() ||
    organization?.name?.trim() ||
    ''
  const vatNumber =
    (config?.vatRegistrationNumber ? String(config.vatRegistrationNumber).trim() : '') ||
    legalEntity?.taxIdentifier?.trim() ||
    undefined
  const address = config?.registeredAddress ? String(config.registeredAddress).trim() : undefined
  return { config, supplier: { name, vatNumber: vatNumber || undefined, address: address || undefined } }
}

export async function listEInvoiceDirectory(ctx: AccessContext, query: Record<string, unknown>) {
  assertPermission(ctx, PERMISSIONS.EINVOICE_VIEW)
  const organizationId = resolveTaxOrganization(ctx, query.organizationId as string | undefined)
  const pagination = resolvePagination(query)
  const filter: Record<string, unknown> = { organizationId }
  if (query.legalEntityId) filter.legalEntityId = query.legalEntityId
  if (query.branchId) filter.branchId = query.branchId
  if (query.status) filter.status = String(query.status).toUpperCase()
  if (query.customerId) filter.customerId = query.customerId
  if (query.provider) filter.provider = String(query.provider).toUpperCase()
  if (typeof query.search === 'string' && query.search.trim()) {
    filter.documentNumber = new RegExp(query.search.trim(), 'i')
  }
  const page = await listEInvoices(filter, pagination.skip, pagination.take)
  return toPaginated(page.items.map(toEInvoiceResource), pagination.page, pagination.limit, page.total)
}

export async function getEInvoiceDetail(ctx: AccessContext, id: string) {
  let doc = await loadAccessibleEInvoice(ctx, id)
  doc = (await healEInvoiceSupplierIfNeeded(doc)) ?? doc
  const [submissions, history] = await Promise.all([
    listEInvoiceSubmissions(id),
    listTaxStatusEvents('einvoice', id),
  ])
  return {
    ...toEInvoiceResource(doc),
    submissions: submissions.map(toEInvoiceSubmissionResource),
    history: history.map((row) => ({
      id: String(row.id),
      fromStatus: row.fromStatus ? String(row.fromStatus).toLowerCase() : undefined,
      toStatus: String(row.toStatus).toLowerCase(),
      reason: row.reason ? String(row.reason) : undefined,
      createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : row.createdAt,
    })),
  }
}

async function healEInvoiceSupplierIfNeeded(doc: {
  id: string
  organizationId: string
  legalEntityId: string
  status: string
  snapshot?: unknown
  payload?: unknown
}) {
  const model = (doc.snapshot ?? doc.payload) as InternalEInvoiceModel | undefined
  if (!model || model.supplier?.name?.trim()) return null

  const { config, supplier } = await resolveSupplierParty(String(doc.organizationId), String(doc.legalEntityId))
  if (!supplier.name) return null

  const healed: InternalEInvoiceModel = {
    ...model,
    supplier: {
      ...model.supplier,
      name: supplier.name,
      vatNumber: model.supplier?.vatNumber || supplier.vatNumber,
      address: model.supplier?.address || supplier.address,
    },
  }
  const issues = validateInternalEInvoice(healed, {
    vatRegistrationStatus: config ? String(config.vatRegistrationStatus) : undefined,
    vatRegistrationNumber: config?.vatRegistrationNumber ? String(config.vatRegistrationNumber) : undefined,
    invoiceStatus: 'POSTED',
  })
  const nextStatus = issues.length
    ? EINVOICE_STATUSES.NOT_READY
    : String(doc.status) === EINVOICE_STATUSES.NOT_READY
      ? EINVOICE_STATUSES.GENERATED
      : String(doc.status)

  return transitionEInvoice(doc.id, [String(doc.status)], nextStatus, {
    snapshot: healed,
    payload: healed,
    validationErrors: issues,
    failureClass: issues.length ? EINVOICE_FAILURE_CLASSES.VALIDATION : null,
    failureReason: issues.length ? issues.map((item) => item.message).join('; ') : null,
  })
}

async function buildInternalModel(invoice: {
  id: string
  documentNumber?: string
  documentDate: Date
  currency: string
  customerDisplayName: string
  legalEntityId: string
  organizationId: string
  taxableAmount: string
  taxAmount: string
  totalAmount: string
}): Promise<{ model: InternalEInvoiceModel; config: Record<string, unknown> | null }> {
  const { loadProjectedInvoiceLines } = await import('../tax/tax-engine.service.js')
  const lines = await loadProjectedInvoiceLines(invoice)
  const { config, supplier } = await resolveSupplierParty(invoice.organizationId, invoice.legalEntityId)
  const summary = new Map<string, { taxCode: string; taxRatePercent: string; taxableAmount: string; taxAmount: string }>()
  for (const line of lines) {
    const taxCode = line.taxCode ? String(line.taxCode).toUpperCase() : 'UNCODED'
    const key = `${taxCode}|${line.taxRatePercent}`
    const current = summary.get(key) ?? {
      taxCode,
      taxRatePercent: String(line.taxRatePercent),
      taxableAmount: '0.00',
      taxAmount: '0.00',
    }
    summary.set(key, {
      ...current,
      taxableAmount: addMoney(current.taxableAmount, String(line.taxableAmount)),
      taxAmount: addMoney(current.taxAmount, String(line.taxAmount)),
    })
  }
  const model: InternalEInvoiceModel = {
    documentNumber: invoice.documentNumber ?? '',
    issueDate: invoice.documentDate.toISOString(),
    currency: invoice.currency,
    supplier,
    customer: {
      name: invoice.customerDisplayName,
    },
    lines: lines.map((line) => ({
      description: String(line.description),
      quantity: Number(line.quantity),
      unitPrice: String(line.unitPrice),
      taxableAmount: String(line.taxableAmount),
      taxRatePercent: String(line.taxRatePercent),
      taxAmount: String(line.taxAmount),
      lineTotal: String(line.lineTotal),
      taxCode: line.taxCode ? String(line.taxCode).toUpperCase() : undefined,
    })),
    taxSummary: [...summary.values()],
    totals: {
      taxableAmount: invoice.taxableAmount,
      taxAmount: invoice.taxAmount,
      totalAmount: invoice.totalAmount,
    },
  }
  return { model, config }
}

export async function generateEInvoiceFromInvoice(ctx: AccessContext, invoiceId: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.EINVOICE_GENERATE)
  const invoice = await loadAccessibleInvoice(ctx, invoiceId)
  if (invoice.status !== DOC_STATUSES.POSTED) {
    throw invalidField('status', 'Only posted invoices can generate e-invoices.')
  }
  const existing = await findEInvoiceBySource(invoice.organizationId, TAX_SOURCE_TYPES.INVOICE, invoice.id)
  if (
    existing &&
    ![EINVOICE_STATUSES.CANCELLED, EINVOICE_STATUSES.NOT_READY].includes(String(existing.status) as never)
  ) {
    return toEInvoiceResource(existing)
  }

  const { model, config } = await buildInternalModel(invoice)
  const issues = validateInternalEInvoice(model, {
    vatRegistrationStatus: config ? String(config.vatRegistrationStatus) : undefined,
    vatRegistrationNumber: config?.vatRegistrationNumber ? String(config.vatRegistrationNumber) : undefined,
    invoiceStatus: invoice.status,
  })
  const status = issues.length ? EINVOICE_STATUSES.NOT_READY : EINVOICE_STATUSES.GENERATED

  if (existing && String(existing.status) === EINVOICE_STATUSES.NOT_READY) {
    const rebuilt = await transitionEInvoice(existing.id, [EINVOICE_STATUSES.NOT_READY], status, {
      snapshot: model,
      payload: model,
      validationErrors: issues,
      failureClass: issues.length ? EINVOICE_FAILURE_CLASSES.VALIDATION : null,
      failureReason: issues.length ? issues.map((item) => item.message).join('; ') : null,
      documentNumber: invoice.documentNumber,
      taxableAmount: invoice.taxableAmount,
      taxAmount: invoice.taxAmount,
      totalAmount: invoice.totalAmount,
    })
    if (rebuilt) {
      await recordTaxStatusEvent({
        entityType: 'einvoice',
        entityId: rebuilt.id,
        organizationId: invoice.organizationId,
        branchId: invoice.branchId,
        fromStatus: EINVOICE_STATUSES.NOT_READY,
        toStatus: status,
        reason: 'regenerated',
        actorUserId: ctx.userId,
      })
      return toEInvoiceResource(rebuilt)
    }
  }

  const version = existing ? Number(existing.documentVersion) + 1 : 1
  const submissionIdempotencyKey = `einvoice:${invoice.organizationId}:INVOICE:${invoice.id}:v${version}`
  const created = await insertEInvoiceDocument({
    organizationId: invoice.organizationId,
    legalEntityId: invoice.legalEntityId,
    branchId: invoice.branchId,
    sourceType: TAX_SOURCE_TYPES.INVOICE,
    sourceId: invoice.id,
    documentNumber: invoice.documentNumber,
    customerId: invoice.customerId,
    customerDisplayName: invoice.customerDisplayName,
    issueDate: invoice.documentDate,
    currency: invoice.currency,
    taxableAmount: invoice.taxableAmount,
    taxAmount: invoice.taxAmount,
    totalAmount: invoice.totalAmount,
    status,
    provider: config?.einvoiceProvider ? String(config.einvoiceProvider) : EINVOICE_PROVIDERS.SANDBOX,
    environment: config?.einvoiceEnvironment ? String(config.einvoiceEnvironment) : EINVOICE_ENVIRONMENTS.SANDBOX,
    submissionIdempotencyKey,
    documentVersion: version,
    formatVersion: 'internal-v1',
    snapshot: model,
    payload: model,
    validationErrors: issues,
    createdBy: ctx.userId,
  })
  await recordTaxStatusEvent({
    entityType: 'einvoice',
    entityId: created.id,
    organizationId: invoice.organizationId,
    branchId: invoice.branchId,
    toStatus: status,
    reason: 'generated',
    actorUserId: ctx.userId,
  })
  await emitAccountingSourceEvent({
    organizationId: invoice.organizationId,
    eventType: 'einvoice.generated',
    entityType: 'einvoice_document',
    entityId: created.id,
    idempotencyKey: `einvoice.generated:${created.id}`,
    payload: { einvoiceId: created.id, invoiceId: invoice.id, status },
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.EINVOICE_GENERATE,
    entityType: AUDIT_ENTITY_TYPES.EINVOICE,
    entityId: created.id,
    actorUserId: ctx.userId,
    organizationId: invoice.organizationId,
    branchId: invoice.branchId,
    meta,
  })
  return toEInvoiceResource(created)
}

export async function submitEInvoice(ctx: AccessContext, id: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.EINVOICE_SUBMIT)
  const doc = await loadAccessibleEInvoice(ctx, id)
  if (![EINVOICE_STATUSES.GENERATED, EINVOICE_STATUSES.READY, EINVOICE_STATUSES.FAILED, EINVOICE_STATUSES.REJECTED].includes(String(doc.status) as never)) {
    throw invalidField('status', 'E-invoice is not eligible for submission.')
  }
  if (!canTransitionEInvoice(String(doc.status) as never, EINVOICE_STATUSES.VALIDATING) && String(doc.status) !== EINVOICE_STATUSES.FAILED && String(doc.status) !== EINVOICE_STATUSES.REJECTED) {
    if (!canTransitionEInvoice(String(doc.status) as never, EINVOICE_STATUSES.SUBMITTED)) {
      throw invalidField('status', 'Invalid e-invoice status transition.')
    }
  }

  const validating = await transitionEInvoice(
    id,
    [EINVOICE_STATUSES.GENERATED, EINVOICE_STATUSES.READY, EINVOICE_STATUSES.FAILED, EINVOICE_STATUSES.REJECTED],
    EINVOICE_STATUSES.VALIDATING,
    {},
  )
  if (!validating) throw conflict('E-invoice is already being processed.')

  let model = (doc.snapshot ?? doc.payload) as InternalEInvoiceModel
  const { config, supplier } = await resolveSupplierParty(String(doc.organizationId), String(doc.legalEntityId))
  if (!model.supplier?.name?.trim() && supplier.name) {
    model = {
      ...model,
      supplier: {
        ...model.supplier,
        name: supplier.name,
        vatNumber: model.supplier?.vatNumber || supplier.vatNumber,
        address: model.supplier?.address || supplier.address,
      },
    }
  }
  const issues = validateInternalEInvoice(model, {
    vatRegistrationStatus: config ? String(config.vatRegistrationStatus) : undefined,
    vatRegistrationNumber: config?.vatRegistrationNumber ? String(config.vatRegistrationNumber) : undefined,
    invoiceStatus: 'POSTED',
  })
  if (issues.length) {
    const failed = await transitionEInvoice(id, [EINVOICE_STATUSES.VALIDATING], EINVOICE_STATUSES.NOT_READY, {
      snapshot: model,
      payload: model,
      validationErrors: issues,
      failureClass: EINVOICE_FAILURE_CLASSES.VALIDATION,
      failureReason: issues.map((i) => i.message).join('; '),
    })
    return toEInvoiceResource(failed!)
  }

  // Persist supplier enrichment so later retries/details keep the healed snapshot.
  if (!((doc.snapshot ?? doc.payload) as InternalEInvoiceModel | undefined)?.supplier?.name?.trim() && model.supplier?.name) {
    await transitionEInvoice(id, [EINVOICE_STATUSES.VALIDATING], EINVOICE_STATUSES.VALIDATING, {
      snapshot: model,
      payload: model,
      validationErrors: [],
      failureClass: null,
      failureReason: null,
    })
  }

  const environment = String(doc.environment ?? EINVOICE_ENVIRONMENTS.SANDBOX).toUpperCase() as EInvoiceEnvironment
  if (environment === EINVOICE_ENVIRONMENTS.PRODUCTION && process.env.NODE_ENV !== 'production') {
    throw invalidField('environment', 'Refusing PRODUCTION e-invoice submission outside production runtime.')
  }

  const provider = getEInvoiceProvider(doc.provider ? String(doc.provider) : undefined)
  const attemptNumber = (await countSubmissions(id)) + 1
  const requestIdempotencyKey = `${doc.submissionIdempotencyKey}:attempt:${attemptNumber}`

  await emitAccountingSourceEvent({
    organizationId: String(doc.organizationId),
    eventType: 'einvoice.submission.requested',
    entityType: 'einvoice_document',
    entityId: id,
    idempotencyKey: `einvoice.submission.requested:${id}:${attemptNumber}`,
    payload: { einvoiceId: id, attemptNumber },
  })

  const result = await provider.submitInvoice({
    document: model,
    idempotencyKey: String(doc.submissionIdempotencyKey),
    environment,
  })

  await insertEInvoiceSubmission({
    organizationId: doc.organizationId,
    einvoiceDocumentId: id,
    attemptNumber,
    provider: provider.name,
    environment,
    status: result.status,
    failureClass: result.failureClass,
    requestIdempotencyKey,
    providerReference: result.providerReference,
    responseCode: result.responseCode,
    responseMessage: result.responseMessage,
    responseBody: result.responseBody,
    actorUserId: ctx.userId,
  })

  const nextStatus =
    result.status === 'ACCEPTED'
      ? EINVOICE_STATUSES.ACCEPTED
      : result.status === 'REJECTED'
        ? EINVOICE_STATUSES.REJECTED
        : result.status === 'SUBMITTED'
          ? EINVOICE_STATUSES.SUBMITTED
          : result.status === 'DELIVERED'
            ? EINVOICE_STATUSES.DELIVERED
            : result.status === 'REPORTING_ACKNOWLEDGED'
              ? EINVOICE_STATUSES.REPORTING_ACKNOWLEDGED
              : EINVOICE_STATUSES.FAILED

  const updated = await transitionEInvoice(id, [EINVOICE_STATUSES.VALIDATING], nextStatus, {
    providerReference: result.providerReference,
    failureClass: result.failureClass ?? null,
    failureReason: result.success ? null : result.responseMessage,
    submittedAt: new Date(),
    ...(nextStatus === EINVOICE_STATUSES.ACCEPTED ? { acceptedAt: new Date() } : {}),
    ...(nextStatus === EINVOICE_STATUSES.REJECTED ? { rejectedAt: new Date() } : {}),
    ...(nextStatus === EINVOICE_STATUSES.DELIVERED ? { deliveredAt: new Date() } : {}),
    ...(nextStatus === EINVOICE_STATUSES.REPORTING_ACKNOWLEDGED ? { reportingAcknowledgedAt: new Date() } : {}),
  })
  if (!updated) throw conflict('E-invoice status could not be updated after submission.')

  await recordTaxStatusEvent({
    entityType: 'einvoice',
    entityId: id,
    organizationId: doc.organizationId,
    branchId: doc.branchId,
    fromStatus: EINVOICE_STATUSES.VALIDATING,
    toStatus: nextStatus,
    reason: result.responseMessage,
    actorUserId: ctx.userId,
  })

  const eventType =
    nextStatus === EINVOICE_STATUSES.ACCEPTED
      ? 'einvoice.accepted'
      : nextStatus === EINVOICE_STATUSES.REJECTED
        ? 'einvoice.rejected'
        : nextStatus === EINVOICE_STATUSES.FAILED
          ? 'einvoice.failed'
          : 'einvoice.submitted'
  await emitAccountingSourceEvent({
    organizationId: String(doc.organizationId),
    eventType,
    entityType: 'einvoice_document',
    entityId: id,
    idempotencyKey: `${eventType}:${id}:${attemptNumber}`,
    payload: { einvoiceId: id, providerReference: result.providerReference, status: nextStatus },
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.EINVOICE_SUBMIT,
    entityType: AUDIT_ENTITY_TYPES.EINVOICE,
    entityId: id,
    actorUserId: ctx.userId,
    organizationId: String(doc.organizationId),
    branchId: String(doc.branchId),
    meta,
    metadata: { status: nextStatus, providerReference: result.providerReference },
  })
  return toEInvoiceResource(updated)
}

export async function refreshEInvoiceStatus(ctx: AccessContext, id: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.EINVOICE_SUBMIT)
  const doc = await loadAccessibleEInvoice(ctx, id)
  if (!doc.providerReference) throw invalidField('status', 'E-invoice has no provider reference to refresh.')
  if (
    ![
      EINVOICE_STATUSES.SUBMITTED,
      EINVOICE_STATUSES.ACCEPTED,
      EINVOICE_STATUSES.DELIVERED,
    ].includes(String(doc.status) as never)
  ) {
    throw invalidField('status', 'E-invoice status cannot be refreshed from its current state.')
  }
  const provider = getEInvoiceProvider(doc.provider ? String(doc.provider) : undefined)
  const environment = String(doc.environment ?? EINVOICE_ENVIRONMENTS.SANDBOX).toUpperCase() as EInvoiceEnvironment
  const result = await provider.getSubmissionStatus({
    providerReference: String(doc.providerReference),
    environment,
  })
  const nextStatus =
    result.status === 'ACCEPTED'
      ? EINVOICE_STATUSES.ACCEPTED
      : result.status === 'REJECTED'
        ? EINVOICE_STATUSES.REJECTED
        : result.status === 'DELIVERED'
          ? EINVOICE_STATUSES.DELIVERED
          : result.status === 'REPORTING_ACKNOWLEDGED'
            ? EINVOICE_STATUSES.REPORTING_ACKNOWLEDGED
            : result.status === 'FAILED'
              ? EINVOICE_STATUSES.FAILED
              : EINVOICE_STATUSES.SUBMITTED
  if (nextStatus === String(doc.status)) {
    return { ...toEInvoiceResource(doc), statusMessage: result.responseMessage }
  }
  if (!canTransitionEInvoice(String(doc.status) as never, nextStatus)) {
    throw invalidField('status', 'Provider returned a status that cannot follow the current e-invoice state.')
  }
  const updated = await transitionEInvoice(id, [String(doc.status)], nextStatus, {
    ...(nextStatus === EINVOICE_STATUSES.ACCEPTED ? { acceptedAt: new Date() } : {}),
    ...(nextStatus === EINVOICE_STATUSES.REJECTED ? { rejectedAt: new Date(), failureReason: result.responseMessage } : {}),
    ...(nextStatus === EINVOICE_STATUSES.DELIVERED ? { deliveredAt: new Date() } : {}),
    ...(nextStatus === EINVOICE_STATUSES.REPORTING_ACKNOWLEDGED ? { reportingAcknowledgedAt: new Date() } : {}),
  })
  if (!updated) throw conflict('E-invoice status could not be refreshed.')
  await recordTaxStatusEvent({
    entityType: 'einvoice',
    entityId: id,
    organizationId: doc.organizationId,
    branchId: doc.branchId,
    fromStatus: String(doc.status),
    toStatus: nextStatus,
    reason: result.responseMessage,
    actorUserId: ctx.userId,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.EINVOICE_SUBMIT,
    entityType: AUDIT_ENTITY_TYPES.EINVOICE,
    entityId: id,
    actorUserId: ctx.userId,
    organizationId: String(doc.organizationId),
    branchId: String(doc.branchId),
    meta,
    metadata: { status: nextStatus, refresh: true },
  })
  return toEInvoiceResource(updated)
}

export async function retryEInvoice(ctx: AccessContext, id: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.EINVOICE_RETRY)
  const doc = await loadAccessibleEInvoice(ctx, id)
  if (!isRetryableEInvoiceStatus(String(doc.status) as never)) {
    throw invalidField('status', 'E-invoice is not retryable.')
  }
  if (String(doc.failureClass) === EINVOICE_FAILURE_CLASSES.VALIDATION) {
    throw invalidField('status', 'Validation failures are not retryable until the document is corrected and regenerated.')
  }
  return submitEInvoice(ctx, id, meta)
}

export async function cancelEInvoice(ctx: AccessContext, id: string, reason: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.EINVOICE_CANCEL)
  const doc = await loadAccessibleEInvoice(ctx, id)
  if (!canTransitionEInvoice(String(doc.status) as never, EINVOICE_STATUSES.CANCELLED)) {
    throw invalidField('status', 'E-invoice cannot be cancelled from its current status.')
  }
  const updated = await transitionEInvoice(
    id,
    [EINVOICE_STATUSES.NOT_READY, EINVOICE_STATUSES.READY, EINVOICE_STATUSES.GENERATED, EINVOICE_STATUSES.REJECTED, EINVOICE_STATUSES.FAILED],
    EINVOICE_STATUSES.CANCELLED,
    { cancelledAt: new Date(), failureReason: reason },
  )
  if (!updated) throw conflict('E-invoice could not be cancelled.')
  await recordTaxStatusEvent({
    entityType: 'einvoice',
    entityId: id,
    organizationId: doc.organizationId,
    branchId: doc.branchId,
    fromStatus: String(doc.status),
    toStatus: EINVOICE_STATUSES.CANCELLED,
    reason,
    actorUserId: ctx.userId,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.EINVOICE_CANCEL,
    entityType: AUDIT_ENTITY_TYPES.EINVOICE,
    entityId: id,
    actorUserId: ctx.userId,
    organizationId: String(doc.organizationId),
    meta,
    metadata: { reason },
  })
  return toEInvoiceResource(updated)
}

/**
 * Generates an internal credit-note e-invoice using the existing sandbox/provider adapter.
 * Does not invent a live ASP contract. Retrying the same posted credit note returns the existing document.
 */
export async function generateEInvoiceFromCreditNote(ctx: AccessContext, creditNoteId: string, meta: RequestMeta) {
  assertAnyPermission(ctx, [PERMISSIONS.EINVOICE_GENERATE, PERMISSIONS.FINANCIAL_ADJUSTMENT_POST])
  const note = await findCreditNoteById(creditNoteId)
  if (!note) throw notFound('Credit note was not found.')
  if (note.status !== DOC_STATUSES.POSTED) {
    throw invalidField('status', 'Only posted credit notes can generate e-invoices.')
  }
  const existing = await findEInvoiceBySource(note.organizationId, TAX_SOURCE_TYPES.CREDIT_NOTE, note.id)
  if (
    existing &&
    ![EINVOICE_STATUSES.CANCELLED, EINVOICE_STATUSES.NOT_READY].includes(String(existing.status) as never)
  ) {
    return toEInvoiceResource(existing)
  }
  const lines = await listCreditNoteLines(note.id)
  const summary = new Map<string, { taxCode: string; taxRatePercent: string; taxableAmount: string; taxAmount: string }>()
  for (const line of lines) {
    const taxCode = line.taxCode ? String(line.taxCode).toUpperCase() : 'UNCODED'
    const key = `${taxCode}|${String(line.taxRatePercent ?? '0.00')}`
    const current = summary.get(key) ?? {
      taxCode,
      taxRatePercent: String(line.taxRatePercent ?? '0.00'),
      taxableAmount: '0.00',
      taxAmount: '0.00',
    }
    summary.set(key, {
      ...current,
      taxableAmount: addMoney(current.taxableAmount, String(line.taxableAmount ?? '0.00')),
      taxAmount: addMoney(current.taxAmount, String(line.taxAmount ?? '0.00')),
    })
  }
  const { config, supplier } = await resolveSupplierParty(note.organizationId, note.legalEntityId)
  const model: InternalEInvoiceModel = {
    documentNumber: note.documentNumber ?? '',
    issueDate: note.documentDate.toISOString(),
    currency: note.currency,
    supplier,
    customer: { name: note.customerDisplayName },
    lines: lines.map((line) => ({
      description: String(line.description),
      quantity: Number(line.quantity),
      unitPrice: String(line.unitPrice),
      taxableAmount: String(line.taxableAmount),
      taxRatePercent: String(line.taxRatePercent ?? '0.00'),
      taxAmount: String(line.taxAmount),
      lineTotal: String(line.lineTotal),
      taxCode: line.taxCode ? String(line.taxCode).toUpperCase() : undefined,
    })),
    taxSummary: [...summary.values()].map((row) => ({
      taxCode: row.taxCode,
      taxRatePercent: row.taxRatePercent,
      taxableAmount: row.taxableAmount,
      taxAmount: row.taxAmount,
    })),
    totals: {
      taxableAmount: note.taxableAmount,
      taxAmount: note.taxAmount,
      totalAmount: note.totalAmount,
    },
  }
  const issues = validateInternalEInvoice(model, {
    vatRegistrationStatus: config ? String(config.vatRegistrationStatus) : undefined,
    vatRegistrationNumber: config?.vatRegistrationNumber ? String(config.vatRegistrationNumber) : undefined,
    invoiceStatus: note.status,
  })
  const status = issues.length ? EINVOICE_STATUSES.NOT_READY : EINVOICE_STATUSES.GENERATED
  const version = existing ? Number(existing.documentVersion) + 1 : 1
  const created = await insertEInvoiceDocument({
    organizationId: note.organizationId,
    legalEntityId: note.legalEntityId,
    branchId: note.branchId,
    sourceType: TAX_SOURCE_TYPES.CREDIT_NOTE,
    sourceId: note.id,
    documentNumber: note.documentNumber,
    customerId: note.customerId,
    customerDisplayName: note.customerDisplayName,
    issueDate: note.documentDate,
    currency: note.currency,
    taxableAmount: note.taxableAmount,
    taxAmount: note.taxAmount,
    totalAmount: note.totalAmount,
    status,
    provider: config?.einvoiceProvider ? String(config.einvoiceProvider) : EINVOICE_PROVIDERS.SANDBOX,
    environment: config?.einvoiceEnvironment ? String(config.einvoiceEnvironment) : EINVOICE_ENVIRONMENTS.SANDBOX,
    submissionIdempotencyKey: `einvoice:${note.organizationId}:CREDIT_NOTE:${note.id}:v${version}`,
    documentVersion: version,
    formatVersion: 'internal-v1',
    snapshot: { ...model, originalInvoiceId: note.invoiceId, reason: note.reason },
    payload: model,
    validationErrors: issues,
    createdBy: ctx.userId,
  })
  await recordTaxStatusEvent({
    entityType: 'einvoice',
    entityId: created.id,
    organizationId: note.organizationId,
    branchId: note.branchId,
    toStatus: status,
    reason: 'generated',
    actorUserId: ctx.userId,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.EINVOICE_GENERATE,
    entityType: AUDIT_ENTITY_TYPES.EINVOICE,
    entityId: created.id,
    actorUserId: ctx.userId,
    organizationId: note.organizationId,
    branchId: note.branchId,
    meta,
    metadata: { creditNoteId: note.id, originalInvoiceId: note.invoiceId },
  })
  return toEInvoiceResource(created)
}
