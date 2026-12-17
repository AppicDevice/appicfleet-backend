import { CHARGE_KINDS } from '../../constants/contracts.js'
import {
  DEFAULT_CURRENCY,
  DEFAULT_TAX_RATE,
  DOC_STATUSES,
  INVOICE_LINE_SOURCES,
} from '../../constants/finance.js'
import { PERMISSIONS } from '../../constants/permissions.js'
import {
  findChargeBySource,
  insertCharge,
  listCharges,
  updateRentalChargeAmounts,
  type ContractRecord,
} from '../../repositories/contracts/contract.repository.js'
import {
  findInvoiceById,
  findInvoiceLineBySource,
  listInvoices,
  patchInvoiceContractSnapshot,
} from '../../repositories/finance/finance.repository.js'
import { findVehicleById } from '../../repositories/vehicles/vehicle.repository.js'
import type { AccessContext, RequestMeta } from '../../types/access.js'
import { addMoney, compareMoney, multiplyMoney, normalizeMoney } from '../../utils/money.js'
import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES, recordAuditEvent } from '../audit/audit.service.js'
import { hasPermission } from '../authorization/authorization.service.js'
import { periodUnits, type RentalPeriod } from '../contracts/contract-pricing.js'
import { selectBillableCharges } from '../contracts/contract-rules.js'
import { createInvoiceDraft, postInvoice, voidInvoice } from './invoice.service.js'

const RECOVERY_CHARGE_KINDS = new Set<string>([
  CHARGE_KINDS.FINE_RECOVERY,
  CHARGE_KINDS.TOLL_RECOVERY,
])

function rentalDays(startsAt: Date, endsAt: Date): number {
  return Math.max(1, Math.ceil((endsAt.getTime() - startsAt.getTime()) / (24 * 60 * 60 * 1000)))
}

function vehicleDisplayLabel(contract: ContractRecord, vehicle?: { make?: string; model?: string; year?: number } | null) {
  if (vehicle?.make || vehicle?.model || vehicle?.year) {
    return [vehicle.make, vehicle.model, vehicle.year].filter(Boolean).join(' ').trim()
  }
  return contract.currentVehicleName?.trim() || undefined
}

function resolveRentalPeriod(details: Record<string, unknown>): RentalPeriod {
  const raw = String(details.rentalPeriod ?? 'daily').toLowerCase()
  if (raw === 'weekly' || raw === 'monthly') return raw
  return 'daily'
}

function resolveRentalChargeAmounts(contract: ContractRecord): {
  unitAmount: string
  quantity: number
  totalAmount: string
  rateType: 'DAILY' | 'WEEKLY' | 'MONTHLY'
} | null {
  const details = (contract.details ?? {}) as Record<string, unknown>
  const unitAmount = normalizeMoney(String(details.dailyRate ?? details.unitAmount ?? '0'))
  if (unitAmount === '0.00') return null

  const period = resolveRentalPeriod(details)
  const days = rentalDays(contract.startsAt, contract.endsAt)
  const quantity = Math.max(1, periodUnits(days, period))
  const fromRate = multiplyMoney(unitAmount, quantity)
  const override =
    typeof details.amountOverride === 'string' ? details.amountOverride.trim() : ''
  const netRaw = details.netAmount != null ? String(details.netAmount).trim() : ''
  // Prefer rate × units. Ignore amountOverride when it equals package netAmount
  // (that value is rental+addons excl. VAT and must not become the RENTAL charge).
  const overrideAmount = override !== '' ? normalizeMoney(override) : ''
  const netAmount = netRaw !== '' ? normalizeMoney(netRaw) : ''
  const totalAmount =
    overrideAmount && overrideAmount !== '0.00' && overrideAmount !== netAmount
      ? overrideAmount
      : fromRate

  return {
    unitAmount,
    quantity,
    totalAmount,
    rateType: period.toUpperCase() as 'DAILY' | 'WEEKLY' | 'MONTHLY',
  }
}

/**
 * Ensures a RENTAL charge exists from contract.details.dailyRate when missing
 * (B2C forms store rate in details; booking convert already inserts RENTAL).
 * Uses details.rentalPeriod so monthly/weekly rates are not treated as daily.
 * Also repairs an existing rental line when period/quantity/total are wrong.
 */
