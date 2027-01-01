import { createHash } from 'node:crypto'
import type { ClientSession, FilterQuery, SortOrder } from 'mongoose'
import {
  CLOSURE_DEPOSIT_STATUSES,
  CLOSURE_FINANCIAL_STATUSES,
  CLOSURE_OPERATIONAL_STATUSES,
  CLOSURE_READINESS_STATUSES,
  CONTRACT_STATUSES,
  SETTLEMENT_KINDS,
  SETTLEMENT_STATUSES,
  type ClosureDepositStatus,
  type ClosureFinancialStatus,
  type ClosureOperationalStatus,
  type ClosureReadinessStatus,
  type ContractSortField,
  type ContractStatus,
  type ContractType,
  type SettlementStatus,
} from '../../constants/contracts.js'
import { rethrowDatabaseError } from '../../exceptions/mongooseError.js'
import { ContractDamage } from '../../models/contract-damage.model.js'
import { ContractDocument } from '../../models/contract-document.model.js'
import {
  Contract,
  ContractCharge,
  ContractCounter,
  ContractExtension,
  ContractHandover,
  ContractIdempotency,
  ContractPricingAmendment,
  ContractReplacement,
  ContractReturn,
  ContractSettlement,
  ContractSignature,
  ContractStatusEvent,
  ContractTermsVersion,
} from '../../models/contract.model.js'
import { Customer } from '../../models/customer.model.js'
import { Vehicle } from '../../models/vehicle.model.js'
import { escapeRegex, toObjectId } from '../object-id.js'

export type CustomerSnapshot = {
  customerNumber: string
  displayName: string
  type: string
  email?: string
  phone?: string
  companyName?: string
}

export type ContractClosureState = {
  operationalStatus: ClosureOperationalStatus
  financialStatus: ClosureFinancialStatus
  depositStatus: ClosureDepositStatus
  readinessStatus: ClosureReadinessStatus
  operationalClosedAt?: Date
  financialSettledAt?: Date
  depositClosedAt?: Date
  readinessReadyAt?: Date
  updatedBy?: string
}

export type ContractRecord = {
  id: string
  organizationId: string
  legalEntityId: string
  branchId: string
  contractNumber: string
  type: ContractType
  status: ContractStatus
  customerId: string
  customerSnapshot?: CustomerSnapshot
  bookingId?: string
  currentVehicleId?: string
  currentPlate?: string
  currentVehicleName?: string
  currentVin?: string
  startsAt: Date
  endsAt: Date
  timezone?: string
  originalEndsAt?: Date
  currency?: string
  driverName?: string
  authorizedContactName?: string
  additionalDriverCustomerId?: string
  staffDriverEmployeeId?: string
  lenderName?: string
  borrowCost?: string
  notes?: string
  details?: Record<string, unknown>
  acceptedTermsVersionId?: string
  approvedBy?: string
  approvedAt?: Date
  activatedAt?: Date
  closure: ContractClosureState
  createdBy: string
  createKey?: string
  createCustomerIds?: string[]
  deletedAt?: Date
  deletedBy?: string
  trashSnapshot?: {
    vehicleId?: string
    assignmentStartsAt?: Date
    assignmentEndsAt?: Date
    hadOpenAssignment: boolean
  }
  createdAt: Date
  updatedAt: Date
}

export type ContractSettlementRecord = {
  id: string
  organizationId: string
  legalEntityId: string
  branchId: string
  contractId: string
  customerId: string
  statementNumber: string
  kind: string
  status: SettlementStatus
  currency: string
  lines: Array<{ description: string; amount: string; sourceKind?: string; sourceId?: string }>
  totalAmount: string
  isTaxInvoice: boolean
  disclaimer: string
  snapshot?: Record<string, unknown>
  issuedAt?: Date
  issuedBy?: string
  createdBy: string
  createdAt: Date
  updatedAt: Date
}

type Persistable = {
  _id: { toString(): string }
  organizationId: { toString(): string }
  legalEntityId: { toString(): string }
  branchId: { toString(): string }
  contractNumber: string
    type: string
    status: string
    customerId?: { toString(): string }
    customerSnapshot?: CustomerSnapshot
    bookingId?: { toString(): string }
  currentVehicleId?: { toString(): string }
  currentPlate?: string
  currentVehicleName?: string
  currentVin?: string
  startsAt: Date
  endsAt: Date
  timezone?: string
  originalEndsAt?: Date
  currency?: string
  driverName?: string
  authorizedContactName?: string
  additionalDriverCustomerId?: { toString(): string }
  staffDriverEmployeeId?: { toString(): string }
  lenderName?: string
  borrowCost?: string
  notes?: string
  details?: Record<string, unknown>
  acceptedTermsVersionId?: { toString(): string }
  approvedBy?: { toString(): string }
  approvedAt?: Date
  activatedAt?: Date
  closure?: {
    operationalStatus?: string
    financialStatus?: string
    depositStatus?: string
    readinessStatus?: string
    operationalClosedAt?: Date
    financialSettledAt?: Date
    depositClosedAt?: Date
    readinessReadyAt?: Date
    updatedBy?: { toString(): string }
  } | null
  createdBy: { toString(): string }
  createKey?: string
  createCustomerIds?: Array<{ toString(): string }>
  deletedAt?: Date | null
  deletedBy?: { toString(): string } | null
  trashSnapshot?: {
    vehicleId?: { toString(): string }
    assignmentStartsAt?: Date
    assignmentEndsAt?: Date
    hadOpenAssignment?: boolean
  } | null
  createdAt: Date
  updatedAt: Date
}

/** Active (non-trashed) contracts only. */
const NOT_DELETED: FilterQuery<unknown> = { deletedAt: null }

function defaultClosure(): ContractClosureState {
  return {
    operationalStatus: CLOSURE_OPERATIONAL_STATUSES.OPEN,
    financialStatus: CLOSURE_FINANCIAL_STATUSES.OPEN,
    depositStatus: CLOSURE_DEPOSIT_STATUSES.OPEN,
    readinessStatus: CLOSURE_READINESS_STATUSES.BLOCKED,
  }
}

function toClosure(raw: Persistable['closure']): ContractClosureState {
  if (!raw) return defaultClosure()
  return {
    operationalStatus:
      (raw.operationalStatus as ClosureOperationalStatus) || CLOSURE_OPERATIONAL_STATUSES.OPEN,
    financialStatus:
      (raw.financialStatus as ClosureFinancialStatus) || CLOSURE_FINANCIAL_STATUSES.OPEN,
    depositStatus: (raw.depositStatus as ClosureDepositStatus) || CLOSURE_DEPOSIT_STATUSES.OPEN,
    readinessStatus:
      (raw.readinessStatus as ClosureReadinessStatus) || CLOSURE_READINESS_STATUSES.BLOCKED,
    operationalClosedAt: raw.operationalClosedAt,
    financialSettledAt: raw.financialSettledAt,
    depositClosedAt: raw.depositClosedAt,
    readinessReadyAt: raw.readinessReadyAt,
    updatedBy: raw.updatedBy?.toString(),
  }
}

