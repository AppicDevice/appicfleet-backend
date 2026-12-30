import { ADDON_CATEGORIES, ADDON_CHARGE_TYPES, ADDON_LIABILITY_KINDS } from '../../constants/addons.js'
import { CHARGE_KINDS } from '../../constants/contracts.js'
import { DEFAULT_CURRENCY } from '../../constants/finance.js'
import { listAddons } from '../../repositories/addons/addon.repository.js'
import {
  findChargeBySource,
  insertCharge,
  listCharges,
  updateChargeTaxAmounts,
  type ContractRecord,
} from '../../repositories/contracts/contract.repository.js'
import { addMoney, compareMoney, multiplyMoney, normalizeMoney, percentOfMoney, subtractMoney } from '../../utils/money.js'
import { conflict } from '../../utils/httpErrors.js'
import { resolveAddonFeeString } from '../addons/addon-period-fee.js'
import {
  applyProratedRentalFromDetails,
  partialPeriodPolicyFromFlag,
  periodFeeForWindow,
  rateTypeForPeriod,
  rentalDurationDays,
  resolveCustomPeriodDays,
  resolveRentalPeriod as resolveBillingPeriod,
  vatFlagsFromDetails,
  type RentalPeriod,
} from '../pricing/rental-pricing.service.js'
import { splitInclusive } from '../tax/tax-calc.js'
import { extensionRentalAmount } from './contract-pricing.js'

type CustomAddonRow = { enabled?: boolean; fee?: string; qty?: string; oneTime?: boolean }

function flagOf(value: unknown): boolean {
  return value === true || value === 'true' || value === 1 || value === '1'
}

function moneyOf(value: unknown): string {
  const raw = value == null ? '' : String(value).trim()
  if (!raw) return '0.00'
  try {
    return normalizeMoney(raw)
  } catch {
    return '0.00'
  }
}

/** Same VAT rule as the contract invoice: contract flags, then the configured VAT rate. */
export async function resolveContractChargeTax(contract: ContractRecord): Promise<{
  ratePercent: string
  inclusive: boolean
}> {
  const details = (contract.details ?? {}) as Record<string, unknown>
  const flags = vatFlagsFromDetails(details)
  if (!flags.addVat && !flags.amountContainsVat) {
    return { ratePercent: '0.00', inclusive: false }
  }
  const { resolveApplicableTax, taxConfigurationFailure } = await import('../tax/tax-engine.service.js')
  try {
    const resolved = await resolveApplicableTax({
      organizationId: contract.organizationId,
      legalEntityId: contract.legalEntityId,
      at: new Date(),
      vatApplicable: true,
      pricingMode: flags.amountContainsVat ? 'INCLUSIVE' : 'EXCLUSIVE',
      transactionType: 'CONTRACT_CHARGE',
    })
    return {
      ratePercent: normalizeMoney(resolved.taxRatePercent),
      inclusive: flags.amountContainsVat,
    }
  } catch (error) {
    throw taxConfigurationFailure(error)
  }
}

export function contractChargeTaxAmounts(
  lineAmount: string,
  ratePercent: string,
  inclusive: boolean,
): { taxAmount: string; totalAmount: string } {
  const amount = normalizeMoney(lineAmount)
  const rate = normalizeMoney(ratePercent || '0')
  if (rate === '0.00') return { taxAmount: '0.00', totalAmount: amount }
  if (inclusive) {
    const split = splitInclusive(amount, rate)
    return { taxAmount: split.taxAmount, totalAmount: amount }
  }
  const taxAmount = percentOfMoney(amount, rate)
  return { taxAmount, totalAmount: addMoney(amount, taxAmount) }
}

