import {
  ADJUSTMENT_ALLOCATION_STATUSES,
  ADJUSTMENT_APPROVAL_STATUSES,
  ADJUSTMENT_ASP_STATUSES,
  ADJUSTMENT_DIRECTIONS,
  ADJUSTMENT_POSTING_STATUSES,
  ADJUSTMENT_SOURCE_MODULES,
  ADJUSTMENT_SOURCE_TYPES,
  ADJUSTMENT_STATUSES,
  ADJUSTMENT_TAX_STATUSES,
  ADJUSTMENT_TYPES,
  DEFAULT_ADJUSTMENT_REASONS,
  SUPPLIER_ACK_STATUSES,
  type AdjustmentType,
} from '../../constants/financial-adjustments.js'
import { DOC_STATUSES } from '../../constants/finance.js'
import { PERMISSIONS } from '../../constants/permissions.js'
import { ROLES } from '../../constants/roles.js'
import { TAX_SOURCE_TYPES } from '../../constants/tax.js'
import { toPublicEnum } from '../../constants/vehicles.js'
import {
  findCreditNoteById,
  findDebitNoteById,
  findInvoiceById,
  findInvoiceLineBySource,
  listInvoiceLines,
  listInvoices,
  sumPostedCreditsForInvoice,
} from '../../repositories/finance/finance.repository.js'
import { findJournalBySourceKey } from '../../repositories/accounting/accounting.repository.js'
import {
  applyCustomerCreditDelta,
  dashboardAdjustmentStats,
  findCustomerCreditMovementByRefund,
  findFinancialAdjustmentById,
  findFinancialAdjustmentByIdempotency,
  findOpenAdjustmentBySource,
  findSupplierAdjustmentByAdjustmentId,
  getCustomerCreditBalance,
  insertAdjustmentAllocation,
  insertAdjustmentApproval,
  insertFinancialAdjustment,
  insertSupplierAdjustment,
  listAdjustmentAllocations,
  listAdjustmentApprovals,
  listAdjustmentLines,
  listAdjustmentReasons,
  listFinancialAdjustments,
  replaceAdjustmentLines,
  reserveCustomerCredit,
  updateFinancialAdjustment,
  updateSupplierAdjustment,
  upsertAdjustmentReason,
  type FinancialAdjustmentRecord,
} from '../../repositories/finance/financial-adjustment.repository.js'
import { findVendorBillById, findVendorById } from '../../repositories/procurement/procurement.repository.js'
import { findUserById } from '../../repositories/users/user.repository.js'
import { enqueueOutboxEvent } from '../../repositories/platform/platform.repository.js'
import type { AccessContext, RequestMeta } from '../../types/access.js'
import { addMoney, compareMoney, isZeroMoney, normalizeMoney, subtractMoney } from '../../utils/money.js'
import { conflict, forbiddenError, invalidField, notFound } from '../../utils/httpErrors.js'
import { resolvePagination, toPaginated } from '../../utils/pagination.js'
import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES, recordAuditEvent } from '../audit/audit.service.js'
import { assertPermission, hasBranchAccess, hasPermission } from '../authorization/authorization.service.js'
import { canAccessFinanceRecord, isOrganizationWide, loadAccessibleInvoice, resolveFinanceOrganization } from './finance-access.js'
import { creditCapacity } from './finance-rules.js'
import { calculateInvoice } from './invoice-calc.js'
import { createCreditNoteDraft, postCreditNote } from './note.service.js'
import { createInvoiceDraft, postInvoice } from './invoice.service.js'
import { createRefund } from '../charges/refund.service.js'
import { REFUND_SOURCES } from '../../constants/charges.js'
import {
  allocationStatus,
  approvalLevelsForAmount,
  canTransitionAdjustment,
  creatorSkipsAdjustmentApproval,
  documentTypeForAdjustment,
  isIssuedImmutable,
  nextAllocation,
  outstandingAfterCredit,
  remainingCreditable,
  requiresAdditionalTaxInvoice,
  splitInclusiveCredit,
} from './financial-adjustment-rules.js'
import { reservedCreditsForInvoice, reservedCreditsForInvoiceLine } from './credit-capacity.service.js'
import { toAdjustmentDetail, toAdjustmentResource } from './financial-adjustment.mapper.js'
import { allocateDocumentNumber } from '../../repositories/finance/finance.repository.js'
import { runFinancialOperation } from './financial-operation.service.js'
import { FINANCIAL_OPERATION_TYPES } from './financial-operation-rules.js'

type LineInput = {
  description: string
  quantity: number
  unitPrice: string
  discountAmount?: string
  taxRatePercent?: string
  taxCode?: string
  taxTreatment?: string
  taxCategory?: string
  pricingMode?: string
  originalInvoiceLineId?: string
  currentCreditAmount?: string
}

export type CreateAdjustmentBody = {
  organizationId?: string
  adjustmentType: string
  sourceModule?: string
  sourceType?: string
  sourceId?: string
  invoiceId?: string
  supplierId?: string
  vendorBillId?: string
  customerId?: string
  contractId?: string
  vehicleId?: string
  reasonCode?: string
  description: string
  notes?: string
  issueDate?: Date
  idempotencyKey?: string
  additionalTaxableConsideration?: boolean
  lines: LineInput[]
}

type ListQuery = {
  organizationId?: string
  search?: string
  status?: string
  adjustmentType?: string
  branchId?: string
  legalEntityId?: string
  customerId?: string
  supplierId?: string
  contractId?: string
  vehicleId?: string
  reasonCode?: string
  currency?: string
  documentFrom?: Date
  documentTo?: Date
  order?: 'asc' | 'desc'
  page?: number
  pageSize?: number
  limit?: number
}

function upper(value?: string) {
  return value ? value.toUpperCase() : undefined
}

async function loadAccessibleAdjustment(ctx: AccessContext, id: string) {
  const row = await findFinancialAdjustmentById(id)
  if (!row || !canAccessFinanceRecord(ctx, row)) throw notFound('Financial adjustment was not found.')
  return row
}

async function ensureDefaultReasons(organizationId: string, userId: string) {
  const existing = await listAdjustmentReasons(organizationId)
  if (existing.length) return existing
  for (const reason of DEFAULT_ADJUSTMENT_REASONS) {
    await upsertAdjustmentReason({
      organizationId,
      code: reason.code,
      name: reason.name,
      requiresApproval: reason.requiresApproval,
      createdBy: userId,
    })
  }
  return listAdjustmentReasons(organizationId)
}

async function creditedTowardInvoice(
  invoice: { id: string; creditedAmount?: string },
  excludeAdjustmentId?: string,
  excludeCreditNoteId?: string,
) {
  const posted = await sumPostedCreditsForInvoice(invoice.id)
  const recorded = invoice.creditedAmount || '0.00'
  const used = compareMoney(recorded, posted) > 0 ? recorded : posted
  const reserved = await reservedCreditsForInvoice(invoice.id, { excludeAdjustmentId, excludeCreditNoteId })
  return compareMoney(reserved, used) > 0 ? reserved : used
}

async function leftoverAllocatedToInvoice(invoice: { id: string; creditedAmount?: string }) {
  const posted = await sumPostedCreditsForInvoice(invoice.id)
  const recorded = invoice.creditedAmount || '0.00'
  return compareMoney(recorded, posted) > 0 ? subtractMoney(recorded, posted) : '0.00'
}

async function previouslyCreditedForLine(
  invoiceId: string,
  lineId: string,
  lineTotal: string,
  excludeAdjustmentId?: string,
  excludeCreditNoteId?: string,
) {
  const reserved = await reservedCreditsForInvoiceLine(invoiceId, lineId, {
    excludeAdjustmentId,
    excludeCreditNoteId,
  })
  let previously = reserved
  const invoice = await findInvoiceById(invoiceId)
  if (invoice) {
    let leftover = await leftoverAllocatedToInvoice(invoice)
    const invoiceLines = await listInvoiceLines(invoiceId)
    for (const invoiceLine of invoiceLines) {
      if (compareMoney(leftover, '0.00') <= 0) break
      const lineReserved = await reservedCreditsForInvoiceLine(invoiceId, invoiceLine.id, {
        excludeAdjustmentId,
        excludeCreditNoteId,
      })
      const available = remainingCreditable(invoiceLine.lineTotal, lineReserved)
      const take = compareMoney(leftover, available) <= 0 ? leftover : available
      if (invoiceLine.id === lineId) previously = addMoney(previously, take)
      leftover = subtractMoney(leftover, take)
    }
  }
  void lineTotal
  return previously
}

async function resolveIssuedDocumentMeta(row: FinancialAdjustmentRecord) {
  let issuedDocumentNumber = row.issuedDocumentNumber
  let accountingJournalId = row.accountingJournalId
  if (row.issuedDocumentId && row.issuedDocumentType === 'credit_note') {
    const note = await findCreditNoteById(row.issuedDocumentId)
    issuedDocumentNumber = issuedDocumentNumber ?? note?.documentNumber
    if (!accountingJournalId && note) {
      accountingJournalId = (await findJournalBySourceKey(row.organizationId, `credit_note.posted:${note.id}`))?.id
    }
  } else if (row.issuedDocumentId && row.issuedDocumentType === 'debit_note') {
    const note = await findDebitNoteById(row.issuedDocumentId)
    issuedDocumentNumber = issuedDocumentNumber ?? note?.documentNumber
    if (!accountingJournalId && note) {
      accountingJournalId = (await findJournalBySourceKey(row.organizationId, `debit_note.posted:${note.id}`))?.id
    }
  } else if (row.issuedDocumentId && row.issuedDocumentType === 'invoice') {
    const invoice = await findInvoiceById(row.issuedDocumentId)
    issuedDocumentNumber = issuedDocumentNumber ?? invoice?.documentNumber
    accountingJournalId = accountingJournalId ?? invoice?.accountingJournalId
    if (!accountingJournalId && invoice) {
      accountingJournalId = (await findJournalBySourceKey(row.organizationId, `invoice.posted:${invoice.id}`))?.id
    }
  } else if (row.issuedDocumentType === 'supplier_adjustment' && !accountingJournalId) {
    accountingJournalId = (await findJournalBySourceKey(row.organizationId, `supplier_credit_note.posted:${row.id}`))?.id
  }
  return { issuedDocumentNumber, accountingJournalId }
}

