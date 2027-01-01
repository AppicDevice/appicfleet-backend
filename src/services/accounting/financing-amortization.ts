import {
  FINANCE_INSTALLMENT_STATUSES,
  FINANCE_INTEREST_METHODS,
  FINANCE_PAYMENT_FREQUENCIES,
  type FinanceInstallmentStatus,
  type FinanceInterestMethod,
  type FinancePaymentFrequency,
} from '../../constants/accounting.js'
import {
  addMoney,
  compareMoney,
  normalizeMoney,
  percentOfMoney,
  prorateMoneyByCount,
  subtractMoney,
} from '../../utils/money.js'

const SCALE = 10n ** 12n

export type FinanceScheduleRow = {
  installmentNumber: number
  dueDate: Date
  openingPrincipal: string
  interestAmount: string
  principalRepayment: string
  feeAmount: string
  totalInstallment: string
  closingPrincipal: string
  paidInterest: string
  paidPrincipal: string
  paidFees: string
  status: FinanceInstallmentStatus
}

function toCents(amount: string): bigint {
  const normalized = normalizeMoney(amount)
  const negative = normalized.startsWith('-')
  const raw = negative ? normalized.slice(1) : normalized
  const [whole = '0', fraction = '00'] = raw.split('.')
  const cents = BigInt(whole) * 100n + BigInt((fraction ?? '00').padEnd(2, '0').slice(0, 2))
  return negative ? -cents : cents
}

function fromCents(cents: bigint): string {
  const negative = cents < 0n
  const absolute = negative ? -cents : cents
  return `${negative ? '-' : ''}${absolute / 100n}.${(absolute % 100n).toString().padStart(2, '0')}`
}

function divHalfUp(numerator: bigint, denominator: bigint): bigint {
  if (denominator === 0n) return 0n
  const half = denominator / 2n
  return numerator >= 0n ? (numerator + half) / denominator : (numerator - half) / denominator
}

export function periodsPerYear(frequency: FinancePaymentFrequency) {
  if (frequency === FINANCE_PAYMENT_FREQUENCIES.WEEKLY) return 52
  if (frequency === FINANCE_PAYMENT_FREQUENCIES.QUARTERLY) return 4
  if (frequency === FINANCE_PAYMENT_FREQUENCIES.YEARLY) return 1
  return 12
}

export function periodRatePercent(annualRatePercent: string, frequency: FinancePaymentFrequency) {
  return prorateMoneyByCount(normalizeMoney(annualRatePercent), 1, periodsPerYear(frequency))
}

export function addPaymentPeriods(date: Date, frequency: FinancePaymentFrequency, steps: number) {
  if (frequency === FINANCE_PAYMENT_FREQUENCIES.WEEKLY) {
    return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 7 * steps))
  }
  const months =
    frequency === FINANCE_PAYMENT_FREQUENCIES.QUARTERLY
      ? 3 * steps
      : frequency === FINANCE_PAYMENT_FREQUENCIES.YEARLY
        ? 12 * steps
        : steps
  const day = date.getUTCDate()
  const target = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, 1))
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate()
  return new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), Math.min(day, lastDay)))
}

function periodRateScaled(annualRatePercent: string, frequency: FinancePaymentFrequency) {
  const pctCents = toCents(annualRatePercent)
  return (pctCents * SCALE) / (10000n * BigInt(periodsPerYear(frequency)))
}

function powScaled(base: bigint, exp: number) {
  let result = SCALE
  let factor = base
  let power = exp
  while (power > 0) {
    if (power % 2 === 1) result = (result * factor) / SCALE
    factor = (factor * factor) / SCALE
    power = Math.floor(power / 2)
  }
  return result
}

