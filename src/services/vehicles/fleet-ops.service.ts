import { Types } from 'mongoose'
import { PERMISSIONS } from '../../constants/permissions.js'
import {
  COMPLIANCE_STATES,
  GPS_STALE_AFTER_MS,
  PHYSICAL_STATUSES,
  PRICE_RULE_STATUSES,
  TRANSFER_STATUSES,
  VEHICLE_STATUSES,
  type InspectionKind,
} from '../../constants/vehicles.js'
import {
  VehicleClaim,
  VehicleFuelLog,
  VehicleInspection,
  VehiclePlateHistory,
  VehiclePriceRule,
  VehicleTransfer,
} from '../../models/vehicle-fleet.model.js'
import { VehicleRateCard } from '../../models/vehicle-rate-card.model.js'
import { Vehicle } from '../../models/vehicle.model.js'
import { findBranchById } from '../../repositories/branches/branch.repository.js'
import { toObjectId } from '../../repositories/object-id.js'
import {
  findVehicleById,
  updateVehicle,
  type VehicleRecord,
} from '../../repositories/vehicles/vehicle.repository.js'
import type { AccessContext, RequestMeta } from '../../types/access.js'
import { conflict, invalidField, notFound } from '../../utils/httpErrors.js'
import { assertBranchAccess, assertPermission } from '../authorization/authorization.service.js'
import { AUDIT_ACTIONS, recordAuditEvent } from '../audit/audit.service.js'
import { loadAccessibleVehicle } from './vehicle-access.js'

function oid(value: string) {
  return toObjectId(value)
}

/** D021 — record plate/VIN history when identity fields change. */
export async function recordIdentityHistory(input: {
  organizationId: string
  vehicleId: string
  field: 'plateNumber' | 'vin'
  previousValue?: string | null
  nextValue?: string | null
  changedBy: string
  reason?: string
}) {
  if ((input.previousValue ?? null) === (input.nextValue ?? null)) return
  await VehiclePlateHistory.create({
    organizationId: oid(input.organizationId),
    vehicleId: oid(input.vehicleId),
    field: input.field,
    previousValue: input.previousValue ?? null,
    nextValue: input.nextValue ?? null,
    changedBy: oid(input.changedBy),
    reason: input.reason ?? '',
  })
}

export async function listPlateHistory(ctx: AccessContext, vehicleId: string) {
  assertPermission(ctx, PERMISSIONS.VEHICLE_VIEW)
  const vehicle = await loadAccessibleVehicle(ctx, vehicleId)
  const docs = await VehiclePlateHistory.find({
    organizationId: oid(vehicle.organizationId),
    vehicleId: oid(vehicle.id),
  })
    .sort({ createdAt: -1 })
    .limit(100)
    .lean()
  return {
    items: docs.map((doc) => ({
      id: doc._id.toString(),
      field: String(doc.field),
      previousValue: doc.previousValue ? String(doc.previousValue) : null,
      nextValue: doc.nextValue ? String(doc.nextValue) : null,
      changedBy: String(doc.changedBy),
      reason: String(doc.reason ?? ''),
      createdAt: (doc.createdAt as Date).toISOString(),
    })),
  }
}

/** D021 — bulk import vehicles (idempotent on plate within org). */
export async function bulkImportVehicles(
  ctx: AccessContext,
  rows: Array<Record<string, unknown>>,
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.VEHICLE_CREATE)
  if (!ctx.organizationId && !ctx.accessAllOrganizations) {
    throw invalidField('organizationId', 'Organization scope is required.')
  }
  const results: Array<{ plateNumber: string; status: 'created' | 'skipped' | 'failed'; message?: string; id?: string }> =
    []

  for (const row of rows.slice(0, 200)) {
    const plateNumber = String(row.plateNumber ?? '')
      .trim()
      .toUpperCase()
    if (!plateNumber) {
      results.push({ plateNumber: '', status: 'failed', message: 'plateNumber is required' })
      continue
    }
    try {
      const { addVehicle } = await import('./vehicle.service.js')
      const created = await addVehicle(
        ctx,
        {
          plateNumber,
          vin: row.vin ? String(row.vin).trim().toUpperCase() : undefined,
          make: String(row.make ?? 'Unknown').trim(),
          model: String(row.model ?? 'Unknown').trim(),
          year: Number(row.year ?? new Date().getUTCFullYear()),
          category: String(row.category ?? 'Sedan').trim(),
          transmission: (String(row.transmission ?? 'automatic').toLowerCase() === 'manual'
            ? 'manual'
            : 'automatic') as 'automatic' | 'manual',
          fuelType: (String(row.fuelType ?? 'petrol').toLowerCase() as
            | 'petrol'
            | 'diesel'
            | 'hybrid'
            | 'electric'),
          seatingCapacity: Number(row.seatingCapacity ?? 5),
          mileageKm: Number(row.mileageKm ?? 0),
          ownershipType: (String(row.ownershipType ?? 'company').toLowerCase() as
            | 'company'
            | 'investor'
            | 'borrowed'
            | 'leased'),
          branchId: String(row.branchId ?? ''),
          legalEntityId: row.legalEntityId ? String(row.legalEntityId) : undefined,
          organizationId: row.organizationId ? String(row.organizationId) : ctx.organizationId ?? undefined,
        } as never,
        meta,
      )
      results.push({ plateNumber, status: 'created', id: created.id })
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Import failed'
      const skipped = /already exists/i.test(message)
      results.push({ plateNumber, status: skipped ? 'skipped' : 'failed', message })
    }
  }

  return {
    total: results.length,
    created: results.filter((r) => r.status === 'created').length,
    skipped: results.filter((r) => r.status === 'skipped').length,
    failed: results.filter((r) => r.status === 'failed').length,
    items: results,
  }
}

