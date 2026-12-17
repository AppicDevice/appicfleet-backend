import type { Types } from 'mongoose'
import type { AddonCategory, AddonChargeType, AddonLiabilityKind } from '../constants/addons.js'
import type { EntityStatus } from '../constants/roles.js'

export interface IContractAddon {
  organizationId: Types.ObjectId
  code: string
  name: string
  nameAr?: string
  category: AddonCategory
  chargeType: AddonChargeType
  /** D035 — WAIVER is never refundable as a security deposit. */
  liabilityKind: AddonLiabilityKind
  /** When true, enabling this extra also shows the protection plan picker. */
  includesProtection: boolean
  /** @deprecated Prefer dailyFee — kept for older catalog rows. */
  defaultFee?: number
  /** Unit fee when the contract rental period is daily. */
  dailyFee?: number
  /** Unit fee when the contract rental period is weekly. */
  weeklyFee?: number
  /** Unit fee when the contract rental period is monthly. */
  monthlyFee?: number
  /**
   * Vehicle type names this add-on applies to (matches `vehicle.category`).
   * Empty / omitted = all vehicle types.
   */
  vehicleTypes?: string[]
  /** Checked in Settings → shown in the contract Add-ons section. */
  showOnContract: boolean
  sortOrder: number
  isSystem: boolean
  status: EntityStatus
  createdAt: Date
  updatedAt: Date
}
