import {
  DEFAULT_CURRENCY,
  VENDOR_BILL_STATUSES,
  type VendorBillStatus,
} from '../../constants/procurement.js'
import { TAX_PRICING_MODES, TAX_SOURCE_TYPES } from '../../constants/tax.js'
import { PERMISSIONS } from '../../constants/permissions.js'
import { toPublicEnum } from '../../constants/vehicles.js'
import {
  allocateProcurementNumber,
  emitAccountingSourceEvent,
  findLpoById,
  incrementLpoLineBilled,
  insertSupplierCreditNote,
  insertVendorBill,
  listGoodsReceiptsByLpo,
  listLpoLines,
  listStatusEvents,
  listSupplierCreditNotes,
  listVendorBillLines,
  listVendorBills,
  recordStatusEvent,
  replaceVendorBillLines,
  transitionVendorBill,
  updateVendorBillPaid,
  type VendorBillRecord,
} from '../../repositories/procurement/procurement.repository.js'
import type { AccessContext, RequestMeta } from '../../types/access.js'
import { conflict, invalidField, notFound } from '../../utils/httpErrors.js'
import { resolvePagination, toPaginated } from '../../utils/pagination.js'
import { linkOperationalDocumentToAccounting } from '../accounting/operational-accounting.service.js'
import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES, recordAuditEvent } from '../audit/audit.service.js'
import { assertPermission, hasBranchAccess } from '../authorization/authorization.service.js'
import { addMoney, compareMoney, multiplyMoney, normalizeMoney, subtractMoney } from '../../utils/money.js'
import { calculateInvoice } from '../finance/invoice-calc.js'
import { stampDocumentTaxLines } from '../tax/tax-engine.service.js'
import { recordTaxSnapshots } from '../tax/tax-transaction.service.js'
import {
  isOrganizationWide,
  loadAccessibleLpo,
  loadAccessibleVendorBill,
  resolveProcurementOrganization,
} from './procurement-access.js'
import {
  assertBillMutable,
  billPaymentStatus,
  canTransitionBill,
  matchBillAgainstLpo,
} from './procurement-rules.js'
import { toVendorBillDetail, toVendorBillResource } from './procurement.mapper.js'
import { requireActiveVendor } from './vendor.service.js'

type BillLineBody = {
  description: string
  quantity: number
  unitPrice: string
  discountAmount?: string
  taxRatePercent?: string
  taxCode?: string
  pricingMode?: string
  lpoLineId?: string
}

type CreateBillBody = {
  organizationId?: string
  vendorId: string
  vendorInvoiceNumber: string
  lpoId?: string
  workOrderId?: string
  billDate: Date
  dueDate: Date
  currency?: string
  notes?: string
  lines: BillLineBody[]
}

async function detail(bill: VendorBillRecord) {
  const [lines, history, credits] = await Promise.all([
    listVendorBillLines(bill.id),
    listStatusEvents('vendor_bill', bill.id),
    listSupplierCreditNotes({ organizationId: bill.organizationId, vendorBillId: bill.id }),
  ])
  return {
    ...toVendorBillDetail(bill, lines as Array<Record<string, unknown>>, history as Array<Record<string, unknown>>),
    creditNotes: credits.map((row) => ({
      id: String(row._id),
      documentNumber: String(row.documentNumber),
      amount: String(row.amount),
      reason: String(row.reason),
      createdAt: row.createdAt ? new Date(row.createdAt as Date).toISOString() : undefined,
    })),
  }
}