/** Conventional reducing-balance installment, or flat principal + flat interest. */
export function computeContractInstallment(input: {
  principal: string
  balloonPayment?: string
  annualRatePercent: string
  installmentCount: number
  frequency: FinancePaymentFrequency
  method: FinanceInterestMethod
}) {
  const balloon = normalizeMoney(input.balloonPayment ?? '0.00')
  const amortizing =
    compareMoney(input.principal, balloon) > 0 ? subtractMoney(input.principal, balloon, true) : '0.00'
  if (compareMoney(amortizing, '0.00') <= 0 || input.installmentCount < 1) return balloon
  if (input.method === FINANCE_INTEREST_METHODS.FLAT) {
    const yearsNumerator = input.installmentCount
    const yearsDenominator = periodsPerYear(input.frequency)
    const totalInterest = percentOfMoney(
      amortizing,
      prorateMoneyByCount(normalizeMoney(input.annualRatePercent), yearsNumerator, yearsDenominator),
    )
    const principalPart = prorateMoneyByCount(amortizing, 1, input.installmentCount)
    const interestPart = prorateMoneyByCount(totalInterest, 1, input.installmentCount)
    return addMoney(principalPart, interestPart)
  }
  if (compareMoney(normalizeMoney(input.annualRatePercent), '0.00') === 0) {
    return prorateMoneyByCount(amortizing, 1, input.installmentCount)
  }
  const principalCents = toCents(amortizing)
  const rate = periodRateScaled(input.annualRatePercent, input.frequency)
  const growth = powScaled(SCALE + rate, input.installmentCount)
  const numerator = principalCents * rate * growth
  const denominator = SCALE * (growth - SCALE)
  return fromCents(divHalfUp(numerator, denominator))
}

export function generateAmortizationSchedule(input: {
  principal: string
  annualRatePercent: string
  installmentCount: number
  frequency: FinancePaymentFrequency
  method: FinanceInterestMethod
  firstInstallmentDate: Date
  balloonPayment?: string
  fees?: string
  installmentAmount?: string
}): FinanceScheduleRow[] {
  const balloon = normalizeMoney(input.balloonPayment ?? '0.00')
  const fees = normalizeMoney(input.fees ?? '0.00')
  const installment =
    input.installmentAmount && compareMoney(normalizeMoney(input.installmentAmount), '0.00') > 0
      ? normalizeMoney(input.installmentAmount)
      : computeContractInstallment(input)
  const periodRate = periodRatePercent(input.annualRatePercent, input.frequency)
  const flatInterestTotal =
    input.method === FINANCE_INTEREST_METHODS.FLAT
      ? percentOfMoney(
          compareMoney(input.principal, balloon) > 0
            ? subtractMoney(input.principal, balloon, true)
            : input.principal,
          prorateMoneyByCount(
            normalizeMoney(input.annualRatePercent),
            input.installmentCount,
            periodsPerYear(input.frequency),
          ),
        )
      : '0.00'
  const rows: FinanceScheduleRow[] = []
  let opening = normalizeMoney(input.principal)
  for (let index = 1; index <= input.installmentCount; index += 1) {
    const last = index === input.installmentCount
    const interestAmount =
      input.method === FINANCE_INTEREST_METHODS.FLAT
        ? last
          ? subtractMoney(
              flatInterestTotal,
              rows.reduce((sum, row) => addMoney(sum, row.interestAmount), '0.00'),
              true,
            )
          : prorateMoneyByCount(flatInterestTotal, 1, input.installmentCount)
        : percentOfMoney(opening, periodRate)
    const feeAmount = index === 1 ? fees : '0.00'
    let principalRepayment = last
      ? opening
      : compareMoney(installment, interestAmount) > 0
        ? subtractMoney(installment, interestAmount, true)
        : '0.00'
    const maxPrincipal = last
      ? opening
      : compareMoney(opening, balloon) > 0
        ? subtractMoney(opening, balloon, true)
        : '0.00'
    if (compareMoney(principalRepayment, maxPrincipal) > 0) principalRepayment = maxPrincipal
    const closingPrincipal = subtractMoney(opening, principalRepayment, true)
    rows.push({
      installmentNumber: index,
      dueDate: addPaymentPeriods(input.firstInstallmentDate, input.frequency, index - 1),
      openingPrincipal: opening,
      interestAmount,
      principalRepayment,
      feeAmount,
      totalInstallment: addMoney(principalRepayment, interestAmount, feeAmount),
      closingPrincipal,
      paidInterest: '0.00',
      paidPrincipal: '0.00',
      paidFees: '0.00',
      status: FINANCE_INSTALLMENT_STATUSES.PENDING,
    })
    opening = closingPrincipal
  }
  return rows
}