function toContract(doc: Persistable): ContractRecord {
  return {
    id: doc._id.toString(),
    organizationId: doc.organizationId.toString(),
    legalEntityId: doc.legalEntityId.toString(),
    branchId: doc.branchId.toString(),
    contractNumber: doc.contractNumber,
    type: doc.type as ContractType,
    status: doc.status as ContractStatus,
    customerId: doc.customerId?.toString() ?? '',
    customerSnapshot: doc.customerSnapshot ?? undefined,
    bookingId: doc.bookingId?.toString(),
    currentVehicleId: doc.currentVehicleId?.toString(),
    currentPlate: doc.currentPlate,
    currentVehicleName: doc.currentVehicleName,
    currentVin: doc.currentVin,
    startsAt: doc.startsAt,
    endsAt: doc.endsAt,
    timezone: doc.timezone,
    originalEndsAt: doc.originalEndsAt,
    currency: doc.currency,
    driverName: doc.driverName,
    authorizedContactName: doc.authorizedContactName,
    additionalDriverCustomerId: doc.additionalDriverCustomerId?.toString(),
    staffDriverEmployeeId: doc.staffDriverEmployeeId?.toString(),
    lenderName: doc.lenderName,
    borrowCost: doc.borrowCost,
    notes: doc.notes,
    details: doc.details,
    acceptedTermsVersionId: doc.acceptedTermsVersionId?.toString(),
    approvedBy: doc.approvedBy?.toString(),
    approvedAt: doc.approvedAt,
    activatedAt: doc.activatedAt,
    closure: toClosure(doc.closure),
    createdBy: doc.createdBy.toString(),
    createKey: doc.createKey,
    createCustomerIds: doc.createCustomerIds?.map((id) => id.toString()),
    deletedAt: doc.deletedAt ?? undefined,
    deletedBy: doc.deletedBy ? doc.deletedBy.toString() : undefined,
    trashSnapshot: doc.trashSnapshot
      ? {
          vehicleId: doc.trashSnapshot.vehicleId?.toString(),
          assignmentStartsAt: doc.trashSnapshot.assignmentStartsAt,
          assignmentEndsAt: doc.trashSnapshot.assignmentEndsAt,
          hadOpenAssignment: Boolean(doc.trashSnapshot.hadOpenAssignment),
        }
      : undefined,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  }
}

export function hashContractRequest(payload: Record<string, unknown>): string {
  const keys = Object.keys(payload).sort()
  const stable = JSON.stringify(payload, keys)
  return createHash('sha256').update(stable).digest('hex')
}

export async function allocateContractNumber(organizationId: string): Promise<string> {
  const orgId = toObjectId(organizationId)
  if (!orgId) throw new Error('organizationId is required')
  const counter = await ContractCounter.findOneAndUpdate(
    { organizationId: orgId, name: 'contract' },
    { $inc: { seq: 1 } },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
  ).lean()
  return `CT-${String(counter?.seq ?? 1).padStart(6, '0')}`
}

export async function insertContract(input: {
  organizationId: string
  legalEntityId: string
  branchId: string
  contractNumber: string
  type: ContractType
  status: ContractStatus
  customerId?: string
  customerSnapshot?: CustomerSnapshot
  bookingId?: string
  currentVehicleId?: string
  currentPlate?: string
  currentVehicleName?: string
  currentVin?: string
  startsAt: Date
  endsAt: Date
  timezone?: string
  currency?: string
  driverName?: string
  authorizedContactName?: string
  additionalDriverCustomerId?: string
  staffDriverEmployeeId?: string
  lenderName?: string
  borrowCost?: string
  notes?: string
  details?: Record<string, unknown>
  createdBy: string
  createKey?: string
  createCustomerIds?: string[]
}): Promise<ContractRecord> {
  try {
    const doc = await Contract.create({
      ...input,
      organizationId: toObjectId(input.organizationId),
      legalEntityId: toObjectId(input.legalEntityId),
      branchId: toObjectId(input.branchId),
      customerId: input.customerId ? toObjectId(input.customerId) : undefined,
      bookingId: input.bookingId ? toObjectId(input.bookingId) : undefined,
      currentVehicleId: input.currentVehicleId ? toObjectId(input.currentVehicleId) : undefined,
      additionalDriverCustomerId: input.additionalDriverCustomerId
        ? toObjectId(input.additionalDriverCustomerId)
        : undefined,
      staffDriverEmployeeId: input.staffDriverEmployeeId
        ? toObjectId(input.staffDriverEmployeeId)
        : undefined,
      createdBy: toObjectId(input.createdBy),
      createCustomerIds: input.createCustomerIds?.map((id) => toObjectId(id)).filter(Boolean),
    })
    return toContract(doc)
  } catch (error) {
    rethrowDatabaseError(error, 'The contract could not be saved.')
  }
}

export async function findContractById(
  id: string,
  options?: { includeDeleted?: boolean },
): Promise<ContractRecord | null> {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const doc = await Contract.findById(objectId).lean()
  if (!doc) return null
  const record = toContract(doc as Persistable)
  if (record.deletedAt && !options?.includeDeleted) return null
  return record
}

export async function findContractByCreateKey(
  organizationId: string,
  createKey: string,
): Promise<ContractRecord | null> {
  const orgId = toObjectId(organizationId)
  if (!orgId || !createKey.trim()) return null
  const doc = await Contract.findOne({ organizationId: orgId, createKey: createKey.trim() }).lean()
  return doc ? toContract(doc as Persistable) : null
}

export async function findContractByBookingId(bookingId: string): Promise<ContractRecord | null> {
  const id = toObjectId(bookingId)
  if (!id) return null
  const doc = await Contract.findOne({ bookingId: id, ...NOT_DELETED }).lean()
  return doc ? toContract(doc as Persistable) : null
}

export async function transitionContract(
  id: string,
  organizationId: string,
  from: ContractStatus,
  to: ContractStatus,
  patch: Record<string, unknown> = {},
): Promise<ContractRecord | null> {
  const objectId = toObjectId(id)
  const orgId = toObjectId(organizationId)
  if (!objectId || !orgId) return null
  const objectIdKeys = new Set([
    'approvedBy',
    'currentVehicleId',
    'acceptedTermsVersionId',
    'bookingId',
    'branchId',
    'legalEntityId',
    'customerId',
    'additionalDriverCustomerId',
    'staffDriverEmployeeId',
  ])
  const set: Record<string, unknown> = { status: to }
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue
    if (objectIdKeys.has(key) && typeof value === 'string') set[key] = toObjectId(value) ?? value
    else if (objectIdKeys.has(key) && value === null) set[key] = null
    else set[key] = value
  }
  const doc = await Contract.findOneAndUpdate(
    { _id: objectId, organizationId: orgId, status: from },
    { $set: set },
    { new: true },
  ).lean()
  return doc ? toContract(doc as Persistable) : null
}

export async function updateDraftContract(
  id: string,
  organizationId: string,
  patch: Record<string, unknown>,
): Promise<ContractRecord | null> {
  return transitionContract(id, organizationId, CONTRACT_STATUSES.DRAFT, CONTRACT_STATUSES.DRAFT, patch)
}

