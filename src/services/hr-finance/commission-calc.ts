import {
  COMMISSION_BASES,
  COMMISSION_TIER_MODES,
  type CommissionBasis,
  type CommissionTierMode,
} from '../../constants/hr-finance.js'
import {
  addMoney,
  compareMoney,
  multiplyMoney,
  normalizeMoney,
  percentOfMoney,
  prorateMoney,
  subtractMoney,
} from '../../utils/money.js'

export type CommissionTier = {
  fromAmount: string
  toAmount?: string
  ratePercent: string
}

export function eligibleRevenueAmount(subtotal: string, taxAmount?: string, totalAmount?: string): string {
  if (subtotal) return normalizeMoney(subtotal)
  if (totalAmount && taxAmount) return subtractMoney(normalizeMoney(totalAmount), normalizeMoney(taxAmount), true)
  return '0.00'
}

export function eligibleCollectionAmount(
  collected: string,
  subtotal?: string,
  taxAmount?: string,
  totalAmount?: string,
): string {
  const amount = normalizeMoney(collected)
  if (subtotal && totalAmount && compareMoney(normalizeMoney(totalAmount), '0.00') > 0) {
    return prorateMoney(amount, normalizeMoney(subtotal), normalizeMoney(totalAmount))
  }
  if (taxAmount && totalAmount && compareMoney(normalizeMoney(totalAmount), '0.00') > 0) {
    const net = subtractMoney(normalizeMoney(totalAmount), normalizeMoney(taxAmount), true)
    if (compareMoney(net, '0.00') < 0) return '0.00'
    return prorateMoney(amount, net, normalizeMoney(totalAmount))
  }
  return amount
}

export function isSameRateReplacementSource(source?: string | null): boolean {
  return Boolean(source && source.toUpperCase().includes('REPLACEMENT'))
}

export function splitAmount(amount: string, sharePercent: string): string {
  return percentOfMoney(normalizeMoney(amount), normalizeMoney(sharePercent))
}

export function assertShareTotal(shares: string[]) {
  const total = shares.reduce((sum, share) => addMoney(sum, normalizeMoney(share)), '0.00')
  if (compareMoney(total, '100.00') !== 0) {
    throw new Error('Commission shares must total 100.00')
  }
}

export function commissionAmount(input: {
  basis: CommissionBasis
  eligibleAmount: string
  ratePercent?: string
  fixedAmount?: string
  targetAmount?: string
  tiers?: CommissionTier[]
  tierMode?: CommissionTierMode
  contractCount?: number
}): string {
  const eligible = normalizeMoney(input.eligibleAmount)
  if (input.basis === COMMISSION_BASES.FIXED_CONTRACT) {
    const count = input.contractCount ?? 1
    return multiplyMoney(normalizeMoney(input.fixedAmount ?? '0.00'), count)
  }
  if (input.basis === COMMISSION_BASES.TARGET) {
    if (!input.targetAmount || compareMoney(eligible, normalizeMoney(input.targetAmount)) < 0) {
      return '0.00'
    }
    return percentOfMoney(eligible, normalizeMoney(input.ratePercent ?? '0.00'))
  }
  if (input.basis === COMMISSION_BASES.TIER) {
    const tiers = [...(input.tiers ?? [])].sort((left, right) =>
      compareMoney(normalizeMoney(left.fromAmount), normalizeMoney(right.fromAmount)),
    )
    if (input.tierMode === COMMISSION_TIER_MODES.INCREMENTAL) {
      return tiers.reduce((sum, row) => {
        const from = normalizeMoney(row.fromAmount)
        const cap = row.toAmount
          ? (compareMoney(eligible, normalizeMoney(row.toAmount)) < 0
              ? eligible
              : normalizeMoney(row.toAmount))
          : eligible
        if (compareMoney(cap, from) < 0) return sum
        const slice =
          compareMoney(from, '0.00') === 0 ? cap : subtractMoney(cap, from)
        if (compareMoney(slice, '0.00') <= 0) return sum
        return addMoney(sum, percentOfMoney(slice, normalizeMoney(row.ratePercent)))
      }, '0.00')
    }
    const tier = tiers.find((row) => {
      const fromOk = compareMoney(eligible, normalizeMoney(row.fromAmount)) >= 0
      const toOk = !row.toAmount || compareMoney(eligible, normalizeMoney(row.toAmount)) <= 0
      return fromOk && toOk
    })
    return percentOfMoney(eligible, normalizeMoney(tier?.ratePercent ?? input.ratePercent ?? '0.00'))
  }
  return percentOfMoney(eligible, normalizeMoney(input.ratePercent ?? '0.00'))
}

export function settlementNet(input: {
  outstandingSalary: string
  eligibleCommission: string
  approvedReimbursements: string
  leaveEncashment: string
  gratuityAmount: string
  outstandingAdvances: string
  authorizedRecoveries: string
}): string {
  const earnings = addMoney(
    normalizeMoney(input.outstandingSalary),
    normalizeMoney(input.eligibleCommission),
    normalizeMoney(input.approvedReimbursements),
    normalizeMoney(input.leaveEncashment),
    normalizeMoney(input.gratuityAmount),
  )
  const deductions = addMoney(
    normalizeMoney(input.outstandingAdvances),
    normalizeMoney(input.authorizedRecoveries),
  )
  return subtractMoney(earnings, deductions, true)
}
