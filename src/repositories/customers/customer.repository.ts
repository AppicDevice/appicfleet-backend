import type { FilterQuery, SortOrder } from 'mongoose'
import {
  CUSTOMER_PROFILE_TYPES,
  CUSTOMER_STATUSES,
  CUSTOMER_TYPES,
} from '../../constants/customers.js'
import type {
  CustomerDocumentStatus,
  CustomerProfileType,
  CustomerResidency,
  CustomerSortField,
  CustomerStatus,
  CustomerType,
} from '../../constants/customers.js'
import { ERROR_CODES } from '../../exceptions/errorCodes.js'
import { AppError } from '../../exceptions/AppError.js'
import { rethrowDatabaseError } from '../../exceptions/mongooseError.js'
import type {
  ICustomer,
  ICustomerAddress,
  ICustomerCorporate,
  ICustomerIndividual,
} from '../../interfaces/customer.interface.js'
import { Customer } from '../../models/customer.model.js'
import { CustomerOcrRun } from '../../models/customer-ocr-run.model.js'
import { escapeRegex, omitUndefined, toObjectId, toObjectIds } from '../object-id.js'

export type CustomerRecord = {
  id: string
  organizationId: string
  legalEntityId: string
  branchId: string
  customerNumber: string
  type: CustomerType
  customerType?: CustomerProfileType
  status: CustomerStatus
  displayName: string
  email?: string
  phone?: string
  alternatePhone?: string
  address?: ICustomerAddress
  notes?: string
  individual?: ICustomerIndividual
  corporate?: ICustomerCorporate
  residency?: CustomerResidency
  identityDocumentType?: 'PASSPORT' | 'EMIRATES_ID'
  identityNumber?: string
  identityIssuedOn?: Date
  identityExpiresOn?: Date
  identityIssuePlace?: string
  licenseNumber?: string
  licenseIssuedOn?: Date
  licenseExpiresOn?: Date
  vatNumber?: string
  creditLimitAmount?: string | null
  blacklisted: boolean
  blacklistReason?: string
  blacklistedAt?: Date
  blacklistedBy?: string
  normalizedEmail?: string
  normalizedPhone?: string
  documentStatus: CustomerDocumentStatus
  createdBy: string
  createdAt: Date
  updatedAt: Date
}

type PersistableCustomer = {
  _id: { toString(): string }
  organizationId: { toString(): string }
  legalEntityId: { toString(): string }
  branchId: { toString(): string }
  customerNumber: string
  type: string
  customerType?: string | null
  status: string
  displayName: string
  email?: string | null
  phone?: string | null
  alternatePhone?: string | null
  address?: ICustomerAddress | null
  notes?: string | null
  individual?: ICustomerIndividual | null
  corporate?: ICustomerCorporate | null
  residency?: string | null
  identityDocumentType?: 'PASSPORT' | 'EMIRATES_ID' | null
  identityNumber?: string | null
  identityIssuedOn?: Date | null
  identityExpiresOn?: Date | null
  identityIssuePlace?: string | null
  licenseNumber?: string | null
  licenseIssuedOn?: Date | null
  licenseExpiresOn?: Date | null
  vatNumber?: string | null
  creditLimitAmount?: string | null
  blacklisted?: boolean | null
  blacklistReason?: string | null
  blacklistedAt?: Date | null
  blacklistedBy?: { toString(): string } | null
  deletedAt?: Date | null
  deletedBy?: { toString(): string } | null
  normalizedEmail?: string | null
  normalizedPhone?: string | null
  documentStatus: string
  createdBy: { toString(): string }
  createdAt: Date
  updatedAt: Date
}

function toAddress(value: ICustomerAddress | null | undefined): ICustomerAddress | undefined {
  if (!value) return undefined
  return { line1: value.line1, city: value.city, country: value.country }
}

function toIndividual(value: ICustomerIndividual | null | undefined): ICustomerIndividual | undefined {
  if (!value) return undefined
  return omitUndefined({
    firstName: value.firstName,
    middleName: value.middleName ?? undefined,
    lastName: value.lastName,
    dateOfBirth: value.dateOfBirth ?? undefined,
    nationality: value.nationality ?? undefined,
  }) as ICustomerIndividual
}

