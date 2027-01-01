import {
  DEFAULT_CURRENCY,
  DOC_STATUSES,
  INVOICE_KINDS,
  INVOICE_LINE_SOURCES,
  type DocStatus,
} from '../../constants/finance.js'
import { CHARGE_KINDS } from '../../constants/contracts.js'
import { PERMISSIONS } from '../../constants/permissions.js'
import { toPublicEnum } from '../../constants/vehicles.js'
import { findCustomerById } from '../../repositories/customers/customer.repository.js'
import { findContractById, listCharges, markChargesBillingStatus } from '../../repositories/contracts/contract.repository.js'
import { findVehicleById } from '../../repositories/vehicles/vehicle.repository.js'
import {
  allocateDocumentNumber,
  applyInvoiceCredit,
  countInvoiceStats,
  findInvoiceLineBySource,
  insertInvoice,
  listAllocationsByInvoice,
  listFinanceStatusEvents,
  listInvoiceLines,
  listInvoices,
  patchInvoiceContractSnapshot,
  recordFinanceStatusEvent,
  replaceInvoiceLines,
  transitionInvoice,
  updateInvoiceDraft as persistInvoiceDraft,
  type InvoiceRecord,
} from '../../repositories/finance/finance.repository.js'
import type { AccessContext, RequestMeta } from '../../types/access.js'
import { conflict, invalidField, notFound } from '../../utils/httpErrors.js'
import { compareMoney, normalizeMoney } from '../../utils/money.js'
import { resolvePagination, toPaginated } from '../../utils/pagination.js'
import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES, recordAuditEvent } from '../audit/audit.service.js'
import { assertAnyPermission, assertPermission, hasBranchAccess } from '../authorization/authorization.service.js'
import { canAccessContract } from '../contracts/contract-access.js'
import { canAccessCustomer } from '../customers/customer-access.js'
import {
  canAccessFinanceRecord,
  isOrganizationWide,
  loadAccessibleInvoice,
  resolveFinanceOrganization,
} from './finance-access.js'
import { JOURNAL_STATUSES } from '../../constants/accounting.js'
import { linkOperationalDocumentToAccounting } from '../accounting/operational-accounting.service.js'
import { findJournalById, findJournalBySourceKey } from '../../repositories/accounting/accounting.repository.js'
import { reverseJournal } from '../accounting/posting.service.js'
import { assertDraftMutable, canTransitionDoc } from './finance-rules.js'
import { calculateInvoice, type InvoiceLineInput } from './invoice-calc.js'
import { toInvoiceDetail, toInvoiceResource } from './finance.mapper.js'
import {
  assertIssuedTaxDocument,
  loadProjectedInvoiceLines,
  stampDocumentTaxLines,
} from '../tax/tax-engine.service.js'
import { runFinancialOperation } from './financial-operation.service.js'
import { FINANCIAL_OPERATION_TYPES } from './financial-operation-rules.js'
import {
  calculateContractRental,
  invoiceLineAmountsFromCharge,
  invoiceTaxFromDetails,
  vatFlagsFromDetails,
} from '../pricing/rental-pricing.service.js'

type LineBody = {
  description: string
  quantity: number
  unitPrice: string
  discountAmount?: string
  taxRatePercent?: string
  taxCode?: string
  taxCodeId?: string
  taxTreatment?: string
  pricingMode?: string
  sourceType?: string
  sourceId?: string
  chargeId?: string
}

type CreateInvoiceBody = {
  organizationId?: string
  customerId: string
  contractId?: string
  currency?: string
  documentDate: Date
  dueDate: Date
  notes?: string
  lines?: LineBody[]
  chargeIds?: string[]
  contractNumber?: string
  vehiclePlate?: string
  vehicleName?: string
  rentalStartsAt?: Date
  rentalEndsAt?: Date
  rentalDays?: number
  finesTotal?: string
  source?: string
  kind?: string
}

type UpdateInvoiceBody = {
  customerId?: string
  contractId?: string | null
  currency?: string
  documentDate?: Date
  dueDate?: Date
  notes?: string | null
  lines?: LineBody[]
  chargeIds?: string[]
}

type ListQuery = {
  organizationId?: string
  search?: string
  status?: string
  paymentStatus?: string
  branchId?: string
  customerId?: string
  contractId?: string
  legalEntityId?: string
  currency?: string
  documentFrom?: Date
  documentTo?: Date
  dueFrom?: Date
  dueTo?: Date
  sort?: string
  order?: 'asc' | 'desc'
  page?: number
  pageSize?: number
  limit?: number
}

function upperStatus(value?: string): DocStatus | undefined {
  if (!value) return undefined
  return value.toUpperCase() as DocStatus
}

async function audit(
  action: (typeof AUDIT_ACTIONS)[keyof typeof AUDIT_ACTIONS],
  invoice: InvoiceRecord,
  actorUserId: string | undefined,
  meta: RequestMeta | undefined,
  metadata: Record<string, unknown>,
) {
  await recordAuditEvent({
    action,
    entityType: AUDIT_ENTITY_TYPES.INVOICE,
    entityId: invoice.id,
    actorUserId,
    organizationId: invoice.organizationId,
    branchId: invoice.branchId,
    metadata,
    meta,
  })
}

