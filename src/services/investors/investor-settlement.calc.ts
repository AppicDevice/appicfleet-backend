import {
  INVESTOR_PAYMENT_STATUSES,
  INVESTOR_PROFIT_SHARE_METHODS,
  type InvestorPaymentStatus,
  type InvestorProfitShareMethod,
} from '../../constants/investors.js'
import {
  addMoney,
  compareMoney,
  normalizeMoney,
  percentOfMoney,
  subtractMoney,
} from '../../utils/money.js'

export type InvestorSettlementCalcInput = {
  rentalIncome: string
  eligibleExpenses: string
  agreedDeductionAmount: string
  agreedDeductionPercent: string
  profitSharePercent: string
  profitShareMethod: InvestorProfitShareMethod
  previousSettlements: string
  paidAmount?: string
}

export type InvestorSettlementCalcResult = {
  rentalIncome: string
  eligibleExpenses: string
  agreedDeductions: string
  netProfit: string
  profitSharePercent: string
  profitShareMethod: InvestorProfitShareMethod
  profitShare: string
  previousSettlements: string
  currentPayable: string
  paidAmount: string
  unpaidAmount: string
  paymentStatus: InvestorPaymentStatus
}

function moneyOrZero(value: string | undefined): string {
  if (!value || value.trim() === '') return '0.00'
  return normalizeMoney(value)
}

function floorZero(value: string): string {
  return compareMoney(value, '0.00') < 0 ? '0.00' : value
}

/** Payment status from payable vs paid. Zero payable is treated as paid. */
export function investorPaymentStatus(payable: string, paid: string): InvestorPaymentStatus {
  const due = moneyOrZero(payable)
  const settled = moneyOrZero(paid)
  if (compareMoney(due, '0.00') <= 0) return INVESTOR_PAYMENT_STATUSES.PAID
  if (compareMoney(settled, '0.00') <= 0) return INVESTOR_PAYMENT_STATUSES.UNPAID
  if (compareMoney(settled, due) < 0) return INVESTOR_PAYMENT_STATUSES.PARTIAL
  return INVESTOR_PAYMENT_STATUSES.PAID
}

/**
 * Settlement figures from the signed agreement. Profit share uses the agreement
 * percent; there is no 50/50 default.
 */
export function calculateInvestorSettlement(input: InvestorSettlementCalcInput): InvestorSettlementCalcResult {
  const rentalIncome = moneyOrZero(input.rentalIncome)
  const eligibleExpenses = moneyOrZero(input.eligibleExpenses)
  const deductionAmount = moneyOrZero(input.agreedDeductionAmount)
  const deductionPercent = moneyOrZero(input.agreedDeductionPercent)
  const sharePercent = normalizeMoney(input.profitSharePercent)
  const previousSettlements = moneyOrZero(input.previousSettlements)
  const paidAmount = moneyOrZero(input.paidAmount)
  const agreedDeductions = addMoney(deductionAmount, percentOfMoney(rentalIncome, deductionPercent))
  const netProfit = subtractMoney(subtractMoney(rentalIncome, eligibleExpenses, true), agreedDeductions, true)
  const shareBase =
    input.profitShareMethod === INVESTOR_PROFIT_SHARE_METHODS.REVENUE
      ? floorZero(subtractMoney(rentalIncome, agreedDeductions, true))
      : floorZero(netProfit)
  const profitShare = percentOfMoney(shareBase, sharePercent)
  const currentPayable = profitShare
  const unpaidAmount =
    compareMoney(currentPayable, paidAmount) > 0 ? subtractMoney(currentPayable, paidAmount) : '0.00'
  return {
    rentalIncome,
    eligibleExpenses,
    agreedDeductions,
    netProfit,
    profitSharePercent: sharePercent,
    profitShareMethod: input.profitShareMethod,
    profitShare,
    previousSettlements,
    currentPayable,
    paidAmount,
    unpaidAmount,
    paymentStatus: investorPaymentStatus(currentPayable, paidAmount),
  }
}

/** True only when the settlement belongs to this investor. */
export function settlementBelongsToInvestor(
  settlement: { investorId: string; organizationId: string },
  investor: { id: string; organizationId: string },
): boolean {
  return settlement.investorId === investor.id && settlement.organizationId === investor.organizationId
}