function storedChargeNet(charge: {
  unitAmount?: unknown
  quantityDays?: unknown
  totalAmount?: unknown
  taxAmount?: unknown
}): string {
  const unit = moneyOf(charge.unitAmount)
  const quantityRaw = Number(charge.quantityDays)
  const quantity = Number.isInteger(quantityRaw) && quantityRaw > 0 ? quantityRaw : 1
  let product = unit
  try {
    product = multiplyMoney(unit, quantity)
  } catch {
    product = unit
  }
  const storedTotal = moneyOf(charge.totalAmount)
  const taxAmount = moneyOf(charge.taxAmount)
  const storedLooksExclusive =
    compareMoney(storedTotal, product) === 0 || compareMoney(storedTotal, unit) === 0
  if (!storedLooksExclusive && taxAmount !== '0.00') {
    try {
      return subtractMoney(storedTotal, taxAmount, true)
    } catch {
      return storedTotal
    }
  }
  return storedTotal !== '0.00' ? storedTotal : product
}

function resolveRentalPeriod(details: Record<string, unknown>): RentalPeriod {
  return resolveBillingPeriod(details.rentalPeriod)
}

function taxOn(amount: string, ratePercent: string): { taxAmount: string; totalWithTax: string } {
  const rate = normalizeMoney(ratePercent || '0')
  // tax = amount * rate / 100, computed via cents-safe multiply of (amount * rateCents) / 10000
  const [whole = '0', frac = '00'] = rate.split('.')
  const rateCents = Number(whole) * 100 + Number((frac + '00').slice(0, 2))
  if (!Number.isFinite(rateCents) || rateCents <= 0) {
    return { taxAmount: '0.00', totalWithTax: normalizeMoney(amount) }
  }
  const baseCents =
    Number(normalizeMoney(amount).split('.')[0] ?? '0') * 100 +
    Number((normalizeMoney(amount).split('.')[1] ?? '00').padEnd(2, '0').slice(0, 2))
  const taxCents = Math.round((baseCents * rateCents) / 10_000)
  const taxAmount = `${Math.floor(taxCents / 100)}.${String(taxCents % 100).padStart(2, '0')}`
  return { taxAmount, totalWithTax: addMoney(normalizeMoney(amount), taxAmount) }
}

/**
 * D035 — materialize selected protection/addon lines as contract charges.
 * Unique (contractId, kind, sourceId) rejects duplicate event charges.
 */
