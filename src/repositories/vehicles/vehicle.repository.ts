import type { ClientSession, FilterQuery, SortOrder } from 'mongoose'
import {
  COMPLIANCE_STATES,
  PHYSICAL_STATUSES,
  VEHICLE_STATUSES,
  type ComplianceState,
  type FinancialStatus,
  type OwnershipType,
  type PhysicalStatus,
  type VehicleFuelType,
  type VehicleSortField,
  type VehicleStatus,
  type VehicleTransmission,
} from '../../constants/vehicles.js'
import { rethrowDatabaseError } from '../../exceptions/mongooseError.js'
import type {
  IVehicle,
  IVehicleAcquisition,
  IVehicleCompliance,
  IVehicleOwnership,
} from '../../interfaces/vehicle.interface.js'
import { Vehicle } from '../../models/vehicle.model.js'
import { escapeRegex, omitUndefined, toObjectId, toObjectIds } from '../object-id.js'

export type VehicleRecord = {
  id: string
  organizationId: string
  legalEntityId: string
  branchId: string
  plateNumber: string
  vin?: string
  make: string
  model: string
  year: number
  color?: string
  category: string
  transmission: VehicleTransmission
  fuelType: VehicleFuelType
  seatingCapacity: number
  engineNumber?: string
  mileageKm: number
  fuelPercent?: number
  purchasedOn?: Date
  salikTagNumber?: string
  mulkiyaNumber?: string
  latitude?: string
  longitude?: string
  featureOnWebsite: boolean
  notes?: string
  ownershipType: OwnershipType
  ownership?: IVehicleOwnership
  status: VehicleStatus
  physicalStatus: PhysicalStatus
  financialStatus: FinancialStatus
  preparationRequired: boolean
  compliance: IVehicleCompliance
  complianceState: ComplianceState
  acquisition?: IVehicleAcquisition
  gpsUpdatedAt?: Date
  photoStorageKey?: string
  photoMimeType?: string
  deletedAt?: Date
  deletedBy?: string
  createdBy: string
  createdAt: Date
  updatedAt: Date
}

type PersistableVehicle = {
  _id: { toString(): string }
  organizationId: { toString(): string }
  legalEntityId: { toString(): string }
  branchId: { toString(): string }
  plateNumber: string
  vin?: string | null
  make: string
  model: string
  year: number
  color?: string | null
  category: string
  transmission: string
  fuelType: string
  seatingCapacity: number
  engineNumber?: string | null
  mileageKm: number
  fuelPercent?: number | null
  purchasedOn?: Date | null
  salikTagNumber?: string | null
  mulkiyaNumber?: string | null
  latitude?: string | null
  longitude?: string | null
  featureOnWebsite?: boolean | null
  notes?: string | null
  ownershipType: string
  ownership?: IVehicleOwnership | null
  status: string
  physicalStatus?: string | null
  financialStatus?: string | null
  preparationRequired?: boolean | null
  compliance?: IVehicleCompliance | null
  complianceState: string
  acquisition?: IVehicleAcquisition | null
  gpsUpdatedAt?: Date | null
  photoStorageKey?: string | null
  photoMimeType?: string | null
  deletedAt?: Date | null
  deletedBy?: { toString(): string } | null
  createdBy: { toString(): string }
  createdAt: Date
  updatedAt: Date
}

/** Active (non-soft-deleted) vehicles only. */
const NOT_DELETED: FilterQuery<IVehicle> = { deletedAt: null }

function toOwnership(value: IVehicleOwnership | null | undefined): IVehicleOwnership | undefined {
  if (!value) return undefined
  const result = omitUndefined({
    purchasePrice: value.purchasePrice,
    purchaseDate: value.purchaseDate,
    supplierName: value.supplierName,
    acquisitionExpenses: value.acquisitionExpenses,
    depreciationMethod: value.depreciationMethod,
    usefulLifeMonths: value.usefulLifeMonths,
    residualValue: value.residualValue,
    decliningRatePercent: value.decliningRatePercent,
    downPayment: value.downPayment,
    financedAmount: value.financedAmount,
    financerName: value.financerName,
    interestRate: value.interestRate,
    financingStartsOn: value.financingStartsOn,
    financingEndsOn: value.financingEndsOn,
    installmentAmount: value.installmentAmount,
    numberOfInstallments: value.numberOfInstallments,
    repaymentSchedule: value.repaymentSchedule,
    outstandingBalance: value.outstandingBalance,
    installmentPrincipal: value.installmentPrincipal,
    installmentInterest: value.installmentInterest,
    financingCurrency: value.financingCurrency,
    investorName: value.investorName,
    investorReference: value.investorReference,
    investmentAgreement: value.investmentAgreement,
    ownershipPercentage: value.ownershipPercentage,
    revenueSharePercent: value.revenueSharePercent,
    profitDistribution: value.profitDistribution,
    settlementNotes: value.settlementNotes,
    lenderName: value.lenderName,
    borrowingAgreement: value.borrowingAgreement,
    borrowStartsOn: value.borrowStartsOn,
    expectedReturnOn: value.expectedReturnOn,
    agreedCharges: value.agreedCharges,
    chargesCurrency: value.chargesCurrency,
    returnConditions: value.returnConditions,
    lessorName: value.lessorName,
    leaseAgreement: value.leaseAgreement,
    leaseStartsOn: value.leaseStartsOn,
    leaseEndsOn: value.leaseEndsOn,
    leaseAmount: value.leaseAmount,
    leaseCurrency: value.leaseCurrency,
    securityDeposit: value.securityDeposit,
    paymentFrequency: value.paymentFrequency,
  })
  return Object.keys(result).length > 0 ? result : undefined
}

