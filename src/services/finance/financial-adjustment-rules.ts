import {
  ADJUSTMENT_STATUSES,
  ADJUSTMENT_TRANSITIONS,
  ADJUSTMENT_TYPES,
  DEFAULT_APPROVAL_THRESHOLDS,
  type AdjustmentStatus,
  type AdjustmentType,
} from '../../constants/financial-adjustments.js'
import { ROLES, type Role } from '../../constants/roles.js'
import { addMoney, compareMoney, isZeroMoney, normalizeMoney, prorateMoney, subtractMoney } from '../../utils/money.js'

export function canTransitionAdjustment(from: AdjustmentStatus, to: AdjustmentStatus): boolean {
  return ADJUSTMENT_TRANSITIONS[from].includes(to)
}

export function isIssuedImmutable(status: AdjustmentStatus): boolean {
  return (
    status === ADJUSTMENT_STATUSES.ISSUED ||
    status === ADJUSTMENT_STATUSES.POSTED ||
    status === ADJUSTMENT_STATUSES.PARTIALLY_ALLOCATED ||
    status === ADJUSTMENT_STATUSES.FULLY_ALLOCATED
  )
}

export function remainingCreditable(originalAmount: string, previouslyCredited: string): string {
  if (compareMoney(previouslyCredited, originalAmount) >= 0) return '0.00'
  return subtractMoney(originalAmount, previouslyCredited)
}

export function assertCreditWithinCapacity(currentCredit: string, remaining: string): void {
  const requested = normalizeMoney(currentCredit)
  const available = normalizeMoney(remaining)
  if (compareMoney(requested, '0.00') <= 0) {
    throw new Error('Credit amount must be greater than zero.')
  }
  if (compareMoney(requested, available) > 0) {
    throw new Error(`Credit cannot exceed remaining creditable amount (${available}).`)
  }
}

/** Split an inclusive credit total into taxable amount and VAT using the original line rate. */
export function splitInclusiveCredit(total: string, taxRatePercent: string): {
  taxableAmount: string
  vatAmount: string
  totalAmount: string
} {
  const gross = normalizeMoney(total)
  if (isZeroMoney(taxRatePercent) || isZeroMoney(gross)) {
    return { taxableAmount: gross, vatAmount: '0.00', totalAmount: gross }
  }
  const taxableAmount = prorateMoney(gross, '100.00', addMoney('100.00', normalizeMoney(taxRatePercent)))
  return {
    taxableAmount,
    vatAmount: subtractMoney(gross, taxableAmount),
    totalAmount: gross,
  }
}

export function creditLineExceedsRemaining(requestedTotal: string, remaining: string): boolean {
  return compareMoney(normalizeMoney(requestedTotal), normalizeMoney(remaining)) > 0
}

export function outstandingAfterCredit(outstanding: string, creditTotal: string): {
  outstandingAmount: string
  customerCreditAmount: string
} {
  if (compareMoney(outstanding, creditTotal) >= 0) {
    return { outstandingAmount: subtractMoney(outstanding, creditTotal), customerCreditAmount: '0.00' }
  }
  return {
    outstandingAmount: '0.00',
    customerCreditAmount: subtractMoney(creditTotal, outstanding),
  }
}

export function allocationStatus(total: string, allocated: string): 'UNALLOCATED' | 'PARTIALLY_ALLOCATED' | 'FULLY_ALLOCATED' {
  if (isZeroMoney(allocated)) return 'UNALLOCATED'
  if (compareMoney(allocated, total) >= 0) return 'FULLY_ALLOCATED'
  return 'PARTIALLY_ALLOCATED'
}

export function nextAllocation(total: string, alreadyAllocated: string, requestAmount: string): {
  allocatedAmount: string
  remainingAmount: string
} {
  const remaining = remainingCreditable(total, alreadyAllocated)
  if (compareMoney(requestAmount, remaining) > 0) {
    throw new Error(`Allocation cannot exceed remaining credit (${remaining}).`)
  }
  const allocatedAmount = addMoney(alreadyAllocated, requestAmount)
  return { allocatedAmount, remainingAmount: remainingCreditable(total, allocatedAmount) }
}

export function documentTypeForAdjustment(type: AdjustmentType): {
  issuedDocumentType: string
  usesCustomerDebitNote: boolean
  usesAdditionalTaxInvoice: boolean
} {
  if (type === ADJUSTMENT_TYPES.ADDITIONAL_TAX_INVOICE) {
    return { issuedDocumentType: 'invoice', usesCustomerDebitNote: false, usesAdditionalTaxInvoice: true }
  }
  if (type === ADJUSTMENT_TYPES.CUSTOMER_DEBIT_NOTE) {
    return { issuedDocumentType: 'debit_note', usesCustomerDebitNote: true, usesAdditionalTaxInvoice: false }
  }
  if (
    type === ADJUSTMENT_TYPES.CUSTOMER_CREDIT_NOTE ||
    type === ADJUSTMENT_TYPES.PARTIAL_INVOICE_REVERSAL ||
    type === ADJUSTMENT_TYPES.FULL_INVOICE_REVERSAL ||
    type === ADJUSTMENT_TYPES.INVOICE_CORRECTION
  ) {
    return { issuedDocumentType: 'credit_note', usesCustomerDebitNote: false, usesAdditionalTaxInvoice: false }
  }
  if (type === ADJUSTMENT_TYPES.SUPPLIER_CREDIT_NOTE || type === ADJUSTMENT_TYPES.SUPPLIER_DEBIT_NOTE) {
    return { issuedDocumentType: 'supplier_adjustment', usesCustomerDebitNote: false, usesAdditionalTaxInvoice: false }
  }
  return { issuedDocumentType: 'adjustment_request', usesCustomerDebitNote: false, usesAdditionalTaxInvoice: false }
}

/**
 * UAE VAT: additional taxable consideration requires a supplementary tax invoice.
 * A customer debit note is not a legal substitute.
 */
export function requiresAdditionalTaxInvoice(input: {
  additionalTaxableConsideration: boolean
  jurisdiction?: string
}): boolean {
  return input.additionalTaxableConsideration
}

/** Admin and Branch Manager (Finance Manager) submissions skip the approval queue. */
export function creatorSkipsAdjustmentApproval(role: Role | string | undefined): boolean {
  const normalized = String(role ?? '').toUpperCase()
  return normalized === ROLES.SUPER_ADMIN || normalized === ROLES.ADMIN || normalized === ROLES.MANAGER
}

export function approvalLevelsForAmount(amount: string, fullReversal: boolean): number {
  if (fullReversal) return Math.max(1, 1)
  for (const band of DEFAULT_APPROVAL_THRESHOLDS) {
    if (band.maxAmount == null || compareMoney(amount, band.maxAmount) <= 0) return band.levels
  }
  return 2
}

export function customerDebitNoteAllowedAsTaxDocument(): boolean {
  return false
}

export function vatSplitAvailable(taxAmount: string): boolean {
  return compareMoney(taxAmount, '0.00') > 0
}