async function detailOf(row: FinancialAdjustmentRecord) {
  const issuedMeta = await resolveIssuedDocumentMeta(row)
  const resolved = {
    ...row,
    issuedDocumentNumber: issuedMeta.issuedDocumentNumber,
    accountingJournalId: issuedMeta.accountingJournalId,
  }
  const [lines, approvals, allocations, customerCredit] = await Promise.all([
    listAdjustmentLines(row.id),
    listAdjustmentApprovals(row.id),
    listAdjustmentAllocations(row.id),
    row.customerId
      ? getCustomerCreditBalance({
          organizationId: row.organizationId,
          legalEntityId: row.legalEntityId,
          customerId: row.customerId,
          currency: row.currency,
        })
      : Promise.resolve(undefined),
  ])
  const allocationRows = await Promise.all(
    (allocations as Array<Record<string, unknown>>).map(async (item) => {
      if (String(item.targetDocumentType).toLowerCase() !== 'invoice') return item
      const invoice = await findInvoiceById(String(item.targetDocumentId))
      return { ...item, targetDocumentNumber: invoice?.documentNumber }
    }),
  )
  return toAdjustmentDetail(resolved, {
    lines: lines as Array<Record<string, unknown>>,
    approvals: approvals as Array<Record<string, unknown>>,
    allocations: allocationRows,
    customerCredit,
  })
}

export async function listAdjustmentDirectory(ctx: AccessContext, query: ListQuery) {
  assertPermission(ctx, PERMISSIONS.FINANCIAL_ADJUSTMENT_VIEW)
  const organizationId = resolveFinanceOrganization(ctx, query.organizationId)
  if (query.branchId && !hasBranchAccess(ctx, query.branchId, organizationId)) throw notFound('Branch was not found.')
  const orgWide = isOrganizationWide(ctx)
  const pagination = resolvePagination(query)
  const page = await listFinancialAdjustments({
    organizationId,
    branchIds: orgWide ? undefined : [...ctx.branchIds],
    legalEntityIds: query.legalEntityId
      ? [query.legalEntityId]
      : !orgWide && ctx.legalEntityIds.length > 0
        ? [...ctx.legalEntityIds]
        : undefined,
    skip: pagination.skip,
    take: pagination.take,
    search: query.search,
    status: upper(query.status),
    adjustmentType: upper(query.adjustmentType),
    branchId: query.branchId,
    customerId: query.customerId,
    supplierId: query.supplierId,
    contractId: query.contractId,
    vehicleId: query.vehicleId,
    reasonCode: upper(query.reasonCode),
    currency: query.currency,
    documentFrom: query.documentFrom,
    documentTo: query.documentTo,
    order: query.order ?? 'desc',
  })
  return toPaginated(page.items.map(toAdjustmentResource), pagination.page, pagination.limit, page.total)
}

export async function getAdjustmentDashboard(ctx: AccessContext, query: ListQuery) {
  assertPermission(ctx, PERMISSIONS.FINANCIAL_ADJUSTMENT_VIEW)
  const organizationId = resolveFinanceOrganization(ctx, query.organizationId)
  const orgWide = isOrganizationWide(ctx)
  const stats = await dashboardAdjustmentStats({
    organizationId,
    branchIds: orgWide ? undefined : [...ctx.branchIds],
    legalEntityIds: !orgWide && ctx.legalEntityIds.length > 0 ? [...ctx.legalEntityIds] : undefined,
  })
  const recent = await listFinancialAdjustments({
    organizationId,
    branchIds: orgWide ? undefined : [...ctx.branchIds],
    skip: 0,
    take: 8,
    order: 'desc',
  })
  return { stats, recent: recent.items.map(toAdjustmentResource) }
}

export async function getAdjustment(ctx: AccessContext, id: string) {
  assertPermission(ctx, PERMISSIONS.FINANCIAL_ADJUSTMENT_VIEW)
  return detailOf(await loadAccessibleAdjustment(ctx, id))
}

export async function listReasons(ctx: AccessContext, organizationId?: string) {
  assertPermission(ctx, PERMISSIONS.FINANCIAL_ADJUSTMENT_VIEW)
  const orgId = resolveFinanceOrganization(ctx, organizationId)
  const rows = await ensureDefaultReasons(orgId, ctx.userId)
  return rows.map((row) => ({
    id: String(row._id),
    code: String(row.code),
    name: String(row.name),
    nameAr: row.nameAr ? String(row.nameAr) : undefined,
    requiresApproval: Boolean(row.requiresApproval),
  }))
}

export async function listEligibleInvoices(ctx: AccessContext, query: ListQuery) {
  assertPermission(ctx, PERMISSIONS.FINANCIAL_ADJUSTMENT_VIEW)
  const organizationId = resolveFinanceOrganization(ctx, query.organizationId)
  const orgWide = isOrganizationWide(ctx)
  const pagination = resolvePagination(query)
  const page = await listInvoices({
    organizationId,
    branchIds: orgWide ? undefined : [...ctx.branchIds],
    skip: pagination.skip,
    take: pagination.take,
    search: query.search,
    status: DOC_STATUSES.POSTED,
    customerId: query.customerId,
    contractId: query.contractId,
    sort: 'documentDate',
    order: 'desc',
  })
  const items = []
  for (const invoice of page.items) {
    const credited = await creditedTowardInvoice(invoice)
    items.push({
      id: invoice.id,
      documentNumber: invoice.documentNumber,
      customerId: invoice.customerId,
      customerName: invoice.customerDisplayName,
      contractId: invoice.contractId,
      currency: invoice.currency,
      totalAmount: invoice.totalAmount,
      paidAmount: invoice.paidAmount,
      creditedAmount: credited,
      outstandingAmount: invoice.outstandingAmount,
      remainingCreditable: creditCapacity(invoice.totalAmount, credited),
    })
  }
  return toPaginated(items, pagination.page, pagination.limit, page.total)
}

export async function listEligibleInvoiceLines(ctx: AccessContext, invoiceId: string) {
  assertPermission(ctx, PERMISSIONS.FINANCIAL_ADJUSTMENT_VIEW)
  const invoice = await loadAccessibleInvoice(ctx, invoiceId)
  if (invoice.status !== DOC_STATUSES.POSTED) {
    throw invalidField('invoiceId', 'Adjustments require a posted invoice.')
  }
  const lines = await listInvoiceLines(invoice.id)
  const result = []
  for (const line of lines) {
    const previously = await previouslyCreditedForLine(invoice.id, line.id, line.lineTotal)
    const remaining = remainingCreditable(line.lineTotal, previously)
    const remainingSplit = splitInclusiveCredit(remaining, line.taxRatePercent)
    result.push({
      id: line.id,
      description: line.description,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      originalAmount: line.lineTotal,
      previouslyCreditedAmount: previously,
      remainingCreditableAmount: remaining,
      taxRatePercent: line.taxRatePercent,
      taxCode: line.taxCode,
      taxTreatment: line.taxTreatment,
      taxCategory: line.taxCategory,
      taxableAmount: line.taxableAmount,
      taxAmount: line.taxAmount,
      remainingTaxableAmount: remainingSplit.taxableAmount,
      remainingVatAmount: remainingSplit.vatAmount,
    })
  }
  const credited = await creditedTowardInvoice(invoice)
  return {
    invoice: {
      id: invoice.id,
      documentNumber: invoice.documentNumber,
      customerId: invoice.customerId,
      customerName: invoice.customerDisplayName,
      contractId: invoice.contractId,
      currency: invoice.currency,
      totalAmount: invoice.totalAmount,
      paidAmount: invoice.paidAmount,
      outstandingAmount: invoice.outstandingAmount,
      creditedAmount: credited,
      remainingCreditable: creditCapacity(invoice.totalAmount, credited),
    },
    lines: result,
  }
}

async function resolveCreditLines(
  invoiceId: string,
  lines: LineInput[],
  excludeAdjustmentId?: string,
  excludeCreditNoteId?: string,
) {
  const invoiceLines = await listInvoiceLines(invoiceId)
  const byId = new Map(invoiceLines.map((line) => [line.id, line]))
  const prepared: LineInput[] = []
  const seen = new Set<string>()
  for (const line of lines) {
    if (!line.originalInvoiceLineId) {
      throw invalidField('originalInvoiceLineId', 'Each credit line must reference the original invoice line.')
    }
    if (seen.has(line.originalInvoiceLineId)) {
      throw invalidField('originalInvoiceLineId', 'The same invoice line cannot be credited twice in one request.')
    }
    seen.add(line.originalInvoiceLineId)
    const original = byId.get(line.originalInvoiceLineId)
    if (!original) throw invalidField('originalInvoiceLineId', 'Invoice line was not found.')
    const previously = await previouslyCreditedForLine(
      invoiceId,
      original.id,
      original.lineTotal,
      excludeAdjustmentId,
      excludeCreditNoteId,
    )
    const remaining = remainingCreditable(original.lineTotal, previously)
    const creditAmount = normalizeMoney(line.currentCreditAmount ?? line.unitPrice)
    if (compareMoney(creditAmount, '0.00') <= 0) {
      throw invalidField('currentCreditAmount', 'Credit amount must be greater than zero.')
    }
    if (compareMoney(creditAmount, remaining) > 0) {
      throw invalidField('currentCreditAmount', `Credit cannot exceed remaining creditable amount (${remaining}).`)
    }
    const { sourceTaxForInvoiceLine } = await import('../tax/tax-engine.service.js')
    const sourceTax = await sourceTaxForInvoiceLine(invoiceId, original)
    prepared.push({
      description: line.description || original.description,
      quantity: 1,
      unitPrice: creditAmount,
      discountAmount: '0.00',
      taxRatePercent: sourceTax.taxRatePercent,
      taxCode: sourceTax.taxCode,
      taxTreatment: sourceTax.taxTreatment,
      taxCategory: original.taxCategory,
      pricingMode: 'INCLUSIVE',
      originalInvoiceLineId: original.id,
      currentCreditAmount: creditAmount,
    })
  }
  return prepared
}