export function refreshInstallmentStatus(row: FinanceScheduleRow, asOf: Date): FinanceScheduleRow {
  const unpaidInterest =
    compareMoney(row.paidInterest, row.interestAmount) >= 0
      ? '0.00'
      : subtractMoney(row.interestAmount, row.paidInterest, true)
  const unpaidPrincipal =
    compareMoney(row.paidPrincipal, row.principalRepayment) >= 0
      ? '0.00'
      : subtractMoney(row.principalRepayment, row.paidPrincipal, true)
  const unpaidFees =
    compareMoney(row.paidFees, row.feeAmount) >= 0 ? '0.00' : subtractMoney(row.feeAmount, row.paidFees, true)
  const unpaid = addMoney(unpaidInterest, unpaidPrincipal, unpaidFees)
  if (compareMoney(unpaid, '0.00') <= 0) {
    return { ...row, status: FINANCE_INSTALLMENT_STATUSES.PAID }
  }
  const started =
    compareMoney(row.paidInterest, '0.00') > 0 ||
    compareMoney(row.paidPrincipal, '0.00') > 0 ||
    compareMoney(row.paidFees, '0.00') > 0
  if (row.dueDate.getTime() < asOf.getTime()) {
    return { ...row, status: FINANCE_INSTALLMENT_STATUSES.OVERDUE }
  }
  return { ...row, status: started ? FINANCE_INSTALLMENT_STATUSES.PARTIAL : FINANCE_INSTALLMENT_STATUSES.PENDING }
}

export function allocateAgainstSchedule(
  schedule: FinanceScheduleRow[],
  paymentAmount: string,
  asOf: Date,
  kind: 'INSTALLMENT' | 'EARLY_SETTLEMENT' | 'EXTRA_PRINCIPAL' = 'INSTALLMENT',
  remainingPrincipal?: string,
) {
  let remainingPayment = normalizeMoney(paymentAmount)
  const next = schedule.map((row) => ({ ...row }))
  let interestPortion = '0.00'
  let principalPortion = '0.00'
  let feePortion = '0.00'
  let installmentNumber: number | undefined
  const loanPrincipal = normalizeMoney(
    remainingPrincipal ??
      next.reduce((sum, row) => addMoney(sum, subtractMoney(row.principalRepayment, row.paidPrincipal, true)), '0.00'),
  )

  if (kind === 'EARLY_SETTLEMENT') {
    for (const row of next) {
      const due = row.dueDate.getTime() <= asOf.getTime() || row.status === FINANCE_INSTALLMENT_STATUSES.OVERDUE
      const unpaidInterest = due ? subtractMoney(row.interestAmount, row.paidInterest, true) : '0.00'
      const unpaidFees = due ? subtractMoney(row.feeAmount, row.paidFees, true) : '0.00'
      const unpaidPrincipal = subtractMoney(row.principalRepayment, row.paidPrincipal, true)
      row.paidInterest = addMoney(row.paidInterest, unpaidInterest)
      row.paidFees = addMoney(row.paidFees, unpaidFees)
      row.paidPrincipal = addMoney(row.paidPrincipal, unpaidPrincipal)
      interestPortion = addMoney(interestPortion, unpaidInterest)
      feePortion = addMoney(feePortion, unpaidFees)
      principalPortion = addMoney(principalPortion, unpaidPrincipal)
      installmentNumber = installmentNumber ?? row.installmentNumber
    }
    remainingPayment = subtractMoney(remainingPayment, addMoney(interestPortion, principalPortion, feePortion), true)
  } else {
    const current = next.find((row) => row.status !== FINANCE_INSTALLMENT_STATUSES.PAID) ?? next[next.length - 1]
    if (current) {
      installmentNumber = current.installmentNumber
      const unpaidInterest = subtractMoney(current.interestAmount, current.paidInterest, true)
      const unpaidFees = subtractMoney(current.feeAmount, current.paidFees, true)
      const interest = compareMoney(remainingPayment, unpaidInterest) > 0 ? unpaidInterest : remainingPayment
      remainingPayment = subtractMoney(remainingPayment, interest, true)
      const fees = compareMoney(remainingPayment, unpaidFees) > 0 ? unpaidFees : remainingPayment
      remainingPayment = subtractMoney(remainingPayment, fees, true)
      const principalCap = loanPrincipal
      const principal = compareMoney(remainingPayment, principalCap) > 0 ? principalCap : remainingPayment
      remainingPayment = subtractMoney(remainingPayment, principal, true)
      current.paidInterest = addMoney(current.paidInterest, interest)
      current.paidFees = addMoney(current.paidFees, fees)
      current.paidPrincipal = addMoney(current.paidPrincipal, principal)
      interestPortion = interest
      feePortion = fees
      principalPortion = principal
    }
  }

  const remainingPrincipalAfter = subtractMoney(loanPrincipal, principalPortion, true)
  return {
    schedule: next.map((row) => refreshInstallmentStatus(row, asOf)),
    interestPortion,
    principalPortion,
    feePortion,
    remainingPayment,
    remainingPrincipalAfter,
    installmentNumber,
    totalApplied: addMoney(interestPortion, principalPortion, feePortion),
  }
}

