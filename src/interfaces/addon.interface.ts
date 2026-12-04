import type { Types } from 'mongoose'
import type { AddonCategory, AddonChargeType } from '../constants/addons.js'
import type { EntityStatus } from '../constants/roles.js'

export interface IContractAddon {
  organizationId: Types.ObjectId
  code: string
  name: string
  nameAr?: string
  category: AddonCategory
  chargeType: AddonChargeType
  /** When true, enabling this extra also shows the protection plan picker. */
  includesProtection: boolean
  defaultFee?: number
  /** Checked in Settings → shown in the contract Add-ons section. */
  showOnContract: boolean
  sortOrder: number
  isSystem: boolean
  status: EntityStatus
  createdAt: Date
  updatedAt: Date
}