async function assertPreparedCreditTotals(
  invoiceId: string,
  prepared: LineInput[],
  calculated: Array<{ lineTotal: string }>,
  excludeAdjustmentId?: string,
  excludeCreditNoteId?: string,
) {
  for (const [index, line] of prepared.entries()) {
    if (!line.originalInvoiceLineId) continue
    const previously = await previouslyCreditedForLine(
      invoiceId,
      line.originalInvoiceLineId,
      line.currentCreditAmount ?? line.unitPrice,
      excludeAdjustmentId,
      excludeCreditNoteId,
    )
    const original = (await listInvoiceLines(invoiceId)).find((row) => row.id === line.originalInvoiceLineId)
    if (!original) throw invalidField('originalInvoiceLineId', 'Invoice line was not found.')
    const remaining = remainingCreditable(original.lineTotal, previously)
    const creditedTotal = normalizeMoney(calculated[index]?.lineTotal ?? line.currentCreditAmount ?? line.unitPrice)
    if (compareMoney(creditedTotal, remaining) > 0) {
      throw invalidField('currentCreditAmount', `Credit cannot exceed remaining creditable amount (${remaining}).`)
    }
  }
}

async function assertDebitDoesNotDuplicateInvoiceLines(
  invoiceId: string | undefined,
  lines: Array<{ description: string; unitPrice: string; quantity: number }>,
) {
  if (!invoiceId) return
  const invoiceLines = await listInvoiceLines(invoiceId)
  for (const line of lines) {
    const duplicateInvoiceLine = invoiceLines.find(
      (invoiceLine) => invoiceLine.description.trim().toLowerCase() === line.description.trim().toLowerCase(),
    )
    if (duplicateInvoiceLine) {
      throw invalidField(
        'lines',
        'Debit adjustments cannot duplicate an existing invoice line. Use an additional tax invoice for extra taxable consideration.',
      )
    }
  }
}

function isCreditAdjustmentType(adjustmentType: string): boolean {
  return (
    adjustmentType === ADJUSTMENT_TYPES.CUSTOMER_CREDIT_NOTE ||
    adjustmentType === ADJUSTMENT_TYPES.PARTIAL_INVOICE_REVERSAL ||
    adjustmentType === ADJUSTMENT_TYPES.FULL_INVOICE_REVERSAL ||
    adjustmentType === ADJUSTMENT_TYPES.INVOICE_CORRECTION
  )
}

export async function createAdjustment(ctx: AccessContext, body: CreateAdjustmentBody, meta: RequestMeta) {
  if (
    !hasPermission(ctx, PERMISSIONS.FINANCIAL_ADJUSTMENT_CREATE) &&
    !hasPermission(ctx, PERMISSIONS.CREDIT_NOTE_CREATE)
  ) {
    assertPermission(ctx, PERMISSIONS.FINANCIAL_ADJUSTMENT_CREATE)
  }
  const organizationId = resolveFinanceOrganization(ctx, body.organizationId)
  if (body.idempotencyKey) {
    const existing = await findFinancialAdjustmentByIdempotency(organizationId, body.idempotencyKey)
    if (existing) return detailOf(existing)
  }

  const adjustmentType = body.adjustmentType.toUpperCase() as AdjustmentType
  if (!(Object.values(ADJUSTMENT_TYPES) as string[]).includes(adjustmentType)) {
    throw invalidField('adjustmentType', 'Unsupported adjustment type.')
  }
  if (!body.reasonCode?.trim()) {
    throw invalidField('reasonCode', 'A reason is required for financial adjustments.')
  }

  if (
    requiresAdditionalTaxInvoice({ additionalTaxableConsideration: Boolean(body.additionalTaxableConsideration) }) &&
    adjustmentType === ADJUSTMENT_TYPES.CUSTOMER_DEBIT_NOTE
  ) {
    throw invalidField(
      'adjustmentType',
      'Additional taxable consideration requires an additional tax invoice, not a customer debit note.',
    )
  }

  const mapping = documentTypeForAdjustment(adjustmentType)
  let legalEntityId = ''
  let branchId = ''
  let customerId = body.customerId
  let customerDisplayName: string | undefined
  let supplierId = body.supplierId
  let supplierDisplayName: string | undefined
  let currency = 'AED'
  let contractId = body.contractId
  let originalDocumentType: string | undefined
  let originalDocumentId: string | undefined
  let originalDocumentNumber: string | undefined
  let sourceType = (body.sourceType ?? ADJUSTMENT_SOURCE_TYPES.MANUAL_FINANCE).toUpperCase()
  let sourceId = body.sourceId ?? body.invoiceId ?? body.vendorBillId ?? `manual:${ctx.userId}:${Date.now()}`
  let preparedLines = body.lines

  if (isCreditAdjustmentType(adjustmentType) && !body.invoiceId) {
    throw invalidField('invoiceId', 'A customer credit note requires the original posted invoice.')
  }

  if (body.invoiceId) {
    const invoice = await loadAccessibleInvoice(ctx, body.invoiceId)
    if (invoice.status !== DOC_STATUSES.POSTED) {
      throw invalidField('invoiceId', 'Credit and correction documents require a posted invoice.')
    }
    legalEntityId = invoice.legalEntityId
    branchId = invoice.branchId
    customerId = invoice.customerId
    customerDisplayName = invoice.customerDisplayName
    currency = invoice.currency
    contractId = invoice.contractId ?? contractId
    originalDocumentType = 'invoice'
    originalDocumentId = invoice.id
    originalDocumentNumber = invoice.documentNumber
    sourceType = body.sourceType ?? ADJUSTMENT_SOURCE_TYPES.SALES_INVOICE
    sourceId = body.sourceId ?? invoice.id
    if (isCreditAdjustmentType(adjustmentType)) {
      preparedLines = await resolveCreditLines(invoice.id, body.lines)
    }
    if (adjustmentType === ADJUSTMENT_TYPES.CUSTOMER_DEBIT_NOTE) {
      await assertDebitDoesNotDuplicateInvoiceLines(invoice.id, body.lines)
    }
  }

  if (body.vendorBillId) {
    const bill = await findVendorBillById(body.vendorBillId)
    if (!bill || bill.organizationId !== organizationId || !canAccessFinanceRecord(ctx, bill)) {
      throw notFound('Vendor bill was not found.')
    }
    legalEntityId = bill.legalEntityId
    branchId = bill.branchId
    supplierId = bill.vendorId
    supplierDisplayName = bill.vendorName
    currency = bill.currency
    originalDocumentType = 'vendor_bill'
    originalDocumentId = bill.id
    originalDocumentNumber = bill.documentNumber
    sourceType = body.sourceType ?? ADJUSTMENT_SOURCE_TYPES.PURCHASE_INVOICE
    sourceId = body.sourceId ?? bill.id
  }

  if (supplierId && !supplierDisplayName) {
    const vendor = await findVendorById(supplierId)
    if (!vendor || vendor.organizationId !== organizationId) throw notFound('Supplier was not found.')
    legalEntityId = legalEntityId || vendor.legalEntityId
    branchId = branchId || vendor.branchId
    supplierDisplayName = vendor.name
  }

  if (!legalEntityId || !branchId) {
    throw invalidField('invoiceId', 'Provide an original invoice or supplier bill so legal entity and branch can be verified.')
  }
  if (!hasBranchAccess(ctx, branchId, organizationId)) throw notFound('Branch was not found.')

  const operationalRequest = Boolean(body.sourceType && body.sourceId)
  if (operationalRequest && sourceType !== ADJUSTMENT_SOURCE_TYPES.MANUAL_FINANCE) {
    const duplicate = await findOpenAdjustmentBySource(organizationId, sourceType, sourceId, adjustmentType)
    if (duplicate) return detailOf(duplicate)
  }

  const preparedInputs = preparedLines.map((line) => ({
    description: line.description,
    quantity: line.quantity,
    unitPrice: line.unitPrice,
    discountAmount: line.discountAmount,
    taxRatePercent: line.taxRatePercent,
    taxCode: line.taxCode,
    taxTreatment: line.taxTreatment,
    taxCategory: line.taxCategory,
    pricingMode: line.pricingMode,
  }))
  const stampedInputs = isCreditAdjustmentType(adjustmentType)
    ? preparedInputs
    : await (await import('../tax/tax-engine.service.js')).stampDocumentTaxLines(
        {
          organizationId,
          legalEntityId,
          at: body.issueDate ?? new Date(),
          transactionType: 'FINANCIAL_ADJUSTMENT',
        },
        preparedInputs,
      )
  const totals = calculateInvoice(stampedInputs)

  if (originalDocumentId && originalDocumentType === 'invoice' && mapping.issuedDocumentType === 'credit_note') {
    const invoice = await findInvoiceById(originalDocumentId)
    if (!invoice) throw notFound('Invoice was not found.')
    const already = await creditedTowardInvoice(invoice)
    const capacity = creditCapacity(invoice.totalAmount, already)
    if (compareMoney(totals.totalAmount, capacity) > 0) {
      throw invalidField('lines', `Credit total cannot exceed remaining invoice credit capacity (${capacity}).`)
    }
    await assertPreparedCreditTotals(invoice.id, preparedLines, totals.lines)
  }

  const vatDeadlineTriggered = mapping.issuedDocumentType === 'credit_note'
  const vatDeadlineAt = vatDeadlineTriggered ? new Date(Date.now() + 14 * 24 * 60 * 60 * 1000) : undefined

  const created = await insertFinancialAdjustment({
    organizationId,
    legalEntityId,
    branchId,
    adjustmentType,
    adjustmentDirection:
      mapping.issuedDocumentType === 'credit_note' || adjustmentType === ADJUSTMENT_TYPES.SUPPLIER_CREDIT_NOTE
        ? ADJUSTMENT_DIRECTIONS.CREDIT
        : ADJUSTMENT_DIRECTIONS.DEBIT,
    sourceModule: (body.sourceModule ?? ADJUSTMENT_SOURCE_MODULES.FINANCE).toUpperCase(),
    sourceType,
    sourceId,
    originalDocumentType,
    originalDocumentId,
    originalDocumentNumber,
    customerId,
    customerDisplayName,
    supplierId,
    supplierDisplayName,
    contractId,
    vehicleId: body.vehicleId,
    currency,
    exchangeRate: '1.00',
    adjustmentReasonCode: body.reasonCode?.toUpperCase(),
    adjustmentDescription: body.description,
    subtotal: totals.subtotal,
    discountAmount: totals.discountTotal,
    taxableAmount: totals.taxableAmount,
    vatAmount: totals.taxAmount,
    totalAmount: totals.totalAmount,
    allocatedAmount: '0.00',
    remainingAmount: totals.totalAmount,
    issueDate: body.issueDate,
    status: ADJUSTMENT_STATUSES.DRAFT,
    approvalStatus: ADJUSTMENT_APPROVAL_STATUSES.PENDING,
    postingStatus: ADJUSTMENT_POSTING_STATUSES.UNPOSTED,
    taxStatus: ADJUSTMENT_TAX_STATUSES.NOT_ASSESSED,
    aspStatus:
      mapping.issuedDocumentType === 'credit_note' || mapping.issuedDocumentType === 'invoice'
        ? ADJUSTMENT_ASP_STATUSES.PENDING
        : ADJUSTMENT_ASP_STATUSES.NOT_REQUIRED,
    allocationStatus: ADJUSTMENT_ALLOCATION_STATUSES.UNALLOCATED,
    supplierAcknowledgementStatus: supplierId ? SUPPLIER_ACK_STATUSES.PENDING : SUPPLIER_ACK_STATUSES.NOT_REQUESTED,
    vatDeadlineAt,
    vatDeadlineTriggered,
    notes: body.notes,
    idempotencyKey: body.idempotencyKey,
    createdBy: ctx.userId,
  })

  const invoiceLinesForSnapshot = originalDocumentId ? await listInvoiceLines(originalDocumentId) : []
  const storedLines = await Promise.all(
    totals.lines.map(async (line, index) => {
      const originalInvoiceLineId = preparedLines[index]?.originalInvoiceLineId
      const originalLine = originalInvoiceLineId
        ? invoiceLinesForSnapshot.find((row) => row.id === originalInvoiceLineId)
        : undefined
      const previouslyCreditedAmount =
        originalInvoiceLineId && originalDocumentId
          ? await previouslyCreditedForLine(
              originalDocumentId,
              originalInvoiceLineId,
              originalLine?.lineTotal ?? line.lineTotal,
              created.id,
            )
          : '0.00'
      return {
        originalInvoiceLineId,
        description: line.description,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        originalLineAmount: originalLine?.lineTotal ?? preparedLines[index]?.currentCreditAmount,
        previouslyCreditedAmount,
        currentCreditAmount: line.lineTotal,
        discountAmount: line.discountAmount,
        taxableAmount: line.taxableAmount,
        vatRate: line.taxRatePercent,
        vatCategory: preparedLines[index]?.taxCategory,
        vatAmount: line.taxAmount,
        totalAmount: line.lineTotal,
        taxCode: line.taxCode,
        taxTreatment: line.taxTreatment,
        pricingMode: line.pricingMode,
        contractId,
        vehicleId: body.vehicleId,
        sortOrder: index,
      }
    }),
  )
  await replaceAdjustmentLines(created.id, created.organizationId, storedLines)

  if (supplierId) {
    await insertSupplierAdjustment({
      organizationId,
      legalEntityId,
      branchId,
      adjustmentId: created.id,
      documentKind:
        adjustmentType === ADJUSTMENT_TYPES.SUPPLIER_CREDIT_NOTE ? 'SUPPLIER_CREDIT_NOTE' : 'SUPPLIER_DEBIT_REQUEST',
      supplierId,
      supplierDisplayName: supplierDisplayName ?? 'Supplier',
      originalBillId: originalDocumentId,
      originalBillNumber: originalDocumentNumber,
      acknowledgementStatus: SUPPLIER_ACK_STATUSES.PENDING,
      subtotal: totals.subtotal,
      vatAmount: totals.taxAmount,
      totalAmount: totals.totalAmount,
      currency,
      createdBy: ctx.userId,
    })
  }

  await recordAuditEvent({
    action: AUDIT_ACTIONS.FINANCIAL_ADJUSTMENT_CREATE,
    entityType: AUDIT_ENTITY_TYPES.FINANCIAL_ADJUSTMENT,
    entityId: created.id,
    actorUserId: ctx.userId,
    organizationId,
    branchId,
    metadata: { adjustmentType, totalAmount: created.totalAmount, originalDocumentId },
    meta,
  })
  return detailOf(created)
}

