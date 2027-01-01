/**
 * Vehicle domain enums (Module 4). Stored in UPPERCASE (compliance states are lowercase),
 * exposed on the public API in lowercase.
 */
export const VEHICLE_STATUSES = {
  AVAILABLE: 'AVAILABLE',
  RESERVED: 'RESERVED',
  RENTED: 'RENTED',
  MAINTENANCE: 'MAINTENANCE',
  INSPECTION: 'INSPECTION',
  ACCIDENT: 'ACCIDENT',
  OUT_OF_SERVICE: 'OUT_OF_SERVICE',
  INACTIVE: 'INACTIVE',
  SOLD: 'SOLD',
} as const
export type VehicleStatus = (typeof VEHICLE_STATUSES)[keyof typeof VEHICLE_STATUSES]

export const VEHICLE_CATEGORIES = {
  SEDAN: 'SEDAN',
  SUV: 'SUV',
  VAN: 'VAN',
  TRUCK: 'TRUCK',
  OTHER: 'OTHER',
} as const
export type VehicleCategory = (typeof VEHICLE_CATEGORIES)[keyof typeof VEHICLE_CATEGORIES]

export const VEHICLE_TRANSMISSIONS = {
  AUTOMATIC: 'AUTOMATIC',
  MANUAL: 'MANUAL',
} as const
export type VehicleTransmission = (typeof VEHICLE_TRANSMISSIONS)[keyof typeof VEHICLE_TRANSMISSIONS]

export const VEHICLE_FUEL_TYPES = {
  PETROL: 'PETROL',
  DIESEL: 'DIESEL',
  HYBRID: 'HYBRID',
  ELECTRIC: 'ELECTRIC',
} as const
export type VehicleFuelType = (typeof VEHICLE_FUEL_TYPES)[keyof typeof VEHICLE_FUEL_TYPES]

export const OWNERSHIP_TYPES = {
  COMPANY: 'COMPANY',
  FINANCED: 'FINANCED',
  LEASED: 'LEASED',
  BORROWED: 'BORROWED',
  INVESTOR: 'INVESTOR',
} as const
export type OwnershipType = (typeof OWNERSHIP_TYPES)[keyof typeof OWNERSHIP_TYPES]

/** Lease / borrowing / financing payment cadence. Stored UPPERCASE. */
export const PAYMENT_FREQUENCIES = {
  WEEKLY: 'WEEKLY',
  MONTHLY: 'MONTHLY',
  QUARTERLY: 'QUARTERLY',
  YEARLY: 'YEARLY',
} as const
export type PaymentFrequency = (typeof PAYMENT_FREQUENCIES)[keyof typeof PAYMENT_FREQUENCIES]

export const DOCUMENT_TYPES = {
  REGISTRATION: 'REGISTRATION',
  INSURANCE: 'INSURANCE',
  INSPECTION: 'INSPECTION',
  OWNERSHIP: 'OWNERSHIP',
  LEASE: 'LEASE',
  OTHER: 'OTHER',
} as const
export type DocumentType = (typeof DOCUMENT_TYPES)[keyof typeof DOCUMENT_TYPES]

export const DOCUMENT_STATUSES = {
  ACTIVE: 'ACTIVE',
  ARCHIVED: 'ARCHIVED',
} as const
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[keyof typeof DOCUMENT_STATUSES]

export const RATE_TYPES = {
  DAILY: 'DAILY',
  WEEKLY: 'WEEKLY',
  MONTHLY: 'MONTHLY',
} as const
export type RateType = (typeof RATE_TYPES)[keyof typeof RATE_TYPES]

export const RATE_STATUSES = {
  ACTIVE: 'ACTIVE',
  SUPERSEDED: 'SUPERSEDED',
  CANCELLED: 'CANCELLED',
} as const
export type RateStatus = (typeof RATE_STATUSES)[keyof typeof RATE_STATUSES]

