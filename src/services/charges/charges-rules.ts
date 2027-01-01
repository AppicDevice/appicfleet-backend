import {
  FINE_STATUSES,
  REFUND_STATUSES,
  TOLL_STATUSES,
  type FineStatus,
  type RefundStatus,
  type TollStatus,
} from '../../constants/charges.js'
import { addMoney, normalizeMoney } from '../../utils/money.js'

const F = FINE_STATUSES
const T = TOLL_STATUSES
const R = REFUND_STATUSES

export const FINE_TRANSITIONS: Readonly<Record<FineStatus, readonly FineStatus[]>> = {
  [F.RECORDED]: [F.PENDING_REVIEW, F.ASSIGNED, F.CANCELLED],
  [F.IMPORTED]: [F.PENDING_REVIEW, F.ASSIGNED, F.CANCELLED],
  [F.PENDING_REVIEW]: [F.ASSIGNED, F.CANCELLED],
  [F.ASSIGNED]: [F.APPROVED, F.DISPUTED, F.WAIVED, F.CANCELLED],
  [F.DISPUTED]: [F.ASSIGNED, F.CHARGED, F.INVOICED, F.PARTIALLY_RECOVERED, F.WAIVED, F.CANCELLED],
  [F.APPROVED]: [F.RECOVERY_PENDING, F.CHARGED, F.DISPUTED, F.WAIVED, F.CANCELLED],
  [F.RECOVERY_PENDING]: [F.CHARGED, F.RECOVERED, F.DISPUTED, F.WAIVED, F.CANCELLED],
  [F.CHARGED]: [F.INVOICED, F.DISPUTED, F.WAIVED, F.CANCELLED],
  [F.INVOICED]: [F.PARTIALLY_RECOVERED, F.FULLY_RECOVERED, F.CHARGED, F.DISPUTED],
  [F.PARTIALLY_RECOVERED]: [F.FULLY_RECOVERED, F.INVOICED, F.DISPUTED],
  [F.FULLY_RECOVERED]: [F.PARTIALLY_RECOVERED, F.INVOICED],
  [F.RECOVERED]: [],
  [F.WAIVED]: [],
  [F.CANCELLED]: [],
}

export const TOLL_TRANSITIONS: Readonly<Record<TollStatus, readonly TollStatus[]>> = {
  [T.RECORDED]: [T.PENDING_REVIEW, T.ASSIGNED, T.CANCELLED],
  [T.IMPORTED]: [T.PENDING_REVIEW, T.ASSIGNED, T.CANCELLED],
  [T.PENDING_REVIEW]: [T.ASSIGNED, T.CANCELLED],
  [T.ASSIGNED]: [T.APPROVED, T.DISPUTED, T.WAIVED, T.CANCELLED],
  [T.DISPUTED]: [T.ASSIGNED, T.CHARGED, T.INVOICED, T.PARTIALLY_RECOVERED, T.WAIVED, T.CANCELLED],
  [T.APPROVED]: [T.RECOVERY_PENDING, T.CHARGED, T.DISPUTED, T.WAIVED, T.CANCELLED],
  [T.RECOVERY_PENDING]: [T.CHARGED, T.RECOVERED, T.DISPUTED, T.WAIVED, T.CANCELLED],
  [T.CHARGED]: [T.INVOICED, T.DISPUTED, T.WAIVED, T.CANCELLED],
  [T.INVOICED]: [T.PARTIALLY_RECOVERED, T.FULLY_RECOVERED, T.CHARGED, T.DISPUTED],
  [T.PARTIALLY_RECOVERED]: [T.FULLY_RECOVERED, T.INVOICED, T.DISPUTED],
  [T.FULLY_RECOVERED]: [T.PARTIALLY_RECOVERED, T.INVOICED],
  [T.RECOVERED]: [],
  [T.WAIVED]: [],
  [T.CANCELLED]: [],
}

/** Fully recovered only when outstanding recovery is actually zero. */
export function recoveryCollectionStatus(collectedAmount: string, outstandingAmount: string) {
  const outstanding = normalizeMoney(outstandingAmount)
  const collected = normalizeMoney(collectedAmount)
  if (outstanding === '0.00' && collected !== '0.00') return 'FULLY_RECOVERED' as const
  if (collected !== '0.00' && outstanding !== '0.00') return 'PARTIALLY_RECOVERED' as const
  return 'INVOICED' as const
}

export const REFUND_TRANSITIONS: Readonly<Record<RefundStatus, readonly RefundStatus[]>> = {
  [R.DRAFT]: [R.REQUESTED, R.CANCELLED],
  [R.REQUESTED]: [R.UNDER_REVIEW, R.CANCELLED],
  [R.UNDER_REVIEW]: [R.APPROVED, R.REJECTED, R.CANCELLED],
  [R.APPROVED]: [R.PROCESSING, R.CANCELLED],
  [R.REJECTED]: [],
  [R.PROCESSING]: [R.COMPLETED, R.FAILED],
  [R.COMPLETED]: [],
  [R.FAILED]: [R.PROCESSING, R.CANCELLED],
  [R.CANCELLED]: [],
}

export function canTransitionFine(from: FineStatus, to: FineStatus): boolean {
  return FINE_TRANSITIONS[from].includes(to)
}

export function canTransitionToll(from: TollStatus, to: TollStatus): boolean {
  return TOLL_TRANSITIONS[from].includes(to)
}

export function canTransitionRefund(from: RefundStatus, to: RefundStatus): boolean {
  return REFUND_TRANSITIONS[from].includes(to)
}

/** Recovery amount from configurable policy. Does not invent tax/legal treatment. */
export function calculateRecoveryAmount(
  authorityAmount: string,
  policy: 'EXACT' | 'EXACT_PLUS_ADMIN',
  adminFee = '0.00',
): { recoveryAmount: string; adminFee: string } {
  const amount = normalizeMoney(authorityAmount)
  const fee = normalizeMoney(adminFee)
  if (policy === 'EXACT_PLUS_ADMIN') {
    return { recoveryAmount: addMoney(amount, fee), adminFee: fee }
  }
  return { recoveryAmount: amount, adminFee: '0.00' }
}