export async function updateActiveContract(
  id: string,
  organizationId: string,
  patch: Record<string, unknown>,
): Promise<ContractRecord | null> {
  return transitionContract(id, organizationId, CONTRACT_STATUSES.ACTIVE, CONTRACT_STATUSES.ACTIVE, patch)
}

export async function listContracts(input: {
  organizationId: string
  branchIds?: string[]
  legalEntityIds?: string[]
  skip: number
  take: number
  search?: string
  status?: ContractStatus
  type?: ContractType
  branchId?: string
  customerId?: string
  vehicleId?: string
  plate?: string
  startsFrom?: Date
  startsTo?: Date
  activeOnly?: boolean
  /** `active` (default) = not trashed; `trash` = soft-deleted only. */
  deletedScope?: 'active' | 'trash'
  sort: ContractSortField
  order?: 'asc' | 'desc'
}): Promise<{ items: ContractRecord[]; total: number }> {
  const organizationId = toObjectId(input.organizationId)
  if (!organizationId) return { items: [], total: 0 }
  const filter: FilterQuery<unknown> = { organizationId }
  if (input.deletedScope === 'trash') filter.deletedAt = { $ne: null }
  else filter.deletedAt = null
  if (input.branchIds) {
    filter.branchId = { $in: input.branchIds.map((id) => toObjectId(id)).filter(Boolean) }
  }
  if (input.legalEntityIds) {
    filter.legalEntityId = { $in: input.legalEntityIds.map((id) => toObjectId(id)).filter(Boolean) }
  }
  if (input.branchId) filter.branchId = toObjectId(input.branchId)
  if (input.customerId) filter.customerId = toObjectId(input.customerId)
  if (input.vehicleId) filter.currentVehicleId = toObjectId(input.vehicleId)
  if (input.plate) {
    filter.currentPlate = { $regex: escapeRegex(input.plate), $options: 'i' }
  }
  if (input.type === 'B2C') filter.type = { $in: ['B2C', 'DRAFT_B2C'] }
  else if (input.type === 'B2B') filter.type = { $in: ['B2B', 'DRAFT_B2B'] }
  else if (input.type) filter.type = input.type
  if (input.activeOnly) filter.status = CONTRACT_STATUSES.ACTIVE
  else if (input.status) filter.status = input.status
  if (input.startsFrom || input.startsTo) {
    filter.startsAt = {
      ...(input.startsFrom ? { $gte: input.startsFrom } : {}),
      ...(input.startsTo ? { $lt: input.startsTo } : {}),
    }
  }
  if (input.search) {
    const pattern = { $regex: escapeRegex(input.search), $options: 'i' }
    const [customers, vehicles] = await Promise.all([
      Customer.find({
        organizationId,
        $or: [
          { displayName: pattern },
          { email: pattern },
          { phone: pattern },
          { customerNumber: pattern },
          { 'corporate.legalName': pattern },
        ],
      })
        .select('_id')
        .limit(50)
        .lean(),
      Vehicle.find({
        organizationId,
        $or: [{ plateNumber: pattern }, { vin: pattern }],
      })
        .select('_id')
        .limit(50)
        .lean(),
    ])
    filter.$or = [
      { contractNumber: pattern },
      { currentPlate: pattern },
      { currentVehicleName: pattern },
      { currentVin: pattern },
      { 'customerSnapshot.displayName': pattern },
      { 'customerSnapshot.companyName': pattern },
      { customerId: { $in: customers.map((row) => row._id) } },
      { currentVehicleId: { $in: vehicles.map((row) => row._id) } },
    ]
  }
  const direction: SortOrder = input.order === 'asc' ? 1 : -1
  const [items, total] = await Promise.all([
    Contract.find(filter)
      .sort({ [input.sort]: direction, _id: direction })
      .skip(input.skip)
      .limit(input.take)
      .lean(),
    Contract.countDocuments(filter),
  ])
  return { items: items.map((doc) => toContract(doc as Persistable)), total }
}

export type ContractStatsInput = {
  organizationId: string
  branchIds?: string[]
  legalEntityIds?: string[]
  branchId?: string
  type?: ContractType
  search?: string
}

/** Counts contract statuses and customer segments within the directory's access scope. */
export async function countContractsByStatusAndType(
  input: ContractStatsInput,
): Promise<{
  total: number
  byStatus: Record<string, number>
  byType: Record<string, number>
  draftSchedule: { today: number; tomorrow: number; upcoming: number; other: number }
}> {
  const empty = {
    total: 0,
    byStatus: {},
    byType: {},
    draftSchedule: { today: 0, tomorrow: 0, upcoming: 0, other: 0 },
  }
  const organizationId = toObjectId(input.organizationId)
  if (!organizationId) return empty

  const filter: FilterQuery<unknown> = { organizationId, ...NOT_DELETED }
  if (input.branchIds) {
    filter.branchId = { $in: input.branchIds.map((id) => toObjectId(id)).filter(Boolean) }
  }
  if (input.legalEntityIds) {
    filter.legalEntityId = { $in: input.legalEntityIds.map((id) => toObjectId(id)).filter(Boolean) }
  }
  if (input.branchId) filter.branchId = toObjectId(input.branchId)
  if (input.type === 'B2C') filter.type = { $in: ['B2C', 'DRAFT_B2C'] }
  else if (input.type === 'B2B') filter.type = { $in: ['B2B', 'DRAFT_B2B'] }
  else if (input.type) filter.type = input.type
  if (input.search) {
    const pattern = { $regex: escapeRegex(input.search), $options: 'i' }
    const [customers, vehicles] = await Promise.all([
      Customer.find({
        organizationId,
        $or: [
          { displayName: pattern },
          { email: pattern },
          { phone: pattern },
          { customerNumber: pattern },
          { 'corporate.legalName': pattern },
        ],
      })
        .select('_id')
        .limit(50)
        .lean(),
      Vehicle.find({
        organizationId,
        $or: [{ plateNumber: pattern }, { vin: pattern }],
      })
        .select('_id')
        .limit(50)
        .lean(),
    ])
    filter.$or = [
      { contractNumber: pattern },
      { currentPlate: pattern },
      { currentVehicleName: pattern },
      { currentVin: pattern },
      { 'customerSnapshot.displayName': pattern },
      { 'customerSnapshot.companyName': pattern },
      { customerId: { $in: customers.map((row) => row._id) } },
      { currentVehicleId: { $in: vehicles.map((row) => row._id) } },
    ]
  }

  const now = new Date()
  const startOfToday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
  const startOfTomorrow = new Date(startOfToday)
  startOfTomorrow.setUTCDate(startOfTomorrow.getUTCDate() + 1)
  const startOfDayAfter = new Date(startOfToday)
  startOfDayAfter.setUTCDate(startOfDayAfter.getUTCDate() + 2)

  try {
    const [rows, scheduleRows] = await Promise.all([
      Contract.aggregate<{
        _id: { status: string; type: string }
        count: number
      }>([
        { $match: filter },
        { $group: { _id: { status: '$status', type: '$type' }, count: { $sum: 1 } } },
      ]),
      Contract.aggregate<{ _id: string; count: number }>([
        {
          $match: {
            ...filter,
            status: CONTRACT_STATUSES.DRAFT,
          },
        },
        {
          $group: {
            _id: {
              $switch: {
                branches: [
                  {
                    case: {
                      $and: [
                        { $gte: ['$startsAt', startOfToday] },
                        { $lt: ['$startsAt', startOfTomorrow] },
                      ],
                    },
                    then: 'today',
                  },
                  {
                    case: {
                      $and: [
                        { $gte: ['$startsAt', startOfTomorrow] },
                        { $lt: ['$startsAt', startOfDayAfter] },
                      ],
                    },
                    then: 'tomorrow',
                  },
                  {
                    case: { $gte: ['$startsAt', startOfDayAfter] },
                    then: 'upcoming',
                  },
                ],
                default: 'other',
              },
            },
            count: { $sum: 1 },
          },
        },
      ]),
    ])
    const byStatus: Record<string, number> = {}
    const byType: Record<string, number> = {}
    let total = 0
    for (const row of rows) {
      byStatus[row._id.status] = (byStatus[row._id.status] ?? 0) + row.count
      byType[row._id.type] = (byType[row._id.type] ?? 0) + row.count
      total += row.count
    }
    const draftSchedule = { today: 0, tomorrow: 0, upcoming: 0, other: 0 }
    for (const row of scheduleRows) {
      if (row._id === 'today') draftSchedule.today = row.count
      if (row._id === 'tomorrow') draftSchedule.tomorrow = row.count
      if (row._id === 'upcoming') draftSchedule.upcoming = row.count
      if (row._id === 'other') draftSchedule.other = row.count
    }
    return { total, byStatus, byType, draftSchedule }
  } catch (error) {
    rethrowDatabaseError(error, 'Contract stats could not be loaded.')
  }
}

