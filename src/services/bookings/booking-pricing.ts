import { ADDON_CHARGE_TYPES } from '../../constants/addons.js'
import { ENTITY_STATUSES } from '../../constants/roles.js'
import { RATE_TYPES } from '../../constants/vehicles.js'
import { listAddons, type AddonRecord } from '../../repositories/addons/addon.repository.js'
import type { BookingAddonLine, BookingPricing } from '../../repositories/bookings/booking.repository.js'
import { addonAppliesToVehicleType } from '../addons/addon-vehicle-types.js'
import { resolveAddonFeeString } from '../addons/addon-period-fee.js'
import { calculateRental } from '../pricing/rental-pricing.service.js'
import { resolveVehicleUnitRate } from '../pricing/vehicle-rate-quote.js'
import { addMoney, isMoneyString, multiplyMoney, normalizeMoney } from '../../utils/money.js'
import { invalidField } from '../../utils/httpErrors.js'
import { billableDays } from './booking-rules.js'

export type BookingAddonSelection = {
  code: string
  qty?: number
}

/**
 * Daily quote from the vehicle rate that covers pickup, then any dated bulk
 * rule whose window contains the booking dates. No card means no quote.
 */
export async function quoteBooking(input: {
  vehicleId: string
  organizationId: string
  startsAt: Date
  endsAt: Date
  unitAmount?: string
}): Promise<BookingPricing | undefined> {
  const days = billableDays(input.startsAt, input.endsAt)
  if (days < 1) return undefined
  const resolved = await resolveVehicleUnitRate({
    vehicleId: input.vehicleId,
    organizationId: input.organizationId,
    startsAt: input.startsAt,
    endsAt: input.endsAt,
    rentalPeriod: 'daily',
  })
  const override = input.unitAmount?.trim()
  if (override && !isMoneyString(override)) {
    throw invalidField('unitAmount', 'Enter a non-negative amount with up to 2 decimals')
  }
  const unitAmount = override ? normalizeMoney(override) : resolved?.unitAmount
  if (!unitAmount) return undefined
  return {
    currency: resolved?.currency ?? 'AED',
    unitAmount,
    quantityDays: days,
    totalAmount: multiplyMoney(unitAmount, days),
    rateType: resolved?.rateType ?? RATE_TYPES.DAILY,
  }
}

function isOneTime(addon: AddonRecord): boolean {
  return (
    addon.chargeType === ADDON_CHARGE_TYPES.ADDRESS_FEE ||
    addon.chargeType === ADDON_CHARGE_TYPES.FIXED ||
    addon.chargeType === ADDON_CHARGE_TYPES.NONE
  )
}

export async function quoteBookingReservation(input: {
  vehicleId: string
  organizationId: string
  vehicleCategory?: string
  startsAt: Date
  endsAt: Date
  addons?: BookingAddonSelection[]
  addVat?: boolean
  amountContainsVat?: boolean
  unitAmount?: string
}): Promise<{ pricing?: BookingPricing; addons: BookingAddonLine[] }> {
  const rental = await quoteBooking(input)
  const catalog = await listAddons({
    organizationId: input.organizationId,
    skip: 0,
    take: 500,
    status: ENTITY_STATUSES.ACTIVE,
    showOnContract: true,
  })
  const byCode = new Map(catalog.items.map((row) => [row.code.toUpperCase(), row]))
  const days = rental?.quantityDays ?? billableDays(input.startsAt, input.endsAt)
  const lines: BookingAddonLine[] = []

  for (const selection of input.addons ?? []) {
    const code = selection.code.trim().toUpperCase()
    const addon = byCode.get(code)
    if (!addon) throw invalidField('addons', `Add-on ${code} is not available.`)
    if (!addonAppliesToVehicleType(addon, input.vehicleCategory)) {
      throw invalidField('addons', `${addon.name} is not linked to this vehicle.`)
    }
    const qty = Math.max(1, Math.trunc(selection.qty ?? 1))
    const fee = normalizeMoney(resolveAddonFeeString(addon, 'daily') || '0')
    const oneTime = isOneTime(addon)
    const amount = oneTime ? multiplyMoney(fee, qty) : multiplyMoney(multiplyMoney(fee, days), qty)
    lines.push({
      code: addon.code,
      name: addon.name,
      category: addon.category,
      chargeType: addon.chargeType,
      qty,
      fee,
      amount,
      oneTime,
    })
  }

  if (!rental) return { pricing: undefined, addons: lines }

  const extrasTotal = lines.reduce((sum, line) => addMoney(sum, line.amount), '0.00')
  const priced = calculateRental({
    startsAt: input.startsAt,
    endsAt: input.endsAt,
    billingFrequency: 'daily',
    unitPrice: rental.unitAmount,
    extrasTotal,
    addVat: input.addVat !== false,
    amountContainsVat: input.amountContainsVat === true,
  })

  return {
    addons: lines,
    pricing: {
      ...rental,
      extrasTotal: priced.extrasTotal,
      taxableAmount: priced.taxableAmount,
      vatRatePercent: priced.vatRatePercent,
      vatAmount: priced.vatAmount,
      netAmount: priced.netAmount,
      grandTotal: priced.totalAmount,
    },
  }
}