function toCorporate(value: ICustomerCorporate | null | undefined): ICustomerCorporate | undefined {
  if (!value) return undefined
  return omitUndefined({
    legalName: value.legalName,
    tradeName: value.tradeName ?? undefined,
    registrationNumber: value.registrationNumber ?? undefined,
    taxNumber: value.taxNumber ?? undefined,
  }) as ICustomerCorporate
}

function toRecord(doc: PersistableCustomer): CustomerRecord {
  return {
    id: doc._id.toString(),
    organizationId: doc.organizationId.toString(),
    legalEntityId: doc.legalEntityId.toString(),
    branchId: doc.branchId.toString(),
    customerNumber: doc.customerNumber,
    type: doc.type as CustomerType,
    customerType: doc.customerType as CustomerProfileType | undefined,
    status: doc.status as CustomerStatus,
    displayName: doc.displayName,
    email: doc.email ?? undefined,
    phone: doc.phone ?? undefined,
    alternatePhone: doc.alternatePhone ?? undefined,
    address: toAddress(doc.address),
    notes: doc.notes ?? undefined,
    individual: toIndividual(doc.individual),
    corporate: toCorporate(doc.corporate),
    residency: doc.residency as CustomerResidency | undefined,
    identityDocumentType: doc.identityDocumentType ?? undefined,
    identityNumber: doc.identityNumber ?? undefined,
    identityIssuedOn: doc.identityIssuedOn ?? undefined,
    identityExpiresOn: doc.identityExpiresOn ?? undefined,
    identityIssuePlace: doc.identityIssuePlace ?? undefined,
    licenseNumber: doc.licenseNumber ?? undefined,
    licenseIssuedOn: doc.licenseIssuedOn ?? undefined,
    licenseExpiresOn: doc.licenseExpiresOn ?? undefined,
    vatNumber: doc.vatNumber ?? undefined,
    creditLimitAmount: doc.creditLimitAmount ?? null,
    blacklisted: Boolean(doc.blacklisted),
    blacklistReason: doc.blacklistReason ?? undefined,
    blacklistedAt: doc.blacklistedAt ?? undefined,
    blacklistedBy: doc.blacklistedBy?.toString(),
    normalizedEmail: doc.normalizedEmail ?? undefined,
    normalizedPhone: doc.normalizedPhone ?? undefined,
    documentStatus: doc.documentStatus as CustomerDocumentStatus,
    createdBy: doc.createdBy.toString(),
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  }
}

const NOT_DELETED = { deletedAt: null }

export async function findCustomerById(id: string): Promise<CustomerRecord | null> {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const doc = await Customer.findOne({ _id: objectId, ...NOT_DELETED }).lean()
  return doc ? toRecord(doc) : null
}

/** Scoped by organization; ids from another tenant never match. */
export async function findCustomersByIds(
  organizationId: string,
  ids: readonly string[],
): Promise<CustomerRecord[]> {
  const orgId = toObjectId(organizationId)
  const objectIds = toObjectIds(ids)
  if (!orgId || objectIds.length === 0) return []
  const docs = await Customer.find({
    organizationId: orgId,
    _id: { $in: objectIds },
    ...NOT_DELETED,
  }).lean()
  return docs.map(toRecord)
}

export type ListCustomersInput = {
  organizationId: string
  skip: number
  take: number
  search?: string
  status?: CustomerStatus
  type?: CustomerType
  customerType?: CustomerProfileType
  documentStatus?: CustomerDocumentStatus
  /** Restricts the result to these branches (`$in`). Empty array matches nothing. */
  branchIds?: readonly string[]
  /** Restricts the result to these legal entities (`$in`). Empty array matches nothing. */
  legalEntityIds?: readonly string[]
  /**
   * When true, an exact company registration, tax number, or reviewed OCR value may match.
   * Only set for callers who may see sensitive identifiers. The term is never logged.
   */
  sensitiveSearch?: boolean
  sort: CustomerSortField
  order: 'asc' | 'desc'
}

