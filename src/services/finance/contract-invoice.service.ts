import { CHARGE_KINDS } from '../../constants/contracts.js'
import { DEFAULT_CURRENCY, DEFAULT_TAX_RATE, DOC_STATUSES } from '../../constants/finance.js'
import { PERMISSIONS } from '../../constants/permissions.js'
import {
  findChargeBySource,
  insertCharge,
  listCharges,
  type ContractRecord,
} from '../../repositories/contracts/contract.repository.js'
import {
  findInvoiceById,
  listInvoices,
  patchInvoiceContractSnapshot,
} from '../../repositories/finance/finance.repository.js'
import { findVehicleById } from '../../repositories/vehicles/vehicle.repository.js'
import type { AccessContext, RequestMeta } from '../../types/access.js'
import { addMoney, multiplyMoney, normalizeMoney } from '../../utils/money.js'
import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES, recordAuditEvent } from '../audit/audit.service.js'
import { hasPermission } from '../authorization/authorization.service.js'
import { createInvoiceDraft, postInvoice } from './invoice.service.js'

function rentalDays(startsAt: Date, endsAt: Date): number {
  return Math.max(1, Math.ceil((endsAt.getTime() - startsAt.getTime()) / (24 * 60 * 60 * 1000)))
}

function vehicleDisplayLabel(contract: ContractRecord, vehicle?: { make?: string; model?: string; year?: number } | null) {
  if (vehicle?.make || vehicle?.model || vehicle?.year) {
    return [vehicle.make, vehicle.model, vehicle.year].filter(Boolean).join(' ').trim()
  }
  return contract.currentVehicleName?.trim() || undefined
}

/**
 * Ensures a RENTAL charge exists from contract.details.dailyRate when missing
 * (B2C forms store rate in details; booking convert already inserts RENTAL).
 */
async function ensureRentalCharge(contract: ContractRecord, actorUserId: string) {
  const existing = await findChargeBySource(contract.id, CHARGE_KINDS.RENTAL, contract.id)
  if (existing) return

  const details = (contract.details ?? {}) as Record<string, unknown>
  const dailyRate = normalizeMoney(String(details.dailyRate ?? details.unitAmount ?? '0'))
  if (dailyRate === '0.00') return

  const days = rentalDays(contract.startsAt, contract.endsAt)
  const totalAmount = multiplyMoney(dailyRate, days)
  try {
    await insertCharge({
      contractId: contract.id,
      organizationId: contract.organizationId,
      kind: CHARGE_KINDS.RENTAL,
      sourceId: contract.id,
      currency: (contract.currency ?? DEFAULT_CURRENCY).toUpperCase(),
      unitAmount: dailyRate,
      quantityDays: days,
      totalAmount,
      rateType: 'DAILY',
      periodStart: contract.startsAt,
      periodEnd: contract.endsAt,
      createdBy: actorUserId,
    })
  } catch {
    // Unique race: another request inserted the rental line.
  }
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