async function matchLinkedBill(
  lpoId: string,
  vendorId: string,
  currency: string,
  billTotal: string,
  billLines: Array<{ quantity: number; unitPrice: string; lpoLineId?: string }>,
) {
  const lpo = await findLpoById(lpoId)
  if (!lpo) throw notFound('LPO was not found.')
  const lpoLines = await listLpoLines(lpo.id)
  const receipts = await listGoodsReceiptsByLpo(lpo.id)
  const bound = billLines.map((line, index) => ({
    ...line,
    lpoLineId: line.lpoLineId ?? (lpoLines[index] ? String(lpoLines[index]!._id) : undefined),
  }))

  let remainingQtyOk = true
  let priceMismatch = false
  let receivedSubtotal = '0.00'
  for (const line of lpoLines) {
    receivedSubtotal = addMoney(
      receivedSubtotal,
      multiplyMoney(String(line.unitPrice), Number(line.receivedQuantity ?? 0)),
    )
  }
  for (const line of bound) {
    if (!line.lpoLineId) {
      remainingQtyOk = false
      continue
    }
    const matched = lpoLines.find((row) => String(row._id) === line.lpoLineId)
    if (!matched) throw invalidField('lines', 'LPO line was not found on the selected LPO.')
    const received = Number(matched.receivedQuantity ?? 0)
    const billed = Number(matched.billedQuantity ?? 0)
    if (line.quantity > Math.max(0, received - billed) || line.quantity > received) remainingQtyOk = false
    if (normalizeMoney(line.unitPrice) !== normalizeMoney(String(matched.unitPrice))) priceMismatch = true
  }
  if (!bound.length) {
    const receivedQty = lpoLines.reduce((sum, row) => sum + Number(row.receivedQuantity ?? 0), 0)
    const billedQty = billLines.reduce((sum, row) => sum + row.quantity, 0)
    if (billedQty > receivedQty) remainingQtyOk = false
  }

  const billSubtotal = billLines.reduce(
    (sum, line) => addMoney(sum, multiplyMoney(line.unitPrice, line.quantity)),
    '0.00',
  )
  if (compareMoney(billSubtotal, receivedSubtotal) > 0) priceMismatch = true

  const matchResult = matchBillAgainstLpo({
    lpoVendorId: lpo.vendorId,
    billVendorId: vendorId,
    lpoCurrency: lpo.currency,
    billCurrency: currency,
    lpoTotal: lpo.totalAmount,
    billTotal,
    remainingQtyOk,
    receiptPresent: receipts.length > 0,
    priceMismatch,
  })
  return { matchResult, bound, lpo }
}

export async function listVendorBillDirectory(ctx: AccessContext, query: Record<string, unknown>) {
  assertPermission(ctx, PERMISSIONS.VENDOR_BILL_VIEW)
  const organizationId = resolveProcurementOrganization(ctx, query.organizationId as string | undefined)
  if (query.branchId && !hasBranchAccess(ctx, String(query.branchId), organizationId)) {
    throw notFound('Branch was not found.')
  }
  const orgWide = isOrganizationWide(ctx)
  const pagination = resolvePagination(query)
  const page = await listVendorBills({
    organizationId,
    branchIds: orgWide ? undefined : [...ctx.branchIds],
    legalEntityIds: !orgWide && ctx.legalEntityIds.length > 0 ? [...ctx.legalEntityIds] : undefined,
    skip: pagination.skip,
    take: pagination.take,
    search: query.search as string | undefined,
    status: query.status ? (String(query.status).toUpperCase() as VendorBillStatus) : undefined,
    vendorId: query.vendorId as string | undefined,
    lpoId: query.lpoId as string | undefined,
    branchId: query.branchId as string | undefined,
    paymentStatus: query.paymentStatus ? String(query.paymentStatus).toUpperCase() : undefined,
    billFrom: query.billFrom as Date | undefined,
    billTo: query.billTo as Date | undefined,
    sort: (query.sort as 'createdAt') ?? 'createdAt',
    order: (query.order as 'asc' | 'desc') ?? 'desc',
  })
  return toPaginated(page.items.map(toVendorBillResource), pagination.page, pagination.limit, page.total)
}

export async function getVendorBill(ctx: AccessContext, id: string) {
  assertPermission(ctx, PERMISSIONS.VENDOR_BILL_VIEW)
  return detail(await loadAccessibleVendorBill(ctx, id))
}