export async function listCustomers(
  input: ListCustomersInput,
): Promise<{ items: CustomerRecord[]; total: number }> {
  const organizationId = toObjectId(input.organizationId)
  if (!organizationId) return { items: [], total: 0 }

  const filter: FilterQuery<ICustomer> = { organizationId, ...NOT_DELETED }
  if (input.status) filter.status = input.status
  if (input.type) filter.type = input.type
  if (input.customerType) filter.customerType = input.customerType
  if (input.documentStatus) filter.documentStatus = input.documentStatus
  if (input.branchIds) filter.branchId = { $in: toObjectIds(input.branchIds) }
  if (input.legalEntityIds) filter.legalEntityId = { $in: toObjectIds(input.legalEntityIds) }
  if (input.search) {
    const pattern = { $regex: escapeRegex(input.search), $options: 'i' }
    const clauses: FilterQuery<ICustomer>[] = [
      { displayName: pattern },
      { customerNumber: pattern },
      { email: pattern },
      { phone: pattern },
      { alternatePhone: pattern },
      { 'corporate.legalName': pattern },
      { 'corporate.tradeName': pattern },
    ]
    if (input.sensitiveSearch) {
      clauses.push({ identityNumber: pattern }, { licenseNumber: pattern })
    }
    const digits = input.search.replace(/\D/g, '')
    if (digits.length >= 3) clauses.push({ normalizedPhone: { $regex: escapeRegex(digits) } })
    if (input.sensitiveSearch && input.search.length >= 4) {
      const exact = input.search
      const registration = exact.toUpperCase()
      clauses.push({ 'corporate.registrationNumber': registration }, { 'corporate.taxNumber': exact })
      if (exact !== registration) clauses.push({ 'corporate.taxNumber': registration })
      const needles = exact === registration ? [exact] : [exact, registration]
      const matches = await CustomerOcrRun.find({
        organizationId,
        $or: needles.flatMap((value) => [
          { 'fields.value': value },
          { 'reviewedFields.value': value },
        ]),
      })
        .select('customerId')
        .limit(50)
        .lean()
      const customerIds = [
        ...new Set(matches.map((row) => String(row.customerId)).filter((id) => id.length > 0)),
      ]
      if (customerIds.length > 0) clauses.push({ _id: { $in: toObjectIds(customerIds) } })
    }
    filter.$or = clauses
  }

  const direction: SortOrder = input.order === 'asc' ? 1 : -1
  const sort: Record<string, SortOrder> = { [input.sort]: direction, _id: direction }

  try {
    const [items, total] = await Promise.all([
      Customer.find(filter).sort(sort).skip(input.skip).limit(input.take).lean(),
      Customer.countDocuments(filter),
    ])
    return { items: items.map(toRecord), total }
  } catch (error) {
    rethrowDatabaseError(error, 'Customers could not be loaded.')
  }
}

export type CustomerStatsInput = {
  organizationId: string
  customerType?: CustomerProfileType
  search?: string
  branchIds?: readonly string[]
  legalEntityIds?: readonly string[]
  sensitiveSearch?: boolean
}

/** Counts customers by status and profile type within the same access and search scope. */
export async function countCustomersByStatusAndType(
  input: CustomerStatsInput,
): Promise<{ total: number; byStatus: Record<string, number>; byType: Record<string, number> }> {
  const organizationId = toObjectId(input.organizationId)
  if (!organizationId) return { total: 0, byStatus: {}, byType: {} }

  const filter: FilterQuery<ICustomer> = { organizationId, ...NOT_DELETED }
  if (input.customerType) filter.customerType = input.customerType
  if (input.branchIds) filter.branchId = { $in: toObjectIds(input.branchIds) }
  if (input.legalEntityIds) filter.legalEntityId = { $in: toObjectIds(input.legalEntityIds) }
  if (input.search) {
    const pattern = { $regex: escapeRegex(input.search), $options: 'i' }
    const clauses: FilterQuery<ICustomer>[] = [
      { displayName: pattern },
      { customerNumber: pattern },
      { email: pattern },
      { phone: pattern },
      { 'corporate.legalName': pattern },
      { 'corporate.tradeName': pattern },
    ]
    const digits = input.search.replace(/\D/g, '')
    if (digits.length >= 3) clauses.push({ normalizedPhone: { $regex: escapeRegex(digits) } })
    if (input.sensitiveSearch && input.search.length >= 4) {
      const exact = input.search
      const registration = exact.toUpperCase()
      clauses.push({ 'corporate.registrationNumber': registration }, { 'corporate.taxNumber': exact })
      if (exact !== registration) clauses.push({ 'corporate.taxNumber': registration })
      const needles = exact === registration ? [exact] : [exact, registration]
      const matches = await CustomerOcrRun.find({
        organizationId,
        $or: needles.flatMap((value) => [
          { 'fields.value': value },
          { 'reviewedFields.value': value },
        ]),
      })
        .select('customerId')
        .limit(50)
        .lean()
      const customerIds = [
        ...new Set(matches.map((row) => String(row.customerId)).filter((id) => id.length > 0)),
      ]
      if (customerIds.length > 0) clauses.push({ _id: { $in: toObjectIds(customerIds) } })
    }
    filter.$or = clauses
  }

  try {
    const rows = await Customer.aggregate<{
      _id: { status: string; customerType: string }
      count: number
    }>([
      { $match: filter },
      {
        $group: {
          _id: {
            status: '$status',
            customerType: {
              $ifNull: [
                '$customerType',
                {
                  $cond: [
                    { $eq: ['$type', CUSTOMER_TYPES.CORPORATE] },
                    CUSTOMER_PROFILE_TYPES.ORGANIZATION,
                    CUSTOMER_PROFILE_TYPES.INDIVIDUAL,
                  ],
                },
              ],
            },
          },
          count: { $sum: 1 },
        },
      },
    ])
    const byStatus: Record<string, number> = {}
    const byType: Record<string, number> = {}
    let total = 0
    for (const row of rows) {
      byStatus[row._id.status] = (byStatus[row._id.status] ?? 0) + row.count
      byType[row._id.customerType] = (byType[row._id.customerType] ?? 0) + row.count
      total += row.count
    }
    return { total, byStatus, byType }
  } catch (error) {
    rethrowDatabaseError(error, 'Customer stats could not be loaded.')
  }
}