export async function updateAdjustmentDraft(
  ctx: AccessContext,
  id: string,
  body: { description?: string; notes?: string | null; reasonCode?: string; lines?: LineInput[] },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.FINANCIAL_ADJUSTMENT_EDIT_DRAFT)
  const existing = await loadAccessibleAdjustment(ctx, id)
  if (isIssuedImmutable(existing.status) || existing.status !== ADJUSTMENT_STATUSES.DRAFT) {
    throw conflict('Issued financial documents cannot be edited.')
  }
  const patch: Record<string, unknown> = {}
  if (body.description) patch.adjustmentDescription = body.description
  if (body.notes !== undefined) patch.notes = body.notes
  if (body.reasonCode) patch.adjustmentReasonCode = body.reasonCode.toUpperCase()
  if (body.lines) {
    const prepared =
      existing.originalDocumentId &&
      existing.originalDocumentType === 'invoice' &&
      isCreditAdjustmentType(existing.adjustmentType)
        ? await resolveCreditLines(existing.originalDocumentId, body.lines, existing.id)
        : body.lines
    if (existing.adjustmentType === ADJUSTMENT_TYPES.CUSTOMER_DEBIT_NOTE) {
      await assertDebitDoesNotDuplicateInvoiceLines(existing.originalDocumentId, prepared)
    }
    const preparedInputs = prepared.map((line) => ({
      description: line.description,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      discountAmount: line.discountAmount,
      taxRatePercent: line.taxRatePercent,
      taxCode: line.taxCode,
      taxTreatment: line.taxTreatment,
      taxCategory: line.taxCategory,
      pricingMode: line.pricingMode,
    }))
    const stampedInputs = isCreditAdjustmentType(existing.adjustmentType)
      ? preparedInputs
      : await (await import('../tax/tax-engine.service.js')).stampDocumentTaxLines(
          {
            organizationId: existing.organizationId,
            legalEntityId: existing.legalEntityId,
            at: existing.issueDate ?? new Date(),
            transactionType: 'FINANCIAL_ADJUSTMENT',
          },
          preparedInputs,
        )
    const totals = calculateInvoice(stampedInputs)
    if (
      existing.originalDocumentId &&
      existing.originalDocumentType === 'invoice' &&
      isCreditAdjustmentType(existing.adjustmentType)
    ) {
      await assertPreparedCreditTotals(existing.originalDocumentId, prepared, totals.lines, existing.id)
    }
    Object.assign(patch, {
      subtotal: totals.subtotal,
      discountAmount: totals.discountTotal,
      taxableAmount: totals.taxableAmount,
      vatAmount: totals.taxAmount,
      totalAmount: totals.totalAmount,
      remainingAmount: totals.totalAmount,
    })
    await replaceAdjustmentLines(
      existing.id,
      existing.organizationId,
      totals.lines.map((line, index) => ({
        originalInvoiceLineId: prepared[index]?.originalInvoiceLineId,
        description: line.description,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        currentCreditAmount: line.lineTotal,
        discountAmount: line.discountAmount,
        taxableAmount: line.taxableAmount,
        vatRate: line.taxRatePercent,
        vatAmount: line.taxAmount,
        totalAmount: line.lineTotal,
        taxCode: line.taxCode,
        taxTreatment: line.taxTreatment,
        pricingMode: line.pricingMode,
        sortOrder: index,
      })),
    )
  }
  const updated = await updateFinancialAdjustment(existing.id, [ADJUSTMENT_STATUSES.DRAFT], patch)
  if (!updated) throw conflict('Adjustment could not be updated.')
  await recordAuditEvent({
    action: AUDIT_ACTIONS.FINANCIAL_ADJUSTMENT_UPDATE,
    entityType: AUDIT_ENTITY_TYPES.FINANCIAL_ADJUSTMENT,
    entityId: updated.id,
    actorUserId: ctx.userId,
    organizationId: updated.organizationId,
    branchId: updated.branchId,
    metadata: { updated: true },
    meta,
  })
  return detailOf(updated)
}

