/**
 * Central financial adjustment engine.
 * Stored UPPERCASE; API responses use lowercase via toPublicEnum.
 * Existing credit/debit note DRAFT→POSTED documents remain the issued tax documents.
 */

export const ADJUSTMENT_TYPES = {
  CUSTOMER_CREDIT_NOTE: 'CUSTOMER_CREDIT_NOTE',
  CUSTOMER_DEBIT_NOTE: 'CUSTOMER_DEBIT_NOTE',
  ADDITIONAL_TAX_INVOICE: 'ADDITIONAL_TAX_INVOICE',
  SUPPLIER_DEBIT_NOTE: 'SUPPLIER_DEBIT_NOTE',
  SUPPLIER_CREDIT_NOTE: 'SUPPLIER_CREDIT_NOTE',
  ADJUSTMENT_REQUEST: 'ADJUSTMENT_REQUEST',
  INVOICE_CORRECTION: 'INVOICE_CORRECTION',
  PARTIAL_INVOICE_REVERSAL: 'PARTIAL_INVOICE_REVERSAL',
  FULL_INVOICE_REVERSAL: 'FULL_INVOICE_REVERSAL',
} as const
export type AdjustmentType = (typeof ADJUSTMENT_TYPES)[keyof typeof ADJUSTMENT_TYPES]

export const ADJUSTMENT_DIRECTIONS = {
  CREDIT: 'CREDIT',
  DEBIT: 'DEBIT',
} as const
export type AdjustmentDirection = (typeof ADJUSTMENT_DIRECTIONS)[keyof typeof ADJUSTMENT_DIRECTIONS]

export const ADJUSTMENT_STATUSES = {
  REQUESTED: 'REQUESTED',
  DRAFT: 'DRAFT',
  PENDING_APPROVAL: 'PENDING_APPROVAL',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED',
  ISSUED: 'ISSUED',
  POSTED: 'POSTED',
  PARTIALLY_ALLOCATED: 'PARTIALLY_ALLOCATED',
  FULLY_ALLOCATED: 'FULLY_ALLOCATED',
  CANCELLED: 'CANCELLED',
} as const
export type AdjustmentStatus = (typeof ADJUSTMENT_STATUSES)[keyof typeof ADJUSTMENT_STATUSES]

export const ADJUSTMENT_APPROVAL_STATUSES = {
  NOT_REQUIRED: 'NOT_REQUIRED',
  PENDING: 'PENDING',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED',
  CLARIFICATION_REQUESTED: 'CLARIFICATION_REQUESTED',
} as const
export type AdjustmentApprovalStatus =
  (typeof ADJUSTMENT_APPROVAL_STATUSES)[keyof typeof ADJUSTMENT_APPROVAL_STATUSES]

export const ADJUSTMENT_POSTING_STATUSES = {
  UNPOSTED: 'UNPOSTED',
  POSTED: 'POSTED',
  FAILED: 'FAILED',
} as const

export const ADJUSTMENT_TAX_STATUSES = {
  NOT_ASSESSED: 'NOT_ASSESSED',
  SNAPSHOTTED: 'SNAPSHOTTED',
  NOT_APPLICABLE: 'NOT_APPLICABLE',
} as const

export const ADJUSTMENT_ASP_STATUSES = {
  NOT_REQUIRED: 'NOT_REQUIRED',
  PENDING: 'PENDING',
  SUBMITTED: 'SUBMITTED',
  ACCEPTED: 'ACCEPTED',
  REJECTED: 'REJECTED',
  FAILED: 'FAILED',
  RETRY_PENDING: 'RETRY_PENDING',
} as const

export const ADJUSTMENT_ALLOCATION_STATUSES = {
  UNALLOCATED: 'UNALLOCATED',
  PARTIALLY_ALLOCATED: 'PARTIALLY_ALLOCATED',
  FULLY_ALLOCATED: 'FULLY_ALLOCATED',
} as const

export const ADJUSTMENT_SOURCE_TYPES = {
  SALES_INVOICE: 'SALES_INVOICE',
  PURCHASE_INVOICE: 'PURCHASE_INVOICE',
  RENTAL_CONTRACT: 'RENTAL_CONTRACT',
  CONTRACT_EXTENSION: 'CONTRACT_EXTENSION',
  VEHICLE_REPLACEMENT: 'VEHICLE_REPLACEMENT',
  CONTRACT_CANCELLATION: 'CONTRACT_CANCELLATION',
  EARLY_VEHICLE_RETURN: 'EARLY_VEHICLE_RETURN',
  RESERVATION_CANCELLATION: 'RESERVATION_CANCELLATION',
  VEHICLE_HANDOVER: 'VEHICLE_HANDOVER',
  VEHICLE_RETURN: 'VEHICLE_RETURN',
  DAMAGE_ASSESSMENT: 'DAMAGE_ASSESSMENT',
  TRAFFIC_FINE: 'TRAFFIC_FINE',
  SALIK: 'SALIK',
  DARB: 'DARB',
  FUEL_CHARGE: 'FUEL_CHARGE',
  MILEAGE_CHARGE: 'MILEAGE_CHARGE',
  PROTECTION_ADDON: 'PROTECTION_ADDON',
  SECURITY_DEPOSIT: 'SECURITY_DEPOSIT',
  INSURANCE: 'INSURANCE',
  MAINTENANCE: 'MAINTENANCE',
  PROCUREMENT: 'PROCUREMENT',
  EMPLOYEE_EXPENSE: 'EMPLOYEE_EXPENSE',
  INVESTOR_SETTLEMENT: 'INVESTOR_SETTLEMENT',
  SUBSCRIPTION_BILLING: 'SUBSCRIPTION_BILLING',
  MANUAL_FINANCE: 'MANUAL_FINANCE',
} as const
export type AdjustmentSourceType = (typeof ADJUSTMENT_SOURCE_TYPES)[keyof typeof ADJUSTMENT_SOURCE_TYPES]