async function requireCustomer(ctx: AccessContext, customerId: string, organizationId: string) {
  const customer = await findCustomerById(customerId)
  if (!customer || customer.organizationId !== organizationId || !canAccessCustomer(ctx, customer)) {
    throw notFound('Customer was not found.')
  }
  return customer
}

async function requireContract(ctx: AccessContext, contractId: string, organizationId: string, customerId: string) {
  const contract = await findContractById(contractId)
  if (!contract || contract.organizationId !== organizationId || !canAccessContract(ctx, contract)) {
    throw notFound('Contract was not found.')
  }
  if (contract.customerId !== customerId) {
    throw invalidField('contractId', 'Contract does not belong to the selected customer.')
  }
  return contract
}

function persistedInvoiceLines(totals: ReturnType<typeof calculateInvoice>, snapshotAt?: Date) {
  return totals.lines.map((line, index) => ({
    description: line.description,
    quantity: line.quantity,
    unitPrice: line.unitPrice,
    discountAmount: line.discountAmount,
    taxRatePercent: line.taxRatePercent,
    taxCode: line.taxCode,
    taxCodeId: line.taxCodeId,
    taxCodeName: line.taxCodeName,
    taxDescription: line.taxDescription,
    taxTreatment: line.taxTreatment,
    taxCategory: line.taxCategory,
    taxRuleVersion: line.taxRuleVersion,
    taxSnapshotAt: snapshotAt,
    pricingMode: line.pricingMode,
    lineSubtotal: line.lineSubtotal,
    taxableAmount: line.taxableAmount,
    taxAmount: line.taxAmount,
    lineTotal: line.lineTotal,
    sourceType: line.sourceType ?? INVOICE_LINE_SOURCES.MANUAL,
    sourceId: line.sourceId,
    sortOrder: index,
  }))
}

async function resolveLines(
  organizationId: string,
  legalEntityId: string,
  documentDate: Date,
  contractId: string | undefined,
  lines: LineBody[] | undefined,
  chargeIds: string[] | undefined,
): Promise<InvoiceLineInput[]> {
  const resolved: InvoiceLineInput[] = []
  let vatApplicable: boolean | undefined
  let contractPricingMode: string | undefined
  for (const line of lines ?? []) {
    const sourceType = (line.sourceType ?? INVOICE_LINE_SOURCES.MANUAL).toUpperCase()
    const sourceId = line.sourceId ?? line.chargeId
    if (sourceType === INVOICE_LINE_SOURCES.CONTRACT_CHARGE && sourceId) {
      const existing = await findInvoiceLineBySource(organizationId, sourceType, sourceId)
      if (existing) throw conflict('This contract charge is already on an invoice.')
    }
    resolved.push({
      description: line.description,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      discountAmount: line.discountAmount,
      taxRatePercent: line.taxRatePercent,
      taxCode: line.taxCode,
      taxCodeId: line.taxCodeId,
      taxTreatment: line.taxTreatment,
      pricingMode: line.pricingMode,
      sourceType,
      sourceId,
    })
  }
  if (chargeIds?.length) {
    if (!contractId) throw invalidField('contractId', 'Contract is required when selecting charges.')
    const contract = await findContractById(contractId)
    const details = ((contract?.details ?? {}) as Record<string, unknown>)
    const contractTax = invoiceTaxFromDetails(details)
    const flags = vatFlagsFromDetails(details)
    vatApplicable = flags.addVat || flags.amountContainsVat
    contractPricingMode = contractTax.pricingMode
    const charges = await listCharges(contractId)
    for (const chargeId of chargeIds) {
      const charge = charges.find((row) => String(row._id) === chargeId)
      if (!charge) throw notFound('Contract charge was not found.')
      if (charge.supersededBy) throw invalidField('chargeIds', 'Superseded charges cannot be invoiced.')
      const sourceId = String(charge._id)
      const existing = await findInvoiceLineBySource(organizationId, INVOICE_LINE_SOURCES.CONTRACT_CHARGE, sourceId)
      if (existing) throw conflict('This contract charge is already on an invoice.')
      const billed = invoiceLineAmountsFromCharge(charge)
      const discountRaw = String(details.discount ?? '')
        .replace(/,/g, '')
        .trim()
      const rentalDiscount =
        String(charge.kind) === 'RENTAL' && /^-?\d+(\.\d+)?$/.test(discountRaw)
          ? normalizeMoney(discountRaw)
          : '0.00'
      resolved.push({
        description: `${toPublicEnum(String(charge.kind))} charge`,
        quantity: billed.quantity,
        unitPrice: billed.unitPrice,
        discountAmount: rentalDiscount,
        pricingMode: contractTax.pricingMode,
        sourceType: INVOICE_LINE_SOURCES.CONTRACT_CHARGE,
        sourceId,
      })
    }
  }
  if (resolved.length === 0) throw invalidField('lines', 'At least one invoice line is required.')
  return stampDocumentTaxLines(
    {
      organizationId,
      legalEntityId,
      at: documentDate,
      vatApplicable,
      pricingMode: contractPricingMode,
      transactionType: 'INVOICE',
    },
    resolved,
  )
}