export async function ensureRentalCharge(contract: ContractRecord, actorUserId: string) {
  const priced = resolveRentalChargeAmounts(contract)
  if (!priced) return

  const existing = await findChargeBySource(contract.id, CHARGE_KINDS.RENTAL, contract.id)
  if (existing) {
    const rows = await listCharges(contract.id)
    const current = rows.find(
      (row) =>
        String(row._id) === existing.id ||
        (String(row.kind) === CHARGE_KINDS.RENTAL &&
          String(row.sourceId) === contract.id &&
          !row.supersededBy),
    )
    if (!current || current.supersededBy) return

    const sameUnit = normalizeMoney(String(current.unitAmount ?? '0')) === priced.unitAmount
    const sameQty = Number(current.quantityDays) === priced.quantity
    const sameTotal = normalizeMoney(String(current.totalAmount ?? '0')) === priced.totalAmount
    const sameRate = String(current.rateType ?? '').toUpperCase() === priced.rateType
    if (sameUnit && sameQty && sameTotal && sameRate) return

    await updateRentalChargeAmounts(existing.id, {
      unitAmount: priced.unitAmount,
      quantityDays: priced.quantity,
      totalAmount: priced.totalAmount,
      rateType: priced.rateType,
      periodStart: contract.startsAt,
      periodEnd: contract.endsAt,
    })
    return
  }

  try {
    await insertCharge({
      contractId: contract.id,
      organizationId: contract.organizationId,
      kind: CHARGE_KINDS.RENTAL,
      sourceId: contract.id,
      currency: (contract.currency ?? DEFAULT_CURRENCY).toUpperCase(),
      unitAmount: priced.unitAmount,
      quantityDays: priced.quantity,
      totalAmount: priced.totalAmount,
      rateType: priced.rateType,
      periodStart: contract.startsAt,
      periodEnd: contract.endsAt,
      createdBy: actorUserId,
    })
  } catch {
    // Unique race: another request inserted the rental line.
  }
}

/**
 * Billable contract charges not yet on any invoice line.
 * Excludes fine/toll recovery (those already post GL via the charges module).
 */
export async function listUnbilledContractChargeIds(contract: ContractRecord): Promise<string[]> {
  const charges = await listCharges(contract.id)
  const billable = selectBillableCharges(
    charges.map((row) => ({
      id: String(row._id),
      kind: String(row.kind),
      sourceId: String(row.sourceId),
      supersededBy: row.supersededBy ? String(row.supersededBy) : undefined,
    })),
  ).filter((charge) => !RECOVERY_CHARGE_KINDS.has(charge.kind.toUpperCase()))

  const unbilled: string[] = []
  for (const charge of billable) {
    const existing = await findInvoiceLineBySource(
      contract.organizationId,
      INVOICE_LINE_SOURCES.CONTRACT_CHARGE,
      charge.id,
    )
    if (!existing) unbilled.push(charge.id)
  }
  return unbilled
}

/**
 * Option A — when a contract becomes Active, create (and post) a contract-linked invoice.
 * Idempotent: one primary invoice per contract.
 */