export async function syncContractProtectionCharges(
  contract: ContractRecord,
  actorUserId: string,
  taxRatePercent?: string,
): Promise<{ created: number; skipped: number; updated: number }> {
  const details = (contract.details ?? {}) as Record<string, unknown>
  const protection = Array.isArray(details.protection)
    ? details.protection.map((row) => String(row).toUpperCase())
    : []
  const customAddons =
    details.customAddons && typeof details.customAddons === 'object'
      ? (details.customAddons as Record<string, CustomAddonRow>)
      : {}

  const catalog = await listAddons({
    organizationId: contract.organizationId,
    skip: 0,
    take: 500,
    showOnContract: true,
  })
  const byCode = new Map(catalog.items.map((row) => [row.code.toUpperCase(), row]))

  let created = 0
  let skipped = 0
  let updated = 0
  const taxPolicy = taxRatePercent
    ? { ratePercent: normalizeMoney(taxRatePercent), inclusive: false }
    : await resolveContractChargeTax(contract)
  const existingCharges = await listCharges(contract.id)
  const periodStart = contract.startsAt
  const periodEnd = contract.endsAt
  const days = Math.max(1, rentalDurationDays(periodStart, periodEnd) || 1)

  const rentalPeriod = resolveRentalPeriod(details)
  const customPeriodDays = resolveCustomPeriodDays(details.customPeriodDays)
  const policy = partialPeriodPolicyFromFlag(applyProratedRentalFromDetails(details))
  const chargeRateType = rateTypeForPeriod(rentalPeriod)
  const windowFee = (fee: string, qty = 1) =>
    multiplyMoney(periodFeeForWindow(fee, days, rentalPeriod, policy, customPeriodDays), qty)

  async function ensureLine(input: {
    kind: string
    sourceId: string
    unitAmount: string
    quantityDays: number
    liabilityKind: 'NONE' | 'WAIVER' | 'SECURITY_DEPOSIT'
  }) {
    const existing = await findChargeBySource(contract.id, input.kind, input.sourceId)
    const unit = normalizeMoney(input.unitAmount)
    const lineAmount = multiplyMoney(unit, input.quantityDays)
    if (existing) {
      const current = existingCharges.find((row) => String(row._id) === existing.id)
      const existingNet = current ? storedChargeNet(current) : lineAmount
      const taxed = contractChargeTaxAmounts(existingNet, taxPolicy.ratePercent, taxPolicy.inclusive)
      const sameTax =
        current &&
        normalizeMoney(String(current.taxRatePercent ?? '0')) === taxPolicy.ratePercent &&
        normalizeMoney(String(current.taxAmount ?? '0')) === taxed.taxAmount &&
        normalizeMoney(String(current.totalAmount ?? '0')) === taxed.totalAmount
      if (!sameTax) {
        await updateChargeTaxAmounts(existing.id, {
          taxRatePercent: taxPolicy.ratePercent,
          taxAmount: taxed.taxAmount,
          totalAmount: taxed.totalAmount,
        })
        updated += 1
      } else {
        skipped += 1
      }
      return
    }
    const taxed = contractChargeTaxAmounts(lineAmount, taxPolicy.ratePercent, taxPolicy.inclusive)
    try {
      await insertCharge({
        contractId: contract.id,
        organizationId: contract.organizationId,
        kind: input.kind,
        sourceId: input.sourceId,
        currency: (contract.currency || DEFAULT_CURRENCY).toUpperCase(),
        unitAmount: unit,
        quantityDays: input.quantityDays,
        totalAmount: taxed.totalAmount,
        taxRatePercent: taxPolicy.ratePercent,
        taxAmount: taxed.taxAmount,
        liabilityKind: input.liabilityKind,
        rateType: chargeRateType,
        periodStart,
        periodEnd,
        createdBy: actorUserId,
      })
      created += 1
    } catch (error) {
      if ((error as { code?: string }).code === 'CONFLICT') {
        skipped += 1
        return
      }
      throw error
    }
  }

  const protectionFees =
    details.protectionFees && typeof details.protectionFees === 'object'
      ? (details.protectionFees as Record<string, unknown>)
      : {}

  for (const code of protection) {
    const addon = byCode.get(code)
    if (!addon || addon.category !== ADDON_CATEGORIES.PROTECTION) continue
    if (addon.liabilityKind === ADDON_LIABILITY_KINDS.SECURITY_DEPOSIT) {
      throw conflict(`Protection ${code} cannot be a refundable security deposit (D035).`)
    }
    const overrideRaw = protectionFees[code] ?? protectionFees[code.toLowerCase()]
    const override =
      typeof overrideRaw === 'string' || typeof overrideRaw === 'number'
        ? String(overrideRaw).trim()
        : ''
    const catalogFee = resolveAddonFeeString(addon, rentalPeriod)
    const fee =
      override !== ''
        ? normalizeMoney(override)
        : catalogFee
          ? normalizeMoney(catalogFee)
          : '0.00'
    if (fee === '0.00') continue
    const billed = windowFee(fee)
    await ensureLine({
      kind: CHARGE_KINDS.PROTECTION,
      sourceId: `protection:${code}`,
      unitAmount: billed,
      quantityDays: 1,
      liabilityKind: 'WAIVER',
    })
  }

  for (const [code, row] of Object.entries(customAddons)) {
    if (!row?.enabled) continue
    const addon = byCode.get(code.toUpperCase())
    const catalogFee = addon ? resolveAddonFeeString(addon, rentalPeriod) : undefined
    const feeRaw = row.fee?.trim() || catalogFee || '0'
    const fee = normalizeMoney(feeRaw || '0')
    if (fee === '0.00') continue
    const qty = Math.max(1, Number.parseInt(row.qty || '1', 10) || 1)
    const isAddress = addon?.chargeType === ADDON_CHARGE_TYPES.ADDRESS_FEE || row.oneTime === true
    // Address fees are one-shot; recurring extras follow the rental billing policy.
    const billed = isAddress ? multiplyMoney(fee, qty) : windowFee(fee, qty)
    const liabilityKind =
      addon?.liabilityKind === ADDON_LIABILITY_KINDS.WAIVER
        ? 'WAIVER'
        : addon?.liabilityKind === ADDON_LIABILITY_KINDS.SECURITY_DEPOSIT
          ? 'SECURITY_DEPOSIT'
          : 'NONE'
    await ensureLine({
      kind: addon?.category === ADDON_CATEGORIES.PROTECTION ? CHARGE_KINDS.PROTECTION : CHARGE_KINDS.ADDON,
      sourceId: `addon:${code.toUpperCase()}`,
      unitAmount: billed,
      quantityDays: 1,
      liabilityKind,
    })
  }

  // Manual form stores delivery / baby seats / insurance as dedicated flags, not customAddons.
  // Contract and PDF totals include those extras; activation must bill the same amounts.
  if (flagOf(details.deliver)) {
    const catalogFee = byCode.get('DELIVER')
      ? resolveAddonFeeString(byCode.get('DELIVER')!, rentalPeriod)
      : undefined
    const fee = moneyOf(details.deliveryFee || catalogFee)
    if (fee !== '0.00') {
      await ensureLine({
        kind: CHARGE_KINDS.ADDON,
        sourceId: 'addon:DELIVER',
        unitAmount: fee,
        quantityDays: 1,
        liabilityKind: 'NONE',
      })
    }
  }

  if (flagOf(details.babySeats) || moneyOf(details.babySeatFee) !== '0.00') {
    const catalogFee = byCode.get('BABY_SEATS')
      ? resolveAddonFeeString(byCode.get('BABY_SEATS')!, rentalPeriod)
      : undefined
    const fee = moneyOf(details.babySeatFee || catalogFee)
    const qty = Math.max(1, Number.parseInt(String(details.babySeatCount || '1'), 10) || 1)
    if (fee !== '0.00') {
      await ensureLine({
        kind: CHARGE_KINDS.ADDON,
        sourceId: 'addon:BABY_SEATS',
        unitAmount: windowFee(fee, qty),
        quantityDays: 1,
        liabilityKind: 'NONE',
      })
    }
  }

  if (flagOf(details.insurance)) {
    const catalogFee = byCode.get('INSURANCE')
      ? resolveAddonFeeString(byCode.get('INSURANCE')!, rentalPeriod)
      : undefined
    const fee = moneyOf(details.insuranceFee || catalogFee)
    if (fee !== '0.00') {
      await ensureLine({
        kind: CHARGE_KINDS.ADDON,
        sourceId: 'addon:INSURANCE',
        unitAmount: windowFee(fee),
        quantityDays: 1,
        liabilityKind: 'NONE',
      })
    }
  }

  const pickup = moneyOf(details.pickupCharge)
  if (pickup !== '0.00') {
    await ensureLine({
      kind: CHARGE_KINDS.ADDON,
      sourceId: 'addon:PICKUP',
      unitAmount: pickup,
      quantityDays: 1,
      liabilityKind: 'NONE',
    })
  }
  const dropOff = moneyOf(details.dropOffCharge)
  if (dropOff !== '0.00') {
    await ensureLine({
      kind: CHARGE_KINDS.ADDON,
      sourceId: 'addon:DROPOFF',
      unitAmount: dropOff,
      quantityDays: 1,
      liabilityKind: 'NONE',
    })
  }
  if (flagOf(details.cardooRent)) {
    const fee = moneyOf(details.cardooAmount) !== '0.00' ? moneyOf(details.cardooAmount) : moneyOf(details.cardooFee)
    if (fee !== '0.00') {
      await ensureLine({
        kind: CHARGE_KINDS.ADDON,
        sourceId: 'addon:CARDOO',
        unitAmount: fee,
        quantityDays: 1,
        liabilityKind: 'NONE',
      })
    }
  }
  const extraDriver =
    moneyOf(details.additionalDriverCharge) !== '0.00'
      ? moneyOf(details.additionalDriverCharge)
      : moneyOf(details.addDriverFee)
  if (extraDriver !== '0.00') {
    await ensureLine({
      kind: CHARGE_KINDS.ADDON,
      sourceId: 'addon:ADDITIONAL_DRIVER',
      unitAmount: extraDriver,
      quantityDays: 1,
      liabilityKind: 'NONE',
    })
  }

  return { created, skipped, updated }
}

