/** Stored uppercase. The API uses lowercase via `toPublicEnum`. */
export const CONTRACT_TYPES = {
  B2C: 'B2C',
  B2B: 'B2B',
  LPO: 'LPO',
  BORROW: 'BORROW',
  OLD_CONTRACT: 'OLD_CONTRACT',
  /** @deprecated Draft is a status. Kept so historical rows still load. */
  DRAFT_B2C: 'DRAFT_B2C',
  /** @deprecated Draft is a status. Kept so historical rows still load. */
  DRAFT_B2B: 'DRAFT_B2B',
  NON_REVENUE: 'NON_REVENUE',
} as const
export type ContractType = (typeof CONTRACT_TYPES)[keyof typeof CONTRACT_TYPES]

export const CONTRACT_DOCUMENT_TYPES = {
  CUSTOMER_ID: 'CUSTOMER_ID',
  CUSTOMER_ID_EXPIRY: 'CUSTOMER_ID_EXPIRY',
  DRIVING_LICENSE: 'DRIVING_LICENSE',
  DRIVING_LICENSE_EXPIRY: 'DRIVING_LICENSE_EXPIRY',
  CUSTOMER_SIGNATURE: 'CUSTOMER_SIGNATURE',
  HANDOVER_MILEAGE: 'HANDOVER_MILEAGE',
  HANDOVER_FUEL: 'HANDOVER_FUEL',
  TRADE_LICENSE: 'TRADE_LICENSE',
  LPO: 'LPO',
  ADDITIONAL: 'ADDITIONAL',
  /** System-generated rental agreement PDF on contract save/activation. */
  GENERATED_CONTRACT: 'GENERATED_CONTRACT',
  /** System-generated tax invoice PDF attached to the contract. */
  GENERATED_INVOICE: 'GENERATED_INVOICE',
  /** System-generated dual-vehicle PDF after a vehicle replacement (does not replace the contract PDF). */
  GENERATED_REPLACEMENT: 'GENERATED_REPLACEMENT',
  /** System-generated PDF for an extension / supplement invoice (does not replace the original tax invoice). */
  GENERATED_EXTENSION_INVOICE: 'GENERATED_EXTENSION_INVOICE',
} as const
export type ContractDocumentType = (typeof CONTRACT_DOCUMENT_TYPES)[keyof typeof CONTRACT_DOCUMENT_TYPES]

export const CONTRACT_STATUSES = {
  DRAFT: 'DRAFT',
  PENDING_APPROVAL: 'PENDING_APPROVAL',
  APPROVED: 'APPROVED',
  RESERVED: 'RESERVED',
  ACTIVE: 'ACTIVE',
  SUSPENDED: 'SUSPENDED',
  COMPLETED: 'COMPLETED',
  CANCELLED: 'CANCELLED',
  TERMINATED: 'TERMINATED',
} as const
export type ContractStatus = (typeof CONTRACT_STATUSES)[keyof typeof CONTRACT_STATUSES]

/** D040 — independent closure dimensions (not a single contract.status). */
export const CLOSURE_OPERATIONAL_STATUSES = {
  OPEN: 'OPEN',
  RETURNED: 'RETURNED',
  CLOSED: 'CLOSED',
} as const
export type ClosureOperationalStatus =
  (typeof CLOSURE_OPERATIONAL_STATUSES)[keyof typeof CLOSURE_OPERATIONAL_STATUSES]

export const CLOSURE_FINANCIAL_STATUSES = {
  OPEN: 'OPEN',
  SETTLED: 'SETTLED',
  WRITE_OFF: 'WRITE_OFF',
} as const
export type ClosureFinancialStatus =
  (typeof CLOSURE_FINANCIAL_STATUSES)[keyof typeof CLOSURE_FINANCIAL_STATUSES]

export const CLOSURE_DEPOSIT_STATUSES = {
  OPEN: 'OPEN',
  HELD: 'HELD',
  RELEASED: 'RELEASED',
  APPLIED: 'APPLIED',
} as const
export type ClosureDepositStatus =
  (typeof CLOSURE_DEPOSIT_STATUSES)[keyof typeof CLOSURE_DEPOSIT_STATUSES]

export const CLOSURE_READINESS_STATUSES = {
  BLOCKED: 'BLOCKED',
  READY: 'READY',
} as const
export type ClosureReadinessStatus =
  (typeof CLOSURE_READINESS_STATUSES)[keyof typeof CLOSURE_READINESS_STATUSES]

/** Final statement is settlement only — never a tax invoice document. */
export const SETTLEMENT_KINDS = {
  FINAL_STATEMENT: 'FINAL_STATEMENT',
} as const