export type NewCustomer = {
  organizationId: string
  legalEntityId: string
  branchId: string
  type: CustomerType
  customerType: CustomerProfileType
  displayName: string
  email?: string
  phone?: string
  alternatePhone?: string
  address?: ICustomerAddress
  notes?: string
  individual?: ICustomerIndividual
  corporate?: ICustomerCorporate
  residency?: CustomerResidency
  identityDocumentType?: 'PASSPORT' | 'EMIRATES_ID'
  identityNumber?: string
  identityIssuedOn?: Date
  identityExpiresOn?: Date
  identityIssuePlace?: string
  licenseNumber?: string
  licenseIssuedOn?: Date
  licenseExpiresOn?: Date
  vatNumber?: string
  creditLimitAmount?: string | null
  blacklisted?: boolean
  blacklistReason?: string
  normalizedEmail?: string
  normalizedPhone?: string
  createdBy: string
}

const CUSTOMER_NUMBER_PREFIX = 'CUS-'
const CUSTOMER_NUMBER_PATTERN = /^CUS-\d+$/
const CUSTOMER_NUMBER_ATTEMPTS = 5

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 11000
  )
}

/** Next `CUS-0001` style number for the organization (highest existing number + 1). */
async function nextCustomerNumber(organizationId: ReturnType<typeof toObjectId>): Promise<string> {
  const latest = await Customer.findOne({
    organizationId,
    customerNumber: CUSTOMER_NUMBER_PATTERN,
  })
    .collation({ locale: 'en', numericOrdering: true })
    .sort({ customerNumber: -1 })
    .select('customerNumber')
    .lean()
  const current = latest
    ? Number.parseInt(latest.customerNumber.slice(CUSTOMER_NUMBER_PREFIX.length), 10)
    : 0
  const next = Number.isFinite(current) ? current + 1 : 1
  return `${CUSTOMER_NUMBER_PREFIX}${String(next).padStart(4, '0')}`
}

/**
 * Allocates the customer number and inserts. Two racing creates can pick the same number; the
 * unique {organizationId, customerNumber} index rejects the loser, which simply retries.
 */
