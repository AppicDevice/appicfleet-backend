/** Stored uppercase. The API exposes lowercase via `toPublicEnum`. */
export const ADDON_CATEGORIES = {
  EXTRA: 'EXTRA',
  PROTECTION: 'PROTECTION',
} as const

export type AddonCategory = (typeof ADDON_CATEGORIES)[keyof typeof ADDON_CATEGORIES]

/** How the contract form collects a charge for an extra. */
export const ADDON_CHARGE_TYPES = {
  NONE: 'NONE',
  FIXED: 'FIXED',
  PER_UNIT: 'PER_UNIT',
  ADDRESS_FEE: 'ADDRESS_FEE',
} as const

export type AddonChargeType = (typeof ADDON_CHARGE_TYPES)[keyof typeof ADDON_CHARGE_TYPES]

/**
 * D035 — waiver fees are never treated as refundable security deposits.
 * SECURITY_DEPOSIT may be refundable via D038; WAIVER is earned fee liability only.
 */
export const ADDON_LIABILITY_KINDS = {
  NONE: 'NONE',
  WAIVER: 'WAIVER',
  SECURITY_DEPOSIT: 'SECURITY_DEPOSIT',
} as const

export type AddonLiabilityKind = (typeof ADDON_LIABILITY_KINDS)[keyof typeof ADDON_LIABILITY_KINDS]

export const SYSTEM_ADDON_CODES = {
  DELIVER: 'DELIVER',
  BABY_SEATS: 'BABY_SEATS',
  INSURANCE: 'INSURANCE',
  TC: 'TC',
  WC: 'WC',
  RSN: 'RSN',
  PAI: 'PAI',
  CDW: 'CDW',
  SCDW: 'SCDW',
  COMPLETE: 'COMPLETE',
} as const

export type SystemAddonSeed = {
  code: string
  name: string
  nameAr: string
  category: AddonCategory
  chargeType: AddonChargeType
  liabilityKind: AddonLiabilityKind
  includesProtection: boolean
  showOnContract: boolean
  sortOrder: number
  isSystem: boolean
}

/** Defaults seeded per organization the first time its catalog is empty. */
export const DEFAULT_ADDON_SEEDS: readonly SystemAddonSeed[] = [
  {
    code: SYSTEM_ADDON_CODES.DELIVER,
    name: 'Deliver',
    nameAr: 'توصيل',
    category: ADDON_CATEGORIES.EXTRA,
    chargeType: ADDON_CHARGE_TYPES.ADDRESS_FEE,
    liabilityKind: ADDON_LIABILITY_KINDS.NONE,
    includesProtection: false,
    showOnContract: true,
    sortOrder: 10,
    isSystem: true,
  },
  {
    code: SYSTEM_ADDON_CODES.BABY_SEATS,
    name: 'Baby seats',
    nameAr: 'مقاعد أطفال',
    category: ADDON_CATEGORIES.EXTRA,
    chargeType: ADDON_CHARGE_TYPES.PER_UNIT,
    liabilityKind: ADDON_LIABILITY_KINDS.NONE,
    includesProtection: false,
    showOnContract: true,
    sortOrder: 20,
    isSystem: true,
  },
  {
    code: SYSTEM_ADDON_CODES.INSURANCE,
    name: 'Insurance',
    nameAr: 'تأمين',
    category: ADDON_CATEGORIES.EXTRA,
    chargeType: ADDON_CHARGE_TYPES.FIXED,
    liabilityKind: ADDON_LIABILITY_KINDS.WAIVER,
    includesProtection: true,
    showOnContract: true,
    sortOrder: 30,
    isSystem: true,
  },
  {
    code: SYSTEM_ADDON_CODES.TC,
    name: 'TC',
    nameAr: 'TC',
    category: ADDON_CATEGORIES.PROTECTION,
    chargeType: ADDON_CHARGE_TYPES.NONE,
    liabilityKind: ADDON_LIABILITY_KINDS.WAIVER,
    includesProtection: false,
    showOnContract: true,
    sortOrder: 100,
    isSystem: true,
  },
  {
    code: SYSTEM_ADDON_CODES.WC,
    name: 'WC',
    nameAr: 'WC',
    category: ADDON_CATEGORIES.PROTECTION,
    chargeType: ADDON_CHARGE_TYPES.NONE,
    liabilityKind: ADDON_LIABILITY_KINDS.WAIVER,
    includesProtection: false,
    showOnContract: true,
    sortOrder: 110,
    isSystem: true,
  },
  {
    code: SYSTEM_ADDON_CODES.RSN,
    name: 'RSN',
    nameAr: 'RSN',
    category: ADDON_CATEGORIES.PROTECTION,
    chargeType: ADDON_CHARGE_TYPES.NONE,
    liabilityKind: ADDON_LIABILITY_KINDS.WAIVER,
    includesProtection: false,
    showOnContract: true,
    sortOrder: 120,
    isSystem: true,
  },
  {
    code: SYSTEM_ADDON_CODES.PAI,
    name: 'PAI',
    nameAr: 'PAI',
    category: ADDON_CATEGORIES.PROTECTION,
    chargeType: ADDON_CHARGE_TYPES.NONE,
    liabilityKind: ADDON_LIABILITY_KINDS.WAIVER,
    includesProtection: false,
    showOnContract: true,
    sortOrder: 130,
    isSystem: true,
  },
  {
    code: SYSTEM_ADDON_CODES.CDW,
    name: 'CDW',
    nameAr: 'CDW',
    category: ADDON_CATEGORIES.PROTECTION,
    chargeType: ADDON_CHARGE_TYPES.FIXED,
    liabilityKind: ADDON_LIABILITY_KINDS.WAIVER,
    includesProtection: false,
    showOnContract: true,
    sortOrder: 135,
    isSystem: true,
  },
  {
    code: SYSTEM_ADDON_CODES.SCDW,
    name: 'SCDW',
    nameAr: 'SCDW',
    category: ADDON_CATEGORIES.PROTECTION,
    chargeType: ADDON_CHARGE_TYPES.FIXED,
    liabilityKind: ADDON_LIABILITY_KINDS.WAIVER,
    includesProtection: false,
    showOnContract: true,
    sortOrder: 140,
    isSystem: true,
  },
  {
    code: SYSTEM_ADDON_CODES.COMPLETE,
    name: 'Complete Protection',
    nameAr: 'حماية كاملة',
    category: ADDON_CATEGORIES.PROTECTION,
    chargeType: ADDON_CHARGE_TYPES.FIXED,
    liabilityKind: ADDON_LIABILITY_KINDS.WAIVER,
    includesProtection: false,
    showOnContract: true,
    sortOrder: 150,
    isSystem: true,
  },
]