function toRecord(doc: PersistableVehicle): VehicleRecord {
  return {
    id: doc._id.toString(),
    organizationId: doc.organizationId.toString(),
    legalEntityId: doc.legalEntityId.toString(),
    branchId: doc.branchId.toString(),
    plateNumber: doc.plateNumber,
    vin: doc.vin ?? undefined,
    make: doc.make,
    model: doc.model,
    year: doc.year,
    color: doc.color ?? undefined,
    category: doc.category,
    transmission: doc.transmission as VehicleTransmission,
    fuelType: doc.fuelType as VehicleFuelType,
    seatingCapacity: doc.seatingCapacity,
    engineNumber: doc.engineNumber ?? undefined,
    mileageKm: doc.mileageKm,
    fuelPercent: doc.fuelPercent ?? undefined,
    purchasedOn: doc.purchasedOn ?? undefined,
    salikTagNumber: doc.salikTagNumber ?? undefined,
    mulkiyaNumber: doc.mulkiyaNumber ?? undefined,
    latitude: doc.latitude ?? undefined,
    longitude: doc.longitude ?? undefined,
    featureOnWebsite: Boolean(doc.featureOnWebsite),
    notes: doc.notes ?? undefined,
    ownershipType: doc.ownershipType as OwnershipType,
    ownership: toOwnership(doc.ownership),
    status: doc.status as VehicleStatus,
    physicalStatus: (doc.physicalStatus as PhysicalStatus) ?? 'READY',
    financialStatus: (doc.financialStatus as FinancialStatus) ?? 'CLEAR',
    preparationRequired: Boolean(doc.preparationRequired),
    compliance: {
      registrationExpiresOn: doc.compliance?.registrationExpiresOn ?? undefined,
      insuranceExpiresOn: doc.compliance?.insuranceExpiresOn ?? undefined,
      inspectionExpiresOn: doc.compliance?.inspectionExpiresOn ?? undefined,
    },
    complianceState: doc.complianceState as ComplianceState,
    acquisition: doc.acquisition
      ? {
          purchaseOrderId: doc.acquisition.purchaseOrderId,
          goodsReceiptId: doc.acquisition.goodsReceiptId,
          vendorInvoiceId: doc.acquisition.vendorInvoiceId,
          landedCost: doc.acquisition.landedCost,
          landedCostCurrency: doc.acquisition.landedCostCurrency,
          financingId: doc.acquisition.financingId,
          investorId: doc.acquisition.investorId,
          assetRecognized: Boolean(doc.acquisition.assetRecognized),
        }
      : undefined,
    gpsUpdatedAt: doc.gpsUpdatedAt ?? undefined,
    photoStorageKey: doc.photoStorageKey ?? undefined,
    photoMimeType: doc.photoMimeType ?? undefined,
    deletedAt: doc.deletedAt ?? undefined,
    deletedBy: doc.deletedBy ? doc.deletedBy.toString() : undefined,
    createdBy: doc.createdBy.toString(),
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  }
}

const DUPLICATE_MESSAGE = 'The vehicle could not be saved.'

export async function findVehicleById(
  id: string,
  options?: { includeDeleted?: boolean },
): Promise<VehicleRecord | null> {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const doc = await Vehicle.findById(objectId).lean()
  if (!doc) return null
  const record = toRecord(doc)
  if (record.deletedAt && !options?.includeDeleted) return null
  return record
}

