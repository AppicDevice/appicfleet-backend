/**
 * Resolves the vehicle unit rate used by booking and contract quotes.
 * The current active rate card is the base. A dated bulk rule adjusts that
 * amount only when the vehicle is selected on the rule and the rental dates
 * fall inside the rule window. Cards themselves are not rewritten.
 */
import { RATE_TYPES, type RateType } from '../../constants/vehicles.js'
import { findVehicleById } from '../../repositories/vehicles/vehicle.repository.js'
import { resolveBranchTimezone } from '../contracts/contract-timezone.js'
import { VehiclePriceRule } from '../../models/vehicle-fleet.model.js'
import { findActiveRates, type VehicleRateRecord } from '../../repositories/vehicles/vehicle-rate.repository.js'
import { toObjectId } from '../../repositories/object-id.js'
import { addMoney, multiplyMoney, normalizeMoney, percentOfMoney, subtractMoney } from '../../utils/money.js'
import { getZonedYmd } from '../vehicles/fleet-timezone.js'
import {
  periodUnits,
  rentalDurationDays,
  resolveRentalPeriod,
  type RentalPeriod,
} from './rental-pricing.service.js'

export type ResolvedVehicleRate = {
  currency: string
  unitAmount: string
  rateType: RateType
}

function coveringCard(cards: VehicleRateRecord[], at: Date): VehicleRateRecord | undefined {
  const instant = at.getTime()
  return cards
    .filter(
      (card) =>
        card.effectiveFrom.getTime() <= instant &&
        (card.effectiveTo === null || instant < card.effectiveTo.getTime()),
    )
    .sort((left, right) => right.effectiveFrom.getTime() - left.effectiveFrom.getTime())[0]
}

/** Newest active card. A rent saved today starts at "now", so a pickup earlier the same day still uses it. */
function currentCard(cards: VehicleRateRecord[], at: Date): VehicleRateRecord | undefined {
  const open = cards.filter((card) => card.effectiveTo === null || card.effectiveTo.getTime() > at.getTime())
  const pool = open.length > 0 ? open : cards
  return [...pool].sort((left, right) => {
    const byUpdated = right.updatedAt.getTime() - left.updatedAt.getTime()
    if (byUpdated !== 0) return byUpdated
    return right.effectiveFrom.getTime() - left.effectiveFrom.getTime()
  })[0] ?? coveringCard(cards, at)
}

function calendarDay(value: Date): string {
  return value.toISOString().slice(0, 10)
}

function applyPercentChange(amount: string, percentChange: number): string {
  const base = normalizeMoney(amount)
  const magnitude = Math.abs(percentChange).toFixed(2)
  const delta = percentOfMoney(base, magnitude)
  if (percentChange < 0) return subtractMoney(base, delta)
  if (percentChange > 0) return addMoney(base, delta)
  return base
}

async function loadCoveringCard(
  vehicleId: string,
  organizationId: string,
  rateType: RateType,
  startsAt: Date,
): Promise<VehicleRateRecord | undefined> {
  const cards = await findActiveRates(vehicleId, organizationId, rateType)
  return currentCard(cards, startsAt)
}