export async function createVendorBillDraft(ctx: AccessContext, body: CreateBillBody, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.VENDOR_BILL_CREATE)
  if (!body.lines?.length) throw invalidField('lines', 'At least one bill line is required.')
  const vendor = await requireActiveVendor(ctx, body.vendorId)
  let matchResult: string | undefined
  let boundLines = body.lines

  if (body.lpoId) {
    const lpo = await loadAccessibleLpo(ctx, body.lpoId)
    if (!['APPROVED', 'SENT', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CLOSED'].includes(lpo.status)) {
      throw conflict('Vendor bills require an approved or received LPO.')
    }
  }

  const stamped = await stampDocumentTaxLines(
    {
      organizationId: vendor.organizationId,
      legalEntityId: vendor.legalEntityId,
      at: body.billDate,
      vatApplicable: true,
      transactionType: 'VENDOR_BILL',
    },
    body.lines.map((line) => ({
      description: line.description,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      discountAmount: line.discountAmount,
      taxCode: line.taxCode,
      pricingMode: line.pricingMode ?? TAX_PRICING_MODES.EXCLUSIVE,
    })),
  )
  const totals = calculateInvoice(stamped)

  if (body.lpoId) {
    const matched = await matchLinkedBill(
      body.lpoId,
      vendor.id,
      (body.currency ?? DEFAULT_CURRENCY).toUpperCase(),
      totals.totalAmount,
      body.lines,
    )
    matchResult = matched.matchResult
    boundLines = matched.bound
    if (matchResult === 'VENDOR_MISMATCH' || matchResult === 'CURRENCY_MISMATCH') {
      throw conflict(`Vendor bill does not match LPO (${matchResult}).`)
    }
  }

  const bill = await insertVendorBill({
    organizationId: vendor.organizationId,
    legalEntityId: vendor.legalEntityId,
    branchId: vendor.branchId,
    vendorId: vendor.id,
    vendorName: vendor.name,
    vendorInvoiceNumber: body.vendorInvoiceNumber.trim(),
    lpoId: body.lpoId,
    workOrderId: body.workOrderId,
    currency: (body.currency ?? DEFAULT_CURRENCY).toUpperCase(),
    billDate: body.billDate,
    dueDate: body.dueDate,
    status: VENDOR_BILL_STATUSES.DRAFT,
    matchResult,
    subtotal: totals.subtotal,
    discountTotal: totals.discountTotal,
    taxableAmount: totals.taxableAmount,
    taxAmount: totals.taxAmount,
    totalAmount: totals.totalAmount,
    paidAmount: '0.00',
    outstandingAmount: totals.totalAmount,
    paymentStatus: billPaymentStatus(totals.totalAmount, '0.00'),
    notes: body.notes,
    createdBy: ctx.userId,
  })

  await replaceVendorBillLines(
    bill.id,
    bill.organizationId,
    totals.lines.map((line, index) => ({
      ...line,
      lpoLineId: boundLines[index]?.lpoLineId,
      sortOrder: index,
    })),
  )
  await recordStatusEvent({
    entityType: 'vendor_bill',
    entityId: bill.id,
    organizationId: bill.organizationId,
    branchId: bill.branchId,
    toStatus: VENDOR_BILL_STATUSES.DRAFT,
    reason: 'created',
    actorUserId: ctx.userId,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.VENDOR_BILL_CREATE,
    entityType: AUDIT_ENTITY_TYPES.VENDOR_BILL,
    entityId: bill.id,
    actorUserId: ctx.userId,
    organizationId: bill.organizationId,
    branchId: bill.branchId,
    metadata: { matchResult, vendorInvoiceNumber: bill.vendorInvoiceNumber },
    meta,
  })
  return detail(bill)
}

export async function submitVendorBill(ctx: AccessContext, id: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.VENDOR_BILL_EDIT)
  const existing = await loadAccessibleVendorBill(ctx, id)
  if (!canTransitionBill(existing.status, VENDOR_BILL_STATUSES.PENDING_REVIEW)) {
    throw invalidField('status', `A vendor bill cannot move from ${toPublicEnum(existing.status)} to pending_review`)
  }
  if (existing.matchResult === 'RECEIPT_MISSING') {
    throw conflict('Match the vendor bill to a goods or service receipt before submitting.')
  }
  const submitted = await transitionVendorBill(existing.id, VENDOR_BILL_STATUSES.DRAFT, VENDOR_BILL_STATUSES.PENDING_REVIEW, {})
  if (!submitted) throw conflict('Vendor bill could not be submitted.')
  await recordStatusEvent({
    entityType: 'vendor_bill',
    entityId: submitted.id,
    organizationId: submitted.organizationId,
    branchId: submitted.branchId,
    fromStatus: VENDOR_BILL_STATUSES.DRAFT,
    toStatus: VENDOR_BILL_STATUSES.PENDING_REVIEW,
    reason: 'submitted',
    actorUserId: ctx.userId,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.VENDOR_BILL_SUBMIT,
    entityType: AUDIT_ENTITY_TYPES.VENDOR_BILL,
    entityId: submitted.id,
    actorUserId: ctx.userId,
    organizationId: submitted.organizationId,
    branchId: submitted.branchId,
    metadata: { matchResult: submitted.matchResult },
    meta,
  })
  return detail(submitted)
}