/** D027 — expired required compliance blocks handover. */
export function assertComplianceAllowsHandover(vehicle: VehicleRecord) {
  if (vehicle.complianceState === COMPLIANCE_STATES.EXPIRED) {
    throw conflict('Expired required compliance blocks eligible handover.')
  }
}

/** D022 — after return, vehicle is not ready until inspection + prep. */
export async function markReturnedForPreparation(vehicleId: string, organizationId: string) {
  await Vehicle.updateOne(
    { _id: oid(vehicleId), organizationId: oid(organizationId) },
    {
      $set: {
        status: VEHICLE_STATUSES.INSPECTION,
        physicalStatus: PHYSICAL_STATUSES.NEEDS_PREP,
        preparationRequired: true,
      },
    },
  )
}

/** D022 — clear prep only after completed prep inspection. */
export async function clearPreparation(ctx: AccessContext, vehicleId: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.VEHICLE_CHANGE_STATUS)
  const vehicle = await loadAccessibleVehicle(ctx, vehicleId)
  if (!vehicle.preparationRequired) {
    return { id: vehicle.id, preparationRequired: false }
  }
  const openPrep = await VehicleInspection.findOne({
    vehicleId: oid(vehicle.id),
    organizationId: oid(vehicle.organizationId),
    kind: 'PREP',
    status: 'COMPLETED',
  }).lean()
  if (!openPrep) {
    throw conflict('Return does not mark ready before inspection and preparation.')
  }
  await Vehicle.updateOne(
    { _id: oid(vehicle.id), organizationId: oid(vehicle.organizationId) },
    {
      $set: {
        preparationRequired: false,
        physicalStatus: PHYSICAL_STATUSES.READY,
        status: VEHICLE_STATUSES.AVAILABLE,
      },
    },
  )
  await recordAuditEvent({
    action: AUDIT_ACTIONS.VEHICLE_STATUS_CHANGE,
    entityType: 'vehicle',
    entityId: vehicle.id,
    actorUserId: ctx.userId,
    organizationId: vehicle.organizationId,
    metadata: { kind: 'preparation_cleared' },
    meta,
  })
  return { id: vehicle.id, preparationRequired: false, status: 'available' }
}

/** D028 — create inspection (damage never auto-liability). */
export async function createVehicleInspection(
  ctx: AccessContext,
  vehicleId: string,
  body: {
    kind: InspectionKind | string
    occurredAt: string
    mileageKm?: number
    fuelPercent?: number
    checklist?: Record<string, unknown>
    damageNotes?: string
    signatureName?: string
    createsCustomerLiability?: boolean
  },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.VEHICLE_UPDATE)
  const vehicle = await loadAccessibleVehicle(ctx, vehicleId)
  const createsCustomerLiability = Boolean(body.createsCustomerLiability)
  // D028 acceptance: new damage observation is not automatic customer liability.
  const doc = await VehicleInspection.create({
    organizationId: oid(vehicle.organizationId),
    vehicleId: oid(vehicle.id),
    kind: String(body.kind).toUpperCase(),
    status: 'COMPLETED',
    occurredAt: new Date(body.occurredAt),
    mileageKm: body.mileageKm,
    fuelPercent: body.fuelPercent,
    checklist: body.checklist ?? {},
    damageNotes: body.damageNotes ?? '',
    createsCustomerLiability,
    signatureName: body.signatureName ?? '',
    createdBy: oid(ctx.userId),
  })
  if (body.mileageKm !== undefined && body.mileageKm > vehicle.mileageKm) {
    await updateVehicle(vehicle.id, vehicle.organizationId, { mileageKm: body.mileageKm })
  }
  await recordAuditEvent({
    action: AUDIT_ACTIONS.VEHICLE_UPDATE,
    entityType: 'vehicle_inspection',
    entityId: doc._id.toString(),
    actorUserId: ctx.userId,
    organizationId: vehicle.organizationId,
    metadata: { kind: body.kind, createsCustomerLiability },
    meta,
  })
  return {
    id: doc._id.toString(),
    kind: String(doc.kind),
    status: String(doc.status),
    createsCustomerLiability: Boolean(doc.createsCustomerLiability),
    occurredAt: doc.occurredAt.toISOString(),
  }
}

