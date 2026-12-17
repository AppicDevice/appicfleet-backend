import { CHARGE_KINDS } from '../../constants/contracts.js'
import type { ContractRecord } from '../../repositories/contracts/contract.repository.js'
import type { InvoiceLineRecord, InvoiceRecord } from '../../repositories/finance/finance.repository.js'
import { addMoney, normalizeMoney, subtractMoney } from '../../utils/money.js'
import {
  periodUnits,
  VAT_PORTION,
  VAT_RATE,
  type RentalPeriod,
} from '../contracts/contract-pricing.js'
import type { InvoicePdfData, InvoicePdfLine } from './invoice-pdf.js'

function textOf(value: unknown): string | undefined {
  if (value == null) return undefined
  const text = String(value).trim()
  return text || undefined
}

function moneyOf(value: unknown): string | undefined {
  const text = textOf(value)
  if (!text) return undefined
  const cleaned = text.replace(/,/g, '')
  if (!/^-?\d+(\.\d+)?$/.test(cleaned)) return undefined
  const amount = normalizeMoney(cleaned)
  return amount === '0.00' ? undefined : amount
}

function flagOf(value: unknown): boolean {
  return value === true || value === 'true' || value === 1 || value === '1'
}

function roundMoney(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0.00'
  return (Math.round(value * 100) / 100).toFixed(2)
}

function vatFromAmount(amount: string): string {
  return roundMoney(Number(amount) * VAT_PORTION)
}

function moneyDate(value: string | Date | null | undefined): string {
  if (!value) return ''
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return ''
    return value.toISOString().slice(0, 10)
  }
  const text = String(value).trim()
  if (!text) return ''
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10)
  const parsed = new Date(text)
  return Number.isNaN(parsed.getTime()) ? text : parsed.toISOString().slice(0, 10)
}

function rentalDays(startsAt: Date, endsAt: Date): number {
  return Math.max(1, Math.ceil((endsAt.getTime() - startsAt.getTime()) / (24 * 60 * 60 * 1000)))
}

type DraftLine = {
  key: string
  description: string
  amount: string
  discount?: string
  taxable: boolean
  inclusive: boolean
}

function pushLine(rows: DraftLine[], line: DraftLine) {
  if (!line.amount || line.amount === '0.00') return
  if (rows.some((row) => row.key === line.key)) return
  rows.push(line)
}

function finalizeLine(line: DraftLine): InvoicePdfLine {
  const amount = normalizeMoney(line.amount)
  const discount = line.discount ? normalizeMoney(line.discount) : '0.00'
  let taxableBase = amount
  try {
    if (discount !== '0.00') taxableBase = subtractMoney(amount, discount, true)
  } catch {
    taxableBase = amount
  }
  // Clamp only when a positive line was over-discounted; keep credits (negative adjustments).
  if (Number(taxableBase) < 0 && Number(amount) >= 0) taxableBase = '0.00'

  if (!line.taxable) {
    return {
      description: line.description,
      amount,
      discount,
      totalBeforeTax: '0.00',
      taxAmount: '0.00',
      balanceAfterTax: taxableBase,
    }
  }

  if (line.inclusive) {
    const tax = vatFromAmount(taxableBase)
    let before = '0.00'
    try {
      before = subtractMoney(taxableBase, tax, true)
    } catch {
      before = roundMoney(Number(taxableBase) - Number(tax))
    }
    return {
      description: line.description,
      amount,
      discount,
      totalBeforeTax: before,
      taxAmount: tax,
      balanceAfterTax: taxableBase,
    }
  }

  // Exclusive amount: add standard 5% VAT (not the inclusive 5/105 extract).
  const tax = roundMoney(Number(taxableBase) * VAT_RATE)
  return {
    description: line.description,
    amount,
    discount,
    totalBeforeTax: taxableBase,
    taxAmount: tax,
    balanceAfterTax: addMoney(taxableBase, tax),
  }
}