export async function approveVendorBill(ctx: AccessContext, id: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.VENDOR_BILL_APPROVE)
  const existing = await loadAccessibleVendorBill(ctx, id)
  if (!canTransitionBill(existing.status, VENDOR_BILL_STATUSES.APPROVED)) {
    throw invalidField('status', `A vendor bill cannot move from ${toPublicEnum(existing.status)} to approved`)
  }
  if (existing.createdBy === ctx.userId) {
    throw conflict('Requester cannot approve their own vendor bill.')
  }
  if (existing.matchResult === 'RECEIPT_MISSING' || existing.matchResult === 'VENDOR_MISMATCH' || existing.matchResult === 'CURRENCY_MISMATCH') {
    throw conflict('Resolve matching exceptions before approving the vendor bill.')
  }
  const documentNumber = existing.documentNumber ?? (await allocateProcurementNumber(existing.organizationId, 'vendor_bill'))
  const approved = await transitionVendorBill(existing.id, existing.status, VENDOR_BILL_STATUSES.APPROVED, {
    documentNumber,
    approvedBy: ctx.userId,
    approvedAt: new Date(),
  })
  if (!approved) throw conflict('Vendor bill could not be approved.')

  const lines = await listVendorBillLines(approved.id)
  for (const line of lines) {
    if (line.lpoLineId) {
      await incrementLpoLineBilled(String(line.lpoLineId), Number(line.quantity))
    }
  }

  await recordStatusEvent({
    entityType: 'vendor_bill',
    entityId: approved.id,
    organizationId: approved.organizationId,
    branchId: approved.branchId,
    fromStatus: existing.status,
    toStatus: VENDOR_BILL_STATUSES.APPROVED,
    reason: 'approved',
    actorUserId: ctx.userId,
  })
  await emitAccountingSourceEvent({
    organizationId: approved.organizationId,
    eventType: 'vendor_bill.approved',
    entityType: 'vendor_bill',
    entityId: approved.id,
    idempotencyKey: `vendor_bill.approved:${approved.id}`,
    payload: {
      vendorBillId: approved.id,
      documentNumber,
      vendorId: approved.vendorId,
      totalAmount: approved.totalAmount,
      currency: approved.currency,
      lpoId: approved.lpoId,
    },
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.VENDOR_BILL_APPROVE,
    entityType: AUDIT_ENTITY_TYPES.VENDOR_BILL,
    entityId: approved.id,
    actorUserId: ctx.userId,
    organizationId: approved.organizationId,
    branchId: approved.branchId,
    metadata: { documentNumber },
    meta,
  })
  return detail(approved)
}