export async function ensureInvoiceOnContractActivation(
  ctx: AccessContext,
  contract: ContractRecord,
  meta: RequestMeta,
): Promise<{ invoiceId?: string; created: boolean; posted: boolean; skippedReason?: string }> {
  if (!hasPermission(ctx, PERMISSIONS.INVOICE_CREATE) && !hasPermission(ctx, PERMISSIONS.INVOICE_VIEW)) {
    return { created: false, posted: false, skippedReason: 'missing_invoice_permission' }
  }

  const existing = await listInvoices({
    organizationId: contract.organizationId,
    contractId: contract.id,
    skip: 0,
    take: 1,
    sort: 'createdAt',
    order: 'asc',
  })
  if (existing.total > 0) {
    return { invoiceId: existing.items[0]?.id, created: false, posted: existing.items[0]?.status === DOC_STATUSES.POSTED }
  }

  await ensureRentalCharge(contract, ctx.userId)

  const charges = (await listCharges(contract.id)).filter((row) => !row.supersededBy)
  const chargeIds = charges.map((row) => String(row._id))
  if (chargeIds.length === 0) {
    await recordAuditEvent({
      action: AUDIT_ACTIONS.INVOICE_CREATE,
      entityType: AUDIT_ENTITY_TYPES.INVOICE,
      entityId: contract.id,
      actorUserId: ctx.userId,
      organizationId: contract.organizationId,
      branchId: contract.branchId,
      metadata: { skipped: true, reason: 'no_contract_charges', contractId: contract.id },
      meta,
    })
    return { created: false, posted: false, skippedReason: 'no_contract_charges' }
  }

  let finesTotal = '0.00'
  for (const charge of charges) {
    if (String(charge.kind) === CHARGE_KINDS.FINE_RECOVERY) {
      finesTotal = addMoney(finesTotal, String(charge.totalAmount ?? '0.00'))
    }
  }

  const vehicle = contract.currentVehicleId ? await findVehicleById(contract.currentVehicleId) : null
  const days = rentalDays(contract.startsAt, contract.endsAt)
  const documentDate = new Date()
  const dueDate = contract.endsAt.getTime() > documentDate.getTime() ? contract.endsAt : new Date(documentDate.getTime() + 7 * 24 * 60 * 60 * 1000)

  const draft = await createInvoiceDraft(
    ctx,
    {
      organizationId: contract.organizationId,
      customerId: contract.customerId,
      contractId: contract.id,
      currency: (contract.currency ?? DEFAULT_CURRENCY).toUpperCase(),
      documentDate,
      dueDate,
      chargeIds,
      notes: ``,
      contractNumber: contract.contractNumber,
      vehiclePlate: contract.currentPlate ?? vehicle?.plateNumber,
      vehicleName: vehicleDisplayLabel(contract, vehicle),
      rentalStartsAt: contract.startsAt,
      rentalEndsAt: contract.endsAt,
      rentalDays: days,
      finesTotal,
      source: 'CONTRACT_HANDOVER',
    },
    meta,
  )

  if (!hasPermission(ctx, PERMISSIONS.INVOICE_POST)) {
    return { invoiceId: draft.id, created: true, posted: false, skippedReason: 'missing_invoice_post_permission' }
  }

  try {
    const posted = await postInvoice(ctx, draft.id, meta)
    return { invoiceId: posted.id, created: true, posted: true }
  } catch (error) {
    await recordAuditEvent({
      action: AUDIT_ACTIONS.INVOICE_POST,
      entityType: AUDIT_ENTITY_TYPES.INVOICE,
      entityId: draft.id,
      actorUserId: ctx.userId,
      organizationId: contract.organizationId,
      branchId: contract.branchId,
      metadata: {
        autoPostFailed: true,
        error: error instanceof Error ? error.message : 'post_failed',
        contractId: contract.id,
      },
      meta,
    })
    return { invoiceId: draft.id, created: true, posted: false, skippedReason: 'auto_post_failed' }
  }
}

/**
 * After mid-life charges (extend / amend / replace / return): invoice only unbilled charges.
 * Soft-fail friendly — callers should wrap so contract ops never block.
 */