export async function insertStatusEvent(input: {
  contractId: string
  organizationId: string
  branchId: string
  fromStatus?: ContractStatus
  toStatus: ContractStatus
  reason?: string
  actorUserId?: string
}): Promise<void> {
  await ContractStatusEvent.create({
    contractId: toObjectId(input.contractId),
    organizationId: toObjectId(input.organizationId),
    branchId: toObjectId(input.branchId),
    fromStatus: input.fromStatus,
    toStatus: input.toStatus,
    reason: input.reason,
    actorUserId: input.actorUserId ? toObjectId(input.actorUserId) : undefined,
  })
}

export async function listStatusEvents(contractId: string) {
  const id = toObjectId(contractId)
  if (!id) return []
  return ContractStatusEvent.find({ contractId: id }).sort({ createdAt: 1 }).lean()
}

export async function insertTerms(input: {
  contractId: string
  organizationId: string
  version: number
  content: string
  status: string
  createdBy: string
  effectiveAt?: Date
}) {
  const doc = await ContractTermsVersion.create({
    ...input,
    contractId: toObjectId(input.contractId),
    organizationId: toObjectId(input.organizationId),
    createdBy: toObjectId(input.createdBy),
  })
  return doc
}

export async function listTerms(contractId: string) {
  const id = toObjectId(contractId)
  if (!id) return []
  return ContractTermsVersion.find({ contractId: id }).sort({ version: 1 }).lean()
}

export async function latestTerms(contractId: string) {
  const id = toObjectId(contractId)
  if (!id) return null
  return ContractTermsVersion.findOne({ contractId: id }).sort({ version: -1 }).lean()
}

export async function updateDraftTerms(contractId: string, content: string) {
  const id = toObjectId(contractId)
  if (!id) return null
  return ContractTermsVersion.findOneAndUpdate(
    { contractId: id, version: 1, status: 'DRAFT' },
    { $set: { content } },
    { new: true },
  ).lean()
}

export async function acceptTerms(termsId: string) {
  const id = toObjectId(termsId)
  if (!id) return null
  return ContractTermsVersion.findOneAndUpdate(
    { _id: id, status: 'DRAFT' },
    { $set: { status: 'ACCEPTED', effectiveAt: new Date() } },
    { new: true },
  ).lean()
}

export async function insertCharge(input: {
  contractId: string
  organizationId: string
  kind: string
  sourceId: string
  currency: string
  unitAmount: string
  quantityDays: number
  totalAmount: string
  rateType: string
  periodStart: Date
  periodEnd: Date
  createdBy: string
  supersededBy?: string
  taxRatePercent?: string
  taxAmount?: string
  liabilityKind?: 'NONE' | 'WAIVER' | 'SECURITY_DEPOSIT'
  billingStatus?: 'PENDING' | 'INVOICED' | 'CREDITED' | 'WAIVED'
}) {
  try {
    const doc = await ContractCharge.create({
      ...input,
      taxRatePercent: input.taxRatePercent ?? '0.00',
      taxAmount: input.taxAmount ?? '0.00',
      liabilityKind: input.liabilityKind ?? 'NONE',
      billingStatus: input.billingStatus ?? (input.totalAmount.startsWith('-') ? 'CREDITED' : 'PENDING'),
      contractId: toObjectId(input.contractId),
      organizationId: toObjectId(input.organizationId),
      createdBy: toObjectId(input.createdBy),
    })
    return doc
  } catch (error) {
    rethrowDatabaseError(error, 'Duplicate event charge rejected for this contract source.')
  }
}

export async function findChargeBySource(
  contractId: string,
  kind: string,
  sourceId: string,
): Promise<{ id: string } | null> {
  const id = toObjectId(contractId)
  if (!id) return null
  const doc = await ContractCharge.findOne({ contractId: id, kind, sourceId }).select('_id').lean()
  return doc ? { id: String(doc._id) } : null
}

export async function listCharges(contractId: string) {
  const id = toObjectId(contractId)
  if (!id) return []
  return ContractCharge.find({ contractId: id }).sort({ createdAt: 1 }).lean()
}

export async function supersedeCharge(chargeId: string, supersededBy: string) {
  const id = toObjectId(chargeId)
  if (!id) return null
  return ContractCharge.findOneAndUpdate(
    { _id: id, supersededBy: { $exists: false } },
    { $set: { supersededBy } },
    { new: true },
  ).lean()
}

/** Patch the primary rental charge when period/rate math was wrong (e.g. monthly stored as daily). */
export async function updateRentalChargeAmounts(
  chargeId: string,
  input: {
    unitAmount: string
    quantityDays: number
    totalAmount: string
    rateType: string
    periodStart: Date
    periodEnd: Date
    taxRatePercent?: string
    taxAmount?: string
  },
) {
  const id = toObjectId(chargeId)
  if (!id) return null
  return ContractCharge.findOneAndUpdate(
    { _id: id, kind: 'RENTAL', supersededBy: { $exists: false } },
    {
      $set: {
        unitAmount: input.unitAmount,
        quantityDays: input.quantityDays,
        totalAmount: input.totalAmount,
        rateType: input.rateType,
        periodStart: input.periodStart,
        periodEnd: input.periodEnd,
        ...(input.taxRatePercent != null ? { taxRatePercent: input.taxRatePercent } : {}),
        ...(input.taxAmount != null ? { taxAmount: input.taxAmount } : {}),
      },
    },
    { new: true },
  ).lean()
}