export function rebuildUnpaidSchedule(
  schedule: FinanceScheduleRow[],
  remainingPrincipal: string,
  input: {
    annualRatePercent: string
    frequency: FinancePaymentFrequency
    method: FinanceInterestMethod
    balloonPayment?: string
  },
) {
  const paid = schedule.filter((row) => row.status === FINANCE_INSTALLMENT_STATUSES.PAID)
  const unpaid = schedule.filter((row) => row.status !== FINANCE_INSTALLMENT_STATUSES.PAID)
  if (unpaid.length === 0 || compareMoney(remainingPrincipal, '0.00') <= 0) {
    return [
      ...paid,
      ...unpaid.map((row) =>
        refreshInstallmentStatus(
          {
            ...row,
            openingPrincipal: '0.00',
            principalRepayment: row.paidPrincipal,
            closingPrincipal: '0.00',
            interestAmount: row.paidInterest,
            feeAmount: row.paidFees,
            totalInstallment: addMoney(row.paidPrincipal, row.paidInterest, row.paidFees),
          },
          row.dueDate,
        ),
      ),
    ]
  }
  const rebuilt = generateAmortizationSchedule({
    principal: remainingPrincipal,
    annualRatePercent: input.annualRatePercent,
    installmentCount: unpaid.length,
    frequency: input.frequency,
    method: input.method,
    firstInstallmentDate: unpaid[0]!.dueDate,
    balloonPayment: input.balloonPayment,
    fees: '0.00',
  }).map((row, index) => ({
    ...row,
    installmentNumber: unpaid[index]!.installmentNumber,
    dueDate: unpaid[index]!.dueDate,
    paidInterest: unpaid[index]!.paidInterest,
    paidPrincipal: unpaid[index]!.paidPrincipal,
    paidFees: unpaid[index]!.paidFees,
  }))
  return [...paid, ...rebuilt.map((row) => refreshInstallmentStatus(row, row.dueDate))]
}

export function earlySettlementAmount(schedule: FinanceScheduleRow[], asOf: Date) {
  let total = '0.00'
  for (const row of schedule) {
    const due = row.dueDate.getTime() <= asOf.getTime() || row.status === FINANCE_INSTALLMENT_STATUSES.OVERDUE
    total = addMoney(total, subtractMoney(row.principalRepayment, row.paidPrincipal, true))
    if (due) {
      total = addMoney(
        total,
        subtractMoney(row.interestAmount, row.paidInterest, true),
        subtractMoney(row.feeAmount, row.paidFees, true),
      )
    }
  }
  return total
}