export async function ensureSupplementalInvoiceForContract(
  ctx: AccessContext,
  contract: ContractRecord,
  meta: RequestMeta,
  options?: {
    reason?: string
    chargeIds?: string[]
    /** When set (e.g. extension), invoice period is this window — not the full contract. */
    rentalStartsAt?: Date
    rentalEndsAt?: Date
  },
): Promise<{ invoiceId?: string; created: boolean; posted: boolean; skippedReason?: string }> {
  if (!hasPermission(ctx, PERMISSIONS.INVOICE_CREATE)) {
    return { created: false, posted: false, skippedReason: 'missing_invoice_permission' }
  }

  const unbilled = await listUnbilledContractChargeIds(contract)
  const wanted = options?.chargeIds?.length
    ? unbilled.filter((id) => options.chargeIds!.includes(id))
    : unbilled
  if (wanted.length === 0) {
    return { created: false, posted: false, skippedReason: 'no_unbilled_charges' }
  }

  const charges = await listCharges(contract.id)
  let finesTotal = '0.00'
  for (const charge of charges) {
    if (!wanted.includes(String(charge._id))) continue
    if (String(charge.kind) === CHARGE_KINDS.FINE_RECOVERY) {
      finesTotal = addMoney(finesTotal, String(charge.totalAmount ?? '0.00'))
    }
  }

  const vehicle = contract.currentVehicleId ? await findVehicleById(contract.currentVehicleId) : null
  const rentalStartsAt = options?.rentalStartsAt ?? contract.startsAt
  const rentalEndsAt = options?.rentalEndsAt ?? contract.endsAt
  const days = rentalDays(rentalStartsAt, rentalEndsAt)
  const documentDate = new Date()
  const dueDate =
    rentalEndsAt.getTime() > documentDate.getTime()
      ? rentalEndsAt
      : new Date(documentDate.getTime() + 7 * 24 * 60 * 60 * 1000)

  const draft = await createInvoiceDraft(
    ctx,
    {
      organizationId: contract.organizationId,
      customerId: contract.customerId,
      contractId: contract.id,
      currency: (contract.currency ?? DEFAULT_CURRENCY).toUpperCase(),
      documentDate,
      dueDate,
      chargeIds: wanted,
      notes: options?.reason ? `Contract supplement: ${options.reason}` : undefined,
      contractNumber: contract.contractNumber,
      vehiclePlate: contract.currentPlate ?? vehicle?.plateNumber,
      vehicleName: vehicleDisplayLabel(contract, vehicle),
      rentalStartsAt,
      rentalEndsAt,
      rentalDays: days,
      finesTotal,
      source: 'CONTRACT_SUPPLEMENT',
    },
    meta,
  )

  if (!hasPermission(ctx, PERMISSIONS.INVOICE_POST)) {
    return { invoiceId: draft.id, created: true, posted: false, skippedReason: 'missing_invoice_post_permission' }
  }

  try {
    const posted = await postInvoice(ctx, draft.id, meta)
    return { invoiceId: posted.id, created: true, posted: true }
  } catch (error) {
    await recordAuditEvent({
      action: AUDIT_ACTIONS.INVOICE_POST,
      entityType: AUDIT_ENTITY_TYPES.INVOICE,
      entityId: draft.id,
      actorUserId: ctx.userId,
      organizationId: contract.organizationId,
      branchId: contract.branchId,
      metadata: {
        autoPostFailed: true,
        supplement: true,
        reason: options?.reason ?? 'updated',
        error: error instanceof Error ? error.message : 'post_failed',
        contractId: contract.id,
      },
      meta,
    })
    return { invoiceId: draft.id, created: true, posted: false, skippedReason: 'auto_post_failed' }
  }
}

/**
 * When amending a charge already on a posted invoice: credit that billed line, then
 * callers invoice the new AMENDMENT charge via ensureSupplementalInvoiceForContract.
 */
export async function creditInvoicedChargeForAmendment(
  ctx: AccessContext,
  contract: ContractRecord,
  previousChargeId: string,
  meta: RequestMeta,
  reason: string,
): Promise<{ creditNoteId?: string; credited: boolean; skippedReason?: string }> {
  if (!hasPermission(ctx, PERMISSIONS.CREDIT_NOTE_CREATE)) {
    return { credited: false, skippedReason: 'missing_credit_note_permission' }
  }

  const line = await findInvoiceLineBySource(
    contract.organizationId,
    INVOICE_LINE_SOURCES.CONTRACT_CHARGE,
    previousChargeId,
  )
  if (!line) return { credited: false, skippedReason: 'previous_charge_not_invoiced' }

  const invoice = await findInvoiceById(line.invoiceId)
  if (!invoice || invoice.status !== DOC_STATUSES.POSTED) {
    return { credited: false, skippedReason: 'invoice_not_posted' }
  }

  const { createCreditNoteDraft, postCreditNote } = await import('./note.service.js')
  const draft = await createCreditNoteDraft(
    ctx,
    {
      invoiceId: invoice.id,
      documentDate: new Date(),
      reason: reason.trim() || 'Pricing amendment credit',
      lines: [
        {
          description: `Pricing amendment credit — ${line.description}`,
          quantity: Math.max(1, Math.trunc(Number(line.quantity)) || 1),
          unitPrice: line.unitPrice,
          discountAmount: line.discountAmount,
          taxRatePercent: line.taxRatePercent,
        },
      ],
    },
    meta,
  )

  if (!hasPermission(ctx, PERMISSIONS.CREDIT_NOTE_POST)) {
    return { creditNoteId: draft.id, credited: false, skippedReason: 'missing_credit_note_post_permission' }
  }

  try {
    const posted = await postCreditNote(ctx, draft.id, meta)
    return { creditNoteId: posted.id, credited: true }
  } catch (error) {
    await recordAuditEvent({
      action: AUDIT_ACTIONS.CREDIT_NOTE_POST,
      entityType: AUDIT_ENTITY_TYPES.CREDIT_NOTE,
      entityId: draft.id,
      actorUserId: ctx.userId,
      organizationId: contract.organizationId,
      branchId: contract.branchId,
      metadata: {
        autoPostFailed: true,
        error: error instanceof Error ? error.message : 'post_failed',
        contractId: contract.id,
        previousChargeId,
      },
      meta,
    })
    return { creditNoteId: draft.id, credited: false, skippedReason: 'auto_post_failed' }
  }
}