export const ADJUSTMENT_SOURCE_MODULES = {
  FINANCE: 'FINANCE',
  CONTRACTS: 'CONTRACTS',
  BOOKINGS: 'BOOKINGS',
  CHARGES: 'CHARGES',
  PROCUREMENT: 'PROCUREMENT',
  FLEET: 'FLEET',
  CRM: 'CRM',
  INVESTORS: 'INVESTORS',
  PLATFORM: 'PLATFORM',
  PAYROLL: 'PAYROLL',
  MANUAL: 'MANUAL',
} as const

export const DEFAULT_ADJUSTMENT_REASONS = [
  { code: 'EARLY_VEHICLE_RETURN', name: 'Early vehicle return', requiresApproval: true },
  { code: 'VEHICLE_REPLACEMENT', name: 'Vehicle replacement', requiresApproval: false },
  { code: 'RENTAL_RATE_CORRECTION', name: 'Rental rate correction', requiresApproval: true },
  { code: 'INCORRECT_INVOICE_AMOUNT', name: 'Incorrect invoice amount', requiresApproval: true },
  { code: 'DUPLICATE_CHARGE', name: 'Duplicate charge', requiresApproval: true },
  { code: 'FINE_CANCELLATION', name: 'Fine cancellation', requiresApproval: true },
  { code: 'INCORRECT_FINE_ASSIGNMENT', name: 'Incorrect fine assignment', requiresApproval: true },
  { code: 'SALIK_CORRECTION', name: 'Salik correction', requiresApproval: true },
  { code: 'DARB_CORRECTION', name: 'Darb correction', requiresApproval: true },
  { code: 'DAMAGE_CHARGE_CORRECTION', name: 'Damage charge correction', requiresApproval: true },
  { code: 'FUEL_CHARGE_CORRECTION', name: 'Fuel charge correction', requiresApproval: true },
  { code: 'MILEAGE_CORRECTION', name: 'Mileage correction', requiresApproval: true },
  { code: 'BOOKING_CANCELLATION', name: 'Booking cancellation', requiresApproval: true },
  { code: 'CONTRACT_CANCELLATION', name: 'Contract cancellation', requiresApproval: true },
  { code: 'APPROVED_DISCOUNT', name: 'Approved discount', requiresApproval: true },
  { code: 'SUPPLIER_OVERCHARGE', name: 'Supplier overcharge', requiresApproval: true },
  { code: 'PURCHASE_RETURN', name: 'Purchase return', requiresApproval: true },
  { code: 'MAINTENANCE_CORRECTION', name: 'Maintenance correction', requiresApproval: true },
  { code: 'INSURANCE_ADJUSTMENT', name: 'Insurance adjustment', requiresApproval: true },
  { code: 'SUBSCRIPTION_ADJUSTMENT', name: 'Subscription adjustment', requiresApproval: true },
  { code: 'OTHER', name: 'Other', requiresApproval: true },
] as const

/** Starting approval thresholds in AED. Configurable per organization; not a legal rule. */
export const DEFAULT_APPROVAL_THRESHOLDS = [
  { maxAmount: '100.00', levels: 1, roleHint: 'SUPERVISOR' },
  { maxAmount: '500.00', levels: 1, roleHint: 'OPERATIONS_MANAGER' },
  { maxAmount: '2000.00', levels: 1, roleHint: 'FINANCE_MANAGER' },
  { maxAmount: null, levels: 2, roleHint: 'FINANCE_MANAGER_AND_DIRECTOR' },
] as const

export const SUPPLIER_ACK_STATUSES = {
  NOT_REQUESTED: 'NOT_REQUESTED',
  PENDING: 'PENDING',
  ACKNOWLEDGED: 'ACKNOWLEDGED',
  DISPUTED: 'DISPUTED',
  REJECTED: 'REJECTED',
} as const

export const ADJUSTMENT_TRANSITIONS: Readonly<Record<AdjustmentStatus, readonly AdjustmentStatus[]>> = {
  REQUESTED: ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'CANCELLED'],
  DRAFT: ['PENDING_APPROVAL', 'APPROVED', 'CANCELLED'],
  PENDING_APPROVAL: ['APPROVED', 'REJECTED', 'DRAFT', 'CANCELLED'],
  APPROVED: ['ISSUED', 'CANCELLED'],
  REJECTED: ['DRAFT', 'CANCELLED'],
  ISSUED: ['POSTED', 'CANCELLED'],
  POSTED: ['PARTIALLY_ALLOCATED', 'FULLY_ALLOCATED'],
  PARTIALLY_ALLOCATED: ['FULLY_ALLOCATED'],
  FULLY_ALLOCATED: [],
  CANCELLED: [],
}