export async function insertAmendment(input: {
  contractId: string
  organizationId: string
  previousChargeId: string
  previousTotal: string
  newUnitAmount: string
  newTotal: string
  currency: string
  quantityDays: number
  reason: string
  effectiveAt: Date
  createdBy: string
  idempotencyKey?: string
}) {
  return ContractPricingAmendment.create({
    ...input,
    contractId: toObjectId(input.contractId),
    organizationId: toObjectId(input.organizationId),
    previousChargeId: toObjectId(input.previousChargeId),
    createdBy: toObjectId(input.createdBy),
    ...(input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : {}),
  })
}

export async function findAmendmentByIdempotency(contractId: string, idempotencyKey: string) {
  const id = toObjectId(contractId)
  if (!id || !idempotencyKey.trim()) return null
  return ContractPricingAmendment.findOne({ contractId: id, idempotencyKey: idempotencyKey.trim() }).lean()
}

export async function listAmendments(contractId: string) {
  const id = toObjectId(contractId)
  if (!id) return []
  return ContractPricingAmendment.find({ contractId: id }).sort({ createdAt: 1 }).lean()
}

export async function findExtensionWindow(contractId: string, startsAt: Date) {
  const id = toObjectId(contractId)
  if (!id) return null
  return ContractExtension.findOne({ contractId: id, startsAt }).lean()
}

export async function insertExtension(input: {
  contractId: string
  organizationId: string
  assignmentId: string
  startsAt: Date
  endsAt: Date
  currency: string
  unitAmount: string
  quantityDays: number
  totalAmount: string
  rateType: string
  renewalConsent: boolean
  renewalConsentBy: string
  createdBy: string
  idempotencyKey?: string
  extensionReference?: string
  previousEndsAt?: Date
  newEndsAt?: Date
  rentalPeriod?: string
  pricingPolicy?: string
  discountAmount?: string
  netAmount?: string
  vatCode?: string
  taxRatePercent?: string
  vatAmount?: string
  grossAmount?: string
  invoiceId?: string
  financialEventId?: string
}) {
  return ContractExtension.create({
    contractId: toObjectId(input.contractId),
    organizationId: toObjectId(input.organizationId),
    assignmentId: toObjectId(input.assignmentId),
    startsAt: input.startsAt,
    endsAt: input.endsAt,
    currency: input.currency,
    unitAmount: input.unitAmount,
    quantityDays: input.quantityDays,
    totalAmount: input.totalAmount,
    rateType: input.rateType,
    renewalConsent: input.renewalConsent,
    renewalConsentBy: toObjectId(input.renewalConsentBy),
    createdBy: toObjectId(input.createdBy),
    ...(input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : {}),
    ...(input.extensionReference ? { extensionReference: input.extensionReference } : {}),
    ...(input.previousEndsAt ? { previousEndsAt: input.previousEndsAt } : {}),
    ...(input.newEndsAt ? { newEndsAt: input.newEndsAt } : {}),
    ...(input.rentalPeriod ? { rentalPeriod: input.rentalPeriod } : {}),
    ...(input.pricingPolicy ? { pricingPolicy: input.pricingPolicy } : {}),
    ...(input.discountAmount ? { discountAmount: input.discountAmount } : {}),
    ...(input.netAmount ? { netAmount: input.netAmount } : {}),
    ...(input.vatCode ? { vatCode: input.vatCode } : {}),
    ...(input.taxRatePercent ? { taxRatePercent: input.taxRatePercent } : {}),
    ...(input.vatAmount ? { vatAmount: input.vatAmount } : {}),
    ...(input.grossAmount ? { grossAmount: input.grossAmount } : {}),
    ...(input.invoiceId ? { invoiceId: toObjectId(input.invoiceId) } : {}),
    ...(input.financialEventId ? { financialEventId: input.financialEventId } : {}),
  })
}

export async function updateExtensionFinanceLinks(
  extensionId: string,
  patch: { invoiceId?: string; financialEventId?: string },
) {
  const id = toObjectId(extensionId)
  if (!id) return null
  return ContractExtension.findOneAndUpdate(
    { _id: id },
    {
      $set: {
        ...(patch.invoiceId ? { invoiceId: toObjectId(patch.invoiceId) } : {}),
        ...(patch.financialEventId ? { financialEventId: patch.financialEventId } : {}),
      },
    },
    { new: true },
  ).lean()
}

export async function listExtensionContractIds(organizationId: string): Promise<string[]> {
  const orgId = toObjectId(organizationId)
  if (!orgId) return []
  const ids = await ContractExtension.distinct('contractId', { organizationId: orgId })
  return ids.map((id) => String(id))
}

export async function findExtensionByIdempotency(contractId: string, idempotencyKey: string) {
  const id = toObjectId(contractId)
  if (!id || !idempotencyKey.trim()) return null
  return ContractExtension.findOne({ contractId: id, idempotencyKey: idempotencyKey.trim() }).lean()
}

export async function listExtensions(contractId: string) {
  const id = toObjectId(contractId)
  if (!id) return []
  return ContractExtension.find({ contractId: id }).sort({ startsAt: 1 }).lean()
}

export async function findReplacementAt(contractId: string, occurredAt: Date, replacementVehicleId: string) {
  const id = toObjectId(contractId)
  const vehicleId = toObjectId(replacementVehicleId)
  if (!id || !vehicleId) return null
  return ContractReplacement.findOne({ contractId: id, occurredAt, replacementVehicleId: vehicleId }).lean()
}

export async function findReplacementByIdempotency(contractId: string, idempotencyKey: string) {
  const id = toObjectId(contractId)
  if (!id || !idempotencyKey.trim()) return null
  return ContractReplacement.findOne({ contractId: id, idempotencyKey: idempotencyKey.trim() }).lean()
}

export async function insertReplacement(input: {
  contractId: string
  organizationId: string
  previousVehicleId: string
  replacementVehicleId: string
  previousAssignmentId: string
  replacementAssignmentId: string
  previousPlate: string
  replacementPlate: string
  reason: string
  notes?: string
  status: string
  occurredAt: Date
  replacementKind?: 'TEMPORARY' | 'PERMANENT'
  mileageKm?: number
  newMileageKm?: number
  newFuelPercent?: number
  previousMileageKm?: number
  previousFuelPercent?: number
  previousDamageNotes?: string
  previousOtherNotes?: string
  otherChargeType?: string
  otherChargeAmount?: string
  otherCharges?: Array<{ type: string; amount: string }>
  billingMethod?: string
  billingSnapshot?: Record<string, unknown>
  expectedReturnAt?: Date
  previousVehicleStatus?: string
  holdAssignmentId?: string
  requestedBy: string
  approvedBy: string
  idempotencyKey?: string
}) {
  return ContractReplacement.create({
    contractId: toObjectId(input.contractId),
    organizationId: toObjectId(input.organizationId),
    previousVehicleId: toObjectId(input.previousVehicleId),
    replacementVehicleId: toObjectId(input.replacementVehicleId),
    previousAssignmentId: toObjectId(input.previousAssignmentId),
    replacementAssignmentId: toObjectId(input.replacementAssignmentId),
    previousPlate: input.previousPlate,
    replacementPlate: input.replacementPlate,
    reason: input.reason,
    notes: input.notes,
    status: input.status,
    occurredAt: input.occurredAt,
    replacementKind: input.replacementKind ?? 'PERMANENT',
    mileageKm: input.mileageKm ?? input.newMileageKm,
    newMileageKm: input.newMileageKm ?? input.mileageKm,
    newFuelPercent: input.newFuelPercent,
    previousMileageKm: input.previousMileageKm,
    previousFuelPercent: input.previousFuelPercent,
    previousDamageNotes: input.previousDamageNotes,
    previousOtherNotes: input.previousOtherNotes,
    otherChargeType: input.otherChargeType,
    otherChargeAmount: input.otherChargeAmount,
    otherCharges: input.otherCharges,
    billingMethod: input.billingMethod,
    billingSnapshot: input.billingSnapshot,
    expectedReturnAt: input.expectedReturnAt,
    previousVehicleStatus: input.previousVehicleStatus,
    holdAssignmentId: input.holdAssignmentId ? toObjectId(input.holdAssignmentId) : undefined,
    requestedBy: toObjectId(input.requestedBy),
    approvedBy: toObjectId(input.approvedBy),
    ...(input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : {}),
  })
}