export const SETTLEMENT_STATUSES = {
  DRAFT: 'DRAFT',
  ISSUED: 'ISSUED',
  VOID: 'VOID',
} as const
export type SettlementStatus = (typeof SETTLEMENT_STATUSES)[keyof typeof SETTLEMENT_STATUSES]

export const CHARGE_KINDS = {
  RENTAL: 'RENTAL',
  EXTENSION: 'EXTENSION',
  AMENDMENT: 'AMENDMENT',
  FINE_RECOVERY: 'FINE_RECOVERY',
  TOLL_RECOVERY: 'TOLL_RECOVERY',
  /** D035 — protection plan / CDW / SCDW lines (waiver fees, not deposits). */
  PROTECTION: 'PROTECTION',
  ADDON: 'ADDON',
  MILEAGE: 'MILEAGE',
  FUEL: 'FUEL',
  /** Signed adjustment when replacing a vehicle (positive = surcharge, negative = credit). */
  VEHICLE_ADJUSTMENT: 'VEHICLE_ADJUSTMENT',
} as const
export type ChargeKind = (typeof CHARGE_KINDS)[keyof typeof CHARGE_KINDS]

/** Vehicle diagram damage direction relative to the rental. */
export const DAMAGE_DIRECTIONS = {
  IN: 'IN',
  OUT: 'OUT',
} as const
export type DamageDirection = (typeof DAMAGE_DIRECTIONS)[keyof typeof DAMAGE_DIRECTIONS]

/** Clickable vehicle body parts on the damage diagram. */
export const DAMAGE_PART_TYPES = {
  FRONT_BUMPER: 'FRONT_BUMPER',
  REAR_BUMPER: 'REAR_BUMPER',
  BONNET: 'BONNET',
  BOOT: 'BOOT',
  ROOF: 'ROOF',
  WINDSCREEN_FRONT: 'WINDSCREEN_FRONT',
  WINDSCREEN_REAR: 'WINDSCREEN_REAR',
  DOOR_FL: 'DOOR_FL',
  DOOR_FR: 'DOOR_FR',
  DOOR_RL: 'DOOR_RL',
  DOOR_RR: 'DOOR_RR',
  WING_FL: 'WING_FL',
  WING_FR: 'WING_FR',
  WING_RL: 'WING_RL',
  WING_RR: 'WING_RR',
  HEADLIGHT_L: 'HEADLIGHT_L',
  HEADLIGHT_R: 'HEADLIGHT_R',
  TAILLIGHT_L: 'TAILLIGHT_L',
  TAILLIGHT_R: 'TAILLIGHT_R',
  CAP_FL: 'CAP_FL',
  CAP_FR: 'CAP_FR',
  CAP_RL: 'CAP_RL',
  CAP_RR: 'CAP_RR',
  SPARE_KIT: 'SPARE_KIT',
} as const
export type DamagePartType = (typeof DAMAGE_PART_TYPES)[keyof typeof DAMAGE_PART_TYPES]

export const TERMS_STATUSES = {
  DRAFT: 'DRAFT',
  ACCEPTED: 'ACCEPTED',
} as const
export type TermsStatus = (typeof TERMS_STATUSES)[keyof typeof TERMS_STATUSES]

export const SIGNATURE_STATUSES = {
  REQUESTED: 'REQUESTED',
  PENDING: 'PENDING',
  SIGNED: 'SIGNED',
  DECLINED: 'DECLINED',
} as const
export type SignatureStatus = (typeof SIGNATURE_STATUSES)[keyof typeof SIGNATURE_STATUSES]

export const REPLACEMENT_STATUSES = {
  REQUESTED: 'REQUESTED',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED',
  COMPLETED: 'COMPLETED',
  RESTORED: 'RESTORED',
} as const
export type ReplacementStatus = (typeof REPLACEMENT_STATUSES)[keyof typeof REPLACEMENT_STATUSES]

export const CONTRACT_SORT_FIELDS = ['contractNumber', 'startsAt', 'endsAt', 'createdAt', 'status'] as const
export type ContractSortField = (typeof CONTRACT_SORT_FIELDS)[number]

export const ASSIGNMENT_TYPES = {
  CONTRACT: 'CONTRACT',
  REPLACEMENT: 'REPLACEMENT',
  RESTORATION: 'RESTORATION',
  HOLD: 'HOLD',
} as const

export const CHARGE_BILLING_STATUSES = {
  PENDING: 'PENDING',
  INVOICED: 'INVOICED',
  CREDITED: 'CREDITED',
  WAIVED: 'WAIVED',
} as const
export type ChargeBillingStatus = (typeof CHARGE_BILLING_STATUSES)[keyof typeof CHARGE_BILLING_STATUSES]