export const ASSIGNMENT_STATUSES = {
  ACTIVE: 'ACTIVE',
  RELEASED: 'RELEASED',
  SUSPENDED: 'SUSPENDED',
} as const
export type AssignmentStatus = (typeof ASSIGNMENT_STATUSES)[keyof typeof ASSIGNMENT_STATUSES]

export const COMPLIANCE_STATES = {
  MISSING: 'missing',
  VALID: 'valid',
  EXPIRING: 'expiring',
  EXPIRED: 'expired',
} as const
export type ComplianceState = (typeof COMPLIANCE_STATES)[keyof typeof COMPLIANCE_STATES]

/** D022 — independent physical readiness (prep/inspection lane). */
export const PHYSICAL_STATUSES = {
  READY: 'READY',
  NEEDS_PREP: 'NEEDS_PREP',
  IN_INSPECTION: 'IN_INSPECTION',
  DAMAGED: 'DAMAGED',
} as const
export type PhysicalStatus = (typeof PHYSICAL_STATUSES)[keyof typeof PHYSICAL_STATUSES]

/** D022 — independent financial readiness. */
export const FINANCIAL_STATUSES = {
  CLEAR: 'CLEAR',
  PENDING_COST: 'PENDING_COST',
  WRITE_OFF: 'WRITE_OFF',
} as const
export type FinancialStatus = (typeof FINANCIAL_STATUSES)[keyof typeof FINANCIAL_STATUSES]

/** D028 — inspection kinds. */
export const INSPECTION_KINDS = {
  HANDOVER: 'HANDOVER',
  RETURN: 'RETURN',
  PERIODIC: 'PERIODIC',
  DAMAGE: 'DAMAGE',
  PREP: 'PREP',
} as const
export type InspectionKind = (typeof INSPECTION_KINDS)[keyof typeof INSPECTION_KINDS]

export const INSPECTION_STATUSES = {
  OPEN: 'OPEN',
  COMPLETED: 'COMPLETED',
  DISPUTED: 'DISPUTED',
} as const
export type InspectionStatus = (typeof INSPECTION_STATUSES)[keyof typeof INSPECTION_STATUSES]

/** D029 — branch transfer. */
export const TRANSFER_STATUSES = {
  REQUESTED: 'REQUESTED',
  IN_TRANSIT: 'IN_TRANSIT',
  COMPLETED: 'COMPLETED',
  CANCELLED: 'CANCELLED',
} as const
export type TransferStatus = (typeof TRANSFER_STATUSES)[keyof typeof TRANSFER_STATUSES]

/** D025 — reversible bulk price rules. */
export const PRICE_RULE_STATUSES = {
  ACTIVE: 'ACTIVE',
  DISABLED: 'DISABLED',
} as const
export type PriceRuleStatus = (typeof PRICE_RULE_STATUSES)[keyof typeof PRICE_RULE_STATUSES]

/** GPS freshness window (D029). Positions older than this are labeled stale. */
export const GPS_STALE_AFTER_MS = 15 * 60 * 1000

/** Fleet calendar and availability use the UAE branch clock unless a branch names another zone. */
export const FLEET_DEFAULT_TIMEZONE = 'Asia/Dubai'

/**
 * Cleaning and turnaround after a return. The next pickup may start only at or after
 * the previous return plus this buffer. Touching the return instant is not enough.
 */
export const TURNAROUND_BUFFER_MINUTES = 60
export const TURNAROUND_BUFFER_MS = TURNAROUND_BUFFER_MINUTES * 60 * 1000

/** Sort keys accepted by the vehicle list (closed whitelist). */
export const VEHICLE_SORT_FIELDS = ['plateNumber', 'make', 'year', 'status', 'createdAt'] as const
export type VehicleSortField = (typeof VEHICLE_SORT_FIELDS)[number]

export function toPublicEnum<T extends string>(value: T): Lowercase<T> {
  return value.toLowerCase() as Lowercase<T>
}