async function creatorRoleSkipsApproval(createdBy: string): Promise<boolean> {
  const creator = await findUserById(createdBy)
  return creatorSkipsAdjustmentApproval(creator?.role ?? ROLES.USER)
}

export async function submitAdjustment(ctx: AccessContext, id: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.FINANCIAL_ADJUSTMENT_SUBMIT)
  const existing = await loadAccessibleAdjustment(ctx, id)
  if (!canTransitionAdjustment(existing.status, ADJUSTMENT_STATUSES.PENDING_APPROVAL) && existing.status !== ADJUSTMENT_STATUSES.DRAFT) {
    throw invalidField('status', `Adjustment cannot be submitted from ${toPublicEnum(existing.status)}.`)
  }
  if (isCreditAdjustmentType(existing.adjustmentType) && existing.originalDocumentId) {
    const storedLines = await listAdjustmentLines(existing.id)
    await resolveCreditLines(
      existing.originalDocumentId,
      storedLines.map((line) => ({
        description: String(line.description),
        quantity: Number(line.quantity),
        unitPrice: String(line.unitPrice),
        originalInvoiceLineId: line.originalInvoiceLineId ? String(line.originalInvoiceLineId) : undefined,
        currentCreditAmount: String(line.currentCreditAmount ?? line.totalAmount),
      })),
      existing.id,
    )
  }
  const skipApproval = await creatorRoleSkipsApproval(existing.createdBy)
  const levels = skipApproval
    ? 0
    : approvalLevelsForAmount(
        existing.totalAmount,
        existing.adjustmentType === ADJUSTMENT_TYPES.FULL_INVOICE_REVERSAL,
      )
  const submitted = await updateFinancialAdjustment(existing.id, [ADJUSTMENT_STATUSES.DRAFT, ADJUSTMENT_STATUSES.REQUESTED], {
    status: skipApproval ? ADJUSTMENT_STATUSES.APPROVED : ADJUSTMENT_STATUSES.PENDING_APPROVAL,
    approvalStatus: skipApproval ? ADJUSTMENT_APPROVAL_STATUSES.APPROVED : ADJUSTMENT_APPROVAL_STATUSES.PENDING,
    ...(skipApproval ? { approvedBy: ctx.userId } : {}),
  })
  if (!submitted) throw conflict('Adjustment could not be submitted.')
  if (skipApproval) {
    await insertAdjustmentApproval({
      adjustmentId: submitted.id,
      organizationId: submitted.organizationId,
      approvalLevel: 1,
      approvalStatus: ADJUSTMENT_APPROVAL_STATUSES.APPROVED,
      action: 'APPROVE',
      comments: 'Approval skipped for admin or branch manager creator.',
      approvedAt: new Date(),
      actorUserId: ctx.userId,
    })
  } else {
    for (let level = 1; level <= levels; level += 1) {
      await insertAdjustmentApproval({
        adjustmentId: submitted.id,
        organizationId: submitted.organizationId,
        approvalLevel: level,
        approvalStatus: ADJUSTMENT_APPROVAL_STATUSES.PENDING,
      })
    }
  }
  await recordAuditEvent({
    action: AUDIT_ACTIONS.FINANCIAL_ADJUSTMENT_SUBMIT,
    entityType: AUDIT_ENTITY_TYPES.FINANCIAL_ADJUSTMENT,
    entityId: submitted.id,
    actorUserId: ctx.userId,
    organizationId: submitted.organizationId,
    branchId: submitted.branchId,
    metadata: { levels, skipApproval },
    meta,
  })
  if (skipApproval) {
    await recordAuditEvent({
      action: AUDIT_ACTIONS.FINANCIAL_ADJUSTMENT_APPROVE,
      entityType: AUDIT_ENTITY_TYPES.FINANCIAL_ADJUSTMENT,
      entityId: submitted.id,
      actorUserId: ctx.userId,
      organizationId: submitted.organizationId,
      branchId: submitted.branchId,
      metadata: { skipApproval: true },
      meta,
    })
  }
  return detailOf(submitted)
}

export async function approveAdjustment(ctx: AccessContext, id: string, comments: string | undefined, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.FINANCIAL_ADJUSTMENT_APPROVE)
  const existing = await loadAccessibleAdjustment(ctx, id)
  if (existing.status !== ADJUSTMENT_STATUSES.PENDING_APPROVAL) {
    throw invalidField('status', 'Only pending adjustments can be approved.')
  }
  if (existing.createdBy === ctx.userId && !(await creatorRoleSkipsApproval(existing.createdBy))) {
    throw forbiddenError('Segregation of duties prevents approving your own adjustment.')
  }
  const history = await listAdjustmentApprovals(existing.id)
  const pending = history.find((row) => String(row.approvalStatus) === ADJUSTMENT_APPROVAL_STATUSES.PENDING)
  if (pending) {
    await insertAdjustmentApproval({
      adjustmentId: existing.id,
      organizationId: existing.organizationId,
      approvalLevel: Number(pending.approvalLevel),
      approvalStatus: ADJUSTMENT_APPROVAL_STATUSES.APPROVED,
      action: 'APPROVE',
      comments,
      approvedAt: new Date(),
      actorUserId: ctx.userId,
    })
  }
  const remaining = (await listAdjustmentApprovals(existing.id)).filter(
    (row) => String(row.approvalStatus) === ADJUSTMENT_APPROVAL_STATUSES.PENDING,
  )
  // Each approval is appended; treat latest per level.
  const latestByLevel = new Map<number, string>()
  for (const row of await listAdjustmentApprovals(existing.id)) {
    latestByLevel.set(Number(row.approvalLevel), String(row.approvalStatus))
  }
  const stillPending = [...latestByLevel.values()].some((status) => status === ADJUSTMENT_APPROVAL_STATUSES.PENDING)
  void remaining
  const updated = await updateFinancialAdjustment(existing.id, [ADJUSTMENT_STATUSES.PENDING_APPROVAL], {
    status: stillPending ? ADJUSTMENT_STATUSES.PENDING_APPROVAL : ADJUSTMENT_STATUSES.APPROVED,
    approvalStatus: stillPending ? ADJUSTMENT_APPROVAL_STATUSES.PENDING : ADJUSTMENT_APPROVAL_STATUSES.APPROVED,
    approvedBy: stillPending ? undefined : ctx.userId,
  })
  if (!updated) throw conflict('Adjustment could not be approved.')
  await recordAuditEvent({
    action: AUDIT_ACTIONS.FINANCIAL_ADJUSTMENT_APPROVE,
    entityType: AUDIT_ENTITY_TYPES.FINANCIAL_ADJUSTMENT,
    entityId: updated.id,
    actorUserId: ctx.userId,
    organizationId: updated.organizationId,
    branchId: updated.branchId,
    metadata: { comments },
    meta,
  })
  return detailOf(updated)
}

export async function rejectAdjustment(ctx: AccessContext, id: string, reason: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.FINANCIAL_ADJUSTMENT_REJECT)
  if (!reason.trim()) throw invalidField('reason', 'A rejection reason is required.')
  const existing = await loadAccessibleAdjustment(ctx, id)
  if (existing.status !== ADJUSTMENT_STATUSES.PENDING_APPROVAL) {
    throw invalidField('status', 'Only pending adjustments can be rejected.')
  }
  const updated = await updateFinancialAdjustment(existing.id, [ADJUSTMENT_STATUSES.PENDING_APPROVAL], {
    status: ADJUSTMENT_STATUSES.REJECTED,
    approvalStatus: ADJUSTMENT_APPROVAL_STATUSES.REJECTED,
  })
  if (!updated) throw conflict('Adjustment could not be rejected.')
  await insertAdjustmentApproval({
    adjustmentId: existing.id,
    organizationId: existing.organizationId,
    approvalLevel: 1,
    approvalStatus: ADJUSTMENT_APPROVAL_STATUSES.REJECTED,
    action: 'REJECT',
    comments: reason,
    rejectedAt: new Date(),
    actorUserId: ctx.userId,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.FINANCIAL_ADJUSTMENT_REJECT,
    entityType: AUDIT_ENTITY_TYPES.FINANCIAL_ADJUSTMENT,
    entityId: updated.id,
    actorUserId: ctx.userId,
    organizationId: updated.organizationId,
    branchId: updated.branchId,
    metadata: { reason },
    meta,
  })
  return detailOf(updated)
}

export async function requestClarification(ctx: AccessContext, id: string, comments: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.FINANCIAL_ADJUSTMENT_APPROVE)
  const existing = await loadAccessibleAdjustment(ctx, id)
  if (existing.status !== ADJUSTMENT_STATUSES.PENDING_APPROVAL) {
    throw invalidField('status', 'Clarification can only be requested while pending approval.')
  }
  const updated = await updateFinancialAdjustment(existing.id, [ADJUSTMENT_STATUSES.PENDING_APPROVAL], {
    status: ADJUSTMENT_STATUSES.DRAFT,
    approvalStatus: ADJUSTMENT_APPROVAL_STATUSES.CLARIFICATION_REQUESTED,
    notes: comments,
  })
  if (!updated) throw conflict('Clarification could not be requested.')
  await recordAuditEvent({
    action: AUDIT_ACTIONS.FINANCIAL_ADJUSTMENT_CLARIFY,
    entityType: AUDIT_ENTITY_TYPES.FINANCIAL_ADJUSTMENT,
    entityId: updated.id,
    actorUserId: ctx.userId,
    organizationId: updated.organizationId,
    branchId: updated.branchId,
    metadata: { comments },
    meta,
  })
  return detailOf(updated)
}

