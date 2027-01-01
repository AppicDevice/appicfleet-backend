import { toPublicEnum } from '../../constants/vehicles.js'
import { addMoney } from '../../utils/money.js'
import { invoiceCollectionStatus, invoicePaymentStatus } from './finance-rules.js'
import type {
  CreditNoteRecord,
  DebitNoteRecord,
  DepositRecord,
  InvoiceLineRecord,
  InvoiceRecord,
  PaymentRecord,
  ReceiptRecord,
} from '../../repositories/finance/finance.repository.js'

function iso(value?: Date | string | null): string | undefined {
  if (!value) return undefined
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString()
}

function isoRequired(value: Date | string | null | undefined): string {
  const formatted = iso(value)
  if (!formatted) throw new Error('Payment date is invalid.')
  return formatted
}

function idOf(value: unknown): string {
  if (value && typeof value === 'object' && 'toString' in value) return String(value)
  return String(value ?? '')
}

function moneyOf(value: unknown, fallback = '0.00'): string {
  if (value == null || value === '') return fallback
  return String(value)
}

export function toInvoiceResource(invoice: InvoiceRecord) {
  return {
    id: invoice.id,
    documentNumber: invoice.documentNumber,
    organizationId: invoice.organizationId,
    legalEntityId: invoice.legalEntityId,
    branchId: invoice.branchId,
    customerId: invoice.customerId,
    customerName: invoice.customerDisplayName,
    customerPhone: invoice.customerPhone,
    customerTrn: invoice.customerTrn,
    contractId: invoice.contractId,
    currency: invoice.currency,
    documentDate: iso(invoice.documentDate) ?? iso(invoice.createdAt) ?? new Date(0).toISOString(),
    dueDate: iso(invoice.dueDate) ?? iso(invoice.documentDate) ?? new Date(0).toISOString(),
    status: toPublicEnum(invoice.status),
    collectionStatus: toPublicEnum(invoiceCollectionStatus(invoice)),
    paymentStatus: toPublicEnum(
      invoicePaymentStatus(invoice.totalAmount, invoice.paidAmount, invoice.outstandingAmount),
    ),
    subtotal: moneyOf(invoice.subtotal),
    discountTotal: moneyOf(invoice.discountTotal),
    taxableAmount: moneyOf(invoice.taxableAmount),
    taxAmount: moneyOf(invoice.taxAmount),
    totalAmount: moneyOf(invoice.totalAmount),
    paidAmount: moneyOf(invoice.paidAmount),
    creditedAmount: moneyOf(invoice.creditedAmount),
    outstandingAmount: moneyOf(invoice.outstandingAmount),
    notes: invoice.notes,
    postedAt: iso(invoice.postedAt),
    voidedAt: iso(invoice.voidedAt),
    accountingJournalId: invoice.accountingJournalId,
    contractNumber: invoice.contractNumber,
    vehiclePlate: invoice.vehiclePlate,
    vehicleName: invoice.vehicleName,
    rentalStartsAt: iso(invoice.rentalStartsAt),
    rentalEndsAt: iso(invoice.rentalEndsAt),
    rentalDays: invoice.rentalDays != null && Number.isFinite(Number(invoice.rentalDays)) ? Number(invoice.rentalDays) : undefined,
    finesTotal: invoice.finesTotal ? moneyOf(invoice.finesTotal) : undefined,
    source: invoice.source ? toPublicEnum(invoice.source) : undefined,
    kind: invoice.kind ? toPublicEnum(invoice.kind) : undefined,
    createdAt: iso(invoice.createdAt) ?? new Date(0).toISOString(),
    updatedAt: iso(invoice.updatedAt) ?? iso(invoice.createdAt) ?? new Date(0).toISOString(),
  }
}

