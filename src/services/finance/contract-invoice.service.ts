import { CHARGE_KINDS } from '../../constants/contracts.js'
import {
  DEFAULT_CURRENCY,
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
  deleteInvoiceLines,
  findInvoiceById,
  findInvoiceLineBySource,
  listInvoices,
  patchInvoiceContractSnapshot,
} from '../../repositories/finance/finance.repository.js'
import { findVehicleById } from '../../repositories/vehicles/vehicle.repository.js'
import type { AccessContext, RequestMeta } from '../../types/access.js'
import { addMoney, compareMoney, normalizeMoney, percentOfMoney } from '../../utils/money.js'
import { splitInclusive } from '../tax/tax-calc.js'
import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES, recordAuditEvent } from '../audit/audit.service.js'
import { hasPermission } from '../authorization/authorization.service.js'
import { selectBillableCharges } from '../contracts/contract-rules.js'
import { createInvoiceDraft, postInvoice, rebuildDraftInvoiceFromCharges, voidInvoice } from './invoice.service.js'
import {
  calculateContractRental,
  rateTypeForPeriod,
  rentalDurationDays,
  vatFlagsFromDetails,
} from '../pricing/rental-pricing.service.js'

const RECOVERY_CHARGE_KINDS = new Set<string>([
  CHARGE_KINDS.FINE_RECOVERY,
  CHARGE_KINDS.TOLL_RECOVERY,
])

function rentalDays(startsAt: Date, endsAt: Date): number {
  return Math.max(1, rentalDurationDays(startsAt, endsAt) || 1)
}

function vehicleDisplayLabel(contract: ContractRecord, vehicle?: { make?: string; model?: string; year?: number } | null) {
  if (vehicle?.make || vehicle?.model || vehicle?.year) {
    return [vehicle.make, vehicle.model, vehicle.year].filter(Boolean).join(' ').trim()
  }
  return contract.currentVehicleName?.trim() || undefined
}

function resolveRentalChargeAmounts(contract: ContractRecord): {
  unitAmount: string
  quantity: number
  totalAmount: string
  rateType: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY' | 'CUSTOM'
} | null {
  const details = (contract.details ?? {}) as Record<string, unknown>
  const unitAmount = normalizeMoney(String(details.dailyRate ?? details.unitAmount ?? '0'))
  if (unitAmount === '0.00') return null

  const calc = calculateContractRental(details, contract.startsAt, contract.endsAt, '0.00')
  const override =
    typeof details.amountOverride === 'string' ? details.amountOverride.trim() : ''
  const netRaw = details.netAmount != null ? String(details.netAmount).trim() : ''
  // Prefer rate × billing units. Ignore amountOverride when it equals package netAmount
  // (that value is rental+addons excl. VAT and must not become the RENTAL charge).
  const overrideAmount = override !== '' ? normalizeMoney(override) : ''
  const netAmount = netRaw !== '' ? normalizeMoney(netRaw) : ''
  const totalAmount =
    overrideAmount && overrideAmount !== '0.00' && overrideAmount !== netAmount
      ? overrideAmount
      : calc.rentalAmount

  return {
    unitAmount: calc.unitPrice,
    quantity: Math.max(1, calc.billableQuantity),
    totalAmount,
    rateType: rateTypeForPeriod(calc.billingFrequency),
  }
}

/** VAT stored beside the rental charge, using the same contract flags as the invoice. */
export function rentalChargeTax(
  details: Record<string, unknown> | undefined,
  rentalTotal: string,
): { taxRatePercent: string; taxAmount: string } {
  const flags = vatFlagsFromDetails(details ?? {})
  if (!flags.addVat && !flags.amountContainsVat) {
    return { taxRatePercent: '0.00', taxAmount: '0.00' }
  }
  const storedRate =
    typeof details?.taxRatePercent === 'string' && details.taxRatePercent.trim()
      ? normalizeMoney(details.taxRatePercent)
      : '0.00'
  if (flags.amountContainsVat) {
    return {
      taxRatePercent: storedRate,
      taxAmount: splitInclusive(rentalTotal, storedRate).taxAmount,
    }
  }
  return {
    taxRatePercent: storedRate,
    taxAmount: percentOfMoney(rentalTotal, storedRate),
  }
}