export async function listVehicleInspections(ctx: AccessContext, vehicleId: string) {
  assertPermission(ctx, PERMISSIONS.VEHICLE_VIEW)
  const vehicle = await loadAccessibleVehicle(ctx, vehicleId)
  const docs = await VehicleInspection.find({
    organizationId: oid(vehicle.organizationId),
    vehicleId: oid(vehicle.id),
  })
    .sort({ occurredAt: -1 })
    .limit(100)
    .lean()
  return {
    items: docs.map((doc) => ({
      id: doc._id.toString(),
      kind: String(doc.kind),
      status: String(doc.status),
      occurredAt: doc.occurredAt.toISOString(),
      mileageKm: doc.mileageKm ?? null,
      fuelPercent: doc.fuelPercent ?? null,
      damageNotes: String(doc.damageNotes ?? ''),
      createsCustomerLiability: Boolean(doc.createsCustomerLiability),
      disputed: Boolean(doc.disputed),
      signatureName: String(doc.signatureName ?? ''),
    })),
  }
}

/** D029 — branch transfer. */
export async function requestVehicleTransfer(
  ctx: AccessContext,
  vehicleId: string,
  body: { toBranchId: string; reason?: string; parkingSlot?: string },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.VEHICLE_UPDATE)
  const vehicle = await loadAccessibleVehicle(ctx, vehicleId)
  assertBranchAccess(ctx, body.toBranchId, vehicle.organizationId)
  const toBranch = await findBranchById(body.toBranchId)
  if (!toBranch || toBranch.organizationId !== vehicle.organizationId) {
    throw invalidField('toBranchId', 'Destination branch was not found in this organization.')
  }
  if (body.toBranchId === vehicle.branchId) {
    throw invalidField('toBranchId', 'Vehicle is already at that branch.')
  }
  const doc = await VehicleTransfer.create({
    organizationId: oid(vehicle.organizationId),
    vehicleId: oid(vehicle.id),
    fromBranchId: oid(vehicle.branchId),
    toBranchId: oid(body.toBranchId),
    status: TRANSFER_STATUSES.REQUESTED,
    reason: body.reason ?? '',
    parkingSlot: body.parkingSlot ?? '',
    requestedBy: oid(ctx.userId),
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.VEHICLE_UPDATE,
    entityType: 'vehicle_transfer',
    entityId: doc._id.toString(),
    actorUserId: ctx.userId,
    organizationId: vehicle.organizationId,
    metadata: { toBranchId: body.toBranchId },
    meta,
  })
  return {
    id: doc._id.toString(),
    status: 'requested',
    fromBranchId: vehicle.branchId,
    toBranchId: body.toBranchId,
  }
}

export async function completeVehicleTransfer(
  ctx: AccessContext,
  vehicleId: string,
  transferId: string,
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.VEHICLE_UPDATE)
  const vehicle = await loadAccessibleVehicle(ctx, vehicleId)
  const transfer = await VehicleTransfer.findOne({
    _id: oid(transferId),
    vehicleId: oid(vehicle.id),
    organizationId: oid(vehicle.organizationId),
  })
  if (!transfer) throw notFound('Transfer')
  if (transfer.status === TRANSFER_STATUSES.COMPLETED) {
    return { id: transfer.id, status: 'completed' }
  }
  transfer.status = TRANSFER_STATUSES.COMPLETED
  transfer.completedAt = new Date()
  await transfer.save()
  await updateVehicle(vehicle.id, vehicle.organizationId, {
    branchId: transfer.toBranchId.toString(),
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.VEHICLE_UPDATE,
    entityType: 'vehicle_transfer',
    entityId: transfer.id,
    actorUserId: ctx.userId,
    organizationId: vehicle.organizationId,
    metadata: { kind: 'transfer_completed', toBranchId: transfer.toBranchId.toString() },
    meta,
  })
  return { id: transfer.id, status: 'completed', branchId: transfer.toBranchId.toString() }
}

export async function listVehicleTransfers(ctx: AccessContext, vehicleId: string) {
  assertPermission(ctx, PERMISSIONS.VEHICLE_VIEW)
  const vehicle = await loadAccessibleVehicle(ctx, vehicleId)
  const docs = await VehicleTransfer.find({
    organizationId: oid(vehicle.organizationId),
    vehicleId: oid(vehicle.id),
  })
    .sort({ createdAt: -1 })
    .limit(50)
    .lean()
  return {
    items: docs.map((doc) => ({
      id: doc._id.toString(),
      fromBranchId: String(doc.fromBranchId),
      toBranchId: String(doc.toBranchId),
      status: String(doc.status).toLowerCase(),
      reason: String(doc.reason ?? ''),
      parkingSlot: String(doc.parkingSlot ?? ''),
      completedAt: doc.completedAt ? doc.completedAt.toISOString() : null,
      createdAt: (doc.createdAt as Date).toISOString(),
    })),
  }
}

/** D029 — update GPS fix; stale labeled on read. No remote immobilization. */
export async function updateVehicleGps(
  ctx: AccessContext,
  vehicleId: string,
  body: { latitude: string; longitude: string },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.VEHICLE_UPDATE)
  const vehicle = await loadAccessibleVehicle(ctx, vehicleId)
  const updated = await updateVehicle(vehicle.id, vehicle.organizationId, {
    latitude: body.latitude,
    longitude: body.longitude,
    gpsUpdatedAt: new Date(),
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.VEHICLE_UPDATE,
    entityType: 'vehicle',
    entityId: vehicle.id,
    actorUserId: ctx.userId,
    organizationId: vehicle.organizationId,
    metadata: { kind: 'gps_update' },
    meta,
  })
  return describeGps(updated ?? vehicle)
}

