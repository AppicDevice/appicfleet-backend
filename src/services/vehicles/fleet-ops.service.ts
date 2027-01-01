import { Types, type ClientSession } from 'mongoose'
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
import { assertVehicleCoordinates } from '../../validations/vehicle.validation.js'
import { assertBranchAccess, assertPermission } from '../authorization/authorization.service.js'
import { AUDIT_ACTIONS, recordAuditEvent } from '../audit/audit.service.js'
import { capitalizeRecognizedVehicle } from '../accounting/depreciation.service.js'
import { assertAcquisitionMatchesOwnership } from './ownership-links.js'
import { loadAccessibleVehicle } from './vehicle-access.js'
import { reconcileVehicleMileageFromCustody } from './vehicle-mileage-sync.service.js'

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
            | 'financed'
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
export async function markReturnedForPreparation(
  vehicleId: string,
  organizationId: string,
  session?: ClientSession | null,
) {
  await Vehicle.updateOne(
    { _id: oid(vehicleId), organizationId: oid(organizationId) },
    {
      $set: {
        status: VEHICLE_STATUSES.INSPECTION,
        physicalStatus: PHYSICAL_STATUSES.NEEDS_PREP,
        preparationRequired: true,
      },
    },
    session ? { session } : undefined,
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
  const vehicle = await reconcileVehicleMileageFromCustody(await loadAccessibleVehicle(ctx, vehicleId))
  if (body.mileageKm !== undefined && body.mileageKm < vehicle.mileageKm) {
    throw invalidField(
      'mileageKm',
      `Mileage cannot be lower than the last recorded reading (${vehicle.mileageKm} km). Use an authorized mileage correction.`,
    )
  }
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
  if (body.mileageKm !== undefined) {
    const { applyVehicleCustodyReading } = await import('./vehicle-custody-sync.service.js')
    await applyVehicleCustodyReading({
      vehicleId: vehicle.id,
      organizationId: vehicle.organizationId,
      mileageKm: body.mileageKm,
      fuelPercent: body.fuelPercent,
      source: 'INSPECTION',
      occurredAt: new Date(body.occurredAt),
      createdBy: ctx.userId,
    })
  } else if (body.fuelPercent != null) {
    await updateVehicle(vehicle.id, vehicle.organizationId, { fuelPercent: body.fuelPercent })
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
  assertVehicleCoordinates(body)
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
  const vehicle = await reconcileVehicleMileageFromCustody(await loadAccessibleVehicle(ctx, vehicleId))
  if (body.odometerKm !== undefined && body.odometerKm < vehicle.mileageKm) {
    throw invalidField(
      'odometerKm',
      `Mileage cannot be lower than the last recorded reading (${vehicle.mileageKm} km). Use an authorized mileage correction.`,
    )
  }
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
  if (body.odometerKm !== undefined) {
    const { applyVehicleCustodyReading } = await import('./vehicle-custody-sync.service.js')
    await applyVehicleCustodyReading({
      vehicleId: vehicle.id,
      organizationId: vehicle.organizationId,
      mileageKm: body.odometerKm,
      source: 'INSPECTION',
      occurredAt: new Date(body.occurredAt),
      createdBy: ctx.userId,
    })
  }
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
  await assertAcquisitionMatchesOwnership(vehicle, body)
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
  if (next.assetRecognized && !existing.assetRecognized) {
    await capitalizeRecognizedVehicle(ctx, vehicle, next.landedCost, meta)
  }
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

function ruleCalendarDay(value: Date): string {
  return value.toISOString().slice(0, 10)
}

/** D025 — store a dated bulk % rule. Quotes apply it; rate cards stay unchanged. */
export async function applyBulkPriceRule(
  ctx: AccessContext,
  body: {
    name: string
    percentChange: number
    rateType?: string
    organizationId?: string
    category: string
    vehicleIds: string[]
    effectiveFrom: Date
    effectiveTo: Date
  },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.VEHICLE_MANAGE_RATES)
  const organizationId = body.organizationId ?? ctx.organizationId
  if (!organizationId) throw invalidField('organizationId', 'Organization is required.')
  const category = body.category.trim()
  const vehicleIds = [...new Set(body.vehicleIds)]
  if (!category) throw invalidField('category', 'Select a vehicle type.')
  if (vehicleIds.length === 0) throw invalidField('vehicleIds', 'Select at least one vehicle.')
  if (!(body.effectiveFrom instanceof Date) || Number.isNaN(body.effectiveFrom.getTime())) {
    throw invalidField('effectiveFrom', 'Enter the effective start date.')
  }
  if (!(body.effectiveTo instanceof Date) || Number.isNaN(body.effectiveTo.getTime())) {
    throw invalidField('effectiveTo', 'Enter the effective end date.')
  }
  if (body.effectiveTo.getTime() < body.effectiveFrom.getTime()) {
    throw invalidField('effectiveTo', 'Effective end date must be on or after the start date.')
  }

  const vehicleObjectIds = vehicleIds.map((id) => oid(id)).filter((id): id is Types.ObjectId => Boolean(id))
  if (vehicleObjectIds.length !== vehicleIds.length) {
    throw invalidField('vehicleIds', 'One or more vehicles were not found.')
  }

  const vehicles = await Vehicle.find({
    _id: { $in: vehicleObjectIds },
    organizationId: oid(organizationId),
    deletedAt: null,
  })
    .select({ category: 1 })
    .lean()
  if (vehicles.length !== vehicleIds.length) {
    throw invalidField('vehicleIds', 'One or more vehicles were not found.')
  }
  const categoryKey = category.toLowerCase()
  if (vehicles.some((vehicle) => String(vehicle.category ?? '').trim().toLowerCase() !== categoryKey)) {
    throw invalidField('vehicleIds', 'Selected vehicles must belong to the selected type.')
  }

  const rateType = (body.rateType ?? 'ALL').toUpperCase()
  const filter: Record<string, unknown> = {
    organizationId: oid(organizationId),
    status: 'ACTIVE',
    vehicleId: { $in: vehicleObjectIds },
  }
  if (rateType !== 'ALL') filter.rateType = rateType

  const cards = await VehicleRateCard.find(filter).lean()
  if (cards.length === 0) {
    throw invalidField('vehicleIds', 'The selected vehicles have no active rate cards to update.')
  }

  const rule = await VehiclePriceRule.create({
    organizationId: oid(organizationId),
    name: body.name,
    percentChange: body.percentChange,
    rateType,
    category,
    vehicleIds: vehicleObjectIds,
    effectiveFrom: body.effectiveFrom,
    effectiveTo: body.effectiveTo,
    status: PRICE_RULE_STATUSES.ACTIVE,
    snapshots: [],
    createdBy: oid(ctx.userId),
  })

  await recordAuditEvent({
    action: AUDIT_ACTIONS.VEHICLE_RATE_CREATE,
    entityType: 'vehicle_price_rule',
    entityId: rule._id.toString(),
    actorUserId: ctx.userId,
    organizationId,
    metadata: {
      percentChange: body.percentChange,
      cards: cards.length,
      category,
      vehicles: vehicleIds.length,
      effectiveFrom: ruleCalendarDay(body.effectiveFrom),
      effectiveTo: ruleCalendarDay(body.effectiveTo),
    },
    meta,
  })

  return {
    id: rule._id.toString(),
    applied: cards.length,
    percentChange: body.percentChange,
    effectiveFrom: ruleCalendarDay(body.effectiveFrom),
    effectiveTo: ruleCalendarDay(body.effectiveTo),
  }
}

/** D025 acceptance — disabling a legacy bulk rule restores underlying rates. Dated rules leave cards unchanged. */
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
      category: String(doc.category ?? ''),
      vehicleCount: Array.isArray(doc.vehicleIds) ? doc.vehicleIds.length : 0,
      status: String(doc.status).toLowerCase(),
      snapshotCount: Array.isArray(doc.snapshots) ? doc.snapshots.length : 0,
      effectiveFrom: doc.effectiveFrom ? ruleCalendarDay(doc.effectiveFrom) : null,
      effectiveTo: doc.effectiveTo ? ruleCalendarDay(doc.effectiveTo) : null,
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
      physicalStatus: 1,
      preparationRequired: 1,
      complianceState: 1,
      make: 1,
      model: 1,
      year: 1,
      category: 1,
      branchId: 1,
      photoStorageKey: 1,
      createdAt: 1,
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
  const { resolveFleetTimezone } = await import('./fleet-timezone.js')
  const { FLEET_DEFAULT_TIMEZONE, TURNAROUND_BUFFER_MINUTES } = await import('../../constants/vehicles.js')
  const filteredBranch = query.branchId ? branches.find((branch) => branch?.id === query.branchId) : undefined
  const uniqueZones = [
    ...new Set(
      branches
        .map((branch) => branch?.timezone?.trim())
        .filter((zone): zone is string => Boolean(zone)),
    ),
  ]
  const timezone = resolveFleetTimezone(
    filteredBranch?.timezone ?? (uniqueZones.length === 1 ? uniqueZones[0] : FLEET_DEFAULT_TIMEZONE),
  )

  const { VehicleAssignment } = await import('../../models/vehicle-assignment.model.js')
  const { Contract, ContractReplacement } = await import('../../models/contract.model.js')
  const {
    assignmentCalendarStatus,
    assignmentWasReplaced,
    matchReplacementForAssignment,
    resolveAssignmentCalendarPricing,
  } = await import('../contracts/assignment-snapshot.js')
  const { originalHandoverFromDetails } = await import('../contracts/assignment-handover.js')
  const { WorkOrder } = await import('../../models/procurement.model.js')
  const { VehicleStatusEvent } = await import('../../models/vehicle-status-event.model.js')
  const { CONTRACT_STATUSES, ASSIGNMENT_TYPES } = await import('../../constants/contracts.js')
  const { WORK_ORDER_STATUSES } = await import('../../constants/procurement.js')
  const { INSPECTION_KINDS, INSPECTION_STATUSES } = await import('../../constants/vehicles.js')
  const {
    FLEET_CALENDAR_CONTRACT_STATUSES,
    assignmentVisibleOnFleetCalendar,
    calendarEventEnd,
    contractIsOpenRental,
    contractIsReserved,
    contractVisibleOnFleetCalendar,
  } = await import('../contracts/contract-rules.js')
  const now = new Date()

  const contractSelect = {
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
    deletedAt: 1,
  }

  const [assignments, transfers, contractsInWindow, workOrders, inspections, statusEvents] = await Promise.all([
    vehicleIds.length === 0
      ? Promise.resolve([])
      : VehicleAssignment.find({
          organizationId: oid(organizationId),
          vehicleId: { $in: vehicleIds },
          startsAt: { $lt: to },
          $or: [{ endsAt: { $gt: from } }, { status: 'ACTIVE', endsAt: { $lte: from } }],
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
          deletedAt: null,
          startsAt: { $lt: to },
          status: { $in: [...FLEET_CALENDAR_CONTRACT_STATUSES] },
          $or: [
            { endsAt: { $gt: from } },
            { status: { $in: [CONTRACT_STATUSES.ACTIVE, CONTRACT_STATUSES.SUSPENDED] }, endsAt: { $lte: from } },
          ],
        })
          .select(contractSelect)
          .lean(),
    vehicleIds.length === 0
      ? Promise.resolve([])
      : WorkOrder.find({
          organizationId: oid(organizationId),
          vehicleId: { $in: vehicleIds },
          status: {
            $in: [
              WORK_ORDER_STATUSES.APPROVED,
              WORK_ORDER_STATUSES.SCHEDULED,
              WORK_ORDER_STATUSES.IN_PROGRESS,
              WORK_ORDER_STATUSES.WAITING_FOR_PARTS,
              WORK_ORDER_STATUSES.COMPLETED,
            ],
          },
        }).lean(),
    vehicleIds.length === 0
      ? Promise.resolve([])
      : VehicleInspection.find({
          organizationId: oid(organizationId),
          vehicleId: { $in: vehicleIds },
          occurredAt: { $lt: to },
          $or: [
            { status: { $in: [INSPECTION_STATUSES.OPEN, INSPECTION_STATUSES.DISPUTED] } },
            { occurredAt: { $gte: from } },
          ],
        }).lean(),
    vehicleIds.length === 0
      ? Promise.resolve([])
      : VehicleStatusEvent.find({
          vehicleId: { $in: vehicleIds },
        })
          .select({ vehicleId: 1, fromStatus: 1, toStatus: 1, reason: 1, createdAt: 1 })
          .sort({ vehicleId: 1, createdAt: 1, _id: 1 })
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
      .select(contractSelect)
      .lean()
    for (const contract of extraContracts) {
      contractById.set(contract._id.toString(), contract)
    }
  }
  const replacementContractIds = [...contractById.keys()]
  const replacementRows =
    replacementContractIds.length === 0
      ? []
      : await ContractReplacement.find({
          contractId: { $in: replacementContractIds.map((id) => oid(id)).filter(Boolean) },
        })
          .select({
            _id: 1,
            contractId: 1,
            previousAssignmentId: 1,
            replacementAssignmentId: 1,
            billingSnapshot: 1,
          })
          .lean()
  const replacementsByContract = new Map<string, Array<{
    id: string
    previousAssignmentId?: string
    replacementAssignmentId?: string
    billingSnapshot?: Record<string, unknown>
  }>>()
  for (const row of replacementRows) {
    const contractId = String(row.contractId)
    const list = replacementsByContract.get(contractId) ?? []
    list.push({
      id: String(row._id),
      previousAssignmentId: row.previousAssignmentId ? String(row.previousAssignmentId) : undefined,
      replacementAssignmentId: row.replacementAssignmentId ? String(row.replacementAssignmentId) : undefined,
      billingSnapshot:
        row.billingSnapshot && typeof row.billingSnapshot === 'object'
          ? (row.billingSnapshot as Record<string, unknown>)
          : undefined,
    })
    replacementsByContract.set(contractId, list)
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
    endsAt: string | null
    openEnded?: boolean
    contractId?: string
    contractNumber?: string
    contractStatus?: string
    customerId?: string
    customerName?: string
    driverName?: string
    dailyRate?: string
    rateAmount?: string
    ratePeriod?: string
    rentalPeriod?: string
    totalAmount?: string
    currency?: string
    assignmentType?: string
    assignmentStatus?: string
    assignmentId?: string
    replacementId?: string
    kmOut?: number
    kmIn?: number
    fuelOut?: number
    fuelIn?: number
    overdue?: boolean
    reason?: string
    serviceReference?: string
    maintenanceCost?: string
    serviceStatus?: string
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

  function ratePeriodOf(details: unknown): string {
    const raw = (detailString(details, 'rentalPeriod') || detailString(details, 'ratePeriod') || 'daily').toLowerCase()
    if (raw.includes('month')) return 'monthly'
    if (raw.includes('week')) return 'weekly'
    if (raw.includes('year')) return 'yearly'
    return 'daily'
  }

  function contractPricing(details: unknown) {
    const rateAmount =
      detailString(details, 'dailyRate') ||
      detailString(details, 'rate') ||
      detailString(details, 'unitAmount') ||
      undefined
    const ratePeriod = ratePeriodOf(details)
    return {
      dailyRate: rateAmount,
      rateAmount,
      ratePeriod,
      rentalPeriod: ratePeriod,
      totalAmount:
        detailString(details, 'amountOverride') ||
        detailString(details, 'rentalAmount') ||
        detailString(details, 'netAmount') ||
        undefined,
      currency: detailString(details, 'currency') || 'AED',
    }
  }

  function eventKindForContract(status: string): CalendarEvent['kind'] {
    if (contractIsOpenRental(status) || status === CONTRACT_STATUSES.COMPLETED || status === CONTRACT_STATUSES.TERMINATED) {
      return 'in_use'
    }
    if (contractIsReserved(status)) return 'available'
    return 'blocked'
  }

  const emittedContractVehicles = new Set<string>()

  for (const assignment of assignments) {
    const contractId = assignment.contractId ? String(assignment.contractId) : undefined
    const vehicleId = String(assignment.vehicleId)
    if (!vehicleById.has(vehicleId)) continue
    const contract = contractId ? contractById.get(contractId) : undefined
    if (
      !assignmentVisibleOnFleetCalendar({
        assignmentStatus: String(assignment.status),
        contract: contract
          ? {
              status: String(contract.status),
              deletedAt: (contract.deletedAt as Date | null | undefined) ?? null,
            }
          : null,
      })
    ) {
      continue
    }
    const vehicle = vehicleLabel(vehicleId)
    const status = contract ? String(contract.status) : String(assignment.status)
    const assignmentType = String(assignment.assignmentType ?? '')
    const assignmentId = assignment._id.toString()
    const replacements = contractId ? replacementsByContract.get(contractId) ?? [] : []
    const replacement = matchReplacementForAssignment(assignmentId, replacements)
    const currentlyOpen =
      String(assignment.status) === 'ACTIVE' && Boolean(contract && contractIsOpenRental(status))
    const customerName =
      contract?.customerSnapshot?.displayName ||
      contract?.customerSnapshot?.companyName ||
      detailString(contract?.details, 'custName') ||
      undefined
    const endsAt = calendarEventEnd({
      status: currentlyOpen ? status : 'COMPLETED',
      endsAt: assignment.endsAt as Date,
      now,
      viewTo: to,
    })
    const overdue =
      currentlyOpen && (assignment.endsAt as Date).getTime() < now.getTime()
    const titleParts = [vehicle.vehicleName]
    if (customerName) titleParts.push(customerName)
    if (assignmentType === ASSIGNMENT_TYPES.REPLACEMENT) titleParts.push('Replacement')
    if (assignmentType === ASSIGNMENT_TYPES.RESTORATION) titleParts.push('Restored')
    if (assignmentType === ASSIGNMENT_TYPES.HOLD) titleParts.push('Hold')
    if (String(assignment.status) === 'RELEASED') titleParts.push('Released')
    if (overdue) titleParts.push('Overdue')
    const pricing = resolveAssignmentCalendarPricing({
      assignmentId,
      assignment: {
        status: String(assignment.status),
        assignmentType,
        dailyRate: assignment.dailyRate ? String(assignment.dailyRate) : undefined,
        rateAmount: assignment.rateAmount ? String(assignment.rateAmount) : undefined,
        ratePeriod: assignment.ratePeriod ? String(assignment.ratePeriod) : undefined,
        rentalPeriod: assignment.rentalPeriod ? String(assignment.rentalPeriod) : undefined,
        rentalAmount: assignment.rentalAmount ? String(assignment.rentalAmount) : undefined,
        currency: assignment.currency ? String(assignment.currency) : undefined,
        replacementId: assignment.replacementId ? String(assignment.replacementId) : undefined,
      },
      replacement,
      contractDetails: (contract?.details ?? undefined) as Record<string, unknown> | undefined,
      allowLiveContractPricing:
        currentlyOpen &&
        !assignmentWasReplaced(assignmentId, replacements) &&
        String(assignment.status) === 'ACTIVE',
    })
    const assignmentStatus = assignmentCalendarStatus({
      assignmentStatus: String(assignment.status),
      contractStatus: status,
    })
    events.push({
      id: `assignment-${assignmentId}`,
      kind: contract
        ? String(assignment.status) === 'ACTIVE'
          ? eventKindForContract(status)
          : 'in_use'
        : 'in_use',
      vehicleId,
      ...vehicle,
      startsAt: (assignment.startsAt as Date).toISOString(),
      endsAt: endsAt.toISOString(),
      contractId,
      contractNumber: contract ? String(contract.contractNumber ?? '') : undefined,
      contractStatus: assignmentStatus,
      customerId: contract?.customerId ? String(contract.customerId) : undefined,
      customerName,
      driverName: contract?.driverName || undefined,
      ...pricing,
      assignmentType: assignmentType ? assignmentType.toLowerCase() : undefined,
      assignmentStatus: String(assignment.status).toLowerCase(),
      assignmentId,
      replacementId: assignment.replacementId
        ? String(assignment.replacementId)
        : replacement?.id,
      kmOut:
        typeof assignment.kmOut === 'number'
          ? assignment.kmOut
          : assignmentType === ASSIGNMENT_TYPES.CONTRACT && !assignment.sourceAssignmentId
            ? originalHandoverFromDetails((contract?.details ?? undefined) as Record<string, unknown> | undefined)
                .kmOut
            : undefined,
      kmIn: typeof assignment.kmIn === 'number' ? assignment.kmIn : undefined,
      fuelOut:
        typeof assignment.fuelOut === 'number'
          ? assignment.fuelOut
          : assignmentType === ASSIGNMENT_TYPES.CONTRACT && !assignment.sourceAssignmentId
            ? originalHandoverFromDetails((contract?.details ?? undefined) as Record<string, unknown> | undefined)
                .fuelOut
            : undefined,
      fuelIn: typeof assignment.fuelIn === 'number' ? assignment.fuelIn : undefined,
      overdue,
      title: titleParts.join(' · '),
    })
    if (contractId) emittedContractVehicles.add(`${contractId}:${vehicleId}`)
  }

  for (const contract of contractsInWindow) {
    if (
      !contractVisibleOnFleetCalendar({
        status: String(contract.status),
        deletedAt: (contract.deletedAt as Date | null | undefined) ?? null,
      })
    ) {
      continue
    }
    const vehicleId = contract.currentVehicleId ? String(contract.currentVehicleId) : ''
    if (!vehicleId || !vehicleById.has(vehicleId)) continue
    if (emittedContractVehicles.has(`${contract._id.toString()}:${vehicleId}`)) continue
    const vehicle = vehicleLabel(vehicleId)
    const status = String(contract.status)
    const customerName =
      contract.customerSnapshot?.displayName ||
      contract.customerSnapshot?.companyName ||
      detailString(contract.details, 'custName') ||
      undefined
    const overdue = contractIsOpenRental(status) && (contract.endsAt as Date).getTime() < now.getTime()
    const titleParts = [vehicle.vehicleName]
    if (customerName) titleParts.push(customerName)
    if (overdue) titleParts.push('Overdue')
    events.push({
      id: `contract-${contract._id.toString()}`,
      kind: eventKindForContract(status),
      vehicleId,
      ...vehicle,
      startsAt: (contract.startsAt as Date).toISOString(),
      endsAt: calendarEventEnd({
        status,
        endsAt: contract.endsAt as Date,
        now,
        viewTo: to,
      }).toISOString(),
      contractId: contract._id.toString(),
      contractNumber: String(contract.contractNumber ?? ''),
      contractStatus: status.toLowerCase(),
      customerId: contract.customerId ? String(contract.customerId) : undefined,
      customerName,
      driverName: contract.driverName || undefined,
      ...contractPricing(contract.details),
      overdue,
      title: titleParts.join(' · '),
    })
    emittedContractVehicles.add(`${contract._id.toString()}:${vehicleId}`)
  }

  const asDate = (value: unknown): Date | undefined => {
    if (value instanceof Date && Number.isFinite(value.getTime())) return value
    if (typeof value === 'string' || typeof value === 'number') {
      const date = new Date(value)
      if (Number.isFinite(date.getTime())) return date
    }
    return undefined
  }

  const eventEndMs = (event: { endsAt: string | null; openEnded?: boolean }) =>
    event.openEnded || !event.endsAt ? Number.POSITIVE_INFINITY : new Date(event.endsAt).getTime()

  const maintenanceCovers = (vehicleId: string, startsAt: Date, endsAt: Date) =>
    events.some(
      (event) =>
        event.vehicleId === vehicleId &&
        event.kind === 'maintenance' &&
        new Date(event.startsAt) <= startsAt &&
        eventEndMs(event) >= endsAt.getTime(),
    )

  const pushMaintenance = (input: {
    id: string
    vehicleId: string
    startsAt: Date
    endsAt?: Date | null
    openEnded?: boolean
    titleSuffix: string
    reason?: string
    serviceReference?: string
    maintenanceCost?: string
    currency?: string
    serviceStatus?: string
  }) => {
    const openEnded = Boolean(input.openEnded) || !input.endsAt
    if (openEnded) {
      if (input.startsAt >= to) return
    } else if (!input.endsAt || input.endsAt <= from || input.startsAt >= to) {
      return
    }
    const vehicle = vehicleLabel(input.vehicleId)
    const endsAt =
      openEnded || !input.endsAt
        ? null
        : input.endsAt > input.startsAt
          ? input.endsAt
          : new Date(input.startsAt.getTime() + 60 * 60 * 1000)
    events.push({
      id: input.id,
      kind: 'maintenance',
      vehicleId: input.vehicleId,
      ...vehicle,
      startsAt: input.startsAt.toISOString(),
      endsAt: endsAt ? endsAt.toISOString() : null,
      openEnded,
      reason: input.reason,
      serviceReference: input.serviceReference,
      maintenanceCost: input.maintenanceCost,
      currency: input.currency,
      serviceStatus: input.serviceStatus,
      title: `${vehicle.vehicleName} · ${input.titleSuffix}`,
    })
  }

  for (const workOrder of workOrders) {
    const vehicleId = String(workOrder.vehicleId)
    if (!vehicleById.has(vehicleId)) continue
    const startsAt =
      asDate(workOrder.downtimeStartsAt) ??
      asDate(workOrder.startedAt) ??
      asDate(workOrder.scheduledAt) ??
      asDate(workOrder.requestedAt) ??
      asDate(workOrder.createdAt)
    if (!startsAt) continue
    const open =
      String(workOrder.status) !== WORK_ORDER_STATUSES.COMPLETED &&
      String(workOrder.status) !== WORK_ORDER_STATUSES.CANCELLED
    const closedEnd =
      asDate(workOrder.downtimeEndsAt) ??
      asDate(workOrder.completedAt) ??
      (open ? undefined : (asDate(workOrder.updatedAt) ?? startsAt))
    const actualCost = typeof workOrder.actualCost === 'string' ? workOrder.actualCost.trim() : ''
    const estimatedCost = typeof workOrder.estimatedCost === 'string' ? workOrder.estimatedCost.trim() : ''
    const reason =
      (typeof workOrder.description === 'string' && workOrder.description.trim()) ||
      (typeof workOrder.issue === 'string' && workOrder.issue.trim()) ||
      undefined
    pushMaintenance({
      id: `work-order-${workOrder._id.toString()}`,
      vehicleId,
      startsAt,
      endsAt: closedEnd ?? null,
      openEnded: open && !closedEnd,
      titleSuffix: 'Maintenance',
      reason,
      serviceReference:
        typeof workOrder.documentNumber === 'string' && workOrder.documentNumber.trim()
          ? workOrder.documentNumber.trim()
          : undefined,
      maintenanceCost: actualCost || estimatedCost || undefined,
      currency: typeof workOrder.currency === 'string' ? workOrder.currency : undefined,
      serviceStatus: String(workOrder.status ?? '').toLowerCase(),
    })
  }

  for (const inspection of inspections) {
    const vehicleId = String(inspection.vehicleId)
    if (!vehicleById.has(vehicleId)) continue
    const kind = String(inspection.kind)
    if (
      kind !== INSPECTION_KINDS.DAMAGE &&
      kind !== INSPECTION_KINDS.PREP &&
      kind !== INSPECTION_KINDS.RETURN &&
      kind !== INSPECTION_KINDS.PERIODIC
    ) {
      continue
    }
    const startsAt = inspection.occurredAt as Date
    const open =
      String(inspection.status) === INSPECTION_STATUSES.OPEN ||
      String(inspection.status) === INSPECTION_STATUSES.DISPUTED
    const endsAt = open ? null : new Date(startsAt.getTime() + 60 * 60 * 1000)
    if (startsAt >= to || (endsAt != null && endsAt <= from)) continue
    const vehicle = vehicleLabel(vehicleId)
    events.push({
      id: `inspection-${inspection._id.toString()}`,
      kind: kind === INSPECTION_KINDS.DAMAGE ? 'blocked' : 'maintenance',
      vehicleId,
      ...vehicle,
      startsAt: startsAt.toISOString(),
      endsAt: endsAt ? endsAt.toISOString() : null,
      openEnded: open,
      reason:
        (typeof inspection.damageNotes === 'string' && inspection.damageNotes.trim()) ||
        (typeof inspection.disputeReason === 'string' && inspection.disputeReason.trim()) ||
        kind.toLowerCase(),
      serviceStatus: String(inspection.status ?? '').toLowerCase(),
      title: `${vehicle.vehicleName} · ${kind === INSPECTION_KINDS.DAMAGE ? 'Damage' : 'Inspection'}`,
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
      endsAt: null,
      openEnded: true,
      reason:
        typeof transfer.reason === 'string' && transfer.reason.trim()
          ? transfer.reason.trim()
          : 'Transfer',
      title: `${vehicle.vehicleName} · Transfer`,
    })
  }

  const normalizeStatus = (value: unknown) => String(value ?? '').trim().toUpperCase()
  const isServiceStatus = (value: string) =>
    value === VEHICLE_STATUSES.MAINTENANCE || value === VEHICLE_STATUSES.INSPECTION
  const statusEventsByVehicle = new Map<string, typeof statusEvents>()
  for (const event of statusEvents) {
    const vehicleId = String(event.vehicleId)
    const list = statusEventsByVehicle.get(vehicleId) ?? []
    list.push(event)
    statusEventsByVehicle.set(vehicleId, list)
  }

  for (const vehicle of vehicles) {
    const vehicleId = vehicle._id.toString()
    const history = statusEventsByVehicle.get(vehicleId) ?? []
    let open: { startsAt: Date; status: string; reason?: string } | null = null
    const closeOpen = (endsAt: Date) => {
      if (!open) return
      const period = open
      open = null
      if (maintenanceCovers(vehicleId, period.startsAt, endsAt)) return
      pushMaintenance({
        id: `status-maintenance-${vehicleId}-${period.startsAt.toISOString()}`,
        vehicleId,
        startsAt: period.startsAt,
        endsAt,
        reason: period.reason,
        titleSuffix: period.status === VEHICLE_STATUSES.INSPECTION ? 'Inspection' : 'Maintenance',
      })
    }
    for (let index = 0; index < history.length; index += 1) {
      const event = history[index]
      const fromStatus = normalizeStatus(event?.fromStatus)
      const toStatus = normalizeStatus(event?.toStatus)
      const changedAt = asDate(event?.createdAt)
      if (!changedAt) continue
      if (isServiceStatus(toStatus)) {
        const reason = typeof event?.reason === 'string' ? event.reason.trim() : ''
        if (!open) open = { startsAt: changedAt, status: toStatus, reason: reason || undefined }
        else if (open.status !== toStatus) {
          closeOpen(changedAt)
          open = { startsAt: changedAt, status: toStatus, reason: reason || undefined }
        }
        continue
      }
      if (open) {
        closeOpen(changedAt)
        continue
      }
      if (!isServiceStatus(fromStatus)) continue
      let startedAt = changedAt
      let reason: string | undefined
      for (let previous = index - 1; previous >= 0; previous -= 1) {
        const earlier = history[previous]
        if (isServiceStatus(normalizeStatus(earlier?.toStatus))) {
          startedAt = asDate(earlier?.createdAt) ?? startedAt
          reason = typeof earlier?.reason === 'string' ? earlier.reason.trim() || undefined : undefined
          break
        }
      }
      if (startedAt >= changedAt) startedAt = new Date(changedAt.getTime() - 60 * 60 * 1000)
      if (maintenanceCovers(vehicleId, startedAt, changedAt)) continue
      pushMaintenance({
        id: `status-maintenance-${vehicleId}-${startedAt.toISOString()}`,
        vehicleId,
        startsAt: startedAt,
        endsAt: changedAt,
        reason,
        titleSuffix: fromStatus === VEHICLE_STATUSES.INSPECTION ? 'Inspection' : 'Maintenance',
      })
    }
    if (open) {
      const current = normalizeStatus(vehicle.status)
      if (isServiceStatus(current)) {
        const period = open
        open = null
        if (!maintenanceCovers(vehicleId, period.startsAt, to)) {
          pushMaintenance({
            id: `status-maintenance-${vehicleId}-${period.startsAt.toISOString()}`,
            vehicleId,
            startsAt: period.startsAt,
            openEnded: true,
            reason: period.reason,
            titleSuffix: period.status === VEHICLE_STATUSES.INSPECTION ? 'Inspection' : 'Maintenance',
          })
        }
      } else {
        closeOpen(now)
      }
    }
  }

  for (const vehicle of vehicles) {
    const status = String(vehicle.status)
    const vehicleId = vehicle._id.toString()
    const hasCurrentBlock = events.some(
      (event) =>
        event.vehicleId === vehicleId &&
        (event.kind === 'maintenance' || event.kind === 'blocked') &&
        new Date(event.startsAt) <= now &&
        (event.openEnded || !event.endsAt || new Date(event.endsAt) >= now),
    )
    if (hasCurrentBlock) continue
    if (status === VEHICLE_STATUSES.OUT_OF_SERVICE || status === VEHICLE_STATUSES.INACTIVE) {
      const label = vehicleLabel(vehicleId)
      const history = statusEventsByVehicle.get(vehicleId) ?? []
      let blockedAt = asDate(vehicle.createdAt) ?? from
      let blockedReason = status === VEHICLE_STATUSES.INACTIVE ? 'Inactive' : 'Out of service'
      for (let index = history.length - 1; index >= 0; index -= 1) {
        const event = history[index]
        if (normalizeStatus(event?.toStatus) === status) {
          blockedAt = asDate(event?.createdAt) ?? blockedAt
          if (typeof event?.reason === 'string' && event.reason.trim()) blockedReason = event.reason.trim()
          break
        }
      }
      events.push({
        id: `blocked-${vehicleId}`,
        kind: 'blocked',
        vehicleId,
        ...label,
        startsAt: blockedAt.toISOString(),
        endsAt: null,
        openEnded: true,
        reason: blockedReason,
        title: `${label.vehicleName} · Blocked`,
      })
      continue
    }
    if (status === VEHICLE_STATUSES.MAINTENANCE || status === VEHICLE_STATUSES.INSPECTION) {
      const history = statusEventsByVehicle.get(vehicleId) ?? []
      let startedAt = asDate(vehicle.createdAt) ?? from
      let reason: string | undefined
      for (let index = history.length - 1; index >= 0; index -= 1) {
        const event = history[index]
        if (normalizeStatus(event?.toStatus) === status) {
          startedAt = asDate(event?.createdAt) ?? startedAt
          reason = typeof event?.reason === 'string' ? event.reason.trim() || undefined : undefined
          break
        }
      }
      if (maintenanceCovers(vehicleId, startedAt, now)) continue
      pushMaintenance({
        id: `maintenance-${vehicleId}`,
        vehicleId,
        startsAt: startedAt,
        openEnded: true,
        reason,
        titleSuffix: status === VEHICLE_STATUSES.INSPECTION ? 'Inspection' : 'Maintenance',
      })
    }
  }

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
      Boolean(event.contractId) &&
      new Date(event.startsAt).getTime() >= now.getTime(),
  ).length

  return {
    from: from.toISOString(),
    to: to.toISOString(),
    timezone,
    turnaroundBufferMinutes: TURNAROUND_BUFFER_MINUTES,
    summary: {
      total,
      inUse,
      available,
      maintenance,
      upcomingReservations,
    },
    events,
    vehicles: vehicles.map((vehicle) => {
      const createdAt = asDate(vehicle.createdAt)
      return {
        id: vehicle._id.toString(),
        name: `${vehicle.make ?? ''} ${vehicle.model ?? ''}`.trim() || String(vehicle.plateNumber ?? ''),
        plateNumber: String(vehicle.plateNumber ?? ''),
        status: String(vehicle.status ?? '').toLowerCase(),
        hasPhoto: Boolean(vehicle.photoStorageKey),
        availableFrom: createdAt ? createdAt.toISOString() : undefined,
      }
    }),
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
  const vehicle = await reconcileVehicleMileageFromCustody(await loadAccessibleVehicle(ctx, vehicleId))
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
      fuelPercent: vehicle.fuelPercent ?? null,
      activeRates: rates.length,
      fuelEntries: fuel.length,
      fuelSpend: fuelSpend.toFixed(2),
      openClaims: claimOpen,
      inspections,
    },
    note: 'Replacement revenue allocation uses contract assignment intervals.',
  }
}