async function issueUnderlyingDocument(ctx: AccessContext, row: FinancialAdjustmentRecord, meta: RequestMeta) {
  const lines = await listAdjustmentLines(row.id)
  const mapping = documentTypeForAdjustment(row.adjustmentType)
  if (mapping.issuedDocumentType === 'credit_note') {
    if (!row.originalDocumentId) throw invalidField('invoiceId', 'A credit note requires the original invoice.')
    const draft = await createCreditNoteDraft(
      ctx,
      {
        invoiceId: row.originalDocumentId,
        documentDate: row.issueDate ?? new Date(),
        reason: row.adjustmentDescription,
        notes: row.notes,
        lines: lines.map((line) => ({
          description: String(line.description),
          quantity: Number(line.quantity),
          unitPrice: String(line.unitPrice),
          discountAmount: String(line.discountAmount ?? '0.00'),
          taxRatePercent: String(line.vatRate ?? '0.00'),
          originalInvoiceLineId: line.originalInvoiceLineId ? String(line.originalInvoiceLineId) : undefined,
          pricingMode: line.pricingMode ? String(line.pricingMode) : 'INCLUSIVE',
        })),
      },
      meta,
      { excludeAdjustmentId: row.id },
    )
    return { issuedDocumentType: 'credit_note', issuedDocumentId: draft.id, issuedDocumentNumber: draft.documentNumber }
  }
  if (mapping.issuedDocumentType === 'invoice') {
    if (!row.customerId) throw invalidField('customerId', 'An additional tax invoice requires a customer.')
    const due = new Date()
    due.setDate(due.getDate() + 14)
    const original = row.originalDocumentId ? await findInvoiceById(row.originalDocumentId) : null
    const invoice = await createInvoiceDraft(
      ctx,
      {
        customerId: row.customerId,
        contractId: row.contractId ?? original?.contractId,
        documentDate: row.issueDate ?? new Date(),
        dueDate: due,
        notes: row.adjustmentDescription,
        contractNumber: original?.contractNumber,
        vehiclePlate: original?.vehiclePlate,
        vehicleName: original?.vehicleName,
        rentalStartsAt: original?.rentalStartsAt,
        rentalEndsAt: original?.rentalEndsAt,
        rentalDays: original?.rentalDays,
        finesTotal: original?.finesTotal,
        source: 'ADDITIONAL_TAX_INVOICE',
        lines: lines.map((line) => ({
          description: String(line.description),
          quantity: Number(line.quantity),
          unitPrice: String(line.unitPrice),
          discountAmount: String(line.discountAmount ?? '0.00'),
          taxRatePercent: String(line.vatRate ?? '0.00'),
        })),
      },
      meta,
    )
    return { issuedDocumentType: 'invoice', issuedDocumentId: invoice.id, issuedDocumentNumber: invoice.documentNumber }
  }
  if (mapping.issuedDocumentType === 'debit_note') {
    const { createDebitNoteDraft } = await import('./note.service.js')
    const draft = await createDebitNoteDraft(
      ctx,
      {
        invoiceId: row.originalDocumentId,
        customerId: row.customerId,
        contractId: row.contractId,
        documentDate: row.issueDate ?? new Date(),
        reason: row.adjustmentDescription,
        notes: row.notes,
        lines: lines.map((line) => ({
          description: String(line.description),
          quantity: Number(line.quantity),
          unitPrice: String(line.unitPrice),
          discountAmount: String(line.discountAmount ?? '0.00'),
          taxRatePercent: String(line.vatRate ?? '0.00'),
        })),
      },
      meta,
    )
    return { issuedDocumentType: 'debit_note', issuedDocumentId: draft.id, issuedDocumentNumber: draft.documentNumber }
  }
  return {
    issuedDocumentType: mapping.issuedDocumentType,
    issuedDocumentId: row.id,
    issuedDocumentNumber: undefined as string | undefined,
  }
}

export async function issueAdjustment(ctx: AccessContext, id: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.FINANCIAL_ADJUSTMENT_ISSUE)
  const existing = await loadAccessibleAdjustment(ctx, id)
  if (existing.status !== ADJUSTMENT_STATUSES.APPROVED && existing.status !== ADJUSTMENT_STATUSES.DRAFT) {
    throw invalidField('status', 'Only approved adjustments can be issued.')
  }
  if (existing.status === ADJUSTMENT_STATUSES.DRAFT && existing.approvalStatus === ADJUSTMENT_APPROVAL_STATUSES.PENDING) {
    throw conflict('Submit and approve the adjustment before issuing.')
  }
  if (isCreditAdjustmentType(existing.adjustmentType) && existing.originalDocumentId) {
    const storedLines = await listAdjustmentLines(existing.id)
    await resolveCreditLines(
      existing.originalDocumentId,
      storedLines.map((line) => ({
        description: String(line.description),
        quantity: Number(line.quantity),
        unitPrice: String(line.unitPrice),
        originalInvoiceLineId: line.originalInvoiceLineId ? String(line.originalInvoiceLineId) : undefined,
        currentCreditAmount: String(line.currentCreditAmount ?? line.totalAmount),
      })),
      existing.id,
    )
  }
  const issuedDoc = await issueUnderlyingDocument(ctx, existing, meta)
  const adjustmentNumber =
    existing.adjustmentNumber ?? (await allocateDocumentNumber(existing.organizationId, 'financial_adjustment'))
  const issued = await updateFinancialAdjustment(
    existing.id,
    [ADJUSTMENT_STATUSES.APPROVED, ADJUSTMENT_STATUSES.DRAFT],
    {
      status: ADJUSTMENT_STATUSES.ISSUED,
      adjustmentNumber,
      issuedDocumentType: issuedDoc.issuedDocumentType,
      issuedDocumentId: issuedDoc.issuedDocumentId,
      issuedDocumentNumber: issuedDoc.issuedDocumentNumber,
      issuedBy: ctx.userId,
      issuedAt: new Date(),
      issueDate: existing.issueDate ?? new Date(),
    },
  )
  if (!issued) throw conflict('Adjustment could not be issued.')
  await recordAuditEvent({
    action: AUDIT_ACTIONS.FINANCIAL_ADJUSTMENT_ISSUE,
    entityType: AUDIT_ENTITY_TYPES.FINANCIAL_ADJUSTMENT,
    entityId: issued.id,
    actorUserId: ctx.userId,
    organizationId: issued.organizationId,
    branchId: issued.branchId,
    metadata: issuedDoc,
    meta,
  })
  return detailOf(issued)
}

export async function postAdjustment(ctx: AccessContext, id: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.FINANCIAL_ADJUSTMENT_POST)
  const existing = await loadAccessibleAdjustment(ctx, id)
  return runFinancialOperation({
    ctx,
    meta,
    organizationId: existing.organizationId,
    legalEntityId: existing.legalEntityId,
    branchId: existing.branchId,
    operationType: FINANCIAL_OPERATION_TYPES.ADJUSTMENT_POST,
    sourceId: existing.id,
    payload: { id: existing.id, totalAmount: existing.totalAmount },
    recover: async () => {
      const current = await loadAccessibleAdjustment(ctx, id)
      if (
        current.postingStatus === ADJUSTMENT_POSTING_STATUSES.POSTED ||
        current.status === ADJUSTMENT_STATUSES.POSTED
      ) {
        return detailOf(current)
      }
      return null
    },
    execute: () => executePostAdjustment(ctx, id, meta),
    resultOf: (value) => {
      const row = value as { id?: string; adjustmentNumber?: string; status?: string; accountingJournalId?: string }
      return {
        documentId: row.id,
        documentNumber: row.adjustmentNumber,
        documentStatus: row.status,
        journalId: row.accountingJournalId,
      }
    },
  })
}