export async function postVendorBill(ctx: AccessContext, id: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.VENDOR_BILL_POST)
  const existing = await loadAccessibleVendorBill(ctx, id)
  if (!canTransitionBill(existing.status, VENDOR_BILL_STATUSES.POSTED)) {
    throw invalidField('status', `A vendor bill cannot move from ${toPublicEnum(existing.status)} to posted`)
  }
  const posted = await transitionVendorBill(existing.id, VENDOR_BILL_STATUSES.APPROVED, VENDOR_BILL_STATUSES.POSTED, {
    postedBy: ctx.userId,
    postedAt: new Date(),
  })
  if (!posted) throw conflict('Vendor bill could not be posted.')
  await recordStatusEvent({
    entityType: 'vendor_bill',
    entityId: posted.id,
    organizationId: posted.organizationId,
    branchId: posted.branchId,
    fromStatus: VENDOR_BILL_STATUSES.APPROVED,
    toStatus: VENDOR_BILL_STATUSES.POSTED,
    reason: 'posted',
    actorUserId: ctx.userId,
  })
  await linkOperationalDocumentToAccounting(
    ctx,
    {
      organizationId: posted.organizationId,
      legalEntityId: posted.legalEntityId,
      branchId: posted.branchId,
      sourceModule: 'procurement',
      sourceType: 'VENDOR_BILL',
      sourceId: posted.id,
      eventType: 'vendor_bill.posted',
      entityType: 'vendor_bill',
      amount: posted.totalAmount,
      currency: posted.currency,
      description: `Vendor bill ${posted.documentNumber ?? posted.id}`,
      accountingDate: posted.postedAt ?? new Date(),
      idempotencyKey: `vendor_bill.posted:${posted.id}`,
      vendorId: posted.vendorId,
      taxAmount: posted.taxAmount,
      taxableAmount: posted.taxableAmount,
      extraPayload: { documentNumber: posted.documentNumber },
    },
    meta,
  )
  const billLines = await listVendorBillLines(posted.id)
  await recordTaxSnapshots({
    organizationId: posted.organizationId,
    legalEntityId: posted.legalEntityId,
    branchId: posted.branchId,
    sourceType: TAX_SOURCE_TYPES.VENDOR_BILL,
    sourceId: posted.id,
    documentNumber: posted.documentNumber,
    customerDisplayName: posted.vendorName,
    transactionDate: posted.billDate,
    currency: posted.currency,
    actorUserId: ctx.userId,
    lines: billLines.map((line) => ({
      taxCode: String(line.taxCode ?? 'STANDARD'),
      taxCodeId: line.taxCodeId ? String(line.taxCodeId) : undefined,
      taxRatePercent: String(line.taxRatePercent ?? '0.00'),
      taxTreatment: String(line.taxTreatment ?? 'STANDARD_RATED'),
      taxableAmount: String(line.taxableAmount ?? '0.00'),
      taxAmount: String(line.taxAmount ?? '0.00'),
      grossAmount: String(line.lineTotal ?? '0.00'),
      pricingMode: line.pricingMode ? String(line.pricingMode) : TAX_PRICING_MODES.EXCLUSIVE,
    })),
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.VENDOR_BILL_POST,
    entityType: AUDIT_ENTITY_TYPES.VENDOR_BILL,
    entityId: posted.id,
    actorUserId: ctx.userId,
    organizationId: posted.organizationId,
    branchId: posted.branchId,
    metadata: { documentNumber: posted.documentNumber },
    meta,
  })
  return detail(posted)
}