export function describeGps(vehicle: VehicleRecord) {
  const updatedAt = vehicle.gpsUpdatedAt
  const ageMs = updatedAt ? Date.now() - updatedAt.getTime() : null
  const stale = ageMs === null ? true : ageMs > GPS_STALE_AFTER_MS
  return {
    latitude: vehicle.latitude ?? null,
    longitude: vehicle.longitude ?? null,
    gpsUpdatedAt: updatedAt ? updatedAt.toISOString() : null,
    stale,
    immobilizationSupported: false,
  }
}

export async function addFuelLog(
  ctx: AccessContext,
  vehicleId: string,
  body: {
    occurredAt: string
    liters: string
    amount: string
    currency: string
    odometerKm?: number
    notes?: string
  },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.VEHICLE_UPDATE)
  const vehicle = await loadAccessibleVehicle(ctx, vehicleId)
  const doc = await VehicleFuelLog.create({
    organizationId: oid(vehicle.organizationId),
    vehicleId: oid(vehicle.id),
    occurredAt: new Date(body.occurredAt),
    liters: body.liters,
    amount: body.amount,
    currency: body.currency.toUpperCase(),
    odometerKm: body.odometerKm,
    notes: body.notes ?? '',
    createdBy: oid(ctx.userId),
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.VEHICLE_UPDATE,
    entityType: 'vehicle_fuel_log',
    entityId: doc._id.toString(),
    actorUserId: ctx.userId,
    organizationId: vehicle.organizationId,
    metadata: { amount: body.amount, currency: body.currency },
    meta,
  })
  return { id: doc._id.toString() }
}

export async function listFuelLogs(ctx: AccessContext, vehicleId: string) {
  assertPermission(ctx, PERMISSIONS.VEHICLE_VIEW)
  const vehicle = await loadAccessibleVehicle(ctx, vehicleId)
  const docs = await VehicleFuelLog.find({
    organizationId: oid(vehicle.organizationId),
    vehicleId: oid(vehicle.id),
  })
    .sort({ occurredAt: -1 })
    .limit(100)
    .lean()
  return {
    items: docs.map((doc) => ({
      id: doc._id.toString(),
      occurredAt: doc.occurredAt.toISOString(),
      liters: String(doc.liters),
      amount: String(doc.amount),
      currency: String(doc.currency),
      odometerKm: doc.odometerKm ?? null,
      notes: String(doc.notes ?? ''),
    })),
  }
}

export async function createVehicleClaim(
  ctx: AccessContext,
  vehicleId: string,
  body: {
    claimNumber: string
    insurer?: string
    occurredAt: string
    description: string
    amount?: string
    currency?: string
  },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.VEHICLE_MANAGE_DOCUMENTS)
  const vehicle = await loadAccessibleVehicle(ctx, vehicleId)
  const doc = await VehicleClaim.create({
    organizationId: oid(vehicle.organizationId),
    vehicleId: oid(vehicle.id),
    claimNumber: body.claimNumber.trim(),
    insurer: body.insurer ?? '',
    occurredAt: new Date(body.occurredAt),
    description: body.description,
    amount: body.amount ?? null,
    currency: body.currency ? body.currency.toUpperCase() : null,
    createdBy: oid(ctx.userId),
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.VEHICLE_UPDATE,
    entityType: 'vehicle_claim',
    entityId: doc._id.toString(),
    actorUserId: ctx.userId,
    organizationId: vehicle.organizationId,
    metadata: { claimNumber: body.claimNumber },
    meta,
  })
  return { id: doc._id.toString(), claimNumber: doc.claimNumber, status: 'open' }
}

export async function listVehicleClaims(ctx: AccessContext, vehicleId: string) {
  assertPermission(ctx, PERMISSIONS.VEHICLE_VIEW)
  const vehicle = await loadAccessibleVehicle(ctx, vehicleId)
  const docs = await VehicleClaim.find({
    organizationId: oid(vehicle.organizationId),
    vehicleId: oid(vehicle.id),
  })
    .sort({ createdAt: -1 })
    .limit(100)
    .lean()
  return {
    items: docs.map((doc) => ({
      id: doc._id.toString(),
      claimNumber: String(doc.claimNumber),
      insurer: String(doc.insurer ?? ''),
      status: String(doc.status).toLowerCase(),
      occurredAt: doc.occurredAt.toISOString(),
      description: String(doc.description),
      amount: doc.amount ? String(doc.amount) : null,
      currency: doc.currency ? String(doc.currency) : null,
    })),
  }
}