async function executePostAdjustment(ctx: AccessContext, id: string, meta: RequestMeta) {
  const existing = await loadAccessibleAdjustment(ctx, id)
  if (
    existing.postingStatus === ADJUSTMENT_POSTING_STATUSES.POSTED ||
    existing.status === ADJUSTMENT_STATUSES.POSTED
  ) {
    return detailOf(existing)
  }
  if (existing.status !== ADJUSTMENT_STATUSES.ISSUED) {
    throw invalidField('status', 'Only issued adjustments can be posted.')
  }

  let journalId: string | undefined
  let appliedToOriginalInvoice = '0.00'
  let leftoverCustomerCredit = '0.00'
  if (existing.issuedDocumentType === 'credit_note' && existing.issuedDocumentId) {
    if (existing.originalDocumentId) {
      const storedLines = await listAdjustmentLines(existing.id)
      await resolveCreditLines(
        existing.originalDocumentId,
        storedLines.map((line) => ({
          description: String(line.description),
          quantity: Number(line.quantity),
          unitPrice: String(line.unitPrice),
          originalInvoiceLineId: line.originalInvoiceLineId ? String(line.originalInvoiceLineId) : undefined,
          currentCreditAmount: String(line.currentCreditAmount ?? line.totalAmount),
        })),
        existing.id,
        existing.issuedDocumentId,
      )
      const originalInvoice = await findInvoiceById(existing.originalDocumentId)
      if (originalInvoice) {
        const split = outstandingAfterCredit(originalInvoice.outstandingAmount, existing.totalAmount)
        leftoverCustomerCredit = split.customerCreditAmount
        appliedToOriginalInvoice = subtractMoney(existing.totalAmount, leftoverCustomerCredit)
      }
    }
    await postCreditNote(ctx, existing.issuedDocumentId, meta)
  } else if (existing.issuedDocumentType === 'invoice' && existing.issuedDocumentId) {
    await postInvoice(ctx, existing.issuedDocumentId, meta)
  } else if (existing.issuedDocumentType === 'debit_note' && existing.issuedDocumentId) {
    const { postDebitNote } = await import('./note.service.js')
    await postDebitNote(ctx, existing.issuedDocumentId, meta)
  } else if (existing.issuedDocumentType === 'supplier_adjustment') {
    const supplierDoc = await findSupplierAdjustmentByAdjustmentId(existing.id)
    if (supplierDoc && String(supplierDoc.documentKind) === 'SUPPLIER_DEBIT_REQUEST') {
      // Internal request does not change AP until a supplier credit note is recorded.
      journalId = undefined
    } else {
      const { linkOperationalDocumentToAccounting } = await import('../accounting/operational-accounting.service.js')
      const postedJournal = await linkOperationalDocumentToAccounting(
        ctx,
        {
          organizationId: existing.organizationId,
          legalEntityId: existing.legalEntityId,
          branchId: existing.branchId,
          sourceModule: 'procurement',
          sourceType: 'SUPPLIER_CREDIT_NOTE',
          sourceId: existing.id,
          eventType: 'supplier_credit_note.posted',
          entityType: 'financial_adjustment',
          amount: existing.totalAmount,
          taxAmount: existing.vatAmount,
          taxableAmount: existing.taxableAmount,
          currency: existing.currency,
          description: `Supplier credit note ${existing.adjustmentNumber ?? existing.id}`,
          accountingDate: new Date(),
          idempotencyKey: `supplier_credit_note.posted:${existing.id}`,
          vendorId: existing.supplierId,
        },
        meta,
      )
      journalId = postedJournal.journalId
    }
  }

  const issuedMeta = await resolveIssuedDocumentMeta({
    ...existing,
    accountingJournalId: journalId ?? existing.accountingJournalId,
  })
  const posted = await updateFinancialAdjustment(existing.id, [ADJUSTMENT_STATUSES.ISSUED], {
    status: ADJUSTMENT_STATUSES.POSTED,
    postingStatus: ADJUSTMENT_POSTING_STATUSES.POSTED,
    taxStatus: ADJUSTMENT_TAX_STATUSES.SNAPSHOTTED,
    postedBy: ctx.userId,
    postedAt: new Date(),
    accountingDate: new Date(),
    accountingJournalId: issuedMeta.accountingJournalId,
    issuedDocumentNumber: issuedMeta.issuedDocumentNumber,
    allocatedAmount: appliedToOriginalInvoice,
    remainingAmount: leftoverCustomerCredit,
    allocationStatus: allocationStatus(existing.totalAmount, appliedToOriginalInvoice),
  })
  if (!posted) throw conflict('Adjustment could not be posted.')
  if (existing.issuedDocumentType === 'credit_note' && existing.originalDocumentId && compareMoney(appliedToOriginalInvoice, '0.00') > 0) {
    const existingAllocations = await listAdjustmentAllocations(posted.id)
    if (existingAllocations.length === 0) {
    await insertAdjustmentAllocation({
      adjustmentId: posted.id,
      organizationId: posted.organizationId,
      targetDocumentType: 'invoice',
      targetDocumentId: existing.originalDocumentId,
      allocatedAmount: appliedToOriginalInvoice,
      allocationDate: new Date(),
      allocationStatus: 'POSTED',
      allocatedBy: ctx.userId,
    })
    }
  }
  const postedRecord = posted

  if (postedRecord.issuedDocumentType === 'credit_note' && postedRecord.issuedDocumentId) {
    try {
      const { generateEInvoiceFromCreditNote } = await import('../einvoice/einvoice.service.js')
      await generateEInvoiceFromCreditNote(ctx, postedRecord.issuedDocumentId, meta)
      await updateFinancialAdjustment(postedRecord.id, [ADJUSTMENT_STATUSES.POSTED], {
        aspStatus: ADJUSTMENT_ASP_STATUSES.PENDING,
      })
    } catch {
      // ASP generation must not reverse a correctly posted accounting transaction.
    }
  }

  await enqueueOutboxEvent({
    organizationId: postedRecord.organizationId,
    eventType: 'credit_note.posted',
    aggregateType: 'financial_adjustment',
    aggregateId: postedRecord.id,
    idempotencyKey: `financial_adjustment.posted:${postedRecord.id}`,
    payload: {
      adjustmentType: postedRecord.adjustmentType,
      taxableAmount: postedRecord.taxableAmount,
      vatAmount: postedRecord.vatAmount,
      totalAmount: postedRecord.totalAmount,
      contractId: postedRecord.contractId,
      vehicleId: postedRecord.vehicleId,
      customerId: postedRecord.customerId,
    },
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.FINANCIAL_ADJUSTMENT_POST,
    entityType: AUDIT_ENTITY_TYPES.FINANCIAL_ADJUSTMENT,
    entityId: postedRecord.id,
    actorUserId: ctx.userId,
    organizationId: postedRecord.organizationId,
    branchId: postedRecord.branchId,
    metadata: { journalId },
    meta,
  })
  void TAX_SOURCE_TYPES
  return detailOf(postedRecord)
}

export async function allocateAdjustment(
  ctx: AccessContext,
  id: string,
  body: { targetDocumentType: string; targetDocumentId: string; amount: string },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.FINANCIAL_ADJUSTMENT_ALLOCATE)
  const existing = await loadAccessibleAdjustment(ctx, id)
  if (
    existing.status !== ADJUSTMENT_STATUSES.POSTED &&
    existing.status !== ADJUSTMENT_STATUSES.PARTIALLY_ALLOCATED
  ) {
    throw invalidField('status', 'Only posted credits can be allocated.')
  }
  const amount = normalizeMoney(body.amount)
  if (compareMoney(amount, existing.remainingAmount) > 0) {
    throw invalidField('amount', `Allocation cannot exceed remaining unallocated credit (${existing.remainingAmount}).`)
  }
  if (existing.customerId) {
    const balance = await getCustomerCreditBalance({
      organizationId: existing.organizationId,
      legalEntityId: existing.legalEntityId,
      customerId: existing.customerId,
      currency: existing.currency,
    })
    if (compareMoney(balance.availableAmount, amount) < 0) {
      throw invalidField(
        'amount',
        `Allocation requires leftover customer credit. Available customer credit is ${balance.availableAmount}.`,
      )
    }
  }
  const next = nextAllocation(existing.totalAmount, existing.allocatedAmount, amount)
  if (body.targetDocumentType === 'invoice') {
    const invoice = await loadAccessibleInvoice(ctx, body.targetDocumentId)
    if (invoice.customerId !== existing.customerId) {
      throw invalidField('targetDocumentId', 'Credit can only be allocated to the same customer.')
    }
    if (invoice.status !== DOC_STATUSES.POSTED) throw invalidField('targetDocumentId', 'Target invoice must be posted.')
    if (compareMoney(amount, invoice.outstandingAmount) > 0) {
      throw invalidField('amount', 'Allocation cannot exceed invoice outstanding.')
    }
    const { applyPostedCredit } = await import('./invoice.service.js')
    await applyPostedCredit(
      invoice.id,
      addMoney(invoice.creditedAmount || '0.00', amount),
      subtractMoney(invoice.outstandingAmount, amount),
    )
  }
  await insertAdjustmentAllocation({
    adjustmentId: existing.id,
    organizationId: existing.organizationId,
    targetDocumentType: body.targetDocumentType,
    targetDocumentId: body.targetDocumentId,
    allocatedAmount: amount,
    allocationDate: new Date(),
    allocationStatus: 'POSTED',
    allocatedBy: ctx.userId,
  })
  if (existing.customerId && compareMoney(amount, '0.00') > 0) {
    await applyCustomerCreditDelta({
      organizationId: existing.organizationId,
      legalEntityId: existing.legalEntityId,
      customerId: existing.customerId,
      currency: existing.currency,
      delta: `-${amount}`,
      kind: 'ALLOCATED',
      actorUserId: ctx.userId,
      adjustmentId: existing.id,
      invoiceId: body.targetDocumentId,
    })
  }
  const status =
    next.remainingAmount === '0.00' ? ADJUSTMENT_STATUSES.FULLY_ALLOCATED : ADJUSTMENT_STATUSES.PARTIALLY_ALLOCATED
  const updated = await updateFinancialAdjustment(
    existing.id,
    [ADJUSTMENT_STATUSES.POSTED, ADJUSTMENT_STATUSES.PARTIALLY_ALLOCATED],
    {
      allocatedAmount: next.allocatedAmount,
      remainingAmount: next.remainingAmount,
      allocationStatus: allocationStatus(existing.totalAmount, next.allocatedAmount),
      status,
    },
  )
  if (!updated) throw conflict('Allocation could not be saved.')
  await recordAuditEvent({
    action: AUDIT_ACTIONS.FINANCIAL_ADJUSTMENT_ALLOCATE,
    entityType: AUDIT_ENTITY_TYPES.FINANCIAL_ADJUSTMENT,
    entityId: updated.id,
    actorUserId: ctx.userId,
    organizationId: updated.organizationId,
    branchId: updated.branchId,
    metadata: body,
    meta,
  })
  return detailOf(updated)
}

