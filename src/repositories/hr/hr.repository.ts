import type { FilterQuery } from 'mongoose'
import {
  EMPLOYMENT_STATUSES,
  EMPLOYEE_CATEGORIES,
  HR_DOCUMENT_STATUSES,
  HR_ENTITY_STATUSES,
  type EmploymentStatus,
  type EmploymentType,
  type EmployeeCategory,
  type HrDocumentStatus,
  type HrDocumentType,
  type HrEntityStatus,
  type HrHistoryKind,
} from '../../constants/hr.js'
import {
  Employee,
  HrCounter,
  HrDepartment,
  HrEmployeeDocument,
  HrEmployeeHistory,
  HrDisciplinaryRecord,
  HrDocumentAccess,
  HrNotificationIntent,
  HrPosition,
  HrSalaryRevision,
} from '../../models/hr.model.js'
import { toObjectId } from '../object-id.js'

type LeanDoc = Record<string, unknown> & { _id: { toString(): string } }

function sid(value: unknown): string {
  return String(value)
}

function oid(value?: string | null) {
  return value ? toObjectId(value) : undefined
}

export type EmployeeAddressRecord = {
  id: string
  type: string
  country?: string
  city?: string
  region?: string
  line1?: string
  line2?: string
  postalCode?: string
  isPrimary: boolean
}

export type EmergencyContactRecord = {
  id: string
  name: string
  relationship?: string
  phone?: string
  email?: string
  isPrimary: boolean
}

export type EmployeeRecord = {
  id: string
  organizationId: string
  legalEntityId: string
  branchId: string
  employeeNumber: string
  employeeCategory: EmployeeCategory
  firstName: string
  middleName?: string
  lastName: string
  preferredName?: string
  dateOfBirth?: Date
  nationality?: string
  personalEmail?: string
  workEmail?: string
  personalPhone?: string
  workPhone?: string
  address?: string
  drivingLicenseNumber?: string
  emiratesId?: string
  emiratesExpiryDate?: Date
  placeOfIssue?: string
  dateOfIssue?: Date
  dateOfExpiry?: Date
  bankName?: string
  accountName?: string
  iban?: string
  wpsPersonId?: string
  labourCardNumber?: string
  labourCardExpiryDate?: Date
  passportNumber?: string
  passportExpiryDate?: Date
  visaNumber?: string
  visaExpiryDate?: Date
  drivingLicenseExpiryDate?: Date
  costCenter?: string
  employmentContractNumber?: string
  contractExpiryDate?: Date
  paymentFrequency?: string
  basicSalary?: string
  allowanceAmount?: string
  compensationStructureId?: string
  compensationEffectiveDate?: Date
  workScheduleId?: string
  shiftDefinitionId?: string
  leavePolicyId?: string
  holidayCalendarKey?: string
  commissionPlanId?: string
  status: EmploymentStatus
  employmentType: EmploymentType
  jobTitle?: string
  departmentId?: string
  positionId?: string
  managerEmployeeId?: string
  userId?: string
  moduleAccess: string[]
  hireDate?: Date
  probationStartsAt?: Date
  probationEndsAt?: Date
  employmentStartsAt?: Date
  employmentEndsAt?: Date
  profilePhotoStorageKey?: string
  addresses: EmployeeAddressRecord[]
  emergencyContacts: EmergencyContactRecord[]
  notes?: string
  createdBy: string
  updatedBy?: string
  createdAt: Date
  updatedAt: Date
  deletedAt?: Date | null
  deletedBy?: string | null
}

export type DepartmentRecord = {
  id: string
  organizationId: string
  legalEntityId: string
  branchId?: string
  name: string
  code: string
  description?: string
  managerEmployeeId?: string
  status: HrEntityStatus
  createdBy: string
  createdAt: Date
  updatedAt: Date
}

export type PositionRecord = {
  id: string
  organizationId: string
  legalEntityId: string
  departmentId?: string
  name: string
  code: string
  description?: string
  status: HrEntityStatus
  createdBy: string
  createdAt: Date
  updatedAt: Date
}

export type HrDocumentRecord = {
  id: string
  organizationId: string
  employeeId: string
  documentType: HrDocumentType
  documentNumber?: string
  issuedOn?: Date
  expiresOn?: Date
  issuingAuthority?: string
  storageKey: string
  originalFilename: string
  byteSize: number
  mimeType: string
  sha256: string
  status: HrDocumentStatus
  notes?: string
  uploadedBy: string
  createdAt: Date
  updatedAt: Date
}

export type HrHistoryRecord = {
  id: string
  organizationId: string
  employeeId: string
  kind: HrHistoryKind
  previousValue?: unknown
  newValue?: unknown
  effectiveAt: Date
  reason?: string
  changedBy: string
  createdAt: Date
}

function mapAddresses(raw: unknown): EmployeeAddressRecord[] {
  if (!Array.isArray(raw)) return []
  return raw.map((item) => {
    const row = item as Record<string, unknown>
    return {
      id: sid(row._id ?? row.id),
      type: String(row.type),
      country: row.country ? String(row.country) : undefined,
      city: row.city ? String(row.city) : undefined,
      region: row.region ? String(row.region) : undefined,
      line1: row.line1 ? String(row.line1) : undefined,
      line2: row.line2 ? String(row.line2) : undefined,
      postalCode: row.postalCode ? String(row.postalCode) : undefined,
      isPrimary: Boolean(row.isPrimary),
    }
  })
}

function mapEmergency(raw: unknown): EmergencyContactRecord[] {
  if (!Array.isArray(raw)) return []
  return raw.map((item) => {
    const row = item as Record<string, unknown>
    return {
      id: sid(row._id ?? row.id),
      name: String(row.name),
      relationship: row.relationship ? String(row.relationship) : undefined,
      phone: row.phone ? String(row.phone) : undefined,
      email: row.email ? String(row.email) : undefined,
      isPrimary: Boolean(row.isPrimary),
    }
  })
}

