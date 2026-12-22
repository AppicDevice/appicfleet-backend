/**
 * Money is never a JS number. Amounts travel and are stored as decimal strings ("150.00").
 * Signed amounts ("-50.00") are allowed for credits / vehicle-replacement adjustments.
 */
export const MONEY_REGEX = /^\d{1,12}(\.\d{1,2})?$/
export const SIGNED_MONEY_REGEX = /^-?\d{1,12}(\.\d{1,2})?$/

export function isMoneyString(value: string): boolean {
  return MONEY_REGEX.test(value)
}

export function isSignedMoneyString(value: string): boolean {
  return SIGNED_MONEY_REGEX.test(value)
}

/** "150" -> "150.00", "150.5" -> "150.50", "-50.5" -> "-50.50". */
export function normalizeMoney(value: string): string {
  const trimmedInput = value.trim()
  const negative = trimmedInput.startsWith('-')
  const raw = negative ? trimmedInput.slice(1) : trimmedInput
  const [whole = '0', fraction = ''] = raw.split('.')
  const trimmed = whole.replace(/^0+(?=\d)/, '') || '0'
  const normalized = `${trimmed}.${fraction.padEnd(2, '0')}`
  if (negative && !/^0+\.0+$/.test(normalized)) return `-${normalized}`
  return normalized
}

/** True for "0", "0.0", "0.00", "-0.00". */
export function isZeroMoney(value: string): boolean {
  return /^-?0+(\.0+)?$/.test(value)
}

function toCents(amount: string): bigint {
  const normalized = normalizeMoney(amount)
  const negative = normalized.startsWith('-')
  const absolute = negative ? normalized.slice(1) : normalized
  const [whole = '0', fraction = '00'] = absolute.split('.')
  const cents = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0').slice(0, 2))
  return negative ? -cents : cents
}

function fromCents(cents: bigint): string {
  const negative = cents < 0n
  const absolute = negative ? -cents : cents
  const frac = (absolute % 100n).toString().padStart(2, '0')
  return `${negative ? '-' : ''}${absolute / 100n}.${frac}`
}

/** Multiplies a money string by a whole quantity. The result is a 2-decimal string, never a float. */
export function multiplyMoney(amount: string, quantity: number): string {
  if (!Number.isInteger(quantity) || quantity < 0) {
    throw new Error('quantity must be a non-negative integer')
  }
  return fromCents(toCents(amount) * BigInt(quantity))
}

/** Adds money strings with BigInt cents. */
export function addMoney(...amounts: string[]): string {
  return fromCents(amounts.reduce((sum, amount) => sum + toCents(amount), 0n))
}

/** Subtracts `b` from `a`. Throws if the result would be negative unless `allowNegative` is set. */
export function subtractMoney(a: string, b: string, allowNegative = false): string {
  const result = toCents(a) - toCents(b)
  if (!allowNegative && result < 0n) throw new Error('Money result would be negative')
  return fromCents(result)
}

/** -1 if a < b, 0 if equal, 1 if a > b. */
export function compareMoney(a: string, b: string): -1 | 0 | 1 {
  const left = toCents(a)
  const right = toCents(b)
  if (left < right) return -1
  if (left > right) return 1
  return 0
}

/**
 * Applies a percent rate (e.g. "5.00" for 5%) to a money amount.
 * Uses integer cents with half-up rounding to the nearest cent.
 */
export function percentOfMoney(amount: string, ratePercent: string): string {
  const rate = normalizeMoney(ratePercent)
  const [whole = '0', fraction = '00'] = rate.split('.')
  const rateBp = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0').slice(0, 2))
  const product = toCents(amount) * rateBp
  const rounded = (product + 5000n) / 10000n
  return fromCents(rounded)
}

/**
 * Prorates `amount` by integer `numerator / denominator` with half-up cent rounding.
 * Example: 960.00 × 10 / 7 → 1371.43.
 */
export function prorateMoneyByCount(amount: string, numerator: number, denominator: number): string {
  if (!Number.isInteger(numerator) || numerator < 0) {
    throw new Error('numerator must be a non-negative integer')
  }
  if (!Number.isInteger(denominator) || denominator <= 0) {
    throw new Error('denominator must be a positive integer')
  }
  if (numerator === 0) return '0.00'
  const denom = BigInt(denominator)
  const product = toCents(amount) * BigInt(numerator)
  const rounded = (product + denom / 2n) / denom
  return fromCents(rounded)
}

/**
 * Prorates `amount` by `numerator / denominator` with half-up cent rounding.
 * Used to remove VAT from collected amounts without floating-point math.
 */
export function prorateMoney(amount: string, numerator: string, denominator: string): string {
  const denom = toCents(denominator)
  if (denom === 0n) return '0.00'
  const product = toCents(amount) * toCents(numerator)
  const half = denom < 0n ? -denom / 2n : denom / 2n
  const rounded = product >= 0n ? (product + half) / denom : (product - half) / denom
  return fromCents(rounded)
}

/**
 * Prorate a money total across days (D004). Uses integer cents with remainder
 * distributed to the first days so parts always sum exactly to the total.
 * Example: 2500.00 over 30 days → 9 days = 750.00, remaining 21 = 1750.00.
 */
export function allocateMoneyByDays(total: string, totalDays: number, takeDays: number): string {
  if (!Number.isInteger(totalDays) || totalDays <= 0) throw new Error('totalDays must be a positive integer')
  if (!Number.isInteger(takeDays) || takeDays < 0) throw new Error('takeDays must be a non-negative integer')
  if (takeDays === 0) return '0.00'
  if (takeDays >= totalDays) return normalizeMoney(total)
  const cents = toCents(total)
  const base = cents / BigInt(totalDays)
  const remainder = cents % BigInt(totalDays)
  // First `remainder` days get +1 cent.
  const extra = BigInt(Math.min(takeDays, Number(remainder)))
  return fromCents(base * BigInt(takeDays) + extra)
}