export type ExtensionAddonLine = {
  kind: string
  sourceId: string
  unitAmount: string
  quantityDays: number
  rateType: string
  label: string
}

/**
 * Recurring contract add-ons / protection for an extension window.
 * Skips one-time address/delivery fees; bills period fees pro-rated by calendar days
 * (monthly ÷30, weekly ÷7, daily × days).
 */
export async function resolveExtensionPeriodAddonLines(input: {
  contract: ContractRecord
  rentalPeriod: RentalPeriod
  units: number
  extensionId: string
}): Promise<ExtensionAddonLine[]> {
  const details = (input.contract.details ?? {}) as Record<string, unknown>
  const calendarDays = Math.max(1, input.units)
  const chargeRateType = rateTypeForPeriod(input.rentalPeriod)
  const customPeriodDays = resolveCustomPeriodDays(details.customPeriodDays)
  const lines: ExtensionAddonLine[] = []
  const prefix = `extension:${input.extensionId}`

  const billProRata = (fee: string, qty = 1): { unitAmount: string; quantityDays: number } => {
    const single = extensionRentalAmount(fee, calendarDays, input.rentalPeriod, customPeriodDays)
    if (qty <= 1) {
      // Keep exact pro-rata as one line (remainder cents).
      return { unitAmount: single, quantityDays: 1 }
    }
    return { unitAmount: single, quantityDays: qty }
  }

  const catalog = await listAddons({
    organizationId: input.contract.organizationId,
    skip: 0,
    take: 500,
    showOnContract: true,
  })
  const byCode = new Map(catalog.items.map((row) => [row.code.toUpperCase(), row]))

  const protection = Array.isArray(details.protection)
    ? details.protection.map((row) => String(row).toUpperCase())
    : []
  const protectionFees =
    details.protectionFees && typeof details.protectionFees === 'object'
      ? (details.protectionFees as Record<string, unknown>)
      : {}

  for (const code of protection) {
    const addon = byCode.get(code)
    const overrideRaw = protectionFees[code] ?? protectionFees[code.toLowerCase()]
    const override =
      typeof overrideRaw === 'string' || typeof overrideRaw === 'number'
        ? String(overrideRaw).trim()
        : ''
    const catalogFee = addon ? resolveAddonFeeString(addon, input.rentalPeriod) : undefined
    const fee =
      override !== ''
        ? normalizeMoney(override)
        : catalogFee
          ? normalizeMoney(catalogFee)
          : '0.00'
    if (fee === '0.00') continue
    const billed = billProRata(fee)
    lines.push({
      kind: CHARGE_KINDS.PROTECTION,
      sourceId: `${prefix}:protection:${code}`,
      unitAmount: billed.unitAmount,
      quantityDays: billed.quantityDays,
      rateType: chargeRateType,
      label: code,
    })
  }

  // Built-in baby seats / insurance (per period). Delivery stays one-shot — skipped.
  if (details.babySeats === true) {
    const catalogFee = byCode.get('BABY_SEATS')
      ? resolveAddonFeeString(byCode.get('BABY_SEATS')!, input.rentalPeriod)
      : undefined
    const feeRaw = String(details.babySeatFee ?? catalogFee ?? '0').trim()
    const fee = normalizeMoney(feeRaw || '0')
    const qty = Math.max(1, Number.parseInt(String(details.babySeatCount || '1'), 10) || 1)
    if (fee !== '0.00') {
      const billed = billProRata(fee, qty)
      lines.push({
        kind: CHARGE_KINDS.ADDON,
        sourceId: `${prefix}:baby_seats`,
        unitAmount: billed.unitAmount,
        quantityDays: billed.quantityDays,
        rateType: chargeRateType,
        label: 'baby_seats',
      })
    }
  }

  if (details.insurance === true) {
    const catalogFee = byCode.get('INSURANCE')
      ? resolveAddonFeeString(byCode.get('INSURANCE')!, input.rentalPeriod)
      : undefined
    const feeRaw = String(details.insuranceFee ?? catalogFee ?? '0').trim()
    const fee = normalizeMoney(feeRaw || '0')
    if (fee !== '0.00') {
      const billed = billProRata(fee)
      lines.push({
        kind: CHARGE_KINDS.ADDON,
        sourceId: `${prefix}:insurance`,
        unitAmount: billed.unitAmount,
        quantityDays: billed.quantityDays,
        rateType: chargeRateType,
        label: 'insurance',
      })
    }
  }

  const customAddons =
    details.customAddons && typeof details.customAddons === 'object'
      ? (details.customAddons as Record<string, CustomAddonRow & { oneTime?: boolean }>)
      : {}

  for (const [code, row] of Object.entries(customAddons)) {
    if (!row?.enabled) continue
    const addon = byCode.get(code.toUpperCase())
    const isAddress = addon?.chargeType === ADDON_CHARGE_TYPES.ADDRESS_FEE || row.oneTime === true
    if (isAddress) continue // one-time — not rebill on extend
    const catalogFee = addon ? resolveAddonFeeString(addon, input.rentalPeriod) : undefined
    const fee = normalizeMoney(String(row.fee?.trim() || catalogFee || '0'))
    if (fee === '0.00') continue
    const qty = Math.max(1, Number.parseInt(row.qty || '1', 10) || 1)
    const billed = billProRata(fee, qty)
    lines.push({
      kind:
        addon?.category === ADDON_CATEGORIES.PROTECTION
          ? CHARGE_KINDS.PROTECTION
          : CHARGE_KINDS.ADDON,
      sourceId: `${prefix}:addon:${code.toUpperCase()}`,
      unitAmount: billed.unitAmount,
      quantityDays: billed.quantityDays,
      rateType: chargeRateType,
      label: code,
    })
  }

  return lines
}

