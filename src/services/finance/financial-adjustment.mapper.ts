import { toPublicEnum } from '../../constants/vehicles.js'
import type { FinancialAdjustmentRecord } from '../../repositories/finance/financial-adjustment.repository.js'

function iso(value?: Date): string | undefined {
  return value ? value.toISOString() : undefined
}

function idOf(value: unknown): string {
  if (value && typeof value === 'object' && 'toString' in value) return String(value)
  return String(value ?? '')
}

export function toAdjustmentResource(row: FinancialAdjustmentRecord) {
  return {
    id: row.id,
    organizationId: row.organizationId,
    legalEntityId: row.legalEntityId,
    branchId: row.branchId,
    adjustmentNumber: row.adjustmentNumber,
    adjustmentType: toPublicEnum(row.adjustmentType),
    adjustmentDirection: toPublicEnum(row.adjustmentDirection),
    sourceModule: toPublicEnum(row.sourceModule),
    sourceType: toPublicEnum(row.sourceType),
    sourceId: row.sourceId,
    originalDocumentType: row.originalDocumentType,
    originalDocumentId: row.originalDocumentId,
    originalDocumentNumber: row.originalDocumentNumber,
    issuedDocumentType: row.issuedDocumentType,
    issuedDocumentId: row.issuedDocumentId,
    issuedDocumentNumber: row.issuedDocumentNumber,
    customerId: row.customerId,
    customerName: row.customerDisplayName,
    supplierId: row.supplierId,
    supplierName: row.supplierDisplayName,
    contractId: row.contractId,
    vehicleId: row.vehicleId,
    currency: row.currency,
    reasonCode: row.adjustmentReasonCode,
    description: row.adjustmentDescription,
    subtotal: row.subtotal,
    discountAmount: row.discountAmount,
    taxableAmount: row.taxableAmount,
    vatAmount: row.vatAmount,
    totalAmount: row.totalAmount,
    allocatedAmount: row.allocatedAmount,
    remainingAmount: row.remainingAmount,
    status: toPublicEnum(row.status),
    approvalStatus: toPublicEnum(row.approvalStatus),
    postingStatus: toPublicEnum(row.postingStatus),
    taxStatus: toPublicEnum(row.taxStatus),
    aspStatus: toPublicEnum(row.aspStatus),
    allocationStatus: toPublicEnum(row.allocationStatus),
    supplierAcknowledgementStatus: row.supplierAcknowledgementStatus
      ? toPublicEnum(row.supplierAcknowledgementStatus)
      : undefined,
    vatDeadlineAt: iso(row.vatDeadlineAt),
    notes: row.notes,
    accountingJournalId: row.accountingJournalId,
    refundId: row.refundId,
    createdBy: row.createdBy,
    issuedAt: iso(row.issuedAt),
    postedAt: iso(row.postedAt),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

export function toAdjustmentDetail(
  row: FinancialAdjustmentRecord,
  extras: {
    lines: Array<Record<string, unknown>>
    approvals: Array<Record<string, unknown>>
    allocations: Array<Record<string, unknown>>
    customerCredit?: { availableAmount: string; reservedAmount: string }
  },
) {
  return {
    ...toAdjustmentResource(row),
    lines: extras.lines.map((line) => ({
      id: idOf(line._id),
      originalInvoiceLineId: line.originalInvoiceLineId ? idOf(line.originalInvoiceLineId) : undefined,
      description: String(line.description),
      quantity: Number(line.quantity),
      unitPrice: String(line.unitPrice),
      originalLineAmount: line.originalLineAmount ? String(line.originalLineAmount) : undefined,
      previouslyCreditedAmount: line.previouslyCreditedAmount ? String(line.previouslyCreditedAmount) : '0.00',
      currentCreditAmount: line.currentCreditAmount ? String(line.currentCreditAmount) : String(line.totalAmount),
      taxableAmount: String(line.taxableAmount),
      vatRate: String(line.vatRate ?? '0.00'),
      vatCategory: line.vatCategory ? String(line.vatCategory) : undefined,
      vatAmount: String(line.vatAmount),
      totalAmount: String(line.totalAmount),
      taxTreatment: line.taxTreatment ? String(line.taxTreatment) : undefined,
    })),
    approvals: extras.approvals.map((item) => ({
      id: idOf(item._id),
      approvalLevel: Number(item.approvalLevel),
      approvalStatus: toPublicEnum(String(item.approvalStatus)),
      action: item.action ? String(item.action) : undefined,
      comments: item.comments ? String(item.comments) : undefined,
      actorUserId: item.actorUserId ? idOf(item.actorUserId) : undefined,
      createdAt: iso(item.createdAt as Date),
    })),
    allocations: extras.allocations.map((item) => ({
      id: idOf(item._id),
      targetDocumentType: String(item.targetDocumentType),
      targetDocumentId: idOf(item.targetDocumentId),
      targetDocumentNumber: item.targetDocumentNumber ? String(item.targetDocumentNumber) : undefined,
      allocatedAmount: String(item.allocatedAmount),
      allocationDate: iso(item.allocationDate as Date),
      allocationStatus: String(item.allocationStatus),
    })),
    customerCredit: extras.customerCredit,
  }
}