export function toInvoiceLineResource(line: InvoiceLineRecord) {
  const quantity = Number(line.quantity)
  const sortOrder = Number(line.sortOrder)
  return {
    id: line.id,
    description: line.description || 'Line',
    quantity: Number.isFinite(quantity) ? quantity : 1,
    unitPrice: moneyOf(line.unitPrice),
    discountAmount: moneyOf(line.discountAmount),
    taxRatePercent: moneyOf(line.taxRatePercent),
    taxCode: line.taxCode,
    taxCodeId: line.taxCodeId,
    taxCodeName: line.taxCodeName,
    taxDescription: line.taxDescription,
    taxTreatment: line.taxTreatment ? toPublicEnum(line.taxTreatment) : undefined,
    taxCategory: line.taxCategory,
    taxRuleVersion: line.taxRuleVersion,
    pricingMode: line.pricingMode ? toPublicEnum(line.pricingMode) : undefined,
    lineSubtotal: moneyOf(line.lineSubtotal),
    taxableAmount: moneyOf(line.taxableAmount),
    taxAmount: moneyOf(line.taxAmount),
    lineTotal: moneyOf(line.lineTotal),
    sourceType: line.sourceType ? toPublicEnum(line.sourceType) : 'manual',
    sourceId: line.sourceId,
    sortOrder: Number.isFinite(sortOrder) ? sortOrder : 0,
  }
}

function buildTaxSummary(lines: InvoiceLineRecord[]) {
  const byKey = new Map<
    string,
    { taxCode: string; taxRatePercent: string; taxTreatment?: string; taxableAmount: string; taxAmount: string }
  >()
  for (const line of lines) {
    const taxCode = line.taxCode?.trim() ? line.taxCode.trim().toUpperCase() : 'UNCODED'
    const key = `${taxCode}|${line.taxRatePercent}|${line.taxTreatment ?? ''}`
    const current = byKey.get(key) ?? {
      taxCode,
      taxRatePercent: moneyOf(line.taxRatePercent),
      taxTreatment: line.taxTreatment ? toPublicEnum(line.taxTreatment) : undefined,
      taxableAmount: '0.00',
      taxAmount: '0.00',
    }
    byKey.set(key, {
      ...current,
      taxableAmount: addMoney(current.taxableAmount, moneyOf(line.taxableAmount)),
      taxAmount: addMoney(current.taxAmount, moneyOf(line.taxAmount)),
    })
  }
  return [...byKey.values()]
}

export function toInvoiceDetail(
  invoice: InvoiceRecord,
  lines: InvoiceLineRecord[],
  history: Array<Record<string, unknown>>,
  allocations: Array<Record<string, unknown>>,
  pdfHistory: Array<{
    id: string
    reason: string
    originalFilename: string
    byteSize: number
    mimeType: string
    createdAt: string
  }> = [],
) {
  return {
    ...toInvoiceResource(invoice),
    lines: lines.map(toInvoiceLineResource),
    taxSummary: buildTaxSummary(lines),
    allocations: allocations.map((row) => ({
      id: idOf(row._id),
      paymentId: idOf(row.paymentId),
      amount: moneyOf(row.amount),
      createdAt: iso(row.createdAt as Date),
    })),
    history: history.map((row) => ({
      id: idOf(row._id),
      fromStatus: row.fromStatus ? toPublicEnum(String(row.fromStatus)) : undefined,
      toStatus: toPublicEnum(String(row.toStatus)),
      reason: row.reason ? String(row.reason) : undefined,
      actorUserId: idOf(row.actorUserId),
      createdAt: iso(row.createdAt as Date),
    })),
    pdfHistory,
  }
}

