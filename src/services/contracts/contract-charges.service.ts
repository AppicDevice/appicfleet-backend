import { ADDON_CATEGORIES, ADDON_LIABILITY_KINDS } from '../../constants/addons.js'
import { CHARGE_KINDS } from '../../constants/contracts.js'
import { DEFAULT_TAX_RATE } from '../../constants/finance.js'
import { listAddons } from '../../repositories/addons/addon.repository.js'
import {
  findChargeBySource,
  insertCharge,
  type ContractRecord,
} from '../../repositories/contracts/contract.repository.js'
import { addMoney, multiplyMoney, normalizeMoney } from '../../utils/money.js'
import { conflict } from '../../utils/httpErrors.js'

type CustomAddonRow = { enabled?: boolean; fee?: string; qty?: string }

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
  taxRatePercent = DEFAULT_TAX_RATE,
): Promise<{ created: number; skipped: number }> {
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
  const periodStart = contract.startsAt
  const periodEnd = contract.endsAt
  const days = Math.max(
    1,
    Math.ceil((periodEnd.getTime() - periodStart.getTime()) / (24 * 60 * 60 * 1000)),
  )

  async function ensureLine(input: {
    kind: string
    sourceId: string
    unitAmount: string
    quantityDays: number
    liabilityKind: 'NONE' | 'WAIVER' | 'SECURITY_DEPOSIT'
  }) {
    const existing = await findChargeBySource(contract.id, input.kind, input.sourceId)
    if (existing) {
      skipped += 1
      return
    }
    const unit = normalizeMoney(input.unitAmount)
    const lineNet = multiplyMoney(unit, input.quantityDays)
    const { taxAmount, totalWithTax } = taxOn(lineNet, taxRatePercent)
    try {
      await insertCharge({
        contractId: contract.id,
        organizationId: contract.organizationId,
        kind: input.kind,
        sourceId: input.sourceId,
        currency: contract.currency,
        unitAmount: unit,
        quantityDays: input.quantityDays,
        totalAmount: totalWithTax,
        taxRatePercent: normalizeMoney(taxRatePercent),
        taxAmount,
        liabilityKind: input.liabilityKind,
        rateType: 'DAILY',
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
    const fee =
      override !== ''
        ? normalizeMoney(override)
        : addon.defaultFee != null && addon.defaultFee > 0
          ? normalizeMoney(String(addon.defaultFee))
          : '0.00'
    if (fee === '0.00') continue
    await ensureLine({
      kind: CHARGE_KINDS.PROTECTION,
      sourceId: `protection:${code}`,
      unitAmount: fee,
      quantityDays: days,
      liabilityKind: 'WAIVER',
    })
  }

  for (const [code, row] of Object.entries(customAddons)) {
    if (!row?.enabled) continue
    const addon = byCode.get(code.toUpperCase())
    if (!addon) continue
    const feeRaw = row.fee?.trim() || (addon.defaultFee != null ? String(addon.defaultFee) : '0')
    const fee = normalizeMoney(feeRaw || '0')
    if (fee === '0.00') continue
    const qty = Math.max(1, Number.parseInt(row.qty || '1', 10) || 1)
    const liabilityKind =
      addon.liabilityKind === ADDON_LIABILITY_KINDS.WAIVER
        ? 'WAIVER'
        : addon.liabilityKind === ADDON_LIABILITY_KINDS.SECURITY_DEPOSIT
          ? 'SECURITY_DEPOSIT'
          : 'NONE'
    await ensureLine({
      kind: addon.category === ADDON_CATEGORIES.PROTECTION ? CHARGE_KINDS.PROTECTION : CHARGE_KINDS.ADDON,
      sourceId: `addon:${code.toUpperCase()}`,
      unitAmount: fee,
      quantityDays: addon.chargeType === 'PER_UNIT' ? qty : 1,
      liabilityKind,
    })
  }

  return { created, skipped }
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
  const rate = input.taxRatePercent ?? DEFAULT_TAX_RATE
  const { taxAmount, totalWithTax } = taxOn(net, rate)
  try {
    await insertCharge({
      contractId: input.contract.id,
      organizationId: input.contract.organizationId,
      kind: input.kind,
      sourceId: input.sourceId,
      currency: input.contract.currency,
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