async function baseRateForPeriod(input: {
  vehicleId: string
  organizationId: string
  startsAt: Date
  period: RentalPeriod
}): Promise<ResolvedVehicleRate | undefined> {
  if (input.period === 'weekly') {
    const weekly = await loadCoveringCard(input.vehicleId, input.organizationId, RATE_TYPES.WEEKLY, input.startsAt)
    if (weekly) return { currency: weekly.currency, unitAmount: normalizeMoney(weekly.amount), rateType: RATE_TYPES.WEEKLY }
  }
  if (input.period === 'monthly') {
    const monthly = await loadCoveringCard(input.vehicleId, input.organizationId, RATE_TYPES.MONTHLY, input.startsAt)
    if (monthly) {
      return { currency: monthly.currency, unitAmount: normalizeMoney(monthly.amount), rateType: RATE_TYPES.MONTHLY }
    }
  }
  if (input.period === 'yearly') {
    const monthly = await loadCoveringCard(input.vehicleId, input.organizationId, RATE_TYPES.MONTHLY, input.startsAt)
    if (monthly) {
      return {
        currency: monthly.currency,
        unitAmount: multiplyMoney(normalizeMoney(monthly.amount), 12),
        rateType: RATE_TYPES.MONTHLY,
      }
    }
  }

  const daily = await loadCoveringCard(input.vehicleId, input.organizationId, RATE_TYPES.DAILY, input.startsAt)
  if (!daily) return undefined
  const dailyAmount = normalizeMoney(daily.amount)
  if (input.period === 'weekly') {
    return { currency: daily.currency, unitAmount: multiplyMoney(dailyAmount, 7), rateType: RATE_TYPES.DAILY }
  }
  if (input.period === 'monthly') {
    return { currency: daily.currency, unitAmount: multiplyMoney(dailyAmount, 30), rateType: RATE_TYPES.DAILY }
  }
  if (input.period === 'yearly') {
    return { currency: daily.currency, unitAmount: multiplyMoney(dailyAmount, 365), rateType: RATE_TYPES.DAILY }
  }
  return { currency: daily.currency, unitAmount: dailyAmount, rateType: RATE_TYPES.DAILY }
}

function ruleRateTypeMatches(ruleRateType: string, quotedRateType: RateType): boolean {
  const normalized = ruleRateType.toUpperCase()
  return normalized === 'ALL' || normalized === quotedRateType
}

async function matchingRulePercent(input: {
  vehicleId: string
  organizationId: string
  startsAt: Date
  endsAt: Date
  rateType: RateType
}): Promise<number | undefined> {
  const organizationId = toObjectId(input.organizationId)
  const vehicleId = toObjectId(input.vehicleId)
  if (!organizationId || !vehicleId) return undefined

  const vehicle = await findVehicleById(input.vehicleId)
  const timeZone = await resolveBranchTimezone(vehicle?.branchId)
  const startDay = getZonedYmd(input.startsAt, timeZone)
  const endDay = getZonedYmd(input.endsAt, timeZone)
  const rules = await VehiclePriceRule.find({
    organizationId,
    status: 'ACTIVE',
    vehicleIds: vehicleId,
    effectiveFrom: { $ne: null },
    effectiveTo: { $ne: null },
    $or: [{ snapshots: { $exists: false } }, { snapshots: { $size: 0 } }],
  })
    .sort({ createdAt: -1 })
    .lean()

  for (const rule of rules) {
    if (!rule.effectiveFrom || !rule.effectiveTo) continue
    if (!ruleRateTypeMatches(String(rule.rateType ?? 'ALL'), input.rateType)) continue
    const fromDay = calendarDay(rule.effectiveFrom)
    const toDay = calendarDay(rule.effectiveTo)
    if (startDay < fromDay || endDay > toDay) continue
    return Number(rule.percentChange)
  }
  return undefined
}

export async function resolveVehicleUnitRate(input: {
  vehicleId: string
  organizationId: string
  startsAt: Date
  endsAt: Date
  rentalPeriod?: string
}): Promise<ResolvedVehicleRate | undefined> {
  const period = resolveRentalPeriod(input.rentalPeriod ?? 'daily')
  const base = await baseRateForPeriod({
    vehicleId: input.vehicleId,
    organizationId: input.organizationId,
    startsAt: input.startsAt,
    period,
  })
  if (!base) return undefined

  const percentChange = await matchingRulePercent({
    vehicleId: input.vehicleId,
    organizationId: input.organizationId,
    startsAt: input.startsAt,
    endsAt: input.endsAt,
    rateType: base.rateType,
  })
  if (percentChange === undefined) return base
  return {
    ...base,
    unitAmount: applyPercentChange(base.unitAmount, percentChange),
  }
}

export function contractQuoteTotals(input: {
  startsAt: Date
  endsAt: Date
  rentalPeriod?: string
  unitAmount: string
}): { quantityDays: number; totalAmount: string } {
  const period = resolveRentalPeriod(input.rentalPeriod ?? 'daily')
  const quantityDays = rentalDurationDays(input.startsAt, input.endsAt)
  const units = periodUnits(quantityDays, period)
  return {
    quantityDays,
    totalAmount: multiplyMoney(normalizeMoney(input.unitAmount), Math.max(units, 0)),
  }
}