async function withContractSnapshot(invoice: InvoiceRecord): Promise<InvoiceRecord> {
  if (!invoice.contractId) return invoice
  if (invoice.contractNumber && invoice.vehicleName && invoice.vehiclePlate && invoice.rentalStartsAt) return invoice
  const contract = await findContractById(invoice.contractId)
  if (!contract || contract.organizationId !== invoice.organizationId) return invoice
  const vehicle = contract.currentVehicleId ? await findVehicleById(contract.currentVehicleId) : null
  const vehicleName =
    invoice.vehicleName ??
    ([vehicle?.make, vehicle?.model, vehicle?.year].filter(Boolean).join(' ').trim() ||
      contract.currentVehicleName?.trim() ||
      undefined)
  const rentalDays =
    invoice.rentalDays ??
    Math.max(1, Math.ceil((contract.endsAt.getTime() - contract.startsAt.getTime()) / (24 * 60 * 60 * 1000)))
  const hydrated = {
    ...invoice,
    contractNumber: invoice.contractNumber ?? contract.contractNumber,
    vehiclePlate: invoice.vehiclePlate ?? contract.currentPlate ?? vehicle?.plateNumber,
    vehicleName,
    rentalStartsAt: invoice.rentalStartsAt ?? contract.startsAt,
    rentalEndsAt: invoice.rentalEndsAt ?? contract.endsAt,
    rentalDays,
  }
  if (!invoice.contractNumber && hydrated.contractNumber) {
    await patchInvoiceContractSnapshot(invoice.id, {
      contractNumber: hydrated.contractNumber,
      ...(hydrated.vehiclePlate ? { vehiclePlate: hydrated.vehiclePlate } : {}),
      ...(hydrated.vehicleName ? { vehicleName: hydrated.vehicleName } : {}),
      ...(hydrated.rentalStartsAt ? { rentalStartsAt: hydrated.rentalStartsAt } : {}),
      ...(hydrated.rentalEndsAt ? { rentalEndsAt: hydrated.rentalEndsAt } : {}),
      ...(hydrated.rentalDays != null ? { rentalDays: hydrated.rentalDays } : {}),
    }).catch(() => undefined)
  }
  return hydrated
}

async function detail(invoice: InvoiceRecord) {
  const { listInvoicePdfHistory } = await import('../../repositories/finance/invoice-pdf-history.repository.js')
  let lines = await listInvoiceLines(invoice.id)
  try {
    lines = await loadProjectedInvoiceLines(invoice)
  } catch {
    // Detail must load even if issued tax projection fails.
  }
  const [hydrated, history, allocations, pdfHistory] = await Promise.all([
    withContractSnapshot(invoice),
    listFinanceStatusEvents('invoice', invoice.id),
    listAllocationsByInvoice(invoice.id),
    listInvoicePdfHistory(invoice.id, invoice.organizationId),
  ])
  return toInvoiceDetail(
    hydrated,
    lines,
    history as Array<Record<string, unknown>>,
    allocations as Array<Record<string, unknown>>,
    pdfHistory.map((row) => ({
      id: row.id,
      reason: row.reason,
      originalFilename: row.originalFilename,
      byteSize: row.byteSize,
      mimeType: row.mimeType,
      createdAt:
        row.createdAt instanceof Date && !Number.isNaN(row.createdAt.getTime())
          ? row.createdAt.toISOString()
          : new Date(0).toISOString(),
    })),
  )
}

export async function listInvoiceDirectory(ctx: AccessContext, query: ListQuery) {
  assertPermission(ctx, PERMISSIONS.INVOICE_VIEW)
  const organizationId = resolveFinanceOrganization(ctx, query.organizationId)
  if (query.branchId && !hasBranchAccess(ctx, query.branchId, organizationId)) {
    throw notFound('Branch was not found.')
  }
  const orgWide = isOrganizationWide(ctx)
  const pagination = resolvePagination(query)
  if (query.contractId) {
    try {
      const contract = await findContractById(query.contractId)
      if (contract) {
        const { repairMissingContractAddonInvoice } = await import('./contract-invoice.service.js')
        await repairMissingContractAddonInvoice(ctx, contract, {})
      }
    } catch {
      // Listing invoices must succeed even if add-on charge repair fails.
    }
  }
  const page = await listInvoices({
    organizationId,
    branchIds: orgWide ? undefined : [...ctx.branchIds],
    legalEntityIds: !orgWide && ctx.legalEntityIds.length > 0 ? [...ctx.legalEntityIds] : undefined,
    skip: pagination.skip,
    take: pagination.take,
    search: query.search,
    status: upperStatus(query.status),
    paymentStatus: query.paymentStatus?.toUpperCase() as 'UNPAID' | 'PARTIAL' | 'PAID' | undefined,
    branchId: query.branchId,
    customerId: query.customerId,
    contractId: query.contractId,
    legalEntityId: query.legalEntityId,
    currency: query.currency,
    documentFrom: query.documentFrom,
    documentTo: query.documentTo,
    dueFrom: query.dueFrom,
    dueTo: query.dueTo,
    sort: (query.sort as 'createdAt') ?? 'createdAt',
    order: query.order ?? 'desc',
  })
  const items = await Promise.all(page.items.map((row) => withContractSnapshot(row)))
  return toPaginated(items.map(toInvoiceResource), pagination.page, pagination.limit, page.total)
}