export async function markReplacementRestored(input: {
  replacementId: string
  organizationId: string
  restorationAssignmentId: string
  restoredAt: Date
}) {
  const id = toObjectId(input.replacementId)
  const organizationId = toObjectId(input.organizationId)
  if (!id || !organizationId) return null
  return ContractReplacement.findOneAndUpdate(
    { _id: id, organizationId, status: 'COMPLETED' },
    {
      $set: {
        status: 'RESTORED',
        restorationAssignmentId: toObjectId(input.restorationAssignmentId),
        restoredAt: input.restoredAt,
      },
    },
    { new: true },
  ).lean()
}

export async function listReplacements(contractId: string) {
  const id = toObjectId(contractId)
  if (!id) return []
  return ContractReplacement.find({ contractId: id }).sort({ occurredAt: 1 }).lean()
}

export async function listReplacementContractIds(organizationId: string): Promise<string[]> {
  const orgId = toObjectId(organizationId)
  if (!orgId) return []
  const ids = await ContractReplacement.distinct('contractId', { organizationId: orgId })
  return ids.map((id) => String(id))
}

export async function updateReplacementBillingSnapshot(
  replacementId: string,
  billingSnapshot: Record<string, unknown>,
) {
  const id = toObjectId(replacementId)
  if (!id) return null
  return ContractReplacement.findOneAndUpdate(
    { _id: id },
    { $set: { billingSnapshot } },
    { new: true },
  ).lean()
}

export async function updateChargeTaxAmounts(
  chargeId: string,
  input: { taxRatePercent: string; taxAmount: string; totalAmount: string },
) {
  const id = toObjectId(chargeId)
  if (!id) return null
  return ContractCharge.findOneAndUpdate(
    { _id: id, supersededBy: { $exists: false } },
    {
      $set: {
        taxRatePercent: input.taxRatePercent,
        taxAmount: input.taxAmount,
        totalAmount: input.totalAmount,
      },
    },
    { new: true },
  ).lean()
}

export async function updatePendingChargeAmounts(
  chargeId: string,
  input: { unitAmount: string; totalAmount: string; taxAmount?: string },
) {
  const id = toObjectId(chargeId)
  if (!id) return null
  return ContractCharge.findOneAndUpdate(
    { _id: id, billingStatus: 'PENDING', supersededBy: { $exists: false } },
    {
      $set: {
        unitAmount: input.unitAmount,
        totalAmount: input.totalAmount,
        ...(input.taxAmount != null ? { taxAmount: input.taxAmount } : {}),
      },
    },
    { new: true },
  ).lean()
}

export async function setReplacementHoldAssignment(input: {
  replacementId: string
  organizationId: string
  holdAssignmentId: string
}) {
  const id = toObjectId(input.replacementId)
  const organizationId = toObjectId(input.organizationId)
  const holdAssignmentId = toObjectId(input.holdAssignmentId)
  if (!id || !organizationId || !holdAssignmentId) return null
  return ContractReplacement.findOneAndUpdate(
    { _id: id, organizationId },
    { $set: { holdAssignmentId } },
    { new: true },
  ).lean()
}

export async function markChargesBillingStatus(chargeIds: string[], billingStatus: 'PENDING' | 'INVOICED' | 'CREDITED' | 'WAIVED') {
  const ids = chargeIds.map((id) => toObjectId(id)).filter(Boolean)
  if (ids.length === 0) return
  await ContractCharge.updateMany({ _id: { $in: ids } }, { $set: { billingStatus } })
}

export async function findHandover(contractId: string) {
  const id = toObjectId(contractId)
  if (!id) return null
  return ContractHandover.findOne({ contractId: id }).lean()
}

export async function insertHandover(input: {
  contractId: string
  organizationId: string
  assignmentId: string
  occurredAt: Date
  mileageKm: number
  fuelPercent: number
  condition: string
  notes?: string
  acknowledged: boolean
  staffUserId: string
}) {
  return ContractHandover.create({
    ...input,
    contractId: toObjectId(input.contractId),
    organizationId: toObjectId(input.organizationId),
    assignmentId: toObjectId(input.assignmentId),
    staffUserId: toObjectId(input.staffUserId),
  })
}

export async function findReturn(contractId: string, session?: ClientSession | null) {
  const id = toObjectId(contractId)
  if (!id) return null
  const query = ContractReturn.findOne({ contractId: id })
  if (session) query.session(session)
  return query.lean()
}

export async function insertReturn(
  input: {
    contractId: string
    organizationId: string
    assignmentId: string
    occurredAt: Date
    mileageKm: number
    fuelPercent: number
    condition: string
    damageNotes?: string
    notes?: string
    acknowledged: boolean
    staffUserId: string
  },
  session?: ClientSession | null,
) {
  const payload = {
    ...input,
    contractId: toObjectId(input.contractId),
    organizationId: toObjectId(input.organizationId),
    assignmentId: toObjectId(input.assignmentId),
    staffUserId: toObjectId(input.staffUserId),
  }
  if (session) {
    const [created] = await ContractReturn.create([payload], { session })
    return created
  }
  return ContractReturn.create(payload)
}

export async function listSignatures(contractId: string) {
  const id = toObjectId(contractId)
  if (!id) return []
  return ContractSignature.find({ contractId: id }).sort({ createdAt: 1 }).lean()
}

export async function findSignedTerms(contractId: string, termsVersionId: string) {
  const id = toObjectId(contractId)
  const termsId = toObjectId(termsVersionId)
  if (!id || !termsId) return null
  return ContractSignature.findOne({ contractId: id, termsVersionId: termsId, status: 'SIGNED' }).lean()
}

export async function insertSignature(input: {
  contractId: string
  organizationId: string
  termsVersionId: string
  signerName: string
  status: string
  provider: string
  signedAt?: Date
  externalEventId?: string
}) {
  return ContractSignature.create({
    ...input,
    contractId: toObjectId(input.contractId),
    organizationId: toObjectId(input.organizationId),
    termsVersionId: toObjectId(input.termsVersionId),
  })
}