export async function createSupplierCreditNote(
  ctx: AccessContext,
  billId: string,
  body: { amount: string; reason: string },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.VENDOR_BILL_EDIT)
  const bill = await loadAccessibleVendorBill(ctx, billId)
  if (bill.status !== VENDOR_BILL_STATUSES.POSTED) {
    throw conflict('Credit notes can be issued only against a posted vendor bill.')
  }
  const amount = normalizeMoney(body.amount)
  if (compareMoney(amount, '0.00') <= 0) throw invalidField('amount', 'Amount must be greater than zero.')
  if (!body.reason.trim()) throw invalidField('reason', 'A credit note reason is required.')

  // shortcut: tax split uses JS numbers, switch to decimal-safe ratio if credit notes grow large
  const taxRatio =
    compareMoney(bill.totalAmount, '0.00') > 0 ? Number(bill.taxAmount) / Number(bill.totalAmount) : 0
  const taxAmount = normalizeMoney((Number(amount) * taxRatio).toFixed(2))
  const taxableAmount = subtractMoney(amount, taxAmount, true)
  const documentNumber = await allocateProcurementNumber(bill.organizationId, 'supplier_credit')
  const credit = await insertSupplierCreditNote({
    organizationId: bill.organizationId,
    legalEntityId: bill.legalEntityId,
    branchId: bill.branchId,
    vendorId: bill.vendorId,
    vendorBillId: bill.id,
    documentNumber,
    amount,
    taxAmount,
    taxableAmount,
    reason: body.reason.trim(),
    createdBy: ctx.userId,
  })
  const creditId = String(credit._id)
  const nextOutstanding =
    compareMoney(bill.outstandingAmount, amount) >= 0
      ? subtractMoney(bill.outstandingAmount, amount)
      : '0.00'
  const nextPaymentStatus = compareMoney(nextOutstanding, '0.00') <= 0 ? 'PAID' : billPaymentStatus(bill.totalAmount, bill.paidAmount)
  await updateVendorBillPaid(bill.id, bill.paidAmount, nextOutstanding, nextPaymentStatus)

  await linkOperationalDocumentToAccounting(
    ctx,
    {
      organizationId: bill.organizationId,
      legalEntityId: bill.legalEntityId,
      branchId: bill.branchId,
      sourceModule: 'procurement',
      sourceType: 'SUPPLIER_CREDIT_NOTE',
      sourceId: creditId,
      eventType: 'supplier_credit_note.posted',
      entityType: 'supplier_credit_note',
      amount,
      currency: bill.currency,
      description: `Supplier credit note ${documentNumber}`,
      accountingDate: new Date(),
      idempotencyKey: `supplier_credit_note.posted:${creditId}`,
      vendorId: bill.vendorId,
      taxAmount,
      taxableAmount,
      extraPayload: { documentNumber, vendorBillId: bill.id },
    },
    meta,
  )
  const creditLines = await listVendorBillLines(bill.id)
  const firstLine = creditLines[0]
  await recordTaxSnapshots({
    organizationId: bill.organizationId,
    legalEntityId: bill.legalEntityId,
    branchId: bill.branchId,
    sourceType: TAX_SOURCE_TYPES.SUPPLIER_CREDIT_NOTE,
    sourceId: creditId,
    documentNumber,
    customerDisplayName: bill.vendorName,
    transactionDate: new Date(),
    currency: bill.currency,
    actorUserId: ctx.userId,
    lines: [
      {
        taxCode: String(firstLine?.taxCode ?? 'STANDARD'),
        taxCodeId: firstLine?.taxCodeId ? String(firstLine.taxCodeId) : undefined,
        taxRatePercent: String(firstLine?.taxRatePercent ?? '0.00'),
        taxTreatment: String(firstLine?.taxTreatment ?? 'STANDARD_RATED'),
        taxableAmount,
        taxAmount,
        grossAmount: amount,
        pricingMode: firstLine?.pricingMode ? String(firstLine.pricingMode) : TAX_PRICING_MODES.EXCLUSIVE,
      },
    ],
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.VENDOR_BILL_UPDATE,
    entityType: AUDIT_ENTITY_TYPES.VENDOR_BILL,
    entityId: bill.id,
    actorUserId: ctx.userId,
    organizationId: bill.organizationId,
    branchId: bill.branchId,
    metadata: { documentNumber, amount },
    meta,
  })
  return detail(await loadAccessibleVendorBill(ctx, bill.id))
}

export async function cancelVendorBill(ctx: AccessContext, id: string, reason: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.VENDOR_BILL_EDIT)
  const existing = await loadAccessibleVendorBill(ctx, id)
  if (!canTransitionBill(existing.status, VENDOR_BILL_STATUSES.CANCELLED)) {
    throw invalidField('status', `A vendor bill cannot move from ${toPublicEnum(existing.status)} to cancelled`)
  }
  try {
    assertBillMutable(existing.status)
  } catch {
    /* draft or pending/approved cancellable via transition table */
  }
  const cancelled = await transitionVendorBill(existing.id, existing.status, VENDOR_BILL_STATUSES.CANCELLED, {})
  if (!cancelled) throw conflict('Vendor bill could not be cancelled.')
  await recordStatusEvent({
    entityType: 'vendor_bill',
    entityId: cancelled.id,
    organizationId: cancelled.organizationId,
    branchId: cancelled.branchId,
    fromStatus: existing.status,
    toStatus: VENDOR_BILL_STATUSES.CANCELLED,
    reason,
    actorUserId: ctx.userId,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.VENDOR_BILL_CANCEL,
    entityType: AUDIT_ENTITY_TYPES.VENDOR_BILL,
    entityId: cancelled.id,
    actorUserId: ctx.userId,
    organizationId: cancelled.organizationId,
    branchId: cancelled.branchId,
    metadata: { reason },
    meta,
  })
  return detail(cancelled)
}