/**
 * Persist extension-window addon/protection charges. Returns charge ids + net total.
 */
export async function insertExtensionPeriodAddonCharges(input: {
  contract: ContractRecord
  rentalPeriod: RentalPeriod
  units: number
  extensionId: string
  startsAt: Date
  endsAt: Date
  actorUserId: string
  taxRatePercent: string
  amountContainsVat: boolean
}): Promise<{ chargeIds: string[]; netTotal: string; taxTotal: string }> {
  const lines = await resolveExtensionPeriodAddonLines({
    contract: input.contract,
    rentalPeriod: input.rentalPeriod,
    units: input.units,
    extensionId: input.extensionId,
  })

  const chargeIds: string[] = []
  let netTotal = '0.00'
  let taxTotal = '0.00'
  const taxRate = normalizeMoney(input.taxRatePercent || '0')

  for (const line of lines) {
    const grossLine = multiplyMoney(line.unitAmount, line.quantityDays)
    let unitAmount = line.unitAmount
    let quantityDays = line.quantityDays
    let lineNet = grossLine
    let lineTax = '0.00'

    if (input.amountContainsVat) {
      const extracted = taxOnInclusive(grossLine)
      lineNet = extracted.net
      lineTax = extracted.vat
      // Keep exact net as a single quantity line when inclusive rounding matters.
      unitAmount = lineNet
      quantityDays = 1
    } else if (taxRate !== '0.00') {
      const taxed = taxOn(lineNet, taxRate)
      lineTax = taxed.taxAmount
    }

    netTotal = addMoney(netTotal, lineNet)
    taxTotal = addMoney(taxTotal, lineTax)

    try {
      const created = await insertCharge({
        contractId: input.contract.id,
        organizationId: input.contract.organizationId,
        kind: line.kind,
        sourceId: line.sourceId,
        currency: (input.contract.currency || DEFAULT_CURRENCY).toUpperCase(),
        unitAmount,
        quantityDays,
        totalAmount: lineNet,
        taxRatePercent: taxRate,
        taxAmount: lineTax,
        liabilityKind: line.kind === CHARGE_KINDS.PROTECTION ? 'WAIVER' : 'NONE',
        rateType: line.rateType,
        periodStart: input.startsAt,
        periodEnd: input.endsAt,
        createdBy: input.actorUserId,
      })
      if (created?._id) chargeIds.push(String(created._id))
    } catch (error) {
      if ((error as { code?: number | string }).code === 11000 || (error as { code?: string }).code === 'CONFLICT') {
        continue
      }
      throw error
    }
  }

  return { chargeIds, netTotal, taxTotal }
}