function rentalPeriodLabel(details: Record<string, unknown>): string {
  const raw = String(details.rentalPeriod ?? 'daily').toLowerCase()
  if (raw === 'weekly') return 'Weekly'
  if (raw === 'monthly') return 'Monthly'
  return 'Daily'
}

function resolveRentalPeriod(details: Record<string, unknown>): RentalPeriod {
  const raw = String(details.rentalPeriod ?? 'daily').toLowerCase()
  if (raw === 'weekly' || raw === 'monthly') return raw
  return 'daily'
}

/**
 * Gross rental line amount (before add-ons), matching the lease form:
 * Amount override if set, otherwise period rate × units.
 * Never use details.netAmount — that is the whole-package net (rental + add-ons)
 * and would double-count when add-on lines are listed separately.
 */
function resolveRentalLineGross(
  details: Record<string, unknown>,
  contractDays?: number,
): string | undefined {
  const period = resolveRentalPeriod(details)
  const rate = moneyOf(details.dailyRate) || moneyOf(details.unitAmount)
  const storedUnits = Number(details.rentalUnits)
  const days =
    Number(details.rentalDays) ||
    (contractDays && contractDays > 0 ? contractDays : 0)
  const units =
    Number.isFinite(storedUnits) && storedUnits > 0
      ? storedUnits
      : days > 0
        ? Math.max(1, periodUnits(days, period))
        : 0
  const fromRate = rate && units > 0 ? roundMoney(Number(rate) * units) : undefined

  const overrideRaw =
    typeof details.amountOverride === 'string' ? details.amountOverride.trim() : ''
  const override = overrideRaw !== '' ? moneyOf(overrideRaw) : undefined
  const net = moneyOf(details.netAmount)

  // Ignore override when it was mistakenly stored as the package net.
  if (override && override !== net) return override
  if (fromRate) return fromRate
  return undefined
}

function friendlyChargeDescription(
  kind: string,
  sourceId?: string,
  details?: Record<string, unknown>,
): string {
  switch (kind) {
    case CHARGE_KINDS.RENTAL:
      return details ? `Rental Fee (${rentalPeriodLabel(details)})` : 'Rental Fee'
    case CHARGE_KINDS.EXTENSION:
      return 'Extension Fee'
    case CHARGE_KINDS.AMENDMENT:
      return 'Amendment Fee'
    case CHARGE_KINDS.FINE_RECOVERY:
      return 'Fine'
    case CHARGE_KINDS.TOLL_RECOVERY:
      return 'Salik'
    case CHARGE_KINDS.PROTECTION:
      return sourceId?.startsWith('protection:')
        ? sourceId.replace(/^protection:/i, '').toUpperCase()
        : 'Protection'
    case CHARGE_KINDS.ADDON:
      return sourceId?.startsWith('addon:')
        ? sourceId.replace(/^addon:/i, '').replace(/_/g, ' ')
        : 'Add-on'
    case CHARGE_KINDS.MILEAGE:
      return 'Extra Km Charges'
    case CHARGE_KINDS.FUEL:
      return 'Fuel Charges'
    case CHARGE_KINDS.VEHICLE_ADJUSTMENT:
      return 'Vehicle Replacement Adjustment'
    default:
      return kind.replace(/_/g, ' ')
  }
}