export async function getInvoiceStats(
  ctx: AccessContext,
  query: Pick<ListQuery, 'organizationId' | 'search' | 'branchId' | 'customerId'>,
) {
  assertPermission(ctx, PERMISSIONS.INVOICE_VIEW)
  const organizationId = resolveFinanceOrganization(ctx, query.organizationId)
  if (query.branchId && !hasBranchAccess(ctx, query.branchId, organizationId)) {
    throw notFound('Branch was not found.')
  }
  const orgWide = isOrganizationWide(ctx)
  return countInvoiceStats({
    organizationId,
    branchIds: orgWide ? undefined : [...ctx.branchIds],
    legalEntityIds: !orgWide && ctx.legalEntityIds.length > 0 ? [...ctx.legalEntityIds] : undefined,
    search: query.search,
    branchId: query.branchId,
    customerId: query.customerId,
  })
}

export async function getInvoice(ctx: AccessContext, id: string) {
  assertPermission(ctx, PERMISSIONS.INVOICE_VIEW)
  const invoice = await loadAccessibleInvoice(ctx, id)
  if (invoice.contractId) {
    try {
      const contract = await findContractById(invoice.contractId)
      if (contract) {
        const { repairMissingContractAddonInvoice } = await import('./contract-invoice.service.js')
        await repairMissingContractAddonInvoice(ctx, contract, {})
        return detail(await loadAccessibleInvoice(ctx, id))
      }
    } catch {
      // Viewing the invoice must succeed even if add-on charge repair fails.
    }
  }
  return detail(invoice)
}

/**
 * D037 / D008 — invoices bill charges only. Creating or posting an invoice must never
 * call contract extend / mutate contract.endsAt or assignment windows.
 */
export async function createInvoiceDraft(
  ctx: AccessContext,
  body: CreateInvoiceBody,
  meta: RequestMeta,
  options?: { trustOperationalCaller?: boolean },
) {
  if (!options?.trustOperationalCaller) {
    assertAnyPermission(ctx, [PERMISSIONS.INVOICE_CREATE, PERMISSIONS.FINANCIAL_ADJUSTMENT_ISSUE])
  }
  const organizationId = resolveFinanceOrganization(ctx, body.organizationId)
  const customer = await requireCustomer(ctx, body.customerId, organizationId)
  if (!canAccessFinanceRecord(ctx, {
    organizationId: customer.organizationId,
    branchId: customer.branchId,
    legalEntityId: customer.legalEntityId,
  })) {
    throw notFound('Customer was not found.')
  }
  let contractId = body.contractId
  let legalEntityId = customer.legalEntityId
  let branchId = customer.branchId
  let contractNumber = body.contractNumber
  let vehiclePlate = body.vehiclePlate
  let vehicleName = body.vehicleName
  let rentalStartsAt = body.rentalStartsAt
  let rentalEndsAt = body.rentalEndsAt
  let rentalDays = body.rentalDays
  if (contractId) {
    const contract = await requireContract(ctx, contractId, organizationId, customer.id)
    if (contract.branchId !== customer.branchId && !hasBranchAccess(ctx, contract.branchId, organizationId)) {
      throw notFound('Contract was not found.')
    }
    if (
      contract.status !== 'ACTIVE' &&
      contract.status !== 'SUSPENDED' &&
      contract.status !== 'COMPLETED' &&
      contract.status !== 'TERMINATED'
    ) {
      throw invalidField('contractId', 'A draft or unactivated contract cannot be invoiced.')
    }
    legalEntityId = contract.legalEntityId
    branchId = contract.branchId
    contractNumber = contractNumber ?? contract.contractNumber
    vehiclePlate = vehiclePlate ?? contract.currentPlate
    rentalStartsAt = rentalStartsAt ?? contract.startsAt
    rentalEndsAt = rentalEndsAt ?? contract.endsAt
  } else if (!options?.trustOperationalCaller && !body.source) {
    throw invalidField('contractId', 'A contract is required on a customer invoice.')
  }
  if (body.dueDate.getTime() < body.documentDate.getTime()) {
    throw invalidField('dueDate', 'Due date must be on or after the invoice date.')
  }
  const lineInputs = await resolveLines(
    organizationId,
    legalEntityId,
    body.documentDate,
    contractId,
    body.lines,
    body.chargeIds,
  )
  const totals = calculateInvoice(lineInputs)
  if (contractId && body.source === 'CONTRACT_HANDOVER') {
    const contract = await findContractById(contractId)
    if (contract) {
      const expected = calculateContractRental(
        (contract.details ?? {}) as Record<string, unknown>,
        contract.startsAt,
        contract.endsAt,
      )
      const rentalLine = totals.lines.find((line) => /rental/i.test(line.description))
      if (rentalLine && compareMoney(normalizeMoney(rentalLine.unitPrice), expected.rentalAmount) !== 0) {
        throw invalidField(
          'chargeIds',
          'Invoice rental amount does not match the approved contract calculation.',
        )
      }
    }
  }
  const invoice = await insertInvoice({
    organizationId,
    legalEntityId,
    branchId,
    customerId: customer.id,
    customerDisplayName: customer.displayName,
    customerPhone: customer.phone || customer.alternatePhone,
    customerTrn: customer.vatNumber,
    contractId,
    currency: (body.currency ?? DEFAULT_CURRENCY).toUpperCase(),
    documentDate: body.documentDate,
    dueDate: body.dueDate,
    status: DOC_STATUSES.DRAFT,
    subtotal: totals.subtotal,
    discountTotal: totals.discountTotal,
    taxableAmount: totals.taxableAmount,
    taxAmount: totals.taxAmount,
    totalAmount: totals.totalAmount,
    paidAmount: '0.00',
    creditedAmount: '0.00',
    outstandingAmount: totals.totalAmount,
    notes: body.notes,
    contractNumber,
    vehiclePlate,
    vehicleName,
    rentalStartsAt,
    rentalEndsAt,
    rentalDays,
    finesTotal: body.finesTotal,
    source: body.source?.toUpperCase(),
    kind: (body.kind ?? INVOICE_KINDS.OTHER).toUpperCase(),
    createdBy: ctx.userId,
    documentNumber: await allocateDocumentNumber(organizationId, 'invoice'),
  })
  await replaceInvoiceLines(invoice.id, organizationId, persistedInvoiceLines(totals))
  if (body.chargeIds?.length) {
    await markChargesBillingStatus(body.chargeIds, 'INVOICED')
  }
  await recordFinanceStatusEvent({
    entityType: 'invoice',
    entityId: invoice.id,
    organizationId,
    branchId: invoice.branchId,
    toStatus: DOC_STATUSES.DRAFT,
    reason: 'created',
    actorUserId: ctx.userId,
  })
  await audit(AUDIT_ACTIONS.INVOICE_CREATE, invoice, ctx.userId, meta, { status: DOC_STATUSES.DRAFT })
  return detail(invoice)
}