export async function createCustomer(input: NewCustomer): Promise<CustomerRecord> {
  const organizationId = toObjectId(input.organizationId)
  if (!organizationId) {
    throw new AppError('The identifier is invalid.', 400, ERROR_CODES.VALIDATION_ERROR)
  }

  for (let attempt = 1; attempt <= CUSTOMER_NUMBER_ATTEMPTS; attempt += 1) {
    const customerNumber = await nextCustomerNumber(organizationId)
    try {
      const doc = await Customer.create({
        ...omitUndefined({ ...input }),
        organizationId,
        legalEntityId: toObjectId(input.legalEntityId),
        branchId: toObjectId(input.branchId),
        createdBy: toObjectId(input.createdBy),
        customerNumber,
        individual: input.individual ? omitUndefined({ ...input.individual }) : undefined,
        corporate: input.corporate ? omitUndefined({ ...input.corporate }) : undefined,
      })
      return toRecord(doc)
    } catch (error) {
      if (isDuplicateKeyError(error) && attempt < CUSTOMER_NUMBER_ATTEMPTS) continue
      rethrowDatabaseError(error, 'A customer with this number already exists.')
    }
  }
  throw new AppError('A customer number could not be allocated.', 409, ERROR_CODES.CONFLICT)
}

/** `null` clears an optional field; `undefined` leaves it untouched. */
export type CustomerUpdate = {
  type?: CustomerType
  customerType?: CustomerProfileType
  displayName?: string
  email?: string | null
  phone?: string | null
  alternatePhone?: string | null
  notes?: string | null
  normalizedEmail?: string | null
  normalizedPhone?: string | null
  address?: ICustomerAddress | null
  individual?: {
    firstName?: string
    middleName?: string | null
    lastName?: string
    dateOfBirth?: Date | null
    nationality?: string | null
  } | null
  corporate?: {
    legalName?: string
    tradeName?: string | null
    registrationNumber?: string | null
    taxNumber?: string | null
  } | null
  residency?: CustomerResidency | null
  identityDocumentType?: 'PASSPORT' | 'EMIRATES_ID' | null
  identityNumber?: string | null
  identityIssuedOn?: Date | null
  identityExpiresOn?: Date | null
  identityIssuePlace?: string | null
  licenseNumber?: string | null
  licenseIssuedOn?: Date | null
  licenseExpiresOn?: Date | null
  vatNumber?: string | null
  creditLimitAmount?: string | null
  blacklisted?: boolean
  blacklistReason?: string | null
  blacklistedAt?: Date | null
  blacklistedBy?: string | null
}

function buildUpdate(input: CustomerUpdate): {
  $set: Record<string, unknown>
  $unset: Record<string, ''>
} {
  const { address, individual, corporate, ...plain } = input
  const $set: Record<string, unknown> = {}
  const $unset: Record<string, ''> = {}

  for (const [key, value] of Object.entries(plain)) {
    if (value === undefined) continue
    if (value === null) $unset[key] = ''
    else $set[key] = value
  }
  if (address === null) $unset.address = ''
  else if (address !== undefined) $set.address = { ...address }

  for (const [prefix, block] of [
    ['individual', individual],
    ['corporate', corporate],
  ] as const) {
    if (block === null) {
      $unset[prefix] = ''
      continue
    }
    if (!block) continue
    for (const [key, value] of Object.entries(block)) {
      if (value === undefined) continue
      if (value === null) $unset[`${prefix}.${key}`] = ''
      else $set[`${prefix}.${key}`] = value
    }
  }
  return { $set, $unset }
}

const DUPLICATE_NUMBER_MESSAGE = 'A customer with this number already exists.'

/** Scoped by organizationId so a customer can never be updated through another tenant. */
export async function updateCustomer(
  id: string,
  organizationId: string,
  input: CustomerUpdate,
): Promise<CustomerRecord | null> {
  const objectId = toObjectId(id)
  const orgId = toObjectId(organizationId)
  if (!objectId || !orgId) return null

  const { blacklistedBy, ...rest } = input
  const { $set, $unset } = buildUpdate(rest)
  if (blacklistedBy === null) $unset.blacklistedBy = ''
  else if (blacklistedBy !== undefined) {
    const actor = toObjectId(blacklistedBy)
    if (actor) $set.blacklistedBy = actor
  }
  const update: Record<string, unknown> = {}
  if (Object.keys($set).length > 0) update.$set = $set
  if (Object.keys($unset).length > 0) update.$unset = $unset
  if (Object.keys(update).length === 0) return findCustomerById(id)

  try {
    const doc = await Customer.findOneAndUpdate(
      { _id: objectId, organizationId: orgId, ...NOT_DELETED },
      update,
      {
      new: true,
      runValidators: true,
      },
    ).lean()
    return doc ? toRecord(doc) : null
  } catch (error) {
    rethrowDatabaseError(error, DUPLICATE_NUMBER_MESSAGE)
  }
}