function buildDetailLines(
  details: Record<string, unknown>,
  inclusiveDefault: boolean,
  contractDays?: number,
): DraftLine[] {
  const rows: DraftLine[] = []
  const rental = resolveRentalLineGross(details, contractDays)
  if (rental) {
    pushLine(rows, {
      key: 'rental',
      description: `Rental Fee (${rentalPeriodLabel(details)})`,
      amount: rental,
      taxable: true,
      inclusive: inclusiveDefault,
    })
  }

  const period = resolveRentalPeriod(details)
  const units = Math.max(
    1,
    periodUnits(Math.max(1, contractDays || Number(details.rentalDays) || 1), period) || 1,
  )
  const periodLabel = rentalPeriodLabel(details)

  if (flagOf(details.deliver) || moneyOf(details.deliveryFee) || moneyOf(details.pickupCharge)) {
    pushLine(rows, {
      key: 'delivery',
      description: 'Delivery Charges',
      amount: moneyOf(details.deliveryFee) || moneyOf(details.pickupCharge) || '0.00',
      taxable: true,
      inclusive: inclusiveDefault,
    })
  }
  if (moneyOf(details.dropOffCharge)) {
    pushLine(rows, {
      key: 'dropoff',
      description: 'Collection Charges',
      amount: moneyOf(details.dropOffCharge)!,
      taxable: true,
      inclusive: inclusiveDefault,
    })
  }
  if (flagOf(details.babySeats) || moneyOf(details.babySeatFee) || moneyOf(details.babySeatCharge)) {
    const unit = moneyOf(details.babySeatFee)
    const count = Math.max(1, Number(details.babySeatCount) || 1)
    const total =
      moneyOf(details.babySeatCharge) ||
      (unit ? roundMoney(Number(unit) * count * units) : undefined)
    pushLine(rows, {
      key: 'baby-seats',
      description: `Baby Seat Charges (${periodLabel} × ${units})`,
      amount: total || '0.00',
      taxable: true,
      inclusive: inclusiveDefault,
    })
  }
  if (flagOf(details.insurance) || moneyOf(details.insuranceFee)) {
    const unit = moneyOf(details.insuranceFee) || moneyOf(details.insurance) || '0.00'
    pushLine(rows, {
      key: 'insurance',
      description: `Insurance (${periodLabel} × ${units})`,
      amount: roundMoney(Number(unit) * units),
      taxable: true,
      inclusive: inclusiveDefault,
    })
  }

  const protection = Array.isArray(details.protection) ? details.protection : []
  const protectionFees =
    details.protectionFees && typeof details.protectionFees === 'object'
      ? (details.protectionFees as Record<string, unknown>)
      : {}
  for (const code of protection) {
    const key = String(code)
    const unitFee = moneyOf(protectionFees[key]) || '0.00'
    pushLine(rows, {
      key: `protection:${key}`,
      description: `${key.toUpperCase()} (${periodLabel} × ${units})`,
      amount: roundMoney(Number(unitFee) * units),
      taxable: true,
      inclusive: inclusiveDefault,
    })
  }

  const customAddons =
    details.customAddons && typeof details.customAddons === 'object'
      ? (details.customAddons as Record<
          string,
          { enabled?: boolean; fee?: string; qty?: string; oneTime?: boolean }
        >)
      : {}
  for (const [code, row] of Object.entries(customAddons)) {
    if (!row?.enabled) continue
    const qty = Math.max(1, Number.parseInt(row.qty || '1', 10) || 1)
    const fee = moneyOf(row.fee)
    if (!fee) continue
    // oneTime / address-style rows bill once; other extras bill per rental period unit.
    const billUnits = row.oneTime ? 1 : units
    const lineTotal = Number(fee) * qty * billUnits
    pushLine(rows, {
      key: `addon:${code}`,
      description:
        billUnits > 1
          ? `${code.replace(/_/g, ' ')} (${periodLabel} × ${billUnits}${qty > 1 ? ` · qty ${qty}` : ''})`
          : code.replace(/_/g, ' '),
      amount: roundMoney(lineTotal),
      taxable: true,
      inclusive: inclusiveDefault,
    })
  }

  if (flagOf(details.cardooRent) || moneyOf(details.cardooAmount) || moneyOf(details.cardooFee)) {
    pushLine(rows, {
      key: 'cardoo',
      description: 'Cardoo Rent',
      amount: moneyOf(details.cardooAmount) || moneyOf(details.cardooFee) || '0.00',
      taxable: true,
      inclusive: inclusiveDefault,
    })
  }
  if (moneyOf(details.extraKmCharges) || moneyOf(details.extraKmCharge)) {
    pushLine(rows, {
      key: 'extra-km',
      description: 'Extra Km Charges',
      amount: moneyOf(details.extraKmCharges) || moneyOf(details.extraKmCharge) || '0.00',
      taxable: true,
      inclusive: true,
    })
  }
  if (moneyOf(details.salik) || moneyOf(details.sheetSalik)) {
    pushLine(rows, {
      key: 'salik',
      description: 'Salik',
      amount: moneyOf(details.salik) || moneyOf(details.sheetSalik) || '0.00',
      taxable: true,
      inclusive: inclusiveDefault,
    })
  }
  if (moneyOf(details.parkingSalik) || moneyOf(details.sheetParkingSalik) || moneyOf(details.parkingFee)) {
    pushLine(rows, {
      key: 'parking-salik',
      description: 'Parking Salik',
      amount:
        moneyOf(details.parkingSalik) ||
        moneyOf(details.sheetParkingSalik) ||
        moneyOf(details.parkingFee) ||
        '0.00',
      taxable: false,
      inclusive: false,
    })
  }
  if (moneyOf(details.darb) || moneyOf(details.sheetDarb)) {
    pushLine(rows, {
      key: 'darb',
      description: 'Darb',
      amount: moneyOf(details.darb) || moneyOf(details.sheetDarb) || '0.00',
      taxable: false,
      inclusive: false,
    })
  }
  if (moneyOf(details.trafficFines) || moneyOf(details.sheetTrafficFines)) {
    pushLine(rows, {
      key: 'fine',
      description: 'Fine',
      amount: moneyOf(details.trafficFines) || moneyOf(details.sheetTrafficFines) || '0.00',
      taxable: false,
      inclusive: false,
    })
  }
  if (moneyOf(details.trafficFineAdminFee)) {
    pushLine(rows, {
      key: 'fine-admin',
      description: 'Traffic Fine Admin Fee',
      amount: moneyOf(details.trafficFineAdminFee)!,
      taxable: true,
      inclusive: true,
    })
  }
  if (moneyOf(details.fuelCharges)) {
    pushLine(rows, {
      key: 'fuel',
      description: 'Fuel Charges',
      amount: moneyOf(details.fuelCharges)!,
      taxable: false,
      inclusive: false,
    })
  }
  if (moneyOf(details.damageCharges) || moneyOf(details.damage)) {
    pushLine(rows, {
      key: 'damages',
      description: 'Damages Charges',
      amount: moneyOf(details.damageCharges) || moneyOf(details.damage) || '0.00',
      taxable: false,
      inclusive: false,
    })
  }
  if (moneyOf(details.otherCharges)) {
    pushLine(rows, {
      key: 'other',
      description: 'Other Charges',
      amount: moneyOf(details.otherCharges)!,
      taxable: true,
      inclusive: true,
    })
  }
  if (moneyOf(details.replacementChargeAmount)) {
    pushLine(rows, {
      key: 'vehicle-adjustment',
      description: 'Vehicle Replacement Adjustment',
      amount: moneyOf(details.replacementChargeAmount)!,
      taxable: false,
      inclusive: false,
    })
  }
  if (moneyOf(details.additionalDriverCharge) || moneyOf(details.addDriverFee)) {
    pushLine(rows, {
      key: 'add-driver',
      description: 'Additional Driver',
      amount: moneyOf(details.additionalDriverCharge) || moneyOf(details.addDriverFee) || '0.00',
      taxable: true,
      inclusive: inclusiveDefault,
    })
  }

  return rows
}