export async function updateInvoiceDraft(ctx: AccessContext, id: string, body: UpdateInvoiceBody, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.INVOICE_EDIT)
  const existing = await loadAccessibleInvoice(ctx, id)
  try {
    assertDraftMutable(existing.status)
  } catch {
    throw conflict('Posted financial documents cannot be edited.')
  }
  let customerId = body.customerId ?? existing.customerId
  let customerDisplayName = existing.customerDisplayName
  let customerPhone = existing.customerPhone
  let customerTrn = existing.customerTrn
  let legalEntityId = existing.legalEntityId
  let branchId = existing.branchId
  if (body.customerId) {
    const customer = await requireCustomer(ctx, body.customerId, existing.organizationId)
    customerId = customer.id
    customerDisplayName = customer.displayName
    customerPhone = customer.phone || customer.alternatePhone
    customerTrn = customer.vatNumber
    legalEntityId = customer.legalEntityId
    branchId = customer.branchId
  }
  let contractId: string | null | undefined = body.contractId
  if (body.contractId) {
    await requireContract(ctx, body.contractId, existing.organizationId, customerId)
  }
  const documentDate = body.documentDate ?? existing.documentDate
  const dueDate = body.dueDate ?? existing.dueDate
  if (dueDate.getTime() < documentDate.getTime()) {
    throw invalidField('dueDate', 'Due date must be on or after the invoice date.')
  }
  const shouldRecalc = Boolean(body.lines || body.chargeIds)
  let totals = {
    subtotal: existing.subtotal,
    discountTotal: existing.discountTotal,
    taxableAmount: existing.taxableAmount,
    taxAmount: existing.taxAmount,
    totalAmount: existing.totalAmount,
    lines: [] as ReturnType<typeof calculateInvoice>['lines'],
  }
  if (shouldRecalc) {
    const lineInputs = await resolveLines(
      existing.organizationId,
      legalEntityId,
      documentDate,
      contractId === null ? undefined : (contractId ?? existing.contractId),
      body.lines,
      body.chargeIds,
    )
    totals = calculateInvoice(lineInputs)
    await replaceInvoiceLines(existing.id, existing.organizationId, persistedInvoiceLines(totals))
  }
  const updated = await persistInvoiceDraft(existing.id, DOC_STATUSES.DRAFT, {
    customerId,
    customerDisplayName,
    customerPhone,
    customerTrn,
    contractId: contractId === undefined ? existing.contractId : contractId,
    currency: body.currency?.toUpperCase(),
    documentDate,
    dueDate,
    subtotal: totals.subtotal,
    discountTotal: totals.discountTotal,
    taxableAmount: totals.taxableAmount,
    taxAmount: totals.taxAmount,
    totalAmount: totals.totalAmount,
    outstandingAmount: totals.totalAmount,
    notes: body.notes === undefined ? existing.notes : body.notes,
  })
  if (!updated) throw conflict('Invoice could not be updated.')
  void legalEntityId
  void branchId
  await audit(AUDIT_ACTIONS.INVOICE_UPDATE, updated, ctx.userId, meta, { status: DOC_STATUSES.DRAFT })
  return detail(updated)
}