export async function findSignatureByEvent(organizationId: string, externalEventId: string) {
  const orgId = toObjectId(organizationId)
  if (!orgId) return null
  return ContractSignature.findOne({ organizationId: orgId, externalEventId }).lean()
}

export async function claimContractKey(
  organizationId: string,
  key: string,
  requestHash: string,
): Promise<'claimed' | 'replay' | 'mismatch' | 'busy'> {
  const orgId = toObjectId(organizationId)
  if (!orgId) return 'busy'
  try {
    await ContractIdempotency.create({ organizationId: orgId, key, requestHash })
    return 'claimed'
  } catch (error) {
    const code = (error as { code?: number }).code
    if (code !== 11000) throw error
    const existing = await ContractIdempotency.findOne({ organizationId: orgId, key }).lean()
    if (!existing) return 'busy'
    if (existing.requestHash !== requestHash) return 'mismatch'
    if (existing.contractId) return 'replay'
    return 'busy'
  }
}

export async function attachContractKey(organizationId: string, key: string, contractId: string) {
  const orgId = toObjectId(organizationId)
  const id = toObjectId(contractId)
  if (!orgId || !id) return
  await ContractIdempotency.updateOne(
    { organizationId: orgId, key, contractId: { $exists: false } },
    { $set: { contractId: id } },
  )
}

export async function releaseContractKey(organizationId: string, key: string) {
  const orgId = toObjectId(organizationId)
  if (!orgId) return
  await ContractIdempotency.deleteOne({ organizationId: orgId, key, contractId: { $exists: false } })
}

export async function deleteContractKey(organizationId: string, key: string) {
  const orgId = toObjectId(organizationId)
  if (!orgId) return
  await ContractIdempotency.deleteOne({ organizationId: orgId, key })
}

const CANCELLED_CREATE = 'cancelled'

export async function markContractCreateCancelled(organizationId: string, key: string) {
  const orgId = toObjectId(organizationId)
  if (!orgId) return
  await ContractIdempotency.findOneAndUpdate(
    { organizationId: orgId, key },
    {
      $set: { requestHash: CANCELLED_CREATE },
      $setOnInsert: { organizationId: orgId, key },
    },
    { upsert: true },
  )
}

export async function isContractCreateCancelled(organizationId: string, key: string): Promise<boolean> {
  const orgId = toObjectId(organizationId)
  if (!orgId) return false
  const doc = await ContractIdempotency.findOne({ organizationId: orgId, key }).lean()
  return doc?.requestHash === CANCELLED_CREATE
}

export async function claimContractCreateKey(
  organizationId: string,
  key: string,
  requestHash: string,
): Promise<'claimed' | 'cancelled' | 'busy'> {
  const orgId = toObjectId(organizationId)
  if (!orgId) return 'busy'
  try {
    await ContractIdempotency.create({ organizationId: orgId, key, requestHash })
    return 'claimed'
  } catch (error) {
    const code = (error as { code?: number }).code
    if (code !== 11000) throw error
    const existing = await ContractIdempotency.findOne({ organizationId: orgId, key }).lean()
    if (!existing) return 'busy'
    if (existing.requestHash === CANCELLED_CREATE) return 'cancelled'
    return 'busy'
  }
}

export async function contractIdForKey(organizationId: string, key: string): Promise<string | undefined> {
  const orgId = toObjectId(organizationId)
  if (!orgId) return undefined
  const doc = await ContractIdempotency.findOne({ organizationId: orgId, key }).lean()
  return doc?.contractId?.toString()
}

const AMENDMENT_KEY_STALE_MS = 3 * 60 * 1000

export async function claimAmendmentKey(input: {
  organizationId: string
  key: string
  requestHash: string
  operation: string
  contractId: string
}): Promise<'claimed' | 'completed' | 'busy' | 'mismatch'> {
  const orgId = toObjectId(input.organizationId)
  const contractId = toObjectId(input.contractId)
  if (!orgId || !contractId) return 'busy'
  try {
    await ContractIdempotency.create({
      organizationId: orgId,
      key: input.key,
      requestHash: input.requestHash,
      contractId,
      status: 'pending',
      operation: input.operation,
    })
    return 'claimed'
  } catch (error) {
    const code = (error as { code?: number }).code
    if (code !== 11000) throw error
    const existing = await ContractIdempotency.findOne({ organizationId: orgId, key: input.key }).lean()
    if (!existing) return 'busy'
    if (existing.requestHash !== input.requestHash) return 'mismatch'
    if (existing.status === 'completed') return 'completed'
    const createdAt = existing.createdAt instanceof Date ? existing.createdAt.getTime() : 0
    if (createdAt && Date.now() - createdAt > AMENDMENT_KEY_STALE_MS) {
      await ContractIdempotency.deleteOne({ organizationId: orgId, key: input.key, status: 'pending' })
      return claimAmendmentKey(input)
    }
    return 'busy'
  }
}

export async function findAmendmentKey(organizationId: string, key: string) {
  const orgId = toObjectId(organizationId)
  if (!orgId) return null
  return ContractIdempotency.findOne({ organizationId: orgId, key }).lean()
}

export async function completeAmendmentKey(organizationId: string, key: string, contractId: string) {
  const orgId = toObjectId(organizationId)
  const id = toObjectId(contractId)
  if (!orgId || !id) return
  await ContractIdempotency.updateOne(
    { organizationId: orgId, key },
    { $set: { status: 'completed', contractId: id } },
  )
}

export async function releaseAmendmentKey(organizationId: string, key: string) {
  const orgId = toObjectId(organizationId)
  if (!orgId) return
  await ContractIdempotency.deleteOne({ organizationId: orgId, key, status: 'pending' })
}

/** D040 — update independent closure dimensions without forcing contract.status. */
export async function patchContractClosure(
  id: string,
  organizationId: string,
  closure: ContractClosureState,
): Promise<ContractRecord | null> {
  const objectId = toObjectId(id)
  const orgId = toObjectId(organizationId)
  if (!objectId || !orgId) return null
  const doc = await Contract.findOneAndUpdate(
    { _id: objectId, organizationId: orgId },
    {
      $set: {
        closure: {
          ...closure,
          updatedBy: closure.updatedBy ? toObjectId(closure.updatedBy) : undefined,
        },
      },
    },
    { new: true },
  ).lean()
  return doc ? toContract(doc as Persistable) : null
}