/**
 * Cancel/terminate cleanup: void fully unpaid posted invoices (outstanding == total).
 * Soft-fails per invoice so contract cancel never blocks.
 */
export async function voidUnpaidContractInvoices(
  ctx: AccessContext,
  contract: ContractRecord,
  meta: RequestMeta,
  reason: string,
): Promise<{ voided: string[]; skipped: string[] }> {
  const voided: string[] = []
  const skipped: string[] = []
  if (!hasPermission(ctx, PERMISSIONS.INVOICE_VOID)) {
    return { voided, skipped: ['missing_invoice_void_permission'] }
  }

  const page = await listInvoices({
    organizationId: contract.organizationId,
    contractId: contract.id,
    skip: 0,
    take: 100,
    sort: 'createdAt',
    order: 'asc',
  })

  for (const invoice of page.items) {
    if (invoice.status !== DOC_STATUSES.POSTED) {
      skipped.push(invoice.id)
      continue
    }
    if (compareMoney(normalizeMoney(invoice.outstandingAmount), normalizeMoney(invoice.totalAmount)) !== 0) {
      skipped.push(invoice.id)
      continue
    }
    try {
      await voidInvoice(ctx, invoice.id, reason, meta)
      voided.push(invoice.id)
    } catch {
      skipped.push(invoice.id)
    }
  }

  return { voided, skipped }
}

/**
 * After a contract update: refresh the linked invoice snapshot and regenerate the invoice PDF
 * (append-only PDF history, same pattern as rental agreement history). Soft-fails.
 */
export async function syncInvoiceOnContractUpdate(
  ctx: AccessContext,
  contract: ContractRecord,
  meta: RequestMeta,
  options?: { reason?: string },
): Promise<{ invoiceId?: string; updated: boolean }> {
  const existing = await listInvoices({
    organizationId: contract.organizationId,
    contractId: contract.id,
    skip: 0,
    take: 1,
    sort: 'createdAt',
    order: 'asc',
  })
  const invoiceId = existing.items[0]?.id
  if (!invoiceId) return { updated: false }

  const vehicle = contract.currentVehicleId ? await findVehicleById(contract.currentVehicleId) : null
  const days = rentalDays(contract.startsAt, contract.endsAt)
  const charges = (await listCharges(contract.id)).filter((row) => !row.supersededBy)
  let finesTotal = '0.00'
  for (const charge of charges) {
    if (String(charge.kind) === CHARGE_KINDS.FINE_RECOVERY) {
      finesTotal = addMoney(finesTotal, String(charge.totalAmount ?? '0.00'))
    }
  }

  const patched = await patchInvoiceContractSnapshot(invoiceId, {
    contractNumber: contract.contractNumber,
    vehiclePlate: contract.currentPlate ?? vehicle?.plateNumber,
    vehicleName: vehicleDisplayLabel(contract, vehicle),
    rentalStartsAt: contract.startsAt,
    rentalEndsAt: contract.endsAt,
    rentalDays: days,
    finesTotal,
  })
  const invoice = patched ?? (await findInvoiceById(invoiceId))
  if (!invoice) return { invoiceId, updated: false }

  try {
    const { generateInvoicePdfDocument } = await import('../pdf/operational-documents.service.js')
    await generateInvoicePdfDocument(ctx, contract, invoice, meta, {
      reason: options?.reason ?? 'updated',
    })
  } catch {
    // Contract updates must succeed even if invoice PDF regeneration fails.
  }

  return { invoiceId, updated: true }
}

void DEFAULT_TAX_RATE