export async function approveInvoice(ctx: AccessContext, id: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.INVOICE_EDIT)
  const existing = await loadAccessibleInvoice(ctx, id)
  if (!canTransitionDoc(existing.status, DOC_STATUSES.APPROVED)) {
    throw invalidField('status', `An invoice cannot move from ${toPublicEnum(existing.status)} to approved`)
  }
  const lines = await listInvoiceLines(existing.id)
  if (lines.length === 0) throw invalidField('lines', 'At least one invoice line is required before approval.')
  const approved = await transitionInvoice(existing.id, existing.status, DOC_STATUSES.APPROVED, {
    actorUserId: ctx.userId,
  })
  if (!approved) throw conflict('Invoice could not be approved.')
  await recordFinanceStatusEvent({
    entityType: 'invoice',
    entityId: approved.id,
    organizationId: approved.organizationId,
    branchId: approved.branchId,
    fromStatus: existing.status,
    toStatus: DOC_STATUSES.APPROVED,
    reason: 'approved',
    actorUserId: ctx.userId,
  })
  await audit(AUDIT_ACTIONS.INVOICE_UPDATE, approved, ctx.userId, meta, { status: DOC_STATUSES.APPROVED })
  return detail(approved)
}

/** Rebuild a draft contract invoice from the current unsuperseded charges. */
export async function rebuildDraftInvoiceFromCharges(
  ctx: AccessContext,
  invoiceId: string,
  chargeIds: string[],
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.INVOICE_EDIT)
  const existing = await loadAccessibleInvoice(ctx, invoiceId)
  try {
    assertDraftMutable(existing.status)
  } catch {
    throw conflict('Posted financial documents cannot be edited.')
  }
  if (!existing.contractId) throw invalidField('contractId', 'Contract is required to rebuild invoice charges.')
  await replaceInvoiceLines(existing.id, existing.organizationId, [])
  const lineInputs = await resolveLines(
    existing.organizationId,
    existing.legalEntityId,
    existing.documentDate,
    existing.contractId,
    undefined,
    chargeIds,
  )
  const totals = calculateInvoice(lineInputs)
  await replaceInvoiceLines(existing.id, existing.organizationId, persistedInvoiceLines(totals))
  if (chargeIds.length) await markChargesBillingStatus(chargeIds, 'INVOICED')
  const updated = await persistInvoiceDraft(existing.id, DOC_STATUSES.DRAFT, {
    subtotal: totals.subtotal,
    discountTotal: totals.discountTotal,
    taxableAmount: totals.taxableAmount,
    taxAmount: totals.taxAmount,
    totalAmount: totals.totalAmount,
    outstandingAmount: totals.totalAmount,
  })
  if (!updated) throw conflict('Invoice could not be updated.')
  await audit(AUDIT_ACTIONS.INVOICE_UPDATE, updated, ctx.userId, meta, {
    status: DOC_STATUSES.DRAFT,
    rebuiltCharges: true,
  })
  return updated
}

export async function postInvoice(
  ctx: AccessContext,
  id: string,
  meta: RequestMeta,
  options?: { trustOperationalCaller?: boolean },
) {
  if (!options?.trustOperationalCaller) {
    assertAnyPermission(ctx, [PERMISSIONS.INVOICE_POST, PERMISSIONS.FINANCIAL_ADJUSTMENT_POST])
  }
  const existing = await loadAccessibleInvoice(ctx, id)
  return runFinancialOperation({
    ctx,
    meta,
    organizationId: existing.organizationId,
    legalEntityId: existing.legalEntityId,
    branchId: existing.branchId,
    operationType: FINANCIAL_OPERATION_TYPES.INVOICE_POST,
    sourceId: existing.id,
    payload: { id: existing.id, totalAmount: existing.totalAmount },
    recover: async () => {
      const current = await loadAccessibleInvoice(ctx, id)
      if (current.status === DOC_STATUSES.POSTED && current.accountingJournalId) return detail(current)
      return null
    },
    execute: () => executePostInvoice(ctx, id, meta, options),
    resultOf: (value) => ({
      documentId: value.id,
      documentNumber: value.documentNumber,
      documentStatus: value.status,
      journalId: value.accountingJournalId,
    }),
  })
}