function toSettlement(doc: {
  _id: { toString(): string }
  organizationId: { toString(): string }
  legalEntityId: { toString(): string }
  branchId: { toString(): string }
  contractId: { toString(): string }
  customerId: { toString(): string }
  statementNumber: string
  kind: string
  status: string
  currency: string
  lines?: Array<{ description: string; amount: string; sourceKind?: string; sourceId?: string }>
  totalAmount: string
  isTaxInvoice: boolean
  disclaimer: string
  snapshot?: Record<string, unknown>
  issuedAt?: Date
  issuedBy?: { toString(): string }
  createdBy: { toString(): string }
  createdAt: Date
  updatedAt: Date
}): ContractSettlementRecord {
  return {
    id: doc._id.toString(),
    organizationId: doc.organizationId.toString(),
    legalEntityId: doc.legalEntityId.toString(),
    branchId: doc.branchId.toString(),
    contractId: doc.contractId.toString(),
    customerId: doc.customerId.toString(),
    statementNumber: doc.statementNumber,
    kind: doc.kind,
    status: doc.status as SettlementStatus,
    currency: doc.currency,
    lines: (doc.lines ?? []).map((line) => ({
      description: line.description,
      amount: line.amount,
      sourceKind: line.sourceKind,
      sourceId: line.sourceId,
    })),
    totalAmount: doc.totalAmount,
    isTaxInvoice: Boolean(doc.isTaxInvoice),
    disclaimer: doc.disclaimer,
    snapshot: doc.snapshot,
    issuedAt: doc.issuedAt,
    issuedBy: doc.issuedBy?.toString(),
    createdBy: doc.createdBy.toString(),
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  }
}

export async function allocateSettlementNumber(organizationId: string): Promise<string> {
  const orgId = toObjectId(organizationId)
  if (!orgId) throw new Error('organizationId is required')
  const counter = await ContractCounter.findOneAndUpdate(
    { organizationId: orgId, name: 'settlement' },
    { $inc: { seq: 1 } },
    { upsert: true, new: true },
  ).lean()
  const seq = Number(counter?.seq ?? 1)
  return `STM-${String(seq).padStart(5, '0')}`
}

export async function findIssuedFinalStatement(
  contractId: string,
): Promise<ContractSettlementRecord | null> {
  const id = toObjectId(contractId)
  if (!id) return null
  const doc = await ContractSettlement.findOne({
    contractId: id,
    kind: SETTLEMENT_KINDS.FINAL_STATEMENT,
    status: SETTLEMENT_STATUSES.ISSUED,
  })
    .sort({ issuedAt: -1 })
    .lean()
  return doc ? toSettlement(doc as Parameters<typeof toSettlement>[0]) : null
}

export async function listSettlementsForContract(contractId: string): Promise<ContractSettlementRecord[]> {
  const id = toObjectId(contractId)
  if (!id) return []
  const docs = await ContractSettlement.find({ contractId: id }).sort({ createdAt: -1 }).lean()
  return docs.map((doc) => toSettlement(doc as Parameters<typeof toSettlement>[0]))
}

export async function insertFinalStatement(input: {
  organizationId: string
  legalEntityId: string
  branchId: string
  contractId: string
  customerId: string
  statementNumber: string
  currency: string
  lines: Array<{ description: string; amount: string; sourceKind?: string; sourceId?: string }>
  totalAmount: string
  snapshot?: Record<string, unknown>
  createdBy: string
}): Promise<ContractSettlementRecord> {
  try {
    const doc = await ContractSettlement.create({
      organizationId: toObjectId(input.organizationId),
      legalEntityId: toObjectId(input.legalEntityId),
      branchId: toObjectId(input.branchId),
      contractId: toObjectId(input.contractId),
      customerId: toObjectId(input.customerId),
      statementNumber: input.statementNumber,
      kind: SETTLEMENT_KINDS.FINAL_STATEMENT,
      status: SETTLEMENT_STATUSES.ISSUED,
      currency: input.currency,
      lines: input.lines,
      totalAmount: input.totalAmount,
      snapshot: input.snapshot,
      isTaxInvoice: false,
      disclaimer:
        'Final statement — not a tax invoice. Do not use for tax filing. Issuing this statement is not proof of payment.',
      issuedAt: new Date(),
      issuedBy: toObjectId(input.createdBy),
      createdBy: toObjectId(input.createdBy),
    })
    return toSettlement(doc.toObject() as Parameters<typeof toSettlement>[0])
  } catch (error) {
    rethrowDatabaseError(error, 'A final statement with this number already exists.')
  }
}

export type ContractTrashSnapshotInput = {
  vehicleId?: string
  assignmentStartsAt?: Date
  assignmentEndsAt?: Date
  hadOpenAssignment: boolean
}

/**
 * Soft-deletes a contract (sets deletedAt). History and finance links are kept.
 * Returns null when missing, already trashed, or in another tenant.
 */
export async function softDeleteContract(
  id: string,
  organizationId: string,
  deletedBy: string,
  trashSnapshot?: ContractTrashSnapshotInput,
): Promise<ContractRecord | null> {
  const objectId = toObjectId(id)
  const orgId = toObjectId(organizationId)
  const actorId = toObjectId(deletedBy)
  if (!objectId || !orgId || !actorId) return null
  const snapshot = trashSnapshot
    ? {
        vehicleId: trashSnapshot.vehicleId ? toObjectId(trashSnapshot.vehicleId) : undefined,
        assignmentStartsAt: trashSnapshot.assignmentStartsAt,
        assignmentEndsAt: trashSnapshot.assignmentEndsAt,
        hadOpenAssignment: trashSnapshot.hadOpenAssignment,
      }
    : undefined
  const doc = await Contract.findOneAndUpdate(
    { _id: objectId, organizationId: orgId, ...NOT_DELETED },
    {
      $set: {
        deletedAt: new Date(),
        deletedBy: actorId,
        ...(snapshot ? { trashSnapshot: snapshot } : {}),
      },
    },
    { new: true },
  ).lean()
  return doc ? toContract(doc as Persistable) : null
}

/** Clears soft-delete so the contract returns to the Active list. */
export async function restoreContract(
  id: string,
  organizationId: string,
): Promise<ContractRecord | null> {
  const objectId = toObjectId(id)
  const orgId = toObjectId(organizationId)
  if (!objectId || !orgId) return null
  const doc = await Contract.findOneAndUpdate(
    { _id: objectId, organizationId: orgId, deletedAt: { $ne: null } },
    {
      $set: { deletedAt: null, deletedBy: null },
      $unset: { trashSnapshot: 1 },
    },
    { new: true },
  ).lean()
  return doc ? toContract(doc as Persistable) : null
}

/**
 * Hard-remove a contract that failed mid-create so no draft/orphan remains.
 * Best-effort: callers should also release any vehicle assignment first.
 */
export async function purgeFailedContractCreate(
  id: string,
  organizationId: string,
): Promise<void> {
  const objectId = toObjectId(id)
  const orgId = toObjectId(organizationId)
  if (!objectId || !orgId) return
  const filter = { contractId: objectId, organizationId: orgId }
  await Promise.all([
    ContractTermsVersion.deleteMany(filter),
    ContractCharge.deleteMany(filter),
    ContractStatusEvent.deleteMany(filter),
    ContractSignature.deleteMany(filter),
    ContractSettlement.deleteMany(filter),
    ContractExtension.deleteMany(filter),
    ContractReplacement.deleteMany(filter),
    ContractHandover.deleteMany(filter),
    ContractReturn.deleteMany(filter),
    ContractPricingAmendment.deleteMany(filter),
    ContractDocument.deleteMany(filter),
    ContractDamage.deleteMany(filter),
  ])
  await Contract.deleteOne({ _id: objectId, organizationId: orgId })
}