function toEmployee(doc: LeanDoc): EmployeeRecord {
  return {
    id: doc._id.toString(),
    organizationId: sid(doc.organizationId),
    legalEntityId: sid(doc.legalEntityId),
    branchId: sid(doc.branchId),
    employeeNumber: String(doc.employeeNumber),
    employeeCategory: (doc.employeeCategory as EmployeeCategory | undefined) ?? EMPLOYEE_CATEGORIES.STAFF,
    firstName: String(doc.firstName),
    middleName: doc.middleName ? String(doc.middleName) : undefined,
    lastName: String(doc.lastName),
    preferredName: doc.preferredName ? String(doc.preferredName) : undefined,
    dateOfBirth: doc.dateOfBirth as Date | undefined,
    nationality: doc.nationality ? String(doc.nationality) : undefined,
    personalEmail: doc.personalEmail ? String(doc.personalEmail) : undefined,
    workEmail: doc.workEmail ? String(doc.workEmail) : undefined,
    personalPhone: doc.personalPhone ? String(doc.personalPhone) : undefined,
    workPhone: doc.workPhone ? String(doc.workPhone) : undefined,
    address: doc.address ? String(doc.address) : undefined,
    drivingLicenseNumber: doc.drivingLicenseNumber ? String(doc.drivingLicenseNumber) : undefined,
    emiratesId: doc.emiratesId ? String(doc.emiratesId) : undefined,
    emiratesExpiryDate: doc.emiratesExpiryDate as Date | undefined,
    placeOfIssue: doc.placeOfIssue ? String(doc.placeOfIssue) : undefined,
    dateOfIssue: doc.dateOfIssue as Date | undefined,
    dateOfExpiry: doc.dateOfExpiry as Date | undefined,
    bankName: doc.bankName ? String(doc.bankName) : undefined,
    accountName: doc.accountName ? String(doc.accountName) : undefined,
    iban: doc.iban ? String(doc.iban) : undefined,
    wpsPersonId: doc.wpsPersonId ? String(doc.wpsPersonId) : undefined,
    labourCardNumber: doc.labourCardNumber ? String(doc.labourCardNumber) : undefined,
    labourCardExpiryDate: doc.labourCardExpiryDate as Date | undefined,
    passportNumber: doc.passportNumber ? String(doc.passportNumber) : undefined,
    passportExpiryDate: doc.passportExpiryDate as Date | undefined,
    visaNumber: doc.visaNumber ? String(doc.visaNumber) : undefined,
    visaExpiryDate: doc.visaExpiryDate as Date | undefined,
    drivingLicenseExpiryDate: doc.drivingLicenseExpiryDate as Date | undefined,
    costCenter: doc.costCenter ? String(doc.costCenter) : undefined,
    employmentContractNumber: doc.employmentContractNumber
      ? String(doc.employmentContractNumber)
      : undefined,
    contractExpiryDate: doc.contractExpiryDate as Date | undefined,
    paymentFrequency: doc.paymentFrequency ? String(doc.paymentFrequency) : undefined,
    basicSalary: doc.basicSalary ? String(doc.basicSalary) : undefined,
    allowanceAmount: doc.allowanceAmount ? String(doc.allowanceAmount) : undefined,
    compensationStructureId: doc.compensationStructureId
      ? sid(doc.compensationStructureId)
      : undefined,
    compensationEffectiveDate: doc.compensationEffectiveDate as Date | undefined,
    workScheduleId: doc.workScheduleId ? sid(doc.workScheduleId) : undefined,
    shiftDefinitionId: doc.shiftDefinitionId ? sid(doc.shiftDefinitionId) : undefined,
    leavePolicyId: doc.leavePolicyId ? sid(doc.leavePolicyId) : undefined,
    holidayCalendarKey: doc.holidayCalendarKey ? String(doc.holidayCalendarKey) : undefined,
    commissionPlanId: doc.commissionPlanId ? sid(doc.commissionPlanId) : undefined,
    status: doc.status as EmploymentStatus,
    employmentType: doc.employmentType as EmploymentType,
    jobTitle: doc.jobTitle ? String(doc.jobTitle) : undefined,
    departmentId: doc.departmentId ? sid(doc.departmentId) : undefined,
    positionId: doc.positionId ? sid(doc.positionId) : undefined,
    managerEmployeeId: doc.managerEmployeeId ? sid(doc.managerEmployeeId) : undefined,
    userId: doc.userId ? sid(doc.userId) : undefined,
    moduleAccess: Array.isArray(doc.moduleAccess)
      ? doc.moduleAccess.map(String)
      : [],
    hireDate: doc.hireDate as Date | undefined,
    probationStartsAt: doc.probationStartsAt as Date | undefined,
    probationEndsAt: doc.probationEndsAt as Date | undefined,
    employmentStartsAt: doc.employmentStartsAt as Date | undefined,
    employmentEndsAt: doc.employmentEndsAt as Date | undefined,
    profilePhotoStorageKey: doc.profilePhotoStorageKey
      ? String(doc.profilePhotoStorageKey)
      : undefined,
    addresses: mapAddresses(doc.addresses),
    emergencyContacts: mapEmergency(doc.emergencyContacts),
    notes: doc.notes ? String(doc.notes) : undefined,
    createdBy: sid(doc.createdBy),
    updatedBy: doc.updatedBy ? sid(doc.updatedBy) : undefined,
    createdAt: doc.createdAt as Date,
    updatedAt: doc.updatedAt as Date,
    deletedAt: (doc.deletedAt as Date | null | undefined) ?? null,
    deletedBy: doc.deletedBy ? sid(doc.deletedBy) : null,
  }
}

function toDepartment(doc: LeanDoc): DepartmentRecord {
  return {
    id: doc._id.toString(),
    organizationId: sid(doc.organizationId),
    legalEntityId: sid(doc.legalEntityId),
    branchId: doc.branchId ? sid(doc.branchId) : undefined,
    name: String(doc.name),
    code: String(doc.code),
    description: doc.description ? String(doc.description) : undefined,
    managerEmployeeId: doc.managerEmployeeId ? sid(doc.managerEmployeeId) : undefined,
    status: doc.status as HrEntityStatus,
    createdBy: sid(doc.createdBy),
    createdAt: doc.createdAt as Date,
    updatedAt: doc.updatedAt as Date,
  }
}

function toPosition(doc: LeanDoc): PositionRecord {
  return {
    id: doc._id.toString(),
    organizationId: sid(doc.organizationId),
    legalEntityId: sid(doc.legalEntityId),
    departmentId: doc.departmentId ? sid(doc.departmentId) : undefined,
    name: String(doc.name),
    code: String(doc.code),
    description: doc.description ? String(doc.description) : undefined,
    status: doc.status as HrEntityStatus,
    createdBy: sid(doc.createdBy),
    createdAt: doc.createdAt as Date,
    updatedAt: doc.updatedAt as Date,
  }
}

function toDocument(doc: LeanDoc): HrDocumentRecord {
  return {
    id: doc._id.toString(),
    organizationId: sid(doc.organizationId),
    employeeId: sid(doc.employeeId),
    documentType: doc.documentType as HrDocumentType,
    documentNumber: doc.documentNumber ? String(doc.documentNumber) : undefined,
    issuedOn: doc.issuedOn as Date | undefined,
    expiresOn: doc.expiresOn as Date | undefined,
    issuingAuthority: doc.issuingAuthority ? String(doc.issuingAuthority) : undefined,
    storageKey: String(doc.storageKey),
    originalFilename: String(doc.originalFilename),
    byteSize: Number(doc.byteSize),
    mimeType: String(doc.mimeType),
    sha256: String(doc.sha256),
    status: doc.status as HrDocumentStatus,
    notes: doc.notes ? String(doc.notes) : undefined,
    uploadedBy: sid(doc.uploadedBy),
    createdAt: doc.createdAt as Date,
    updatedAt: doc.updatedAt as Date,
  }
}