/** D023 — acquisition fields; asset recognition only when receipt + invoice present. */
export async function updateAcquisition(
  ctx: AccessContext,
  vehicleId: string,
  body: {
    purchaseOrderId?: string
    goodsReceiptId?: string
    vendorInvoiceId?: string
    landedCost?: string
    landedCostCurrency?: string
    financingId?: string
    investorId?: string
    recognizeAsset?: boolean
  },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.VEHICLE_UPDATE)
  const vehicle = await loadAccessibleVehicle(ctx, vehicleId)
  const existing = vehicle.acquisition ?? {}
  const next = {
    purchaseOrderId: body.purchaseOrderId ?? existing.purchaseOrderId,
    goodsReceiptId: body.goodsReceiptId ?? existing.goodsReceiptId,
    vendorInvoiceId: body.vendorInvoiceId ?? existing.vendorInvoiceId,
    landedCost: body.landedCost ?? existing.landedCost,
    landedCostCurrency: body.landedCostCurrency ?? existing.landedCostCurrency,
    financingId: body.financingId ?? existing.financingId,
    investorId: body.investorId ?? existing.investorId,
    assetRecognized: Boolean(existing.assetRecognized),
  }
  // Acceptance: PO alone does not recognize asset or payable.
  if (body.recognizeAsset) {
    if (!next.goodsReceiptId || !next.vendorInvoiceId) {
      throw conflict('PO alone does not recognize asset or payable. Receipt and invoice are required.')
    }
    next.assetRecognized = true
  }
  await updateVehicle(vehicle.id, vehicle.organizationId, { acquisition: next })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.VEHICLE_UPDATE,
    entityType: 'vehicle',
    entityId: vehicle.id,
    actorUserId: ctx.userId,
    organizationId: vehicle.organizationId,
    metadata: { kind: 'acquisition_update', assetRecognized: next.assetRecognized },
    meta,
  })
  return next
}

/** D025 — apply reversible bulk % to active rate cards. */
export async function applyBulkPriceRule(
  ctx: AccessContext,
  body: { name: string; percentChange: number; rateType?: string; organizationId?: string },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.VEHICLE_MANAGE_RATES)
  const organizationId = body.organizationId ?? ctx.organizationId
  if (!organizationId) throw invalidField('organizationId', 'Organization is required.')
  const rateType = (body.rateType ?? 'ALL').toUpperCase()
  const filter: Record<string, unknown> = {
    organizationId: oid(organizationId),
    status: 'ACTIVE',
  }
  if (rateType !== 'ALL') filter.rateType = rateType

  const cards = await VehicleRateCard.find(filter).lean()
  const snapshots: Array<{ rateCardId: Types.ObjectId; previousAmount: string }> = []
  const factor = 1 + body.percentChange / 100

  for (const card of cards) {
    const previous = String(card.amount)
    const next = (Number(previous) * factor).toFixed(2)
    snapshots.push({ rateCardId: card._id as Types.ObjectId, previousAmount: previous })
    await VehicleRateCard.updateOne({ _id: card._id }, { $set: { amount: next } })
  }

  const rule = await VehiclePriceRule.create({
    organizationId: oid(organizationId),
    name: body.name,
    percentChange: body.percentChange,
    rateType,
    status: PRICE_RULE_STATUSES.ACTIVE,
    snapshots,
    createdBy: oid(ctx.userId),
  })

  await recordAuditEvent({
    action: AUDIT_ACTIONS.VEHICLE_RATE_CREATE,
    entityType: 'vehicle_price_rule',
    entityId: rule._id.toString(),
    actorUserId: ctx.userId,
    organizationId,
    metadata: { percentChange: body.percentChange, cards: snapshots.length },
    meta,
  })

  return { id: rule._id.toString(), applied: snapshots.length, percentChange: body.percentChange }
}

/** D025 acceptance — disabling bulk rule restores underlying rates. */
export async function disableBulkPriceRule(ctx: AccessContext, ruleId: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.VEHICLE_MANAGE_RATES)
  const rule = await VehiclePriceRule.findById(ruleId)
  if (!rule) throw notFound('Price rule')
  if (!ctx.accessAllOrganizations && rule.organizationId.toString() !== ctx.organizationId) {
    throw notFound('Price rule')
  }
  if (rule.status === PRICE_RULE_STATUSES.DISABLED) {
    return { id: rule.id, status: 'disabled', restored: 0 }
  }
  let restored = 0
  for (const snap of rule.snapshots ?? []) {
    await VehicleRateCard.updateOne(
      { _id: snap.rateCardId, status: 'ACTIVE' },
      { $set: { amount: snap.previousAmount } },
    )
    restored += 1
  }
  rule.status = PRICE_RULE_STATUSES.DISABLED
  rule.disabledAt = new Date()
  await rule.save()
  await recordAuditEvent({
    action: AUDIT_ACTIONS.VEHICLE_UPDATE,
    entityType: 'vehicle_price_rule',
    entityId: rule.id,
    actorUserId: ctx.userId,
    organizationId: rule.organizationId.toString(),
    metadata: { kind: 'price_rule_disabled', restored },
    meta,
  })
  return { id: rule.id, status: 'disabled', restored }
}