function linesFromInvoice(lines: InvoiceLineRecord[]): DraftLine[] {
  return lines.map((line, index) => {
    const amount = normalizeMoney(String(line.lineSubtotal || line.unitPrice || '0'))
    const inclusive = String(line.pricingMode || '').toUpperCase() === 'INCLUSIVE'
    const kind = String(line.sourceType || '')
    const desc =
      line.description?.trim() ||
      friendlyChargeDescription(kind, line.sourceId) ||
      `Line ${index + 1}`
    return {
      key: `invoice:${line.id}`,
      description: desc.replace(/\s+charge$/i, '').replace(/^RENTAL$/i, 'Rental Fee'),
      amount,
      discount: moneyOf(line.discountAmount),
      taxable: Number(line.taxAmount || 0) > 0 || Number(line.taxRatePercent || 0) > 0,
      inclusive,
    }
  })
}

export function buildInvoicePdfData(input: {
  invoice: InvoiceRecord
  contract: ContractRecord
  invoiceLines: InvoiceLineRecord[]
  charges: Array<{
    kind: string
    sourceId?: string
    totalAmount?: string
    taxAmount?: string
    supersededBy?: unknown
  }>
  customer?: {
    displayName?: string
    phone?: string
    alternatePhone?: string
    vatNumber?: string
  } | null
  vehicle?: {
    make?: string
    model?: string
    year?: number
    color?: string
    plateNumber?: string
  } | null
  trn?: string
  /**
   * Extension invoices must look like the original tax invoice template, but only for the
   * extension window — never rebuild the full-contract “final” package from details.
   */
  mode?: 'standard' | 'extension'
}): InvoicePdfData {
  const { invoice, contract, invoiceLines, charges, customer, vehicle, trn } = input
  const extensionMode = input.mode === 'extension'
  const details = (contract.details ?? {}) as Record<string, unknown>
  const amountContainsVat = flagOf(details.amountContainsVat)
  const inclusiveDefault = amountContainsVat
  const periodStart = invoice.rentalStartsAt ?? contract.startsAt
  const periodEnd = invoice.rentalEndsAt ?? contract.endsAt
  const contractDays = rentalDays(
    periodStart instanceof Date ? periodStart : new Date(periodStart),
    periodEnd instanceof Date ? periodEnd : new Date(periodEnd),
  )

  const draft: DraftLine[] = []

  if (extensionMode) {
    // Extension tax invoice: same layout as original, lines only for this extension window.
    const periodLabel = rentalPeriodLabel(details)
    for (const row of linesFromInvoice(invoiceLines)) {
      const description = /extension/i.test(row.description)
        ? `Rental Fee (${periodLabel})`
        : row.description
      pushLine(draft, { ...row, description })
    }
  } else {
    // Prefer rich contract/details lines so add-ons & closing charges appear like the Tax Invoice.
    for (const row of buildDetailLines(details, amountContainsVat, contractDays)) {
      pushLine(draft, row)
    }
  }

  // Fill gaps from persisted contract charges.
  // When the contract is VAT-inclusive, always keep charge totals as gross (do not strip taxAmount
  // into a net rental line — that produces package-net figures like 14,300 instead of 15,000).
  const invoiceSourceIds = new Set(
    invoiceLines.map((line) => String(line.sourceId || '')).filter(Boolean),
  )
  for (const charge of charges.filter((row) => !row.supersededBy)) {
    if (extensionMode) {
      const sourceId = String(charge.sourceId || '')
      const onThisInvoice = sourceId && invoiceSourceIds.has(sourceId)
      const isExtensionLine =
        String(charge.kind) === CHARGE_KINDS.EXTENSION ||
        sourceId.startsWith('extension:')
      if (!onThisInvoice && !isExtensionLine) continue
      // Prefer invoice lines when present.
      if (draft.some((row) => row.key.startsWith('invoice:'))) continue
    }
    const gross = moneyOf(charge.totalAmount)
    if (!gross) continue
    if (charge.kind === CHARGE_KINDS.RENTAL && draft.some((row) => row.key === 'rental')) continue
    // Prefer the cumulative details line for vehicle adjustments (avoids double-counting).
    if (
      charge.kind === CHARGE_KINDS.VEHICLE_ADJUSTMENT &&
      draft.some((row) => row.key === 'vehicle-adjustment')
    ) {
      continue
    }
    const key =
      charge.kind === CHARGE_KINDS.RENTAL
        ? 'rental'
        : charge.kind === CHARGE_KINDS.PROTECTION
          ? `protection:${String(charge.sourceId || '').replace(/^protection:/i, '')}`
          : charge.kind === CHARGE_KINDS.ADDON
            ? `addon:${String(charge.sourceId || '').replace(/^addon:/i, '')}`
            : charge.kind === CHARGE_KINDS.VEHICLE_ADJUSTMENT
              ? 'vehicle-adjustment'
              : `charge:${charge.kind}:${charge.sourceId || ''}`

    let amount = gross
    let inclusive = inclusiveDefault
    if (!inclusiveDefault) {
      const tax = moneyOf(charge.taxAmount)
      if (tax && tax !== '0.00') {
        try {
          amount = subtractMoney(gross, tax, true)
          inclusive = false
        } catch {
          amount = gross
        }
      }
    }

    // Skip a rental charge that is clearly the package net (same as details.netAmount)
    // while add-ons are already listed — that would double-count extras.
    if (
      charge.kind === CHARGE_KINDS.RENTAL &&
      moneyOf(details.netAmount) === amount &&
      draft.some((row) => row.key !== 'rental')
    ) {
      const repaired = resolveRentalLineGross(details, contractDays)
      if (repaired) amount = repaired
    }

    pushLine(draft, {
      key,
      description: friendlyChargeDescription(String(charge.kind), charge.sourceId, details),
      amount,
      taxable:
        charge.kind !== CHARGE_KINDS.VEHICLE_ADJUSTMENT &&
        (charge.kind === CHARGE_KINDS.RENTAL ||
          charge.kind === CHARGE_KINDS.PROTECTION ||
          charge.kind === CHARGE_KINDS.ADDON ||
          Boolean(moneyOf(charge.taxAmount))),
      inclusive,
    })
  }

  // If still empty, fall back to invoice lines.
  if (draft.length === 0) {
    for (const row of linesFromInvoice(invoiceLines)) pushLine(draft, row)
  }

  if (!extensionMode) {
    // Ensure rental exists from details rate, grand−addons, or charge gross.
    if (!draft.some((row) => row.key === 'rental' || /rental/i.test(row.description))) {
      const fromDetails = resolveRentalLineGross(details, contractDays)
      const grand = moneyOf(details.grandTotal)
      const otherTotal = draft.reduce((sum, row) => addMoney(sum, row.amount), '0.00')
      const fromGrand =
        grand && otherTotal !== '0.00'
          ? (() => {
              try {
                const remainder = subtractMoney(grand, otherTotal, true)
                return Number(remainder) > 0 ? remainder : undefined
              } catch {
                return undefined
              }
            })()
          : undefined
      const rentalCharge = charges.find((row) => !row.supersededBy && row.kind === CHARGE_KINDS.RENTAL)
      const fromCharge = rentalCharge?.totalAmount
        ? normalizeMoney(String(rentalCharge.totalAmount))
        : undefined
      const amount = fromDetails || fromGrand || fromCharge
      if (amount) {
        pushLine(draft, {
          key: 'rental',
          description: `Rental Fee (${rentalPeriodLabel(details)})`,
          amount,
          taxable: true,
          inclusive: inclusiveDefault,
        })
      }
    }

    // Final guard: rental must not be the package net when add-ons are separate lines.
    {
      const net = moneyOf(details.netAmount)
      const rentalIdx = draft.findIndex((row) => row.key === 'rental')
      if (rentalIdx >= 0 && net && draft[rentalIdx]!.amount === net && draft.length > 1) {
        const repaired = resolveRentalLineGross(details, contractDays)
        const grand = moneyOf(details.grandTotal)
        const others = draft
          .filter((_, index) => index !== rentalIdx)
          .reduce((sum, row) => addMoney(sum, row.amount), '0.00')
        let fromGrand: string | undefined
        if (grand) {
          try {
            const remainder = subtractMoney(grand, others, true)
            if (Number(remainder) > 0) fromGrand = remainder
          } catch {
            fromGrand = undefined
          }
        }
        const next =
          repaired && repaired !== net
            ? repaired
            : fromGrand && fromGrand !== net
              ? fromGrand
              : undefined
        if (next) draft[rentalIdx] = { ...draft[rentalIdx]!, amount: next }
      }
    }
  }

  const lines = draft.map(finalizeLine)
  const invoiceAmount =
    lines.reduce((sum, line) => addMoney(sum, line.balanceAfterTax), '0.00')
  const discountTotal = extensionMode
    ? moneyOf(invoice.discountTotal) || '0.00'
    : moneyOf(details.discount) || moneyOf(invoice.discountTotal) || '0.00'
  // Extension invoices are period supplements — do not carry original deposit / advances.
  const securityDeposit = extensionMode
    ? '0.00'
    : moneyOf(details.depositAmount) || moneyOf(details.deposit) || '0.00'
  const paidAmount = extensionMode
    ? moneyOf(invoice.paidAmount) || '0.00'
    : moneyOf(details.advancePaid) ||
      moneyOf(details.paidTotal) ||
      moneyOf(invoice.paidAmount) ||
      '0.00'
  let balance =
    moneyOf(invoice.outstandingAmount) ||
    (extensionMode ? invoiceAmount : moneyOf(details.balanceDue) || '0.00')
  try {
    const computed = subtractMoney(invoiceAmount, paidAmount, true)
    balance = Number(computed) < 0 ? '0.00' : computed
  } catch {
    if (!extensionMode && moneyOf(details.balanceDue)) {
      balance = normalizeMoney(String(details.balanceDue))
    }
  }

  // Keep vehicle name clean — plate/colour are separate PDF fields.
  const vehicleParts = [
    vehicle?.make,
    vehicle?.model,
    vehicle?.year != null ? String(vehicle.year) : undefined,
  ].filter(Boolean)

  const days =
    invoice.rentalDays ??
    (extensionMode
      ? contractDays
      : (typeof details.rentalDays === 'number' ? details.rentalDays : undefined) ??
        rentalDays(contract.startsAt, contract.endsAt))

  const starts = moneyDate(invoice.rentalStartsAt) || moneyDate(contract.startsAt)
  const ends = moneyDate(invoice.rentalEndsAt) || moneyDate(contract.endsAt)

  return {
    trn,
    documentNumber: invoice.documentNumber,
    status: String(invoice.status || '').toLowerCase(),
    currency: invoice.currency || textOf(details.currency) || 'AED',
    documentDate: moneyDate(invoice.documentDate),
    dueDate: moneyDate(invoice.dueDate),
    rentalDays: days,
    rentalPeriodLabel: starts && ends ? `${starts} to ${ends}` : undefined,
    orderNumber: invoice.documentNumber?.replace(/\D/g, '') || undefined,
    contractNumber: invoice.contractNumber || contract.contractNumber,
    vehicleLabel: vehicleParts.join(', ') || invoice.vehicleName || contract.currentVehicleName,
    plate: vehicle?.plateNumber || invoice.vehiclePlate || contract.currentPlate,
    customerName:
      textOf(details.custName) ||
      customer?.displayName ||
      invoice.customerDisplayName ||
      contract.customerSnapshot?.displayName ||
      '',
    customerPhone:
      textOf(details.custMobile) ||
      customer?.phone ||
      customer?.alternatePhone ||
      contract.customerSnapshot?.phone,
    customerTrn: textOf(details.vatNumber) || textOf(details.taxRegNumber) || customer?.vatNumber,
    remarks: extensionMode
      ? invoice.notes || 'Extension tax invoice'
      : textOf(details.closingNotes) || contract.notes || invoice.notes,
    lines,
    discountTotal,
    securityDeposit,
    invoiceAmount,
    paidAmount,
    balanceAmount: Number(balance) < 0 ? '0.00' : normalizeMoney(String(balance)),
  }
}