export function toPaymentResource(payment: PaymentRecord) {
  return {
    id: payment.id,
    paymentNumber: payment.paymentNumber,
    organizationId: payment.organizationId,
    legalEntityId: payment.legalEntityId,
    branchId: payment.branchId,
    customerId: payment.customerId,
    customerName: payment.customerDisplayName,
    currency: payment.currency,
    amount: payment.amount,
    allocatedAmount: payment.allocatedAmount,
    unallocatedAmount: payment.unallocatedAmount,
    method: payment.method ? toPublicEnum(payment.method) : payment.method,
    paymentDate: isoRequired(payment.paymentDate),
    status: payment.status ? toPublicEnum(payment.status) : payment.status,
    externalReference: payment.externalReference,
    provider: payment.provider,
    notes: payment.notes,
    completedAt: iso(payment.completedAt),
    reversedAt: iso(payment.reversedAt),
    accountingJournalId: payment.accountingJournalId,
    createdAt: isoRequired(payment.createdAt),
    updatedAt: isoRequired(payment.updatedAt),
  }
}

export function toPaymentDetail(
  payment: PaymentRecord,
  allocations: Array<Record<string, unknown>>,
  receipt: ReceiptRecord | null,
  history: Array<Record<string, unknown>>,
) {
  return {
    ...toPaymentResource(payment),
    allocations: allocations.map((row) => ({
      id: idOf(row._id),
      invoiceId: idOf(row.invoiceId),
      invoiceNumber: row.invoiceNumber ? String(row.invoiceNumber) : undefined,
      amount: String(row.amount),
      createdAt: iso(row.createdAt as Date),
    })),
    receipt: receipt ? toReceiptResource(receipt) : null,
    history: history.map((row) => ({
      id: idOf(row._id),
      fromStatus: row.fromStatus ? toPublicEnum(String(row.fromStatus)) : undefined,
      toStatus: toPublicEnum(String(row.toStatus)),
      reason: row.reason ? String(row.reason) : undefined,
      createdAt: iso(row.createdAt as Date),
    })),
  }
}

export function toReceiptResource(receipt: ReceiptRecord) {
  return {
    id: receipt.id,
    receiptNumber: receipt.receiptNumber,
    organizationId: receipt.organizationId,
    legalEntityId: receipt.legalEntityId,
    branchId: receipt.branchId,
    paymentId: receipt.paymentId,
    customerId: receipt.customerId,
    customerName: receipt.customerDisplayName,
    currency: receipt.currency,
    amount: receipt.amount,
    method: toPublicEnum(receipt.method),
    issuedAt: receipt.issuedAt.toISOString(),
    status: toPublicEnum(receipt.status),
    notes: receipt.notes,
    createdAt: receipt.createdAt.toISOString(),
    updatedAt: receipt.updatedAt.toISOString(),
  }
}

function noteLines(rows: Array<Record<string, unknown>>) {
  return rows.map((row) => ({
    id: idOf(row._id),
    description: String(row.description),
    quantity: Number(row.quantity),
    unitPrice: String(row.unitPrice),
    discountAmount: String(row.discountAmount),
    taxRatePercent: String(row.taxRatePercent),
    taxCode: row.taxCode ? String(row.taxCode) : undefined,
    taxTreatment: row.taxTreatment ? toPublicEnum(String(row.taxTreatment)) : undefined,
    pricingMode: row.pricingMode ? toPublicEnum(String(row.pricingMode)) : undefined,
    lineSubtotal: String(row.lineSubtotal),
    taxableAmount: String(row.taxableAmount),
    taxAmount: String(row.taxAmount),
    lineTotal: String(row.lineTotal),
    sortOrder: Number(row.sortOrder),
  }))
}

export function toCreditNoteResource(note: CreditNoteRecord) {
  return {
    id: note.id,
    documentNumber: note.documentNumber,
    organizationId: note.organizationId,
    legalEntityId: note.legalEntityId,
    branchId: note.branchId,
    customerId: note.customerId,
    customerName: note.customerDisplayName,
    invoiceId: note.invoiceId,
    contractId: note.contractId,
    currency: note.currency,
    documentDate: note.documentDate.toISOString(),
    reason: note.reason,
    status: toPublicEnum(note.status),
    subtotal: note.subtotal,
    discountTotal: note.discountTotal,
    taxableAmount: note.taxableAmount,
    taxAmount: note.taxAmount,
    totalAmount: note.totalAmount,
    notes: note.notes,
    postedAt: iso(note.postedAt),
    accountingJournalId: note.accountingJournalId,
    createdAt: note.createdAt.toISOString(),
    updatedAt: note.updatedAt.toISOString(),
  }
}