function toHistory(doc: LeanDoc): HrHistoryRecord {
  return {
    id: doc._id.toString(),
    organizationId: sid(doc.organizationId),
    employeeId: sid(doc.employeeId),
    kind: doc.kind as HrHistoryKind,
    previousValue: doc.previousValue,
    newValue: doc.newValue,
    effectiveAt: doc.effectiveAt as Date,
    reason: doc.reason ? String(doc.reason) : undefined,
    changedBy: sid(doc.changedBy),
    createdAt: doc.createdAt as Date,
  }
}

export async function allocateEmployeeNumber(organizationId: string): Promise<string> {
  const orgId = toObjectId(organizationId)
  if (!orgId) throw new Error('organizationId is required')
  const counter = await HrCounter.findOneAndUpdate(
    { organizationId: orgId, name: 'employee' },
    { $inc: { seq: 1 } },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
  ).lean()
  return `EMP-${String(counter?.seq ?? 1).padStart(6, '0')}`
}

export async function findEmployeeById(id: string): Promise<EmployeeRecord | null> {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const doc = await Employee.findOne({ _id: objectId, deletedAt: null }).lean()
  return doc ? toEmployee(doc as LeanDoc) : null
}

export async function findEmployeeByUserId(
  organizationId: string,
  userId: string,
): Promise<EmployeeRecord | null> {
  const orgId = toObjectId(organizationId)
  const uid = toObjectId(userId)
  if (!orgId || !uid) return null
  const doc = await Employee.findOne({ organizationId: orgId, userId: uid, deletedAt: null }).lean()
  return doc ? toEmployee(doc as LeanDoc) : null
}

export async function findEmployeeByWorkEmail(
  organizationId: string,
  workEmail: string,
  excludeEmployeeId?: string,
): Promise<EmployeeRecord | null> {
  const orgId = toObjectId(organizationId)
  const email = workEmail.trim().toLowerCase()
  if (!orgId || !email) return null
  const escaped = email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const filter: FilterQuery<unknown> = {
    organizationId: orgId,
    workEmail: { $regex: `^${escaped}$`, $options: 'i' },
    deletedAt: null,
  }
  const excludeId = excludeEmployeeId ? toObjectId(excludeEmployeeId) : null
  if (excludeId) filter._id = { $ne: excludeId }
  const doc = await Employee.findOne(filter).lean()
  return doc ? toEmployee(doc as LeanDoc) : null
}