/**
 * Compare-and-set status change: succeeds only if the customer is still in `from`.
 * Returns null when the customer is gone or its status changed concurrently.
 */
export async function transitionCustomerStatus(
  id: string,
  organizationId: string,
  from: CustomerStatus,
  to: CustomerStatus,
): Promise<CustomerRecord | null> {
  const objectId = toObjectId(id)
  const orgId = toObjectId(organizationId)
  if (!objectId || !orgId) return null
  const doc = await Customer.findOneAndUpdate(
    { _id: objectId, organizationId: orgId, status: from, ...NOT_DELETED },
    { $set: { status: to } },
    { new: true },
  ).lean()
  return doc ? toRecord(doc) : null
}

export async function softDeleteCustomer(
  id: string,
  organizationId: string,
  deletedBy: string,
): Promise<CustomerRecord | null> {
  const objectId = toObjectId(id)
  const orgId = toObjectId(organizationId)
  const actorId = toObjectId(deletedBy)
  if (!objectId || !orgId || !actorId) return null

  const doc = await Customer.findOneAndUpdate(
    { _id: objectId, organizationId: orgId, ...NOT_DELETED },
    {
      $set: {
        deletedAt: new Date(),
        deletedBy: actorId,
        status: CUSTOMER_STATUSES.INACTIVE,
      },
    },
    { new: true },
  ).lean()
  return doc ? toRecord(doc) : null
}

export async function setCustomerDocumentStatus(
  id: string,
  organizationId: string,
  documentStatus: CustomerDocumentStatus,
): Promise<void> {
  const objectId = toObjectId(id)
  const orgId = toObjectId(organizationId)
  if (!objectId || !orgId) return
  await Customer.updateOne(
    { _id: objectId, organizationId: orgId, ...NOT_DELETED },
    { $set: { documentStatus } },
  )
}

export type DuplicateSearch = {
  organizationId: string
  excludeId: string
  normalizedEmail?: string
  normalizedPhone?: string
  registrationNumber?: string
}

const MAX_DUPLICATE_CANDIDATES = 20

/**
 * D031 — org-scoped blacklist match only. organizationId is required; never search across tenants.
 */
export async function findOrgBlacklistedByIdentity(input: {
  organizationId: string
  excludeId?: string
  normalizedEmail?: string
  normalizedPhone?: string
  identityNumber?: string
}): Promise<CustomerRecord[]> {
  const organizationId = toObjectId(input.organizationId)
  if (!organizationId) return []
  const or: FilterQuery<ICustomer>[] = []
  if (input.normalizedEmail) or.push({ normalizedEmail: input.normalizedEmail })
  if (input.normalizedPhone) or.push({ normalizedPhone: input.normalizedPhone })
  if (input.identityNumber) or.push({ identityNumber: input.identityNumber })
  if (or.length === 0) return []

  const filter: FilterQuery<ICustomer> = {
    organizationId,
    blacklisted: true,
    ...NOT_DELETED,
    $or: or,
  }
  if (input.excludeId) {
    const exclude = toObjectId(input.excludeId)
    if (exclude) filter._id = { $ne: exclude }
  }
  const docs = await Customer.find(filter).limit(20).lean()
  return docs.map((doc) => toRecord(doc))
}

/** Other customers of the same organization that share an email, phone or registration number. */
export async function findDuplicateCandidates(input: DuplicateSearch): Promise<CustomerRecord[]> {
  const organizationId = toObjectId(input.organizationId)
  const excludeId = toObjectId(input.excludeId)
  if (!organizationId || !excludeId) return []

  const clauses: FilterQuery<ICustomer>[] = []
  if (input.normalizedEmail) clauses.push({ normalizedEmail: input.normalizedEmail })
  if (input.normalizedPhone) clauses.push({ normalizedPhone: input.normalizedPhone })
  if (input.registrationNumber) {
    clauses.push({ 'corporate.registrationNumber': input.registrationNumber })
  }
  if (clauses.length === 0) return []

  const docs = await Customer.find({
    organizationId,
    _id: { $ne: excludeId },
    $or: clauses,
    ...NOT_DELETED,
  })
    .limit(MAX_DUPLICATE_CANDIDATES)
    .lean()
  return docs.map(toRecord)
}