async function executePostInvoice(
  ctx: AccessContext,
  id: string,
  meta: RequestMeta,
  options?: { trustOperationalCaller?: boolean },
) {
  let existing = await loadAccessibleInvoice(ctx, id)
  if (
    (existing.status === DOC_STATUSES.DRAFT || existing.status === DOC_STATUSES.APPROVED) &&
    existing.contractId
  ) {
    const contract = await findContractById(existing.contractId)
    if (
      contract &&
      (contract.legalEntityId !== existing.legalEntityId || contract.branchId !== existing.branchId)
    ) {
      const aligned = await patchInvoiceContractSnapshot(existing.id, {
        legalEntityId: contract.legalEntityId,
        branchId: contract.branchId,
      })
      if (aligned) existing = aligned
    }
  }
  if (existing.status === DOC_STATUSES.POSTED && existing.accountingJournalId) {
    return detail(existing)
  }
  if (existing.status === DOC_STATUSES.POSTED) {
    throw conflict(
      'This invoice is posted without a ledger journal. Use GET /invoices/ledger-reconciliation; historical journals are not created automatically.',
    )
  }
  if (existing.status === DOC_STATUSES.DRAFT && !options?.trustOperationalCaller) {
    throw invalidField('status', 'Approve the invoice before issuing it.')
  }
  if (!canTransitionDoc(existing.status, DOC_STATUSES.POSTED)) {
    throw invalidField('status', `An invoice cannot move from ${toPublicEnum(existing.status)} to posted`)
  }
  const customer = await findCustomerById(existing.customerId)
  if (!customer || customer.organizationId !== existing.organizationId) {
    throw invalidField('customerId', 'Invoice customer was not found.')
  }
  if (!existing.customerPhone || !existing.customerTrn || !existing.customerDisplayName) {
    await persistInvoiceDraft(existing.id, DOC_STATUSES.DRAFT, {
      customerDisplayName: existing.customerDisplayName || customer.displayName,
      customerPhone: existing.customerPhone || customer.phone || customer.alternatePhone,
      customerTrn: existing.customerTrn || customer.vatNumber,
    })
  }
  const storedLines = await listInvoiceLines(existing.id)
  if (storedLines.length === 0) throw invalidField('lines', 'At least one invoice line is required before posting.')
  for (const line of storedLines) {
    if (line.sourceType === INVOICE_LINE_SOURCES.CONTRACT_CHARGE && line.sourceId) {
      const other = await findInvoiceLineBySource(existing.organizationId, line.sourceType, line.sourceId)
      if (other && other.invoiceId !== existing.id) {
        throw conflict('This contract charge is already on another invoice.')
      }
    }
  }
  let vatApplicable: boolean | undefined
  if (existing.contractId) {
    const contract = await findContractById(existing.contractId)
    if (contract) {
      const flags = vatFlagsFromDetails((contract.details ?? {}) as Record<string, unknown>)
      vatApplicable = flags.addVat || flags.amountContainsVat
    }
  }
  const stamped = await stampDocumentTaxLines(
    {
      organizationId: existing.organizationId,
      legalEntityId: existing.legalEntityId,
      at: existing.documentDate,
      vatApplicable,
      transactionType: 'INVOICE',
    },
    storedLines.map((line) => ({
      description: line.description,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      discountAmount: line.discountAmount,
      taxRatePercent: line.taxRatePercent,
      taxCode: line.taxCode,
      taxCodeId: line.taxCodeId,
      taxTreatment: line.taxTreatment,
      pricingMode: line.pricingMode,
      sourceType: line.sourceType,
      sourceId: line.sourceId,
    })),
  )
  const totals = calculateInvoice(stamped)
  assertIssuedTaxDocument(totals)
  const rentalKinds = new Set<string>([
    CHARGE_KINDS.RENTAL,
    CHARGE_KINDS.EXTENSION,
    CHARGE_KINDS.AMENDMENT,
    CHARGE_KINDS.VEHICLE_ADJUSTMENT,
  ])
  const charges = existing.contractId ? await listCharges(existing.contractId) : []
  const kindById = new Map(charges.map((row) => [String(row._id), String(row.kind)]))
  const hasNegativeRevenue = totals.lines.some(
    (line) => compareMoney(line.taxableAmount, '0.00') < 0 || compareMoney(line.taxAmount, '0.00') < 0,
  )
  const revenueLines = hasNegativeRevenue
    ? undefined
    : totals.lines.map((line) => {
        const kind = line.sourceId ? kindById.get(line.sourceId) : undefined
        const revenueRole =
          kind === CHARGE_KINDS.FINE_RECOVERY
            ? ('FINE_RECOVERY_REVENUE' as const)
            : kind === CHARGE_KINDS.TOLL_RECOVERY
              ? ('TOLL_RECOVERY_REVENUE' as const)
              : kind != null
                ? rentalKinds.has(kind)
                  ? ('RENTAL_REVENUE' as const)
                  : ('OTHER_REVENUE' as const)
                : existing.contractId
                  ? ('RENTAL_REVENUE' as const)
                  : ('OTHER_REVENUE' as const)
        return {
          taxableAmount: line.taxableAmount,
          taxAmount: line.taxAmount,
          revenueRole,
          description: line.description,
        }
      })
  const snapshotAt = new Date()
  await replaceInvoiceLines(existing.id, existing.organizationId, persistedInvoiceLines(totals, snapshotAt))
  await persistInvoiceDraft(existing.id, DOC_STATUSES.DRAFT, {
    subtotal: totals.subtotal,
    discountTotal: totals.discountTotal,
    taxableAmount: totals.taxableAmount,
    taxAmount: totals.taxAmount,
    totalAmount: totals.totalAmount,
    outstandingAmount: totals.totalAmount,
  })

  // Journal first. A failed ledger post must leave the invoice as a draft.
  const postedJournal = await linkOperationalDocumentToAccounting(
    ctx,
    {
      organizationId: existing.organizationId,
      legalEntityId: existing.legalEntityId,
      branchId: existing.branchId,
      sourceModule: 'finance',
      sourceType: 'INVOICE',
      sourceId: existing.id,
      eventType: 'invoice.posted',
      entityType: 'invoice',
      amount: totals.totalAmount,
      taxAmount: totals.taxAmount,
      taxableAmount: totals.taxableAmount,
      revenueLines,
      currency: existing.currency,
      description: `Invoice ${existing.documentNumber ?? existing.id}${
        [...new Set(totals.lines.map((line) => line.taxCode).filter(Boolean))].length
          ? ` · ${[...new Set(totals.lines.map((line) => line.taxCode).filter(Boolean))].join(', ')}`
          : ''
      }`,
      accountingDate: existing.documentDate,
      idempotencyKey: `invoice.posted:${existing.id}`,
      customerId: existing.customerId,
      invoiceId: existing.id,
      contractId: existing.contractId,
    },
    meta,
  )
  if (String(postedJournal.status).toUpperCase() !== JOURNAL_STATUSES.POSTED) {
    throw conflict('Accounting journal was not posted. Invoice remains a draft.')
  }

  const documentNumber = existing.documentNumber ?? (await allocateDocumentNumber(existing.organizationId, 'invoice'))
  const posted = await transitionInvoice(existing.id, existing.status, DOC_STATUSES.POSTED, {
    actorUserId: ctx.userId,
    documentNumber,
    accountingJournalId: postedJournal.journalId,
  })
  if (!posted) {
    const current = await loadAccessibleInvoice(ctx, id)
    if (current.status === DOC_STATUSES.POSTED && current.accountingJournalId) return detail(current)
    throw conflict('Invoice was already posted or is no longer approved.')
  }
  await recordFinanceStatusEvent({
    entityType: 'invoice',
    entityId: posted.id,
    organizationId: posted.organizationId,
    branchId: posted.branchId,
    fromStatus: existing.status,
    toStatus: DOC_STATUSES.POSTED,
    reason: 'posted',
    actorUserId: ctx.userId,
  })
  await audit(AUDIT_ACTIONS.INVOICE_POST, posted, ctx.userId, meta, {
    documentNumber,
    totalAmount: posted.totalAmount,
    accountingJournalId: posted.accountingJournalId,
  })
  const { recordInvoiceTaxSnapshots } = await import('../tax/tax-transaction.service.js')
  await recordInvoiceTaxSnapshots({
    id: posted.id,
    organizationId: posted.organizationId,
    legalEntityId: posted.legalEntityId,
    branchId: posted.branchId,
    documentNumber: posted.documentNumber,
    customerId: posted.customerId,
    customerDisplayName: posted.customerDisplayName,
    documentDate: posted.documentDate,
    currency: posted.currency,
    actorUserId: ctx.userId,
    lines: totals.lines.map((line) => ({
      taxCode: line.taxCode,
      taxCodeId: line.taxCodeId,
      taxRatePercent: line.taxRatePercent,
      taxTreatment: line.taxTreatment,
      taxableAmount: line.taxableAmount,
      taxAmount: line.taxAmount,
      lineTotal: line.lineTotal,
      pricingMode: line.pricingMode,
    })),
  })
  if (posted.contractId) {
    const { syncContractRevenueSchedule } = await import('../accounting/accrual.service.js')
    await syncContractRevenueSchedule(ctx, posted.contractId).catch(() => undefined)
  }
  const { syncChargeRecoveryFromInvoice } = await import('../charges/recovery-collection.service.js')
  await syncChargeRecoveryFromInvoice(posted.id)
  return detail(posted)
}