/** Extract VAT from inclusive gross (5/105), matching contract amountContainsVat. */
function taxOnInclusive(gross: string): { net: string; vat: string } {
  const normalized = normalizeMoney(gross)
  if (normalized === '0.00' || normalized === '-0.00') return { net: '0.00', vat: '0.00' }
  const negative = normalized.startsWith('-')
  const absolute = negative ? normalized.slice(1) : normalized
  const [whole = '0', fraction = '00'] = absolute.split('.')
  const cents = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0').slice(0, 2))
  const vatCents = (cents * 5n + 52n) / 105n
  const netCents = cents - vatCents
  const fmt = (value: bigint) => `${value / 100n}.${(value % 100n).toString().padStart(2, '0')}`
  return {
    net: `${negative ? '-' : ''}${fmt(netCents)}`,
    vat: `${negative ? '-' : ''}${fmt(vatCents)}`,
  }
}

/**
 * D035 — post a one-shot event charge (mileage/fuel). Duplicate sourceId is rejected.
 */
export async function insertUniqueEventCharge(input: {
  contract: ContractRecord
  kind: typeof CHARGE_KINDS.MILEAGE | typeof CHARGE_KINDS.FUEL
  sourceId: string
  amount: string
  actorUserId: string
  taxRatePercent?: string
}): Promise<'created' | 'duplicate'> {
  const existing = await findChargeBySource(input.contract.id, input.kind, input.sourceId)
  if (existing) return 'duplicate'
  const net = normalizeMoney(input.amount)
  if (net === '0.00') return 'created'
  const taxPolicy = await resolveContractChargeTax(input.contract)
  const rate = input.taxRatePercent ?? taxPolicy.ratePercent
  const { taxAmount, totalWithTax } = taxOn(net, rate)
  try {
    await insertCharge({
      contractId: input.contract.id,
      organizationId: input.contract.organizationId,
      kind: input.kind,
      sourceId: input.sourceId,
      currency: (input.contract.currency || DEFAULT_CURRENCY).toUpperCase(),
      unitAmount: net,
      quantityDays: 1,
      totalAmount: totalWithTax,
      taxRatePercent: normalizeMoney(rate),
      taxAmount,
      liabilityKind: 'NONE',
      rateType: 'EVENT',
      periodStart: input.contract.startsAt,
      periodEnd: input.contract.endsAt,
      createdBy: input.actorUserId,
    })
    return 'created'
  } catch (error) {
    if ((error as { code?: string }).code === 'CONFLICT') return 'duplicate'
    throw error
  }
}