/** Charge-side VAT uses the legal-entity tax engine when configuration is available. */
export async function rentalChargeTaxForContract(
  contract: ContractRecord,
  rentalTotal: string,
): Promise<{ taxRatePercent: string; taxAmount: string }> {
  const details = (contract.details ?? {}) as Record<string, unknown>
  const flags = vatFlagsFromDetails(details)
  if (!flags.addVat && !flags.amountContainsVat) {
    return { taxRatePercent: '0.00', taxAmount: '0.00' }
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
    if (flags.amountContainsVat) {
      return {
        taxRatePercent: resolved.taxRatePercent,
        taxAmount: splitInclusive(rentalTotal, resolved.taxRatePercent).taxAmount,
      }
    }
    return {
      taxRatePercent: resolved.taxRatePercent,
      taxAmount: percentOfMoney(rentalTotal, resolved.taxRatePercent),
    }
  } catch (error) {
    throw taxConfigurationFailure(error)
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
  const tax = await rentalChargeTaxForContract(contract, priced.totalAmount)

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

    // Issued original rental is immutable. Recalculating against the live
    // contract window would absorb later extensions and double-count revenue.
    const billingStatus = String(current.billingStatus ?? '').toUpperCase()
    if (billingStatus === 'INVOICED' || billingStatus === 'CREDITED') return
    const issuedLine = await findInvoiceLineBySource(
      contract.organizationId,
      INVOICE_LINE_SOURCES.CONTRACT_CHARGE,
      existing.id,
    )
    if (issuedLine) return
    const hasExtensionCharge = rows.some(
      (row) => String(row.kind) === CHARGE_KINDS.EXTENSION && !row.supersededBy,
    )
    if (hasExtensionCharge) return
    if (
      contract.originalEndsAt &&
      contract.endsAt.getTime() !== contract.originalEndsAt.getTime()
    ) {
      return
    }

    const sameUnit = normalizeMoney(String(current.unitAmount ?? '0')) === priced.unitAmount
    const sameQty = Number(current.quantityDays) === priced.quantity
    const sameTotal = normalizeMoney(String(current.totalAmount ?? '0')) === priced.totalAmount
    const sameRate = String(current.rateType ?? '').toUpperCase() === priced.rateType
    const sameTaxRate = normalizeMoney(String(current.taxRatePercent ?? '0')) === tax.taxRatePercent
    const sameTax = normalizeMoney(String(current.taxAmount ?? '0')) === tax.taxAmount
    if (sameUnit && sameQty && sameTotal && sameRate && sameTaxRate && sameTax) return

    await updateRentalChargeAmounts(existing.id, {
      unitAmount: priced.unitAmount,
      quantityDays: priced.quantity,
      totalAmount: priced.totalAmount,
      rateType: priced.rateType,
      periodStart: contract.startsAt,
      periodEnd: contract.originalEndsAt ?? contract.endsAt,
      taxRatePercent: tax.taxRatePercent,
      taxAmount: tax.taxAmount,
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
      taxRatePercent: tax.taxRatePercent,
      taxAmount: tax.taxAmount,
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
  ).filter((charge) => {
    const kind = charge.kind.toUpperCase()
    if (!RECOVERY_CHARGE_KINDS.has(kind)) return true
    // Replacement close-out can recover approved toll / Salik on the same contract.
    return kind === CHARGE_KINDS.TOLL_RECOVERY && String(charge.sourceId).startsWith('replacement:')
  })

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
  options?: { rethrowPostFailure?: boolean },
): Promise<{ invoiceId?: string; created: boolean; posted: boolean; skippedReason?: string }> {
  if (
    contract.status !== 'ACTIVE' &&
    contract.status !== 'SUSPENDED' &&
    contract.status !== 'COMPLETED' &&
    contract.status !== 'TERMINATED'
  ) {
    return { created: false, posted: false, skippedReason: 'contract_not_billable' }
  }

  const trusted = { trustOperationalCaller: true } as const

  const existing = await listInvoices({
    organizationId: contract.organizationId,
    contractId: contract.id,
    skip: 0,
    take: 50,
    sort: 'createdAt',
    order: 'asc',
  })
  const liveExisting = existing.items.filter((row) => row.status !== DOC_STATUSES.VOIDED)
  if (liveExisting.length > 0) {
    const current = liveExisting[0]!
    if (current.status === DOC_STATUSES.DRAFT) {
      try {
        const posted = await postInvoice(ctx, current.id, meta, trusted)
        return { invoiceId: posted.id, created: false, posted: true }
      } catch (error) {
        await recordAuditEvent({
          action: AUDIT_ACTIONS.INVOICE_POST,
          entityType: AUDIT_ENTITY_TYPES.INVOICE,
          entityId: current.id,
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
        if (options?.rethrowPostFailure) throw error
      }
    }
    return {
      invoiceId: current.id,
      created: false,
      posted: current.status === DOC_STATUSES.POSTED,
    }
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
    trusted,
  )

  try {
    const posted = await postInvoice(ctx, draft.id, meta, trusted)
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
    if (options?.rethrowPostFailure) throw error
    return { invoiceId: draft.id, created: true, posted: false, skippedReason: 'auto_post_failed' }
  }
}

async function invoiceIdForContractCharges(
  organizationId: string,
  chargeIds: string[],
): Promise<string | undefined> {
  for (const chargeId of chargeIds) {
    const line = await findInvoiceLineBySource(
      organizationId,
      INVOICE_LINE_SOURCES.CONTRACT_CHARGE,
      chargeId,
    )
    if (line?.invoiceId) return line.invoiceId
  }
  return undefined
}

async function latestContractInvoiceId(contract: ContractRecord): Promise<string | undefined> {
  const page = await listInvoices({
    organizationId: contract.organizationId,
    contractId: contract.id,
    skip: 0,
    take: 20,
    sort: 'createdAt',
    order: 'desc',
  })
  return page.items.find((row) => row.status !== DOC_STATUSES.VOIDED)?.id
}

async function postInvoiceIfDraft(
  ctx: AccessContext,
  invoiceId: string,
  meta: RequestMeta,
): Promise<boolean> {
  const invoice = await findInvoiceById(invoiceId)
  if (!invoice) return false
  if (invoice.status === DOC_STATUSES.POSTED) return true
  if (invoice.status !== DOC_STATUSES.DRAFT) return false
  try {
    await postInvoice(ctx, invoiceId, meta, { trustOperationalCaller: true })
    return true
  } catch {
    return false
  }
}

/**
 * After mid-life charges (extend / amend / replace / return): invoice only unbilled charges.
 * Soft-fail friendly — callers should wrap so contract ops never block.
 * Retries return the existing invoice and finish posting / journal work when needed.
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
  if (
    contract.status !== 'ACTIVE' &&
    contract.status !== 'SUSPENDED' &&
    contract.status !== 'COMPLETED' &&
    contract.status !== 'TERMINATED'
  ) {
    return { created: false, posted: false, skippedReason: 'contract_not_billable' }
  }

  const trusted = { trustOperationalCaller: true } as const

  const unbilled = await listUnbilledContractChargeIds(contract)
  const wanted = options?.chargeIds?.length
    ? unbilled.filter((id) => options.chargeIds!.includes(id))
    : unbilled
  if (wanted.length === 0) {
    const replayIds = options?.chargeIds?.length ? options.chargeIds : []
    const existingInvoiceId = replayIds.length
      ? await invoiceIdForContractCharges(contract.organizationId, replayIds)
      : await latestContractInvoiceId(contract)
    if (existingInvoiceId) {
      const posted = await postInvoiceIfDraft(ctx, existingInvoiceId, meta)
      return {
        invoiceId: existingInvoiceId,
        created: false,
        posted,
        skippedReason: 'already_invoiced',
      }
    }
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

  let draft
  try {
    draft = await createInvoiceDraft(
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
      trusted,
    )
  } catch (error) {
    const existingInvoiceId = await invoiceIdForContractCharges(contract.organizationId, wanted)
    if (!existingInvoiceId) throw error
    const posted = await postInvoiceIfDraft(ctx, existingInvoiceId, meta)
    return {
      invoiceId: existingInvoiceId,
      created: false,
      posted,
      skippedReason: 'already_invoiced',
    }
  }

  try {
    const posted = await postInvoice(ctx, draft.id, meta, trusted)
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

  const { requestOperationalCredit } = await import('./financial-adjustment.service.js')
  const requested = await requestOperationalCredit({
    ctx,
    meta,
    invoiceId: invoice.id,
    amount: line.lineTotal,
    reason: reason.trim() || `Pricing amendment credit — ${line.description}`,
    sourceModule: 'CONTRACTS',
    sourceType: 'RENTAL_CONTRACT',
    sourceId: previousChargeId,
    contractId: contract.id,
    originalInvoiceLineId: line.id,
  })
  if (!requested.created) {
    return { credited: false, skippedReason: requested.skippedReason }
  }
  return { creditNoteId: requested.adjustmentId, credited: false, skippedReason: 'pending_adjustment_approval' }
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
  if (existing.items[0]?.status !== DOC_STATUSES.DRAFT) {
    return { invoiceId, updated: false }
  }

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

/**
 * If activation billed rental only, materialize missing add-on charges and put them on an invoice.
 * Draft invoices are rebuilt in place. Posted invoices get a supplement for unbilled add-on charges.
 */
export async function repairMissingContractAddonInvoice(
  ctx: AccessContext,
  contract: ContractRecord,
  meta: RequestMeta,
): Promise<void> {
  if (
    contract.status !== 'ACTIVE' &&
    contract.status !== 'SUSPENDED' &&
    contract.status !== 'COMPLETED' &&
    contract.status !== 'TERMINATED'
  ) {
    return
  }

  const { resolveContractChargeTax, syncContractProtectionCharges } = await import(
    '../contracts/contract-charges.service.js'
  )
  const synced = await syncContractProtectionCharges(contract, ctx.userId)
  await ensureRentalCharge(contract, ctx.userId)

  const page = await listInvoices({
    organizationId: contract.organizationId,
    contractId: contract.id,
    skip: 0,
    take: 50,
    sort: 'createdAt',
    order: 'asc',
  })
  const live = page.items.filter((row) => row.status !== DOC_STATUSES.VOIDED)
  if (live.length === 0) {
    await ensureInvoiceOnContractActivation(ctx, contract, meta)
    return
  }

  const taxPolicy = await resolveContractChargeTax(contract)
  const primaryForVat = live[0]
  const invoiceTax = normalizeMoney(String(primaryForVat?.taxAmount ?? '0'))
  const shouldApplyVat = taxPolicy.ratePercent !== '0.00'
  const vatMismatch = Boolean(
    primaryForVat && (shouldApplyVat ? invoiceTax === '0.00' : invoiceTax !== '0.00'),
  )
  const unpaidPostedForVat =
    primaryForVat?.status === DOC_STATUSES.POSTED &&
    live.length === 1 &&
    compareMoney(normalizeMoney(primaryForVat.outstandingAmount), normalizeMoney(primaryForVat.totalAmount)) === 0 &&
    compareMoney(normalizeMoney(primaryForVat.paidAmount ?? '0.00'), '0.00') === 0

  async function refreshVatDocuments(invoiceId?: string) {
    try {
      const { generateContractPdfDocument, generateInvoicePdfDocument } = await import(
        '../pdf/operational-documents.service.js'
      )
      await generateContractPdfDocument(ctx, contract, meta, { reason: 'vat_repaired' })
      if (!invoiceId) return
      const invoice = await findInvoiceById(invoiceId)
      if (invoice && invoice.status !== DOC_STATUSES.VOIDED) {
        await generateInvoicePdfDocument(ctx, contract, invoice, meta, { reason: 'vat_repaired' })
      }
    } catch {
      // Totals are repaired even if PDF regeneration fails.
    }
  }

  if (
    vatMismatch &&
    primaryForVat?.status === DOC_STATUSES.DRAFT &&
    hasPermission(ctx, PERMISSIONS.INVOICE_EDIT)
  ) {
    const draftCharges = (await listCharges(contract.id)).filter((row) => !row.supersededBy)
    const chargeIds = draftCharges.map((row) => String(row._id))
    if (chargeIds.length > 0) {
      await rebuildDraftInvoiceFromCharges(ctx, primaryForVat.id, chargeIds, meta)
      try {
        const posted = await postInvoice(ctx, primaryForVat.id, meta, { trustOperationalCaller: true })
        await refreshVatDocuments(posted.id)
        return
      } catch (error) {
        await recordAuditEvent({
          action: AUDIT_ACTIONS.INVOICE_POST,
          entityType: AUDIT_ENTITY_TYPES.INVOICE,
          entityId: primaryForVat.id,
          actorUserId: ctx.userId,
          organizationId: contract.organizationId,
          branchId: contract.branchId,
          metadata: {
            autoPostFailed: true,
            error: error instanceof Error ? error.message : 'post_failed',
            contractId: contract.id,
            reason: 'vat_repaired',
          },
          meta,
        })
      }
    }
  }

  if (
    vatMismatch &&
    unpaidPostedForVat &&
    hasPermission(ctx, PERMISSIONS.INVOICE_VOID) &&
    hasPermission(ctx, PERMISSIONS.INVOICE_CREATE)
  ) {
    await voidInvoice(ctx, primaryForVat.id, 'Reissue invoice with the contract VAT', meta)
    await deleteInvoiceLines(primaryForVat.id)
    const reissued = await ensureInvoiceOnContractActivation(ctx, contract, meta)
    await refreshVatDocuments(reissued.invoiceId)
    if (reissued.invoiceId) return
  } else if (synced.updated > 0) {
    await refreshVatDocuments(primaryForVat?.id)
  }

  const charges = (await listCharges(contract.id)).filter((row) => !row.supersededBy)
  const unbilled = await listUnbilledContractChargeIds(contract)
  const unbilledAddons = unbilled.filter((id) => {
    const charge = charges.find((row) => String(row._id) === id)
    const kind = String(charge?.kind ?? '').toUpperCase()
    return kind === CHARGE_KINDS.ADDON || kind === CHARGE_KINDS.PROTECTION
  })

  const primary = live[0]
  if (!primary) return

  if (
    primary.status === DOC_STATUSES.DRAFT &&
    unbilled.length > 0 &&
    hasPermission(ctx, PERMISSIONS.INVOICE_EDIT)
  ) {
    const chargeIds = charges.map((row) => String(row._id))
    if (chargeIds.length === 0) return
    await rebuildDraftInvoiceFromCharges(ctx, primary.id, chargeIds, meta)
  }

  const afterCharges = await findInvoiceById(primary.id)
  if (afterCharges?.status === DOC_STATUSES.DRAFT) {
    try {
      await postInvoice(ctx, afterCharges.id, meta, { trustOperationalCaller: true })
      try {
        const posted = await findInvoiceById(afterCharges.id)
        if (posted) {
          const { generateInvoicePdfDocument } = await import('../pdf/operational-documents.service.js')
          await generateInvoicePdfDocument(ctx, contract, posted, meta, { reason: 'invoice_posted' })
        }
      } catch {
        // Repair must not fail because PDF regeneration failed.
      }
    } catch (error) {
      await recordAuditEvent({
        action: AUDIT_ACTIONS.INVOICE_POST,
        entityType: AUDIT_ENTITY_TYPES.INVOICE,
        entityId: afterCharges.id,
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
    }
    return
  }

  if (unbilledAddons.length === 0) return

  const unpaidPosted =
    primary.status === DOC_STATUSES.POSTED &&
    live.length === 1 &&
    compareMoney(normalizeMoney(primary.outstandingAmount), normalizeMoney(primary.totalAmount)) === 0 &&
    compareMoney(normalizeMoney(primary.paidAmount ?? '0.00'), '0.00') === 0
  if (
    unpaidPosted &&
    hasPermission(ctx, PERMISSIONS.INVOICE_VOID) &&
    hasPermission(ctx, PERMISSIONS.INVOICE_CREATE)
  ) {
    await voidInvoice(ctx, primary.id, 'Reissue invoice with contract add-on charges', meta)
    await deleteInvoiceLines(primary.id)
    const reissued = await ensureInvoiceOnContractActivation(ctx, contract, meta)
    if (reissued.invoiceId) {
      try {
        const invoice = await findInvoiceById(reissued.invoiceId)
        if (invoice) {
          const { generateInvoicePdfDocument } = await import('../pdf/operational-documents.service.js')
          await generateInvoicePdfDocument(ctx, contract, invoice, meta, { reason: 'addon_charges_repaired' })
        }
      } catch {
        // Repair must not fail because PDF regeneration failed.
      }
    }
    return
  }

  const supplement = await ensureSupplementalInvoiceForContract(ctx, contract, meta, {
    reason: 'unbilled contract add-ons',
    chargeIds: unbilledAddons,
  })
  if (!supplement.invoiceId) return
  try {
    const invoice = await findInvoiceById(supplement.invoiceId)
    if (!invoice) return
    const { generateExtensionInvoicePdfDocument } = await import('../pdf/operational-documents.service.js')
    await generateExtensionInvoicePdfDocument(ctx, contract, invoice, meta, {
      reason: 'addon_charges_repaired',
    })
  } catch {
    // Repair must not fail because PDF generation failed.
  }
}