export async function findVehiclesByIds(
  ids: readonly string[],
  options?: { includeDeleted?: boolean },
): Promise<VehicleRecord[]> {
  const objectIds = toObjectIds(ids)
  if (objectIds.length === 0) return []
  const docs = await Vehicle.find({ _id: { $in: objectIds } }).lean()
  return docs
    .map((doc) => toRecord(doc as Parameters<typeof toRecord>[0]))
    .filter((row) => options?.includeDeleted || !row.deletedAt)
}

/** Exact plate match within one tenant. Used by fine/toll imports. */
export async function findVehicleByPlateInOrganization(
  organizationId: string,
  plateNumber: string,
): Promise<VehicleRecord | null> {
  const orgId = toObjectId(organizationId)
  if (!orgId || !plateNumber.trim()) return null
  const doc = await Vehicle.findOne({
    organizationId: orgId,
    plateNumber: plateNumber.trim().toUpperCase(),
    ...NOT_DELETED,
  }).lean()
  return doc ? toRecord(doc as Parameters<typeof toRecord>[0]) : null
}

export type ListVehiclesInput = {
  organizationId: string
  skip: number
  take: number
  search?: string
  status?: VehicleStatus
  ownershipType?: OwnershipType
  complianceState?: ComplianceState
  /** Case-insensitive exact match on free-text vehicle type. */
  category?: string
  /** Restricts the result to these branches (`$in`). Empty array matches nothing. */
  branchIds?: readonly string[]
  /** Restricts the result to these legal entities (`$in`). Empty array matches nothing. */
  legalEntityIds?: readonly string[]
  /** Exclude vehicles that are busy in the requested rental window. */
  excludeVehicleIds?: readonly string[]
  /** When listing a rental window, hide units that cannot be assigned. */
  rentableOnly?: boolean
  sort: VehicleSortField
  order: 'asc' | 'desc'
}

export async function listVehicles(
  input: ListVehiclesInput,
): Promise<{ items: VehicleRecord[]; total: number }> {
  const organizationId = toObjectId(input.organizationId)
  if (!organizationId) return { items: [], total: 0 }

  const filter: FilterQuery<IVehicle> = { organizationId, ...NOT_DELETED }
  if (input.status) filter.status = input.status
  else if (input.rentableOnly) {
    filter.status = {
      $nin: [
        VEHICLE_STATUSES.INACTIVE,
        VEHICLE_STATUSES.OUT_OF_SERVICE,
        VEHICLE_STATUSES.MAINTENANCE,
        VEHICLE_STATUSES.INSPECTION,
      ],
    }
    filter.physicalStatus = {
      $nin: [PHYSICAL_STATUSES.DAMAGED, PHYSICAL_STATUSES.NEEDS_PREP, PHYSICAL_STATUSES.IN_INSPECTION],
    }
    filter.preparationRequired = { $ne: true }
    filter.complianceState = { $ne: COMPLIANCE_STATES.EXPIRED }
  }
  if (input.ownershipType) filter.ownershipType = input.ownershipType
  if (input.complianceState) filter.complianceState = input.complianceState
  if (input.category?.trim()) {
    filter.category = { $regex: `^${escapeRegex(input.category.trim())}$`, $options: 'i' }
  }
  if (input.branchIds) filter.branchId = { $in: toObjectIds(input.branchIds) }
  if (input.legalEntityIds) filter.legalEntityId = { $in: toObjectIds(input.legalEntityIds) }
  if (input.excludeVehicleIds?.length) {
    filter._id = { $nin: toObjectIds([...input.excludeVehicleIds]) }
  }
  if (input.search) {
    const pattern = { $regex: escapeRegex(input.search), $options: 'i' }
    filter.$or = [
      { plateNumber: pattern },
      { vin: pattern },
      { make: pattern },
      { model: pattern },
      { category: pattern },
    ]
  }

  const direction: SortOrder = input.order === 'asc' ? 1 : -1
  const sort: Record<string, SortOrder> = { [input.sort]: direction, _id: direction }

  try {
    const [items, total] = await Promise.all([
      Vehicle.find(filter).sort(sort).skip(input.skip).limit(input.take).lean(),
      Vehicle.countDocuments(filter),
    ])
    return { items: items.map(toRecord), total }
  } catch (error) {
    rethrowDatabaseError(error, 'Vehicles could not be loaded.')
  }
}

export type VehicleStatusCountsInput = {
  organizationId: string
  search?: string
  ownershipType?: OwnershipType
  complianceState?: ComplianceState
  branchIds?: readonly string[]
  legalEntityIds?: readonly string[]
  category?: string
}