export async function voidInvoice(ctx: AccessContext, id: string, reason: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.INVOICE_VOID)
  const existing = await loadAccessibleInvoice(ctx, id)
  if (!canTransitionDoc(existing.status, DOC_STATUSES.VOIDED)) {
    throw invalidField('status', `An invoice cannot move from ${toPublicEnum(existing.status)} to voided`)
  }
  if (compareMoney(existing.paidAmount, '0.00') > 0) {
    throw conflict('An invoice with payments cannot be cancelled. Reverse the payments first.')
  }
  // Keep GL aligned: reverse the posting journal before voiding a posted invoice.
  if (existing.status === DOC_STATUSES.POSTED) {
    const linked = existing.accountingJournalId ? await findJournalById(existing.accountingJournalId) : null
    const sourceJournal = await findJournalBySourceKey(existing.organizationId, `invoice.posted:${existing.id}`)
    const journal = linked ?? sourceJournal
    if (journal && (journal.status === JOURNAL_STATUSES.POSTED || journal.status === JOURNAL_STATUSES.REVERSED)) {
      await reverseJournal(
        ctx,
        journal.id,
        reason.trim() || `Void invoice ${existing.documentNumber ?? existing.id}`,
        meta,
      )
    }
  }
  const voided = await transitionInvoice(existing.id, existing.status, DOC_STATUSES.VOIDED, {
    actorUserId: ctx.userId,
  })
  if (!voided) throw conflict('Invoice could not be voided.')
  if (voided.contractId) {
    const { syncContractRevenueSchedule } = await import('../accounting/accrual.service.js')
    await syncContractRevenueSchedule(ctx, voided.contractId).catch(() => undefined)
  }
  await recordFinanceStatusEvent({
    entityType: 'invoice',
    entityId: voided.id,
    organizationId: voided.organizationId,
    branchId: voided.branchId,
    fromStatus: existing.status,
    toStatus: DOC_STATUSES.VOIDED,
    reason,
    actorUserId: ctx.userId,
  })
  await audit(AUDIT_ACTIONS.INVOICE_VOID, voided, ctx.userId, meta, {
    reason,
    accountingJournalId: existing.accountingJournalId,
  })
  const { syncChargeRecoveryFromInvoice } = await import('../charges/recovery-collection.service.js')
  await syncChargeRecoveryFromInvoice(voided.id)
  return detail(voided)
}

/** Used by credit-note posting to reduce outstanding without mutating posted totals. */
export async function applyPostedCredit(invoiceId: string, creditedAmount: string, outstandingAmount: string) {
  return applyInvoiceCredit(invoiceId, creditedAmount, outstandingAmount)
}