export async function listPriceRules(ctx: AccessContext, organizationIdInput?: string) {
  assertPermission(ctx, PERMISSIONS.VEHICLE_VIEW)
  const organizationId = organizationIdInput ?? ctx.organizationId
  if (!organizationId) return { items: [] }
  const docs = await VehiclePriceRule.find({ organizationId: oid(organizationId) })
    .sort({ createdAt: -1 })
    .limit(50)
    .lean()
  return {
    items: docs.map((doc) => ({
      id: doc._id.toString(),
      name: String(doc.name),
      percentChange: Number(doc.percentChange),
      rateType: String(doc.rateType),
      status: String(doc.status).toLowerCase(),
      snapshotCount: Array.isArray(doc.snapshots) ? doc.snapshots.length : 0,
      createdAt: (doc.createdAt as Date).toISOString(),
      disabledAt: doc.disabledAt ? doc.disabledAt.toISOString() : null,
    })),
  }
}

/** D024 — fleet-wide occupancy calendar feed. */
export async function getFleetCalendar(
  ctx: AccessContext,
  query: {
    from: string
    to: string
    organizationId?: string
    branchId?: string
    category?: string
    status?: string
    search?: string
  },
) {
  assertPermission(ctx, PERMISSIONS.VEHICLE_CHECK_AVAILABILITY)
  const organizationId = query.organizationId ?? ctx.organizationId
  if (!organizationId) throw invalidField('organizationId', 'Organization is required.')
  const from = new Date(query.from)
  const to = new Date(query.to)
  if (!(from < to)) throw invalidField('to', 'End must be after start.')

  const vehicleFilter: Record<string, unknown> = {
    organizationId: oid(organizationId),
    deletedAt: null,
  }
  if (query.branchId) vehicleFilter.branchId = oid(query.branchId)
  if (query.category?.trim()) {
    vehicleFilter.category = { $regex: `^${escapeRegex(query.category.trim())}$`, $options: 'i' }
  }
  if (query.status?.trim()) {
    vehicleFilter.status = query.status.trim().toUpperCase()
  }
  if (query.search?.trim()) {
    const pattern = { $regex: escapeRegex(query.search.trim()), $options: 'i' }
    vehicleFilter.$or = [
      { plateNumber: pattern },
      { make: pattern },
      { model: pattern },
      { category: pattern },
    ]
  }

  const vehicles = await Vehicle.find(vehicleFilter)
    .select({
      _id: 1,
      plateNumber: 1,
      status: 1,
      make: 1,
      model: 1,
      year: 1,
      category: 1,
      branchId: 1,
      photoStorageKey: 1,
    })
    .lean()
  const vehicleIds = vehicles.map((v) => v._id)
  const vehicleById = new Map(vehicles.map((v) => [v._id.toString(), v]))

  const branchIds = [
    ...new Set(vehicles.map((v) => String(v.branchId)).filter(Boolean)),
  ]
  const branches = await Promise.all(branchIds.map((id) => findBranchById(id)))
  const branchNameById = new Map(
    branches
      .filter((branch): branch is NonNullable<typeof branch> => Boolean(branch))
      .map((branch) => [branch.id, branch.name]),
  )

  const { VehicleAssignment } = await import('../../models/vehicle-assignment.model.js')
  const { Contract } = await import('../../models/contract.model.js')
  const { CONTRACT_STATUSES } = await import('../../constants/contracts.js')

  const [assignments, transfers, contractsInWindow] = await Promise.all([
    vehicleIds.length === 0
      ? Promise.resolve([])
      : VehicleAssignment.find({
          organizationId: oid(organizationId),
          vehicleId: { $in: vehicleIds },
          startsAt: { $lt: to },
          endsAt: { $gt: from },
        }).lean(),
    vehicleIds.length === 0
      ? Promise.resolve([])
      : VehicleTransfer.find({
          organizationId: oid(organizationId),
          vehicleId: { $in: vehicleIds },
          status: { $in: [TRANSFER_STATUSES.REQUESTED, TRANSFER_STATUSES.IN_TRANSIT] },
        }).lean(),
    vehicleIds.length === 0
      ? Promise.resolve([])
      : Contract.find({
          organizationId: oid(organizationId),
          currentVehicleId: { $in: vehicleIds },
          startsAt: { $lt: to },
          endsAt: { $gt: from },
          status: {
            $in: [
              CONTRACT_STATUSES.DRAFT,
              CONTRACT_STATUSES.PENDING_APPROVAL,
              CONTRACT_STATUSES.APPROVED,
              CONTRACT_STATUSES.ACTIVE,
              CONTRACT_STATUSES.SUSPENDED,
            ],
          },
        })
          .select({
            _id: 1,
            contractNumber: 1,
            status: 1,
            type: 1,
            customerId: 1,
            customerSnapshot: 1,
            currentVehicleId: 1,
            currentPlate: 1,
            currentVehicleName: 1,
            startsAt: 1,
            endsAt: 1,
            driverName: 1,
            branchId: 1,
            details: 1,
          })
          .lean(),
  ])

  const contractById = new Map(
    contractsInWindow.map((contract) => [contract._id.toString(), contract]),
  )
  const assignmentContractIds = assignments
    .map((row) => (row.contractId ? String(row.contractId) : ''))
    .filter((id) => id && !contractById.has(id))
  if (assignmentContractIds.length > 0) {
    const extraContracts = await Contract.find({
      _id: { $in: assignmentContractIds.map((id) => oid(id)).filter(Boolean) },
    })
      .select({
        _id: 1,
        contractNumber: 1,
        status: 1,
        type: 1,
        customerId: 1,
        customerSnapshot: 1,
        currentVehicleId: 1,
        currentPlate: 1,
        currentVehicleName: 1,
        startsAt: 1,
        endsAt: 1,
        driverName: 1,
        branchId: 1,
        details: 1,
      })
      .lean()
    for (const contract of extraContracts) {
      contractById.set(contract._id.toString(), contract)
    }
  }

  type CalendarEvent = {
    id: string
    kind: 'in_use' | 'available' | 'maintenance' | 'blocked'
    vehicleId: string
    vehicleName: string
    plateNumber: string
    category: string
    vehicleStatus: string
    year?: number
    hasPhoto: boolean
    branchId?: string
    branchName?: string
    startsAt: string
    endsAt: string
    contractId?: string
    contractNumber?: string
    contractStatus?: string
    customerId?: string
    customerName?: string
    driverName?: string
    dailyRate?: string
    rentalPeriod?: string
    totalAmount?: string
    currency?: string
    title: string
  }

  const events: CalendarEvent[] = []

  function vehicleLabel(vehicleId: string): {
    vehicleName: string
    plateNumber: string
    category: string
    vehicleStatus: string
    year?: number
    hasPhoto: boolean
    branchId?: string
    branchName?: string
  } {
    const vehicle = vehicleById.get(vehicleId)
    if (!vehicle) {
      return {
        vehicleName: 'Vehicle',
        plateNumber: '',
        category: '',
        vehicleStatus: 'unknown',
        hasPhoto: false,
      }
    }
    const branchId = vehicle.branchId ? String(vehicle.branchId) : undefined
    return {
      vehicleName: `${vehicle.make ?? ''} ${vehicle.model ?? ''}`.trim() || String(vehicle.plateNumber),
      plateNumber: String(vehicle.plateNumber ?? ''),
      category: String(vehicle.category ?? ''),
      vehicleStatus: String(vehicle.status ?? '').toLowerCase(),
      year: typeof vehicle.year === 'number' ? vehicle.year : undefined,
      hasPhoto: Boolean(vehicle.photoStorageKey),
      branchId,
      branchName: branchId ? branchNameById.get(branchId) : undefined,
    }
  }

  function detailString(details: unknown, key: string): string | undefined {
    if (!details || typeof details !== 'object') return undefined
    const value = (details as Record<string, unknown>)[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
    if (typeof value === 'number' && Number.isFinite(value)) return String(value)
    return undefined
  }

  for (const contract of contractsInWindow) {
    const vehicleId = contract.currentVehicleId ? String(contract.currentVehicleId) : ''
    if (!vehicleId || !vehicleById.has(vehicleId)) continue
    const vehicle = vehicleLabel(vehicleId)
    const status = String(contract.status)
    const kind: CalendarEvent['kind'] =
      status === CONTRACT_STATUSES.ACTIVE || status === CONTRACT_STATUSES.SUSPENDED
        ? 'in_use'
        : 'available'
    const customerName =
      contract.customerSnapshot?.displayName ||
      contract.customerSnapshot?.companyName ||
      detailString(contract.details, 'custName') ||
      undefined
    const titleParts = [vehicle.vehicleName]
    if (customerName) titleParts.push(customerName)
    events.push({
      id: `contract-${contract._id.toString()}`,
      kind,
      vehicleId,
      ...vehicle,
      startsAt: (contract.startsAt as Date).toISOString(),
      endsAt: (contract.endsAt as Date).toISOString(),
      contractId: contract._id.toString(),
      contractNumber: String(contract.contractNumber ?? ''),
      contractStatus: status.toLowerCase(),
      customerId: contract.customerId ? String(contract.customerId) : undefined,
      customerName,
      driverName: contract.driverName || undefined,
      dailyRate:
        detailString(contract.details, 'dailyRate') ||
        detailString(contract.details, 'rate') ||
        undefined,
      rentalPeriod: detailString(contract.details, 'rentalPeriod'),
      totalAmount:
        detailString(contract.details, 'grandTotal') ||
        detailString(contract.details, 'totalAmount') ||
        undefined,
      currency: detailString(contract.details, 'currency') || 'AED',
      title: titleParts.join(' · '),
    })
  }

  for (const assignment of assignments) {
    const contractId = assignment.contractId ? String(assignment.contractId) : undefined
    if (contractId && contractById.has(contractId)) continue
    const vehicleId = String(assignment.vehicleId)
    if (!vehicleById.has(vehicleId)) continue
    const vehicle = vehicleLabel(vehicleId)
    const contract = contractId ? contractById.get(contractId) : undefined
    const customerName =
      contract?.customerSnapshot?.displayName ||
      contract?.customerSnapshot?.companyName ||
      undefined
    events.push({
      id: `assignment-${assignment._id.toString()}`,
      kind: 'in_use',
      vehicleId,
      ...vehicle,
      startsAt: (assignment.startsAt as Date).toISOString(),
      endsAt: (assignment.endsAt as Date).toISOString(),
      contractId,
      contractNumber: contract ? String(contract.contractNumber ?? '') : undefined,
      contractStatus: contract ? String(contract.status).toLowerCase() : String(assignment.status).toLowerCase(),
      customerId: contract?.customerId ? String(contract.customerId) : undefined,
      customerName,
      driverName: contract?.driverName || undefined,
      dailyRate: detailString(contract?.details, 'dailyRate'),
      rentalPeriod: detailString(contract?.details, 'rentalPeriod'),
      totalAmount: detailString(contract?.details, 'grandTotal'),
      currency: detailString(contract?.details, 'currency') || 'AED',
      title: [vehicle.vehicleName, customerName].filter(Boolean).join(' · '),
    })
  }

  for (const transfer of transfers) {
    const vehicleId = String(transfer.vehicleId)
    if (!vehicleById.has(vehicleId)) continue
    const vehicle = vehicleLabel(vehicleId)
    events.push({
      id: `transfer-${transfer._id.toString()}`,
      kind: 'blocked',
      vehicleId,
      ...vehicle,
      startsAt: (transfer.createdAt as Date).toISOString(),
      endsAt: to.toISOString(),
      title: `${vehicle.vehicleName} · Transfer`,
    })
  }

  for (const vehicle of vehicles) {
    const status = String(vehicle.status)
    if (status !== VEHICLE_STATUSES.MAINTENANCE && status !== VEHICLE_STATUSES.INSPECTION) {
      if (status === VEHICLE_STATUSES.OUT_OF_SERVICE) {
        const label = vehicleLabel(vehicle._id.toString())
        events.push({
          id: `blocked-${vehicle._id.toString()}`,
          kind: 'blocked',
          vehicleId: vehicle._id.toString(),
          ...label,
          startsAt: from.toISOString(),
          endsAt: to.toISOString(),
          title: `${label.vehicleName} · Blocked`,
        })
      }
      continue
    }
    const label = vehicleLabel(vehicle._id.toString())
    events.push({
      id: `maintenance-${vehicle._id.toString()}`,
      kind: 'maintenance',
      vehicleId: vehicle._id.toString(),
      ...label,
      startsAt: from.toISOString(),
      endsAt: to.toISOString(),
      title: `${label.vehicleName} · Maintenance`,
    })
  }

  const now = new Date()
  const total = vehicles.length
  const inUse = vehicles.filter((v) => String(v.status) === VEHICLE_STATUSES.RENTED).length
  const available = vehicles.filter((v) => String(v.status) === VEHICLE_STATUSES.AVAILABLE).length
  const maintenance = vehicles.filter(
    (v) =>
      String(v.status) === VEHICLE_STATUSES.MAINTENANCE ||
      String(v.status) === VEHICLE_STATUSES.INSPECTION,
  ).length
  const upcomingReservations = events.filter(
    (event) =>
      event.kind === 'available' &&
      new Date(event.startsAt).getTime() >= now.getTime(),
  ).length

  return {
    from: from.toISOString(),
    to: to.toISOString(),
    summary: {
      total,
      inUse,
      available,
      maintenance,
      upcomingReservations,
    },
    events,
    // Backward-compatible alias used by older clients.
    items: events,
  }
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** D030 — vehicle 360 summary (earned/costs/fuel/claims drilldown hooks). */
export async function getVehicle360(ctx: AccessContext, vehicleId: string) {
  assertPermission(ctx, PERMISSIONS.VEHICLE_VIEW)
  const vehicle = await loadAccessibleVehicle(ctx, vehicleId)
  const [fuel, claims, inspections, rates] = await Promise.all([
    VehicleFuelLog.find({ vehicleId: oid(vehicle.id) }).lean(),
    VehicleClaim.find({ vehicleId: oid(vehicle.id) }).lean(),
    VehicleInspection.find({ vehicleId: oid(vehicle.id) }).countDocuments(),
    VehicleRateCard.find({ vehicleId: oid(vehicle.id), status: 'ACTIVE' }).lean(),
  ])
  const fuelSpend = fuel.reduce((sum, row) => sum + Number(row.amount || 0), 0)
  const claimOpen = claims.filter((c) => String(c.status) === 'OPEN').length
  return {
    vehicleId: vehicle.id,
    plateNumber: vehicle.plateNumber,
    status: vehicle.status.toLowerCase(),
    physicalStatus: vehicle.physicalStatus.toLowerCase(),
    financialStatus: vehicle.financialStatus.toLowerCase(),
    preparationRequired: vehicle.preparationRequired,
    complianceState: vehicle.complianceState,
    gps: describeGps(vehicle),
    acquisition: vehicle.acquisition ?? null,
    metrics: {
      mileageKm: vehicle.mileageKm,
      activeRates: rates.length,
      fuelEntries: fuel.length,
      fuelSpend: fuelSpend.toFixed(2),
      openClaims: claimOpen,
      inspections,
    },
    note: 'Replacement revenue allocation uses contract replacement intervals when present.',
  }
}