/** Counts vehicles by status for register KPI cards (same filters as the list, ignoring status). */
export async function countVehiclesByStatus(
  input: VehicleStatusCountsInput,
): Promise<{ total: number; byStatus: Record<string, number> }> {
  const organizationId = toObjectId(input.organizationId)
  if (!organizationId) return { total: 0, byStatus: {} }

  const filter: FilterQuery<IVehicle> = { organizationId, ...NOT_DELETED }
  if (input.ownershipType) filter.ownershipType = input.ownershipType
  if (input.complianceState) filter.complianceState = input.complianceState
  if (input.branchIds) filter.branchId = { $in: toObjectIds(input.branchIds) }
  if (input.legalEntityIds) filter.legalEntityId = { $in: toObjectIds(input.legalEntityIds) }
  if (input.category?.trim()) {
    filter.category = { $regex: `^${escapeRegex(input.category.trim())}$`, $options: 'i' }
  }
  if (input.search) {
    const pattern = { $regex: escapeRegex(input.search), $options: 'i' }
    filter.$or = [
      { plateNumber: pattern },
      { vin: pattern },
      { make: pattern },
      { model: pattern },
      { category: pattern },
    ]
  }

  try {
    const rows = await Vehicle.aggregate<{ _id: string; count: number }>([
      { $match: filter },
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ])
    const byStatus: Record<string, number> = {}
    let total = 0
    for (const row of rows) {
      byStatus[row._id] = row.count
      total += row.count
    }
    return { total, byStatus }
  } catch (error) {
    rethrowDatabaseError(error, 'Vehicle stats could not be loaded.')
  }
}

export type NewVehicle = {
  organizationId: string
  legalEntityId: string
  branchId: string
  plateNumber: string
  vin?: string
  make: string
  model: string
  year: number
  color?: string
  category: string
  transmission: VehicleTransmission
  fuelType: VehicleFuelType
  seatingCapacity: number
  engineNumber?: string
  mileageKm: number
  fuelPercent?: number
  purchasedOn?: Date
  salikTagNumber?: string
  mulkiyaNumber?: string
  latitude?: string
  longitude?: string
  featureOnWebsite?: boolean
  notes?: string
  ownershipType: OwnershipType
  ownership?: IVehicleOwnership
  status: VehicleStatus
  compliance: IVehicleCompliance
  complianceState: ComplianceState
  createdBy: string
}

export async function createVehicle(input: NewVehicle): Promise<VehicleRecord> {
  try {
    const doc = await Vehicle.create({
      ...omitUndefined({ ...input }),
      organizationId: toObjectId(input.organizationId),
      legalEntityId: toObjectId(input.legalEntityId),
      branchId: toObjectId(input.branchId),
      createdBy: toObjectId(input.createdBy),
      ownership: input.ownership ? omitUndefined({ ...input.ownership }) : undefined,
      compliance: omitUndefined({ ...input.compliance }),
    })
    return toRecord(doc)
  } catch (error) {
    rethrowDatabaseError(error, DUPLICATE_MESSAGE)
  }
}

/** `null` clears an optional field; `undefined` leaves it untouched. */
export type VehicleUpdate = {
  plateNumber?: string
  vin?: string | null
  make?: string
  model?: string
  year?: number
  color?: string | null
  category?: string
  transmission?: VehicleTransmission
  fuelType?: VehicleFuelType
  seatingCapacity?: number
  engineNumber?: string | null
  mileageKm?: number
  fuelPercent?: number | null
  purchasedOn?: Date | null
  salikTagNumber?: string | null
  mulkiyaNumber?: string | null
  latitude?: string | null
  longitude?: string | null
  featureOnWebsite?: boolean
  notes?: string | null
  branchId?: string
  legalEntityId?: string
  ownershipType?: OwnershipType
  ownership?: IVehicleOwnership | null
  compliance?: {
    registrationExpiresOn?: Date | null
    insuranceExpiresOn?: Date | null
    inspectionExpiresOn?: Date | null
  }
  complianceState?: ComplianceState
  physicalStatus?: PhysicalStatus
  financialStatus?: FinancialStatus
  preparationRequired?: boolean
  acquisition?: IVehicleAcquisition | null
  gpsUpdatedAt?: Date | null
  photoStorageKey?: string | null
  photoMimeType?: string | null
}