export function toCreditNoteDetail(note: CreditNoteRecord, lines: Array<Record<string, unknown>>, history: Array<Record<string, unknown>>) {
  return {
    ...toCreditNoteResource(note),
    lines: noteLines(lines),
    history: history.map((row) => ({
      id: idOf(row._id),
      fromStatus: row.fromStatus ? toPublicEnum(String(row.fromStatus)) : undefined,
      toStatus: toPublicEnum(String(row.toStatus)),
      reason: row.reason ? String(row.reason) : undefined,
      createdAt: iso(row.createdAt as Date),
    })),
  }
}

export function toDebitNoteResource(note: DebitNoteRecord) {
  return {
    id: note.id,
    documentNumber: note.documentNumber,
    organizationId: note.organizationId,
    legalEntityId: note.legalEntityId,
    branchId: note.branchId,
    customerId: note.customerId,
    customerName: note.customerDisplayName,
    invoiceId: note.invoiceId,
    contractId: note.contractId,
    currency: note.currency,
    documentDate: note.documentDate.toISOString(),
    reason: note.reason,
    status: toPublicEnum(note.status),
    subtotal: note.subtotal,
    discountTotal: note.discountTotal,
    taxableAmount: note.taxableAmount,
    taxAmount: note.taxAmount,
    totalAmount: note.totalAmount,
    notes: note.notes,
    postedAt: iso(note.postedAt),
    accountingJournalId: note.accountingJournalId,
    createdAt: note.createdAt.toISOString(),
    updatedAt: note.updatedAt.toISOString(),
  }
}

export function toDebitNoteDetail(note: DebitNoteRecord, lines: Array<Record<string, unknown>>, history: Array<Record<string, unknown>>) {
  return {
    ...toDebitNoteResource(note),
    lines: noteLines(lines),
    history: history.map((row) => ({
      id: idOf(row._id),
      fromStatus: row.fromStatus ? toPublicEnum(String(row.fromStatus)) : undefined,
      toStatus: toPublicEnum(String(row.toStatus)),
      reason: row.reason ? String(row.reason) : undefined,
      createdAt: iso(row.createdAt as Date),
    })),
  }
}

export function toDepositResource(deposit: DepositRecord) {
  return {
    id: deposit.id,
    depositNumber: deposit.depositNumber,
    organizationId: deposit.organizationId,
    legalEntityId: deposit.legalEntityId,
    branchId: deposit.branchId,
    customerId: deposit.customerId,
    customerName: deposit.customerDisplayName,
    contractId: deposit.contractId,
    currency: deposit.currency,
    amount: deposit.amount,
    appliedAmount: deposit.appliedAmount,
    releasedAmount: deposit.releasedAmount,
    remainingAmount: deposit.remainingAmount,
    status: toPublicEnum(deposit.status),
    liabilityKind: toPublicEnum(deposit.liabilityKind),
    paymentId: deposit.paymentId,
    heldAt: deposit.heldAt.toISOString(),
    releasedAt: iso(deposit.releasedAt),
    notes: deposit.notes,
    accountingJournalId: deposit.accountingJournalId,
    createdAt: deposit.createdAt.toISOString(),
    updatedAt: deposit.updatedAt.toISOString(),
  }
}

export function toDepositDetail(deposit: DepositRecord, events: Array<Record<string, unknown>>) {
  return {
    ...toDepositResource(deposit),
    events: events.map((row) => ({
      id: idOf(row._id),
      kind: toPublicEnum(String(row.kind)),
      amount: String(row.amount),
      invoiceId: row.invoiceId ? idOf(row.invoiceId) : undefined,
      reason: row.reason ? String(row.reason) : undefined,
      createdAt: iso(row.createdAt as Date),
    })),
  }
}