export async function requestAdjustmentRefund(
  ctx: AccessContext,
  id: string,
  body: { amount: string; reason: string; idempotencyKey: string },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.FINANCIAL_ADJUSTMENT_REFUND)
  const existing = await loadAccessibleAdjustment(ctx, id)
  if (!existing.customerId) throw invalidField('customerId', 'Refunds require a customer.')
  if (existing.status !== ADJUSTMENT_STATUSES.POSTED && existing.status !== ADJUSTMENT_STATUSES.PARTIALLY_ALLOCATED) {
    throw invalidField('status', 'Refunds require a posted credit.')
  }
  const amount = normalizeMoney(body.amount)
  const balance = await getCustomerCreditBalance({
    organizationId: existing.organizationId,
    legalEntityId: existing.legalEntityId,
    customerId: existing.customerId,
    currency: existing.currency,
  })
  const refundable = compareMoney(balance.availableAmount, existing.remainingAmount) >= 0
    ? existing.remainingAmount
    : balance.availableAmount
  if (compareMoney(amount, refundable) > 0) {
    throw invalidField('amount', `Refund cannot exceed available refundable balance (${refundable}).`)
  }
  const refund = await createRefund(
    ctx,
    {
      legalEntityId: existing.legalEntityId,
      branchId: existing.branchId,
      customerId: existing.customerId,
      contractId: existing.contractId,
      sourceKind: REFUND_SOURCES.ADJUSTMENT,
      amount,
      currency: existing.currency,
      reason: body.reason,
      idempotencyKey: body.idempotencyKey,
    },
    meta,
  )
  const alreadyReserved = await findCustomerCreditMovementByRefund(refund.id, 'REFUND_RESERVED')
  if (!alreadyReserved) {
    try {
      await reserveCustomerCredit({
        organizationId: existing.organizationId,
        legalEntityId: existing.legalEntityId,
        customerId: existing.customerId,
        currency: existing.currency,
        amount,
        actorUserId: ctx.userId,
        adjustmentId: existing.id,
        refundId: refund.id,
      })
    } catch (error) {
      throw invalidField('amount', error instanceof Error ? error.message : 'Customer credit could not be reserved.')
    }
    const remainingAmount = subtractMoney(existing.remainingAmount, amount)
    await updateFinancialAdjustment(existing.id, [existing.status], {
      refundId: refund.id,
      remainingAmount,
    })
  } else {
    await updateFinancialAdjustment(existing.id, [existing.status], { refundId: refund.id })
  }
  await recordAuditEvent({
    action: AUDIT_ACTIONS.FINANCIAL_ADJUSTMENT_REFUND,
    entityType: AUDIT_ENTITY_TYPES.FINANCIAL_ADJUSTMENT,
    entityId: existing.id,
    actorUserId: ctx.userId,
    organizationId: existing.organizationId,
    branchId: existing.branchId,
    metadata: { refundId: refund.id, amount },
    meta,
  })
  return { adjustment: await detailOf(await loadAccessibleAdjustment(ctx, id)), refund }
}

export async function recordSupplierCreditNote(
  ctx: AccessContext,
  id: string,
  body: { supplierDocumentNumber: string; acknowledgementStatus?: string },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.FINANCIAL_ADJUSTMENT_ISSUE)
  const existing = await loadAccessibleAdjustment(ctx, id)
  const supplierDoc = await findSupplierAdjustmentByAdjustmentId(existing.id)
  if (!supplierDoc) throw notFound('Supplier adjustment was not found.')
  if (String(supplierDoc.documentKind) === 'SUPPLIER_DEBIT_REQUEST' && !body.supplierDocumentNumber) {
    throw invalidField('supplierDocumentNumber', 'Record the supplier-issued credit note number.')
  }
  await updateSupplierAdjustment(existing.id, {
    documentKind: 'SUPPLIER_CREDIT_NOTE',
    supplierDocumentNumber: body.supplierDocumentNumber,
    acknowledgementStatus: (body.acknowledgementStatus ?? SUPPLIER_ACK_STATUSES.ACKNOWLEDGED).toUpperCase(),
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.FINANCIAL_ADJUSTMENT_SUPPLIER_CREDIT,
    entityType: AUDIT_ENTITY_TYPES.FINANCIAL_ADJUSTMENT,
    entityId: existing.id,
    actorUserId: ctx.userId,
    organizationId: existing.organizationId,
    branchId: existing.branchId,
    metadata: body,
    meta,
  })
  return detailOf(existing)
}

export async function cancelAdjustment(ctx: AccessContext, id: string, reason: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.FINANCIAL_ADJUSTMENT_EDIT_DRAFT)
  const existing = await loadAccessibleAdjustment(ctx, id)
  if (existing.status === ADJUSTMENT_STATUSES.POSTED || existing.status === ADJUSTMENT_STATUSES.ISSUED) {
    throw conflict('Issued financial documents cannot be cancelled by deletion. Issue a reversing document.')
  }
  const updated = await updateFinancialAdjustment(
    existing.id,
    [ADJUSTMENT_STATUSES.DRAFT, ADJUSTMENT_STATUSES.REQUESTED, ADJUSTMENT_STATUSES.PENDING_APPROVAL, ADJUSTMENT_STATUSES.APPROVED, ADJUSTMENT_STATUSES.REJECTED],
    { status: ADJUSTMENT_STATUSES.CANCELLED, cancelledAt: new Date(), cancelledBy: ctx.userId, notes: reason },
  )
  if (!updated) throw conflict('Adjustment could not be cancelled.')
  await recordAuditEvent({
    action: AUDIT_ACTIONS.FINANCIAL_ADJUSTMENT_CANCEL,
    entityType: AUDIT_ENTITY_TYPES.FINANCIAL_ADJUSTMENT,
    entityId: updated.id,
    actorUserId: ctx.userId,
    organizationId: updated.organizationId,
    branchId: updated.branchId,
    metadata: { reason },
    meta,
  })
  return detailOf(updated)
}

export async function getAdjustmentAuditHistory(ctx: AccessContext, id: string) {
  assertPermission(ctx, PERMISSIONS.FINANCIAL_ADJUSTMENT_VIEW_AUDIT)
  const existing = await loadAccessibleAdjustment(ctx, id)
  const [approvals, allocations] = await Promise.all([
    listAdjustmentApprovals(existing.id),
    listAdjustmentAllocations(existing.id),
  ])
  return { adjustmentId: existing.id, approvals, allocations }
}

/**
 * Operational modules must request adjustments here instead of posting journals.
 * Creates a draft credit request when the source was already invoiced.
 */
export async function requestOperationalCredit(input: {
  ctx: AccessContext
  meta: RequestMeta
  invoiceId: string
  amount: string
  reason: string
  sourceModule: string
  sourceType: string
  sourceId: string
  contractId?: string
  vehicleId?: string
  originalInvoiceLineId?: string
}) {
  if (!hasPermission(input.ctx, PERMISSIONS.FINANCIAL_ADJUSTMENT_CREATE) && !hasPermission(input.ctx, PERMISSIONS.CREDIT_NOTE_CREATE)) {
    return { created: false, skippedReason: 'missing_permission' }
  }
  try {
    const lines = input.originalInvoiceLineId
      ? [
          {
            description: input.reason,
            quantity: 1,
            unitPrice: normalizeMoney(input.amount),
            currentCreditAmount: normalizeMoney(input.amount),
            originalInvoiceLineId: input.originalInvoiceLineId,
          },
        ]
      : await allocateCreditAcrossInvoiceLines(input.invoiceId, input.amount, input.reason)
    const created = await createAdjustment(
      input.ctx,
      {
        adjustmentType: ADJUSTMENT_TYPES.CUSTOMER_CREDIT_NOTE,
        invoiceId: input.invoiceId,
        contractId: input.contractId,
        vehicleId: input.vehicleId,
        sourceModule: input.sourceModule,
        sourceType: input.sourceType,
        sourceId: input.sourceId,
        description: input.reason,
        reasonCode: 'OTHER',
        idempotencyKey: `op:${input.sourceType}:${input.sourceId}:credit`,
        lines,
      },
      input.meta,
    )
    return { created: true, adjustmentId: created.id }
  } catch (error) {
    return {
      created: false,
      skippedReason: error instanceof Error ? error.message : 'adjustment_failed',
    }
  }
}

export async function listApprovalQueue(ctx: AccessContext, query: ListQuery) {
  return listAdjustmentDirectory(ctx, { ...query, status: 'pending_approval' })
}

async function allocateCreditAcrossInvoiceLines(invoiceId: string, amount: string, reason: string): Promise<LineInput[]> {
  const invoiceLines = await listInvoiceLines(invoiceId)
  let remaining = normalizeMoney(amount)
  const prepared: LineInput[] = []
  for (const line of invoiceLines) {
    if (compareMoney(remaining, '0.00') <= 0) break
    const previously = await previouslyCreditedForLine(invoiceId, line.id, line.lineTotal)
    const capacity = remainingCreditable(line.lineTotal, previously)
    if (compareMoney(capacity, '0.00') <= 0) continue
    const take = compareMoney(remaining, capacity) <= 0 ? remaining : capacity
    prepared.push({
      description: `${reason} — ${line.description}`,
      quantity: 1,
      unitPrice: take,
      currentCreditAmount: take,
      originalInvoiceLineId: line.id,
      taxRatePercent: line.taxRatePercent,
      taxCode: line.taxCode,
      taxTreatment: line.taxTreatment,
      taxCategory: line.taxCategory,
      pricingMode: 'INCLUSIVE',
    })
    remaining = subtractMoney(remaining, take)
  }
  if (compareMoney(remaining, '0.00') > 0) {
    throw invalidField('amount', 'Credit amount exceeds remaining creditable invoice lines.')
  }
  if (!prepared.length) throw invalidField('amount', 'No remaining creditable invoice lines.')
  return prepared
}

void findInvoiceLineBySource
void isZeroMoney
void outstandingAfterCredit