function buildUpdate(input: VehicleUpdate): {
  $set: Record<string, unknown>
  $unset: Record<string, ''>
} {
  const { compliance, ownership, acquisition, branchId, legalEntityId, ...plain } = input
  const $set: Record<string, unknown> = {}
  const $unset: Record<string, ''> = {}

  for (const [key, value] of Object.entries(plain)) {
    if (value === undefined) continue
    if (value === null) $unset[key] = ''
    else $set[key] = value
  }
  if (branchId !== undefined) $set.branchId = toObjectId(branchId)
  if (legalEntityId !== undefined) $set.legalEntityId = toObjectId(legalEntityId)

  if (ownership === null) $unset.ownership = ''
  else if (ownership !== undefined) $set.ownership = omitUndefined({ ...ownership })

  if (acquisition === null) $unset.acquisition = ''
  else if (acquisition !== undefined) $set.acquisition = omitUndefined({ ...acquisition })

  if (compliance) {
    for (const [key, value] of Object.entries(compliance)) {
      if (value === undefined) continue
      if (value === null) $unset[`compliance.${key}`] = ''
      else $set[`compliance.${key}`] = value
    }
  }
  return { $set, $unset }
}

/** Scoped by organizationId so a vehicle can never be updated through another tenant. */
export async function updateVehicle(
  id: string,
  organizationId: string,
  input: VehicleUpdate,
  session?: ClientSession | null,
): Promise<VehicleRecord | null> {
  const objectId = toObjectId(id)
  const orgId = toObjectId(organizationId)
  if (!objectId || !orgId) return null

  const { $set, $unset } = buildUpdate(input)
  const update: Record<string, unknown> = {}
  if (Object.keys($set).length > 0) update.$set = $set
  if (Object.keys($unset).length > 0) update.$unset = $unset

  try {
    const doc = await Vehicle.findOneAndUpdate(
      { _id: objectId, organizationId: orgId, ...NOT_DELETED },
      update,
      {
        new: true,
        runValidators: true,
        session: session ?? undefined,
      },
    ).lean()
    return doc ? toRecord(doc) : null
  } catch (error) {
    rethrowDatabaseError(error, DUPLICATE_MESSAGE)
  }
}

/**
 * Advance the master odometer only when the reading is at least the stored value.
 * Concurrent higher readings stay on the vehicle; the older write is ignored.
 */
export async function advanceVehicleMileage(
  id: string,
  organizationId: string,
  mileageKm: number,
  session?: ClientSession | null,
): Promise<VehicleRecord | null> {
  const objectId = toObjectId(id)
  const orgId = toObjectId(organizationId)
  if (!objectId || !orgId) return null
  if (!Number.isInteger(mileageKm) || mileageKm < 0) return null

  const sessionOpt = session ? { session } : {}
  try {
    const doc = await Vehicle.findOneAndUpdate(
      {
        _id: objectId,
        organizationId: orgId,
        ...NOT_DELETED,
        $or: [{ mileageKm: { $lte: mileageKm } }, { mileageKm: { $exists: false } }, { mileageKm: null }],
      },
      { $set: { mileageKm } },
      { new: true, runValidators: true, ...sessionOpt },
    ).lean()
    if (doc) return toRecord(doc)

    const currentQuery = Vehicle.findOne({ _id: objectId, organizationId: orgId, ...NOT_DELETED })
    if (session) currentQuery.session(session)
    const current = await currentQuery.lean()
    return current ? toRecord(current) : null
  } catch (error) {
    rethrowDatabaseError(error, DUPLICATE_MESSAGE)
  }
}

/**
 * Compare-and-set status change: succeeds only if the vehicle is still in `from`.
 * Returns null when the vehicle is gone or its status changed concurrently.
 */
export async function transitionVehicleStatus(
  id: string,
  organizationId: string,
  from: VehicleStatus,
  to: VehicleStatus,
): Promise<VehicleRecord | null> {
  const objectId = toObjectId(id)
  const orgId = toObjectId(organizationId)
  if (!objectId || !orgId) return null
  const doc = await Vehicle.findOneAndUpdate(
    { _id: objectId, organizationId: orgId, status: from, ...NOT_DELETED },
    { $set: { status: to } },
    { new: true },
  ).lean()
  return doc ? toRecord(doc) : null
}

/**
 * Soft-deletes a vehicle (sets deletedAt). Documents are never hard-removed.
 * Returns null when the vehicle is missing, already deleted, or in another tenant.
 */
export async function softDeleteVehicle(
  id: string,
  organizationId: string,
  deletedBy: string,
): Promise<VehicleRecord | null> {
  const objectId = toObjectId(id)
  const orgId = toObjectId(organizationId)
  const actorId = toObjectId(deletedBy)
  if (!objectId || !orgId || !actorId) return null

  const doc = await Vehicle.findOneAndUpdate(
    { _id: objectId, organizationId: orgId, ...NOT_DELETED },
    {
      $set: {
        deletedAt: new Date(),
        deletedBy: actorId,
        status: VEHICLE_STATUSES.INACTIVE,
      },
    },
    { new: true },
  ).lean()
  return doc ? toRecord(doc) : null
}