export async function listEmployees(input: {
  organizationId: string
  branchIds?: string[]
  employeeCategory?: EmployeeCategory
  legalEntityId?: string
  departmentId?: string
  positionId?: string
  status?: EmploymentStatus
  statuses?: EmploymentStatus[]
  employmentType?: EmploymentType
  jobTitle?: string
  managerEmployeeId?: string
  search?: string
  hireFrom?: Date
  hireTo?: Date
  skip: number
  take: number
  sort?: string
  order?: 'asc' | 'desc'
}): Promise<{ items: EmployeeRecord[]; total: number }> {
  const orgId = toObjectId(input.organizationId)
  if (!orgId) return { items: [], total: 0 }
  const filter: FilterQuery<unknown> = { organizationId: orgId, deletedAt: null }
  if (input.employeeCategory) filter.employeeCategory = input.employeeCategory
  if (input.branchIds && input.branchIds.length > 0) {
    filter.branchId = { $in: input.branchIds.map((id) => toObjectId(id)).filter(Boolean) }
  }
  if (input.legalEntityId) filter.legalEntityId = toObjectId(input.legalEntityId)
  if (input.departmentId) filter.departmentId = toObjectId(input.departmentId)
  if (input.positionId) filter.positionId = toObjectId(input.positionId)
  if (input.statuses?.length) filter.status = { $in: input.statuses }
  else if (input.status) filter.status = input.status
  if (input.employmentType) filter.employmentType = input.employmentType
  if (input.jobTitle) {
    filter.jobTitle = new RegExp(input.jobTitle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i')
  }
  if (input.managerEmployeeId) filter.managerEmployeeId = toObjectId(input.managerEmployeeId)
  if (input.hireFrom || input.hireTo) {
    filter.hireDate = {}
    if (input.hireFrom) (filter.hireDate as Record<string, Date>).$gte = input.hireFrom
    if (input.hireTo) (filter.hireDate as Record<string, Date>).$lte = input.hireTo
  }
  if (input.search?.trim()) {
    const q = input.search.trim()
    filter.$or = [
      { employeeNumber: new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') },
      { firstName: new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') },
      { lastName: new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') },
      { workEmail: new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') },
    ]
  }

  const sortField = input.sort ?? 'createdAt'
  const sortDir = input.order === 'asc' ? 1 : -1
  const [items, total] = await Promise.all([
    Employee.find(filter)
      .sort({ [sortField]: sortDir, _id: -1 })
      .skip(input.skip)
      .limit(input.take)
      .lean(),
    Employee.countDocuments(filter),
  ])
  return { items: items.map((doc) => toEmployee(doc as LeanDoc)), total }
}

export async function countEmployeeStats(input: {
  organizationId: string
  branchIds?: string[]
  search?: string
}): Promise<{ total: number; active: number; drivers: number; staff: number; admins: number }> {
  const orgId = toObjectId(input.organizationId)
  if (!orgId) return { total: 0, active: 0, drivers: 0, staff: 0, admins: 0 }

  const match: FilterQuery<unknown> = { organizationId: orgId, deletedAt: null }
  if (input.branchIds?.length) {
    match.branchId = { $in: input.branchIds.map((id) => toObjectId(id)).filter(Boolean) }
  }
  if (input.search?.trim()) {
    const search = input.search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    match.$or = [
      { employeeNumber: new RegExp(search, 'i') },
      { firstName: new RegExp(search, 'i') },
      { lastName: new RegExp(search, 'i') },
      { workEmail: new RegExp(search, 'i') },
    ]
  }

  const [stats] = await Employee.aggregate<{
    total: number
    active: number
    drivers: number
    staff: number
    admins: number
  }>([
    { $match: match },
    {
      $group: {
        _id: null,
        total: { $sum: 1 },
        active: {
          $sum: {
            $cond: [
              {
                $in: [
                  '$status',
                  [
                    EMPLOYMENT_STATUSES.ACTIVE,
                    EMPLOYMENT_STATUSES.PROBATION,
                    EMPLOYMENT_STATUSES.CONFIRMED,
                  ],
                ],
              },
              1,
              0,
            ],
          },
        },
        drivers: {
          $sum: { $cond: [{ $eq: ['$employeeCategory', EMPLOYEE_CATEGORIES.DRIVER] }, 1, 0] },
        },
        staff: {
          $sum: { $cond: [{ $eq: ['$employeeCategory', EMPLOYEE_CATEGORIES.STAFF] }, 1, 0] },
        },
        admins: {
          $sum: { $cond: [{ $eq: ['$employeeCategory', EMPLOYEE_CATEGORIES.ADMIN] }, 1, 0] },
        },
      },
    },
  ])
  return stats ?? { total: 0, active: 0, drivers: 0, staff: 0, admins: 0 }
}

export async function insertEmployee(
  input: Omit<EmployeeRecord, 'id' | 'createdAt' | 'updatedAt' | 'employeeNumber' | 'addresses' | 'emergencyContacts'> & {
    employeeNumber?: string
    addresses?: Omit<EmployeeAddressRecord, 'id'>[]
    emergencyContacts?: Omit<EmergencyContactRecord, 'id'>[]
  },
): Promise<EmployeeRecord> {
  const employeeNumber = input.employeeNumber ?? (await allocateEmployeeNumber(input.organizationId))
  const doc = await Employee.create({
    ...input,
    employeeNumber,
    organizationId: toObjectId(input.organizationId),
    legalEntityId: toObjectId(input.legalEntityId),
    branchId: toObjectId(input.branchId),
    departmentId: oid(input.departmentId),
    positionId: oid(input.positionId),
    managerEmployeeId: oid(input.managerEmployeeId),
    compensationStructureId: oid(input.compensationStructureId),
    workScheduleId: oid(input.workScheduleId),
    shiftDefinitionId: oid(input.shiftDefinitionId),
    leavePolicyId: oid(input.leavePolicyId),
    commissionPlanId: oid(input.commissionPlanId),
    userId: oid(input.userId),
    createdBy: toObjectId(input.createdBy),
    addresses: input.addresses ?? [],
    emergencyContacts: input.emergencyContacts ?? [],
  })
  return toEmployee(doc.toObject() as LeanDoc)
}

export async function updateEmployee(
  id: string,
  patch: Partial<{
    firstName: string
    middleName: string | null
    lastName: string
    preferredName: string | null
    dateOfBirth: Date | null
    nationality: string | null
    personalEmail: string | null
    workEmail: string | null
    personalPhone: string | null
    workPhone: string | null
    employeeCategory: EmployeeCategory
    address: string | null
    drivingLicenseNumber: string | null
    emiratesId: string | null
    emiratesExpiryDate: Date | null
    placeOfIssue: string | null
    dateOfIssue: Date | null
    dateOfExpiry: Date | null
    bankName: string | null
    accountName: string | null
    iban: string | null
    wpsPersonId: string | null
    labourCardNumber: string | null
    labourCardExpiryDate: Date | null
    passportNumber: string | null
    passportExpiryDate: Date | null
    visaNumber: string | null
    visaExpiryDate: Date | null
    drivingLicenseExpiryDate: Date | null
    costCenter: string | null
    employmentContractNumber: string | null
    contractExpiryDate: Date | null
    paymentFrequency: string | null
    basicSalary: string | null
    allowanceAmount: string | null
    compensationStructureId: string | null
    compensationEffectiveDate: Date | null
    workScheduleId: string | null
    shiftDefinitionId: string | null
    leavePolicyId: string | null
    holidayCalendarKey: string | null
    commissionPlanId: string | null
    status: EmploymentStatus
    employmentType: EmploymentType
    jobTitle: string | null
    departmentId: string | null
    positionId: string | null
    managerEmployeeId: string | null
    userId: string | null
    moduleAccess: string[]
    hireDate: Date | null
    probationStartsAt: Date | null
    probationEndsAt: Date | null
    employmentStartsAt: Date | null
    employmentEndsAt: Date | null
    legalEntityId: string
    branchId: string
    addresses: Omit<EmployeeAddressRecord, 'id'>[]
    emergencyContacts: Omit<EmergencyContactRecord, 'id'>[]
    notes: string | null
    updatedBy: string
  }>,
): Promise<EmployeeRecord | null> {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const $set: Record<string, unknown> = {}
  const $unset: Record<string, 1> = {}
  const assign = (key: string, value: unknown) => {
    if (value === null) $unset[key] = 1
    else if (value !== undefined) $set[key] = value
  }
  assign('firstName', patch.firstName)
  assign('middleName', patch.middleName)
  assign('lastName', patch.lastName)
  assign('preferredName', patch.preferredName)
  assign('dateOfBirth', patch.dateOfBirth)
  assign('nationality', patch.nationality)
  assign('personalEmail', patch.personalEmail)
  assign('workEmail', patch.workEmail)
  assign('personalPhone', patch.personalPhone)
  assign('workPhone', patch.workPhone)
  if (patch.employeeCategory) $set.employeeCategory = patch.employeeCategory
  assign('address', patch.address)
  assign('drivingLicenseNumber', patch.drivingLicenseNumber)
  assign('emiratesId', patch.emiratesId)
  assign('emiratesExpiryDate', patch.emiratesExpiryDate)
  assign('placeOfIssue', patch.placeOfIssue)
  assign('dateOfIssue', patch.dateOfIssue)
  assign('dateOfExpiry', patch.dateOfExpiry)
  assign('bankName', patch.bankName)
  assign('accountName', patch.accountName)
  assign('iban', patch.iban)
  assign('wpsPersonId', patch.wpsPersonId)
  assign('labourCardNumber', patch.labourCardNumber)
  assign('labourCardExpiryDate', patch.labourCardExpiryDate)
  assign('passportNumber', patch.passportNumber)
  assign('passportExpiryDate', patch.passportExpiryDate)
  assign('visaNumber', patch.visaNumber)
  assign('visaExpiryDate', patch.visaExpiryDate)
  assign('drivingLicenseExpiryDate', patch.drivingLicenseExpiryDate)
  assign('costCenter', patch.costCenter)
  assign('employmentContractNumber', patch.employmentContractNumber)
  assign('contractExpiryDate', patch.contractExpiryDate)
  assign('paymentFrequency', patch.paymentFrequency)
  assign('basicSalary', patch.basicSalary)
  assign('allowanceAmount', patch.allowanceAmount)
  assign('compensationEffectiveDate', patch.compensationEffectiveDate)
  assign('holidayCalendarKey', patch.holidayCalendarKey)
  if (patch.compensationStructureId !== undefined) {
    if (patch.compensationStructureId === null) $unset.compensationStructureId = 1
    else $set.compensationStructureId = toObjectId(patch.compensationStructureId)
  }
  if (patch.workScheduleId !== undefined) {
    if (patch.workScheduleId === null) $unset.workScheduleId = 1
    else $set.workScheduleId = toObjectId(patch.workScheduleId)
  }
  if (patch.shiftDefinitionId !== undefined) {
    if (patch.shiftDefinitionId === null) $unset.shiftDefinitionId = 1
    else $set.shiftDefinitionId = toObjectId(patch.shiftDefinitionId)
  }
  if (patch.leavePolicyId !== undefined) {
    if (patch.leavePolicyId === null) $unset.leavePolicyId = 1
    else $set.leavePolicyId = toObjectId(patch.leavePolicyId)
  }
  if (patch.commissionPlanId !== undefined) {
    if (patch.commissionPlanId === null) $unset.commissionPlanId = 1
    else $set.commissionPlanId = toObjectId(patch.commissionPlanId)
  }
  if (patch.status) $set.status = patch.status
  if (patch.employmentType) $set.employmentType = patch.employmentType
  assign('jobTitle', patch.jobTitle)
  if (patch.departmentId !== undefined) {
    if (patch.departmentId === null) $unset.departmentId = 1
    else $set.departmentId = toObjectId(patch.departmentId)
  }
  if (patch.positionId !== undefined) {
    if (patch.positionId === null) $unset.positionId = 1
    else $set.positionId = toObjectId(patch.positionId)
  }
  if (patch.managerEmployeeId !== undefined) {
    if (patch.managerEmployeeId === null) $unset.managerEmployeeId = 1
    else $set.managerEmployeeId = toObjectId(patch.managerEmployeeId)
  }
  if (patch.userId !== undefined) {
    if (patch.userId === null) $unset.userId = 1
    else $set.userId = toObjectId(patch.userId)
  }
  if (patch.moduleAccess !== undefined) $set.moduleAccess = patch.moduleAccess
  assign('hireDate', patch.hireDate)
  assign('probationStartsAt', patch.probationStartsAt)
  assign('probationEndsAt', patch.probationEndsAt)
  assign('employmentStartsAt', patch.employmentStartsAt)
  assign('employmentEndsAt', patch.employmentEndsAt)
  if (patch.legalEntityId) $set.legalEntityId = toObjectId(patch.legalEntityId)
  if (patch.branchId) $set.branchId = toObjectId(patch.branchId)
  if (patch.addresses) $set.addresses = patch.addresses
  if (patch.emergencyContacts) $set.emergencyContacts = patch.emergencyContacts
  assign('notes', patch.notes)
  if (patch.updatedBy) $set.updatedBy = toObjectId(patch.updatedBy)

  const update: Record<string, unknown> = {}
  if (Object.keys($set).length) update.$set = $set
  if (Object.keys($unset).length) update.$unset = $unset
  if (!Object.keys(update).length) return findEmployeeById(id)

  const doc = await Employee.findOneAndUpdate({ _id: objectId, deletedAt: null }, update, { new: true }).lean()
  return doc ? toEmployee(doc as LeanDoc) : null
}

export async function softDeleteEmployee(
  id: string,
  organizationId: string,
  deletedBy: string,
): Promise<EmployeeRecord | null> {
  const objectId = toObjectId(id)
  const orgId = toObjectId(organizationId)
  const actorId = toObjectId(deletedBy)
  if (!objectId || !orgId || !actorId) return null
  const now = new Date()
  const doc = await Employee.findOneAndUpdate(
    { _id: objectId, organizationId: orgId, deletedAt: null },
    {
      $set: {
        deletedAt: now,
        deletedBy: actorId,
        status: EMPLOYMENT_STATUSES.TERMINATED,
        employmentEndsAt: now,
        updatedBy: actorId,
      },
    },
    { new: true },
  ).lean()
  return doc ? toEmployee(doc as LeanDoc) : null
}

export async function countEmployeesByStatus(organizationId: string, branchIds?: string[]) {
  const orgId = toObjectId(organizationId)
  if (!orgId) return {} as Record<string, number>
  const match: FilterQuery<unknown> = { organizationId: orgId, deletedAt: null }
  if (branchIds?.length) {
    match.branchId = { $in: branchIds.map((id) => toObjectId(id)).filter(Boolean) }
  }
  const rows = await Employee.aggregate<{ _id: string; count: number }>([
    { $match: match },
    { $group: { _id: '$status', count: { $sum: 1 } } },
  ])
  return Object.fromEntries(rows.map((row) => [row._id, row.count]))
}

export async function countEmployeesGrouped(
  organizationId: string,
  field: 'departmentId' | 'branchId' | 'employmentType',
  branchIds?: string[],
) {
  const orgId = toObjectId(organizationId)
  if (!orgId) return [] as Array<{ key: string; count: number }>
  const match: FilterQuery<unknown> = {
    organizationId: orgId,
    status: {
      $in: [
        EMPLOYMENT_STATUSES.ACTIVE,
        EMPLOYMENT_STATUSES.PROBATION,
        EMPLOYMENT_STATUSES.CONFIRMED,
        EMPLOYMENT_STATUSES.ON_LEAVE,
      ],
    },
    deletedAt: null,
  }
  if (branchIds?.length) {
    match.branchId = { $in: branchIds.map((id) => toObjectId(id)).filter(Boolean) }
  }
  const rows = await Employee.aggregate<{ _id: unknown; count: number }>([
    { $match: match },
    { $group: { _id: `$${field}`, count: { $sum: 1 } } },
  ])
  return rows.map((row) => ({
    key: row._id == null ? 'unassigned' : sid(row._id),
    count: row.count,
  }))
}

export async function findDepartmentById(id: string): Promise<DepartmentRecord | null> {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const doc = await HrDepartment.findById(objectId).lean()
  return doc ? toDepartment(doc as LeanDoc) : null
}

export async function listDepartments(input: {
  organizationId: string
  legalEntityId?: string
  status?: HrEntityStatus
  search?: string
  skip: number
  take: number
}): Promise<{ items: DepartmentRecord[]; total: number }> {
  const orgId = toObjectId(input.organizationId)
  if (!orgId) return { items: [], total: 0 }
  const filter: FilterQuery<unknown> = { organizationId: orgId }
  if (input.legalEntityId) filter.legalEntityId = toObjectId(input.legalEntityId)
  if (input.status) filter.status = input.status
  if (input.search?.trim()) {
    const q = input.search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    filter.$or = [{ name: new RegExp(q, 'i') }, { code: new RegExp(q, 'i') }]
  }
  const [items, total] = await Promise.all([
    HrDepartment.find(filter).sort({ name: 1 }).skip(input.skip).limit(input.take).lean(),
    HrDepartment.countDocuments(filter),
  ])
  return { items: items.map((doc) => toDepartment(doc as LeanDoc)), total }
}

export async function insertDepartment(
  input: Omit<DepartmentRecord, 'id' | 'createdAt' | 'updatedAt'>,
): Promise<DepartmentRecord> {
  const doc = await HrDepartment.create({
    ...input,
    organizationId: toObjectId(input.organizationId),
    legalEntityId: toObjectId(input.legalEntityId),
    branchId: oid(input.branchId),
    managerEmployeeId: oid(input.managerEmployeeId),
    createdBy: toObjectId(input.createdBy),
    code: input.code.toUpperCase(),
  })
  return toDepartment(doc.toObject() as LeanDoc)
}

export async function updateDepartment(
  id: string,
  patch: Partial<{
    name: string
    description: string | null
    branchId: string | null
    managerEmployeeId: string | null
    status: HrEntityStatus
  }>,
): Promise<DepartmentRecord | null> {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const $set: Record<string, unknown> = {}
  const $unset: Record<string, 1> = {}
  if (patch.name) $set.name = patch.name
  if (patch.description === null) $unset.description = 1
  else if (patch.description !== undefined) $set.description = patch.description
  if (patch.branchId === null) $unset.branchId = 1
  else if (patch.branchId) $set.branchId = toObjectId(patch.branchId)
  if (patch.managerEmployeeId === null) $unset.managerEmployeeId = 1
  else if (patch.managerEmployeeId) $set.managerEmployeeId = toObjectId(patch.managerEmployeeId)
  if (patch.status) $set.status = patch.status
  const update: Record<string, unknown> = {}
  if (Object.keys($set).length) update.$set = $set
  if (Object.keys($unset).length) update.$unset = $unset
  const doc = await HrDepartment.findByIdAndUpdate(objectId, update, { new: true }).lean()
  return doc ? toDepartment(doc as LeanDoc) : null
}

export async function countEmployeesInDepartment(departmentId: string): Promise<number> {
  const id = toObjectId(departmentId)
  if (!id) return 0
  return Employee.countDocuments({ departmentId: id, deletedAt: null })
}

export async function findPositionById(id: string): Promise<PositionRecord | null> {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const doc = await HrPosition.findById(objectId).lean()
  return doc ? toPosition(doc as LeanDoc) : null
}

export async function listPositions(input: {
  organizationId: string
  legalEntityId?: string
  departmentId?: string
  status?: HrEntityStatus
  search?: string
  skip: number
  take: number
}): Promise<{ items: PositionRecord[]; total: number }> {
  const orgId = toObjectId(input.organizationId)
  if (!orgId) return { items: [], total: 0 }
  const filter: FilterQuery<unknown> = { organizationId: orgId }
  if (input.legalEntityId) filter.legalEntityId = toObjectId(input.legalEntityId)
  if (input.departmentId) filter.departmentId = toObjectId(input.departmentId)
  if (input.status) filter.status = input.status
  if (input.search?.trim()) {
    const q = input.search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    filter.$or = [{ name: new RegExp(q, 'i') }, { code: new RegExp(q, 'i') }]
  }
  const [items, total] = await Promise.all([
    HrPosition.find(filter).sort({ name: 1 }).skip(input.skip).limit(input.take).lean(),
    HrPosition.countDocuments(filter),
  ])
  return { items: items.map((doc) => toPosition(doc as LeanDoc)), total }
}

export async function insertPosition(
  input: Omit<PositionRecord, 'id' | 'createdAt' | 'updatedAt'>,
): Promise<PositionRecord> {
  const doc = await HrPosition.create({
    ...input,
    organizationId: toObjectId(input.organizationId),
    legalEntityId: toObjectId(input.legalEntityId),
    departmentId: oid(input.departmentId),
    createdBy: toObjectId(input.createdBy),
    code: input.code.toUpperCase(),
  })
  return toPosition(doc.toObject() as LeanDoc)
}

export async function updatePosition(
  id: string,
  patch: Partial<{
    name: string
    description: string | null
    departmentId: string | null
    status: HrEntityStatus
  }>,
): Promise<PositionRecord | null> {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const $set: Record<string, unknown> = {}
  const $unset: Record<string, 1> = {}
  if (patch.name) $set.name = patch.name
  if (patch.description === null) $unset.description = 1
  else if (patch.description !== undefined) $set.description = patch.description
  if (patch.departmentId === null) $unset.departmentId = 1
  else if (patch.departmentId) $set.departmentId = toObjectId(patch.departmentId)
  if (patch.status) $set.status = patch.status
  const update: Record<string, unknown> = {}
  if (Object.keys($set).length) update.$set = $set
  if (Object.keys($unset).length) update.$unset = $unset
  const doc = await HrPosition.findByIdAndUpdate(objectId, update, { new: true }).lean()
  return doc ? toPosition(doc as LeanDoc) : null
}

export async function countEmployeesInPosition(positionId: string): Promise<number> {
  const id = toObjectId(positionId)
  if (!id) return 0
  return Employee.countDocuments({ positionId: id, deletedAt: null })
}

export async function insertHistory(
  input: Omit<HrHistoryRecord, 'id' | 'createdAt'>,
): Promise<HrHistoryRecord> {
  const doc = await HrEmployeeHistory.create({
    ...input,
    organizationId: toObjectId(input.organizationId),
    employeeId: toObjectId(input.employeeId),
    changedBy: toObjectId(input.changedBy),
  })
  return toHistory(doc.toObject() as LeanDoc)
}

export async function listHistory(input: {
  organizationId: string
  employeeId: string
  skip: number
  take: number
}): Promise<{ items: HrHistoryRecord[]; total: number }> {
  const orgId = toObjectId(input.organizationId)
  const employeeId = toObjectId(input.employeeId)
  if (!orgId || !employeeId) return { items: [], total: 0 }
  const filter = { organizationId: orgId, employeeId }
  const [items, total] = await Promise.all([
    HrEmployeeHistory.find(filter).sort({ createdAt: -1 }).skip(input.skip).limit(input.take).lean(),
    HrEmployeeHistory.countDocuments(filter),
  ])
  return { items: items.map((doc) => toHistory(doc as LeanDoc)), total }
}

export type HrSalaryRevisionRecord = {
  id: string
  organizationId: string
  employeeId: string
  previousSalary?: string
  newSalary: string
  previousAllowance?: string
  newAllowance?: string
  effectiveAt: Date
  reason: string
  approvedBy: string
  approvedAt: Date
  changedBy: string
  createdAt: Date
}

export type HrDocumentAccessRecord = {
  id: string
  organizationId: string
  employeeId: string
  documentId: string
  action: string
  accessedBy: string
  createdAt: Date
}

export type HrDisciplinaryRecord = {
  id: string
  organizationId: string
  employeeId: string
  incidentOn: Date
  category: string
  summary: string
  actionTaken?: string
  createdBy: string
  createdAt: Date
}

function sidSafe(value: unknown) {
  return value && typeof value === 'object' && 'toString' in (value as object)
    ? String((value as { toString(): string }).toString())
    : value
      ? String(value)
      : ''
}

export async function insertSalaryRevision(
  input: Omit<HrSalaryRevisionRecord, 'id' | 'createdAt'>,
): Promise<HrSalaryRevisionRecord> {
  const doc = await HrSalaryRevision.create({
    ...input,
    organizationId: toObjectId(input.organizationId),
    employeeId: toObjectId(input.employeeId),
    approvedBy: toObjectId(input.approvedBy),
    changedBy: toObjectId(input.changedBy),
  })
  const row = doc.toObject() as LeanDoc
  return {
    id: row._id.toString(),
    organizationId: sidSafe(row.organizationId),
    employeeId: sidSafe(row.employeeId),
    previousSalary: row.previousSalary ? String(row.previousSalary) : undefined,
    newSalary: String(row.newSalary),
    previousAllowance: row.previousAllowance ? String(row.previousAllowance) : undefined,
    newAllowance: row.newAllowance ? String(row.newAllowance) : undefined,
    effectiveAt: new Date(String(row.effectiveAt)),
    reason: String(row.reason),
    approvedBy: sidSafe(row.approvedBy),
    approvedAt: new Date(String(row.approvedAt)),
    changedBy: sidSafe(row.changedBy),
    createdAt: new Date(String(row.createdAt)),
  }
}

export async function listSalaryRevisions(input: {
  organizationId: string
  employeeId: string
  skip: number
  take: number
}): Promise<{ items: HrSalaryRevisionRecord[]; total: number }> {
  const orgId = toObjectId(input.organizationId)
  const employeeId = toObjectId(input.employeeId)
  if (!orgId || !employeeId) return { items: [], total: 0 }
  const filter = { organizationId: orgId, employeeId }
  const [items, total] = await Promise.all([
    HrSalaryRevision.find(filter).sort({ effectiveAt: -1, createdAt: -1 }).skip(input.skip).limit(input.take).lean(),
    HrSalaryRevision.countDocuments(filter),
  ])
  return {
    items: items.map((doc) => {
      const row = doc as LeanDoc
      return {
        id: row._id.toString(),
        organizationId: sidSafe(row.organizationId),
        employeeId: sidSafe(row.employeeId),
        previousSalary: row.previousSalary ? String(row.previousSalary) : undefined,
        newSalary: String(row.newSalary),
        previousAllowance: row.previousAllowance ? String(row.previousAllowance) : undefined,
        newAllowance: row.newAllowance ? String(row.newAllowance) : undefined,
        effectiveAt: new Date(String(row.effectiveAt)),
        reason: String(row.reason),
        approvedBy: sidSafe(row.approvedBy),
        approvedAt: new Date(String(row.approvedAt)),
        changedBy: sidSafe(row.changedBy),
        createdAt: new Date(String(row.createdAt)),
      }
    }),
    total,
  }
}

export async function insertDocumentAccess(input: {
  organizationId: string
  employeeId: string
  documentId: string
  action: string
  accessedBy: string
}): Promise<HrDocumentAccessRecord> {
  const doc = await HrDocumentAccess.create({
    organizationId: toObjectId(input.organizationId),
    employeeId: toObjectId(input.employeeId),
    documentId: toObjectId(input.documentId),
    action: input.action,
    accessedBy: toObjectId(input.accessedBy),
  })
  const row = doc.toObject() as LeanDoc
  return {
    id: row._id.toString(),
    organizationId: sidSafe(row.organizationId),
    employeeId: sidSafe(row.employeeId),
    documentId: sidSafe(row.documentId),
    action: String(row.action),
    accessedBy: sidSafe(row.accessedBy),
    createdAt: new Date(String(row.createdAt)),
  }
}

export async function listDocumentAccess(input: {
  organizationId: string
  employeeId: string
  skip: number
  take: number
}): Promise<{ items: HrDocumentAccessRecord[]; total: number }> {
  const orgId = toObjectId(input.organizationId)
  const employeeId = toObjectId(input.employeeId)
  if (!orgId || !employeeId) return { items: [], total: 0 }
  const filter = { organizationId: orgId, employeeId }
  const [items, total] = await Promise.all([
    HrDocumentAccess.find(filter).sort({ createdAt: -1 }).skip(input.skip).limit(input.take).lean(),
    HrDocumentAccess.countDocuments(filter),
  ])
  return {
    items: items.map((doc) => {
      const row = doc as LeanDoc
      return {
        id: row._id.toString(),
        organizationId: sidSafe(row.organizationId),
        employeeId: sidSafe(row.employeeId),
        documentId: sidSafe(row.documentId),
        action: String(row.action),
        accessedBy: sidSafe(row.accessedBy),
        createdAt: new Date(String(row.createdAt)),
      }
    }),
    total,
  }
}

export async function insertDisciplinaryRecord(
  input: Omit<HrDisciplinaryRecord, 'id' | 'createdAt'>,
): Promise<HrDisciplinaryRecord> {
  const doc = await HrDisciplinaryRecord.create({
    ...input,
    organizationId: toObjectId(input.organizationId),
    employeeId: toObjectId(input.employeeId),
    createdBy: toObjectId(input.createdBy),
  })
  const row = doc.toObject() as LeanDoc
  return {
    id: row._id.toString(),
    organizationId: sidSafe(row.organizationId),
    employeeId: sidSafe(row.employeeId),
    incidentOn: new Date(String(row.incidentOn)),
    category: String(row.category),
    summary: String(row.summary),
    actionTaken: row.actionTaken ? String(row.actionTaken) : undefined,
    createdBy: sidSafe(row.createdBy),
    createdAt: new Date(String(row.createdAt)),
  }
}

export async function listDisciplinaryRecords(input: {
  organizationId: string
  employeeId: string
  skip: number
  take: number
}): Promise<{ items: HrDisciplinaryRecord[]; total: number }> {
  const orgId = toObjectId(input.organizationId)
  const employeeId = toObjectId(input.employeeId)
  if (!orgId || !employeeId) return { items: [], total: 0 }
  const filter = { organizationId: orgId, employeeId }
  const [items, total] = await Promise.all([
    HrDisciplinaryRecord.find(filter).sort({ incidentOn: -1 }).skip(input.skip).limit(input.take).lean(),
    HrDisciplinaryRecord.countDocuments(filter),
  ])
  return {
    items: items.map((doc) => {
      const row = doc as LeanDoc
      return {
        id: row._id.toString(),
        organizationId: sidSafe(row.organizationId),
        employeeId: sidSafe(row.employeeId),
        incidentOn: new Date(String(row.incidentOn)),
        category: String(row.category),
        summary: String(row.summary),
        actionTaken: row.actionTaken ? String(row.actionTaken) : undefined,
        createdBy: sidSafe(row.createdBy),
        createdAt: new Date(String(row.createdAt)),
      }
    }),
    total,
  }
}

export async function insertDocument(
  input: Omit<HrDocumentRecord, 'id' | 'createdAt' | 'updatedAt'>,
): Promise<HrDocumentRecord> {
  const doc = await HrEmployeeDocument.create({
    ...input,
    organizationId: toObjectId(input.organizationId),
    employeeId: toObjectId(input.employeeId),
    uploadedBy: toObjectId(input.uploadedBy),
  })
  return toDocument(doc.toObject() as LeanDoc)
}

export async function findDocumentById(id: string): Promise<HrDocumentRecord | null> {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const doc = await HrEmployeeDocument.findById(objectId).lean()
  return doc ? toDocument(doc as LeanDoc) : null
}

export async function listDocuments(input: {
  organizationId: string
  employeeId: string
  status?: HrDocumentStatus
  skip: number
  take: number
}): Promise<{ items: HrDocumentRecord[]; total: number }> {
  const orgId = toObjectId(input.organizationId)
  const employeeId = toObjectId(input.employeeId)
  if (!orgId || !employeeId) return { items: [], total: 0 }
  const filter: FilterQuery<unknown> = { organizationId: orgId, employeeId }
  if (input.status) filter.status = input.status
  const [items, total] = await Promise.all([
    HrEmployeeDocument.find(filter).sort({ createdAt: -1 }).skip(input.skip).limit(input.take).lean(),
    HrEmployeeDocument.countDocuments(filter),
  ])
  return { items: items.map((doc) => toDocument(doc as LeanDoc)), total }
}

export async function updateDocument(
  id: string,
  patch: Partial<{
    documentNumber: string | null
    issuedOn: Date | null
    expiresOn: Date | null
    issuingAuthority: string | null
    status: HrDocumentStatus
    notes: string | null
    storageKey: string
    originalFilename: string
    byteSize: number
    mimeType: string
    sha256: string
  }>,
): Promise<HrDocumentRecord | null> {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const $set: Record<string, unknown> = {}
  const $unset: Record<string, 1> = {}
  const assign = (key: string, value: unknown) => {
    if (value === null) $unset[key] = 1
    else if (value !== undefined) $set[key] = value
  }
  assign('documentNumber', patch.documentNumber)
  assign('issuedOn', patch.issuedOn)
  assign('expiresOn', patch.expiresOn)
  assign('issuingAuthority', patch.issuingAuthority)
  assign('notes', patch.notes)
  if (patch.status) $set.status = patch.status
  if (patch.storageKey) $set.storageKey = patch.storageKey
  if (patch.originalFilename) $set.originalFilename = patch.originalFilename
  if (patch.byteSize) $set.byteSize = patch.byteSize
  if (patch.mimeType) $set.mimeType = patch.mimeType
  if (patch.sha256) $set.sha256 = patch.sha256
  const update: Record<string, unknown> = {}
  if (Object.keys($set).length) update.$set = $set
  if (Object.keys($unset).length) update.$unset = $unset
  const doc = await HrEmployeeDocument.findByIdAndUpdate(objectId, update, { new: true }).lean()
  return doc ? toDocument(doc as LeanDoc) : null
}

export async function listExpiringDocuments(input: {
  organizationId: string
  before: Date
  statusIn?: HrDocumentStatus[]
  skip: number
  take: number
}): Promise<{ items: HrDocumentRecord[]; total: number }> {
  const orgId = toObjectId(input.organizationId)
  if (!orgId) return { items: [], total: 0 }
  const filter: FilterQuery<unknown> = {
    organizationId: orgId,
    expiresOn: { $ne: null, $lte: input.before },
    status: { $ne: HR_DOCUMENT_STATUSES.ARCHIVED },
  }
  if (input.statusIn?.length) filter.status = { $in: input.statusIn }
  const [result] = await HrEmployeeDocument.aggregate<{
    items: LeanDoc[]
    total: number
  }>([
    { $match: filter },
    {
      $lookup: {
        from: 'employees',
        localField: 'employeeId',
        foreignField: '_id',
        as: 'employee',
      },
    },
    { $unwind: '$employee' },
    { $match: { 'employee.deletedAt': null } },
    { $project: { employee: 0 } },
    {
      $facet: {
        items: [{ $sort: { expiresOn: 1 } }, { $skip: input.skip }, { $limit: input.take }],
        total: [{ $count: 'count' }],
      },
    },
    {
      $project: {
        items: 1,
        total: { $ifNull: [{ $arrayElemAt: ['$total.count', 0] }, 0] },
      },
    },
  ])
  return {
    items: (result?.items ?? []).map((doc) => toDocument(doc)),
    total: result?.total ?? 0,
  }
}

export async function countDocumentStatuses(organizationId: string) {
  const orgId = toObjectId(organizationId)
  if (!orgId) return {} as Record<string, number>
  const rows = await HrEmployeeDocument.aggregate<{ _id: string; count: number }>([
    {
      $match: {
        organizationId: orgId,
        status: { $ne: HR_DOCUMENT_STATUSES.ARCHIVED },
      },
    },
    {
      $lookup: {
        from: 'employees',
        localField: 'employeeId',
        foreignField: '_id',
        as: 'employee',
      },
    },
    { $unwind: '$employee' },
    { $match: { 'employee.deletedAt': null } },
    { $group: { _id: '$status', count: { $sum: 1 } } },
  ])
  return Object.fromEntries(rows.map((row) => [row._id, row.count]))
}

/** Returns true when the intent was newly inserted (idempotent). */
export async function tryInsertNotificationIntent(input: {
  organizationId: string
  employeeId: string
  documentId?: string
  intentKey: string
  kind: string
  payload?: Record<string, unknown>
}): Promise<boolean> {
  try {
    await HrNotificationIntent.create({
      organizationId: toObjectId(input.organizationId),
      employeeId: toObjectId(input.employeeId),
      documentId: oid(input.documentId),
      intentKey: input.intentKey,
      kind: input.kind,
      payload: input.payload,
    })
    return true
  } catch (error) {
    if ((error as { code?: number }).code === 11000) return false
    throw error
  }
}

export async function listDirectReports(
  organizationId: string,
  managerEmployeeId: string,
): Promise<EmployeeRecord[]> {
  const orgId = toObjectId(organizationId)
  const managerId = toObjectId(managerEmployeeId)
  if (!orgId || !managerId) return []
  const docs = await Employee.find({
    organizationId: orgId,
    managerEmployeeId: managerId,
    deletedAt: null,
  })
    .sort({ lastName: 1, firstName: 1 })
    .lean()
  return docs.map((doc) => toEmployee(doc as LeanDoc))
}

export { HR_ENTITY_STATUSES }
