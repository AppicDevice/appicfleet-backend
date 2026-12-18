import {
  ASSIGNMENT_TYPES,
  CHARGE_KINDS,
  CONTRACT_DOCUMENT_TYPES,
  CONTRACT_STATUSES,
  CONTRACT_TYPES,
  REPLACEMENT_STATUSES,
  SIGNATURE_STATUSES,
  type ContractStatus,
  type ContractType,
} from '../../constants/contracts.js'
import {
  CUSTOMER_PROFILE_TYPES,
  CUSTOMER_STATUSES,
  CUSTOMER_TYPES,
} from '../../constants/customers.js'
import { EMPLOYEE_CATEGORIES, EMPLOYMENT_STATUSES } from '../../constants/hr.js'
import { PERMISSIONS } from '../../constants/permissions.js'
import {
  ASSIGNMENT_STATUSES,
  OWNERSHIP_TYPES,
  PHYSICAL_STATUSES,
  VEHICLE_STATUSES,
  toPublicEnum,
} from '../../constants/vehicles.js'
import { findEmployeeById } from '../../repositories/hr/hr.repository.js'
import { findBookingById, transitionBooking } from '../../repositories/bookings/booking.repository.js'
import {
  acceptTerms,
  allocateContractNumber,
  attachContractKey,
  claimContractKey,
  countContractsByStatusAndType,
  contractIdForKey,
  findContractByBookingId,
  findContractById,
  findExtensionWindow,
  findHandover,
  findReplacementAt,
  findReturn,
  findSignatureByEvent,
  findSignedTerms,
  hashContractRequest,
  insertAmendment,
  insertCharge,
  insertContract,
  insertExtension,
  insertHandover,
  insertReplacement,
  insertReturn,
  insertSignature,
  insertStatusEvent,
  insertTerms,
  latestTerms,
  listAmendments,
  listCharges,
  listContracts,
  listExtensions,
  listReplacements,
  listSettlementsForContract,
  listSignatures,
  listStatusEvents,
  listTerms,
  patchContractClosure,
  releaseContractKey,
  restoreContract as restoreContractRecord,
  purgeFailedContractCreate,
  softDeleteContract,
  supersedeCharge,
  transitionContract,
  updateActiveContract as updateActiveContractRecord,
  updateDraftContract,
  updateDraftTerms,
  type ContractRecord,
  type CustomerSnapshot,
} from '../../repositories/contracts/contract.repository.js'
import { listDeposits } from '../../repositories/finance/finance.repository.js'
import { DEFAULT_CURRENCY, DEPOSIT_STATUSES } from '../../constants/finance.js'
import { recomputeClosureState } from './contract-closure.service.js'
import { listAgreementHistory } from '../../repositories/contracts/contract-agreement-history.repository.js'
import { listContractDamages } from '../../repositories/contracts/contract-damage.repository.js'
import {
  findContractDocumentByType,
  listContractDocuments,
} from '../../repositories/contracts/contract-document.repository.js'
import { findCustomerById } from '../../repositories/customers/customer.repository.js'
import {
  findActiveAssignmentsOverlapping,
  insertVehicleAssignment,
  linkAssignmentToContract,
  listAssignmentsForContract,
  moveAssignmentEnd,
  releaseVehicleAssignment,
  type VehicleAssignmentRecord,
} from '../../repositories/vehicles/vehicle-assignment.repository.js'
import {
  findVehicleById,
  findVehiclesByIds,
  transitionVehicleStatus,
  updateVehicle,
  type VehicleRecord,
} from '../../repositories/vehicles/vehicle.repository.js'
import type { AccessContext, RequestMeta } from '../../types/access.js'
import { conflict, invalidField, notFound } from '../../utils/httpErrors.js'
import { addMoney, isZeroMoney, multiplyMoney, normalizeMoney, percentOfMoney } from '../../utils/money.js'
import {
  computePricing,
  extensionRentalAmount,
  money as formatMoney,
  periodUnits,
  toNumber,
  type RentalPeriod,
} from './contract-pricing.js'
import {
  quoteReplacementBilling,
  resolveOriginalRentalAmount,
  REPLACEMENT_BILLING_METHODS,
  type AdditionalCalcType,
  type ReplacementBillingMethod,
} from './replacement-billing.js'
import { resolvePagination, toPaginated } from '../../utils/pagination.js'
import { BOOKING_STATUSES } from '../../constants/bookings.js'
import type {
  AmendPricingBody,
  ContractStatsQuery,
  CreateContractBody,
  ExtendContractBody,
  HandoverBody,
  ListContractsQuery,
  ReplaceVehicleBody,
  ReturnBody,
  SignatureBody,
  SignatureCallbackBody,
  UpdateContractBody,
} from '../../validations/contract.validation.js'
import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES, recordAuditEvent } from '../audit/audit.service.js'
import {
  assertPermission,
  hasBranchAccess,
  hasPermission,
} from '../authorization/authorization.service.js'
import { loadAccessibleBooking } from '../bookings/booking-access.js'
import { billableDays } from '../bookings/booking-rules.js'
import { canAccessCustomer } from '../customers/customer-access.js'
import { addCustomer, changeCustomer } from '../customers/customer.service.js'
import { decideAssignment } from '../vehicles/availability-rules.js'
import { canTransition as canTransitionVehicleStatus, isNonOperationalStatus } from '../vehicles/status-rules.js'
import { withVehicleLock } from '../vehicles/vehicle-lock.service.js'
import { canAccessContract, isOrganizationWide, loadAccessibleContract, resolveContractOrganization } from './contract-access.js'
// import { quoteContractWindow } from '../../services/contracts/contract-pricing.js'
import {
  canTransition,
  extensionContinuity,
  freezeSnapshot,
  promoteDraftLeaseType,
  requiredCustomerType,
  requiresCustomerSignatureForActivation,
  selectBillableCharges,
} from './contract-rules.js'
import { toContractDetail, toContractResource, type ContractDetail } from './contract.mapper.js'

function assertMove(from: ContractStatus, to: ContractStatus): void {
  if (!canTransition(from, to)) {
    throw invalidField('status', `A contract cannot move from ${toPublicEnum(from)} to ${toPublicEnum(to)}`)
  }
}

function vehicleDisplayName(vehicle: { make?: string; model?: string } | null | undefined): string {
  if (!vehicle) return ''
  return `${vehicle.make ?? ''} ${vehicle.model ?? ''}`.trim()
}

async function requireCustomer(ctx: AccessContext, customerId: string, organizationId: string, type: ContractType) {
  const customer = await findCustomerById(customerId)
  if (!customer || customer.organizationId !== organizationId || !canAccessCustomer(ctx, customer)) {
    throw notFound('Customer was not found.')
  }
  if (customer.blacklisted) {
    throw invalidField('customerId', 'Customer is blacklisted in this organization')
  }
  if (customer.status !== CUSTOMER_STATUSES.ACTIVE) {
    throw invalidField('customerId', 'The customer must be active.')
  }
  const required = requiredCustomerType(type)
  if (required && customer.type !== required) {
    throw invalidField('customerId', `This contract type requires a ${toPublicEnum(required)} customer.`)
  }
  return customer
}

function assertNewCustomerType(type: ContractType, customerType: string): void {
  const required = requiredCustomerType(type)
  if (required && customerType !== required) {
    throw invalidField('newCustomer.type', `This contract type requires a ${toPublicEnum(required)} customer.`)
  }
}

function detailText(details: Record<string, unknown> | undefined, key: string): string {
  const value = details?.[key]
  return typeof value === 'string' ? value.trim() : ''
}

function detailFlag(details: Record<string, unknown> | undefined, key: string): boolean {
  return details?.[key] === true
}

function splitPersonName(name: string): { firstName: string; lastName: string } {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  const first = parts[0] ?? 'Driver'
  if (parts.length <= 1) return { firstName: first, lastName: first }
  return { firstName: first, lastName: parts.slice(1).join(' ') }
}

function parseDateOnly(value: string | undefined): Date | undefined {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined
  const date = new Date(`${value}T00:00:00.000Z`)
  return Number.isNaN(date.getTime()) ? undefined : date
}

/**
 * Persist the contract "additional driver" fields as a standalone customer with profile type DRIVER,
 * and return the customer id to store on the contract.
 */
async function upsertDriverCustomer(
  ctx: AccessContext,
  meta: RequestMeta,
  input: {
    organizationId: string
    branchId: string
    name: string
    phone?: string
    licenseNumber?: string
    licenseExpiresOn?: Date
    existingCustomerId?: string
    dateOfBirth?: Date
    nationality?: string
    identityNumber?: string
    identityExpiresOn?: Date
  },
): Promise<string> {
  const { firstName, lastName } = splitPersonName(input.name)
  if (input.existingCustomerId) {
    const existing = await findCustomerById(input.existingCustomerId)
    if (
      existing &&
      existing.organizationId === input.organizationId &&
      canAccessCustomer(ctx, existing)
    ) {
      await changeCustomer(
        ctx,
        input.existingCustomerId,
        {
          customerType: CUSTOMER_PROFILE_TYPES.DRIVER,
          displayName: input.name,
          phone: input.phone ?? null,
          licenseNumber: input.licenseNumber ?? null,
          licenseExpiresOn: input.licenseExpiresOn ?? null,
          identityNumber: input.identityNumber ?? null,
          identityExpiresOn: input.identityExpiresOn ?? null,
          individual: {
            firstName,
            lastName,
            dateOfBirth: input.dateOfBirth ?? undefined,
            nationality: input.nationality ?? undefined,
          },
        },
        meta,
      )
      return input.existingCustomerId
    }
  }
  const created = await addCustomer(
    ctx,
    {
      organizationId: input.organizationId,
      branchId: input.branchId,
      type: CUSTOMER_TYPES.INDIVIDUAL,
      customerType: CUSTOMER_PROFILE_TYPES.DRIVER,
      displayName: input.name,
      phone: input.phone,
      licenseNumber: input.licenseNumber,
      licenseExpiresOn: input.licenseExpiresOn,
      identityNumber: input.identityNumber,
      identityExpiresOn: input.identityExpiresOn,
      individual: {
        firstName,
        lastName,
        dateOfBirth: input.dateOfBirth,
        nationality: input.nationality,
      },
    },
    meta,
  )
  return created.id
}

async function resolveAdditionalDriverCustomer(
  ctx: AccessContext,
  meta: RequestMeta,
  input: {
    organizationId: string
    branchId: string
    details?: Record<string, unknown>
    existingCustomerId?: string
  },
): Promise<{ customerId?: string; details: Record<string, unknown> | undefined }> {
  const {
    readAdditionalDrivers,
    syncLegacyAdditionalDriverFields,
  } = await import('./contract-parties.js')

  let details = input.details ? { ...input.details } : undefined
  if (!details) return { customerId: undefined, details }

  let rows = readAdditionalDrivers(details)
  if (!rows.length) {
    details = syncLegacyAdditionalDriverFields({
      ...details,
      addDriver: false,
      additionalDrivers: [],
    })
    return { customerId: undefined, details }
  }

  const seenNames = new Set<string>()
  const nextRows = []
  for (const row of rows) {
    const name = String(row.name ?? '').trim()
    if (!name) {
      throw invalidField('details.additionalDrivers', 'Enter each additional driver name.')
    }
    const nameKey = name.toLowerCase()
    if (seenNames.has(nameKey)) {
      throw invalidField('details.additionalDrivers', 'Duplicate additional drivers are not allowed.')
    }
    seenNames.add(nameKey)
    const customerId = await upsertDriverCustomer(ctx, meta, {
      organizationId: input.organizationId,
      branchId: input.branchId,
      name,
      phone: row.mobile || undefined,
      licenseNumber: row.licenseNumber || undefined,
      licenseExpiresOn: parseDateOnly(row.licenseExpiry || undefined),
      existingCustomerId: row.customerId || undefined,
      dateOfBirth: parseDateOnly(row.dob || undefined),
      nationality: row.nationality || undefined,
      identityNumber: row.idNumber || undefined,
      identityExpiresOn: parseDateOnly(row.idExpiry || undefined),
    })
    nextRows.push({ ...row, customerId, name })
  }

  details.additionalDrivers = nextRows
  details = syncLegacyAdditionalDriverFields(details)
  // Prefer contract-level FK when caller passed an existing id that still matches first row.
  const firstId = nextRows[0]?.customerId || input.existingCustomerId
  if (firstId) details.additionalDriverCustomerId = firstId
  return { customerId: firstId, details }
}

async function resolvePrimaryDriverCustomer(
  ctx: AccessContext,
  meta: RequestMeta,
  input: {
    organizationId: string
    branchId: string
    details?: Record<string, unknown>
    hirerCustomerId?: string
  },
): Promise<{ details: Record<string, unknown> | undefined }> {
  const { isHirerActingAsDriver } = await import('./contract-parties.js')
  const details = input.details ? { ...input.details } : undefined
  if (!details) return { details }

  if (detailFlag(details, 'chauffeur') || isHirerActingAsDriver(details)) {
    if (isHirerActingAsDriver(details) && input.hirerCustomerId) {
      details.primaryDriverCustomerId = input.hirerCustomerId
      details.hirerActingAsDriver = true
    }
    if (isHirerActingAsDriver(details)) {
      details.drvName = detailText(details, 'custName') || details.drvName
      details.drvMobile = detailText(details, 'custMobile') || details.drvMobile
      details.drvDob = detailText(details, 'custDob') || details.drvDob
      details.drvNationality = detailText(details, 'custNationality') || details.drvNationality
      details.drvIdNumber = detailText(details, 'custIdNumber') || details.drvIdNumber
      details.drvIdExpiry = detailText(details, 'custIdExpiry') || details.drvIdExpiry
      details.drvLicenseNumber = detailText(details, 'custLicenseNumber') || details.drvLicenseNumber
      details.drvLicenseIssue = detailText(details, 'custLicenseIssue') || details.drvLicenseIssue
      details.drvLicenseExpiry = detailText(details, 'custLicenseExpiry') || details.drvLicenseExpiry
    }
    return { details }
  }

  details.hirerActingAsDriver = false
  const name = detailText(details, 'drvName')
  if (!name) {
    throw invalidField('details.drvName', 'Enter the primary driver name, or mark Hirer Acting as Driver.')
  }
  if (input.hirerCustomerId && detailText(details, 'primaryDriverCustomerId') === input.hirerCustomerId) {
    // Same person as hirer — force acting-as-driver to avoid duplicate associations.
    details.hirerActingAsDriver = true
    details.primaryDriverCustomerId = input.hirerCustomerId
    return { details }
  }

  const customerId = await upsertDriverCustomer(ctx, meta, {
    organizationId: input.organizationId,
    branchId: input.branchId,
    name,
    phone: detailText(details, 'drvMobile') || undefined,
    licenseNumber: detailText(details, 'drvLicenseNumber') || undefined,
    licenseExpiresOn: parseDateOnly(detailText(details, 'drvLicenseExpiry') || undefined),
    existingCustomerId: detailText(details, 'primaryDriverCustomerId') || undefined,
    dateOfBirth: parseDateOnly(detailText(details, 'drvDob') || undefined),
    nationality: detailText(details, 'drvNationality') || undefined,
    identityNumber: detailText(details, 'drvIdNumber') || undefined,
    identityExpiresOn: parseDateOnly(detailText(details, 'drvIdExpiry') || undefined),
  })
  details.primaryDriverCustomerId = customerId
  return { details }
}

async function resolveStaffDriverEmployee(
  organizationId: string,
  details?: Record<string, unknown>,
  existingEmployeeId?: string,
): Promise<{ employeeId?: string; details: Record<string, unknown> | undefined }> {
  const nextDetails = details ? { ...details } : undefined
  const raw =
    detailText(nextDetails, 'staffDriver') ||
    detailText(nextDetails, 'staffDriverEmployeeId') ||
    existingEmployeeId ||
    ''
  if (!raw) {
    if (nextDetails) {
      nextDetails.staffDriver = ''
      nextDetails.staffDriverEmployeeId = ''
      nextDetails.staffDriverName = ''
    }
    return { employeeId: undefined, details: nextDetails }
  }

  const employee = await findEmployeeById(raw)
  if (!employee || employee.organizationId !== organizationId) {
    // Legacy free-text names are not employee ids — keep a label snapshot, clear the FK.
    if (!/^[a-f\d]{24}$/i.test(raw)) {
      if (nextDetails) {
        nextDetails.staffDriverName = nextDetails.staffDriverName || raw
        nextDetails.staffDriver = ''
        nextDetails.staffDriverEmployeeId = ''
      }
      return { employeeId: undefined, details: nextDetails }
    }
    throw invalidField('details.staffDriver', 'Choose a staff driver from employees.')
  }
  if (employee.employeeCategory !== EMPLOYEE_CATEGORIES.DRIVER) {
    throw invalidField('details.staffDriver', 'The selected employee must be a driver.')
  }
  if (employee.status !== EMPLOYMENT_STATUSES.ACTIVE) {
    throw invalidField('details.staffDriver', 'The selected staff driver must be active.')
  }

  const displayName = [employee.firstName, employee.middleName, employee.lastName]
    .map((part) => (typeof part === 'string' ? part.trim() : ''))
    .filter(Boolean)
    .join(' ')
  if (nextDetails) {
    nextDetails.staffDriver = employee.id
    nextDetails.staffDriverEmployeeId = employee.id
    nextDetails.staffDriverName = displayName
  }
  return { employeeId: employee.id, details: nextDetails }
}

async function linkContractDrivers(
  ctx: AccessContext,
  meta: RequestMeta,
  input: {
    organizationId: string
    branchId: string
    details?: Record<string, unknown>
    hirerCustomerId?: string
    existingAdditionalDriverCustomerId?: string
    existingStaffDriverEmployeeId?: string
  },
): Promise<{
  details?: Record<string, unknown>
  additionalDriverCustomerId?: string | null
  staffDriverEmployeeId?: string | null
  primaryDriverName?: string
}> {
  const primary = await resolvePrimaryDriverCustomer(ctx, meta, {
    organizationId: input.organizationId,
    branchId: input.branchId,
    details: input.details,
    hirerCustomerId: input.hirerCustomerId,
  })
  const additional = await resolveAdditionalDriverCustomer(ctx, meta, {
    organizationId: input.organizationId,
    branchId: input.branchId,
    details: primary.details,
    existingCustomerId: input.existingAdditionalDriverCustomerId,
  })
  const staff = await resolveStaffDriverEmployee(
    input.organizationId,
    additional.details,
    input.existingStaffDriverEmployeeId,
  )
  const { resolvePrimaryDriverName } = await import('./contract-parties.js')
  const primaryDriverName = resolvePrimaryDriverName({
    details: staff.details,
    hirerName: detailText(staff.details, 'custName') || undefined,
    staffDriverName: detailText(staff.details, 'staffDriverName') || undefined,
  })
  return {
    details: staff.details,
    additionalDriverCustomerId: additional.customerId ?? null,
    staffDriverEmployeeId: staff.employeeId ?? null,
    primaryDriverName: primaryDriverName || undefined,
  }
}

/** Immutable party snapshot at issuance — never overwrite once sealed. */
async function sealPartySnapshot(contract: ContractRecord): Promise<ContractRecord> {
  const details = (contract.details ?? {}) as Record<string, unknown>
  if (details.partySnapshot && typeof details.partySnapshot === 'object') return contract
  const { buildPartySnapshot } = await import('./contract-parties.js')
  const partySnapshot = buildPartySnapshot({
    details,
    hirerName: contract.customerSnapshot?.displayName,
    staffDriverName: detailText(details, 'staffDriverName') || undefined,
  })
  const saved = await updateActiveContractRecord(contract.id, contract.organizationId, {
    details: { ...details, partySnapshot },
  })
  return saved ?? contract
}

async function requireVehicle(ctx: AccessContext, vehicleId: string, organizationId: string, type: ContractType) {
  const vehicle = await findVehicleById(vehicleId)
  if (!vehicle || vehicle.organizationId !== organizationId || !canAccessContract(ctx, {
    organizationId: vehicle.organizationId,
    branchId: vehicle.branchId,
    legalEntityId: vehicle.legalEntityId,
  } as ContractRecord)) {
    throw notFound('Vehicle was not found.')
  }
  if (type === CONTRACT_TYPES.BORROW && vehicle.ownershipType !== OWNERSHIP_TYPES.BORROWED) {
    throw invalidField('vehicleId', 'A borrow contract requires a borrowed vehicle.')
  }
  return vehicle
}

function snapshotOf(customer: {
  customerNumber: string
  displayName: string
  type: string
  email?: string
  phone?: string
  corporate?: { legalName?: string }
}): CustomerSnapshot {
  return freezeSnapshot({
    customerNumber: customer.customerNumber,
    displayName: customer.displayName,
    type: customer.type,
    email: customer.email,
    phone: customer.phone,
    companyName: customer.corporate?.legalName,
  })
}

async function writeHistory(
  contract: ContractRecord,
  from: ContractStatus | undefined,
  to: ContractStatus,
  reason: string | undefined,
  actorUserId: string,
) {
  if (from === to) return
  await insertStatusEvent({
    contractId: contract.id,
    organizationId: contract.organizationId,
    branchId: contract.branchId,
    fromStatus: from,
    toStatus: to,
    reason,
    actorUserId,
  })
}

async function audit(
  action: (typeof AUDIT_ACTIONS)[keyof typeof AUDIT_ACTIONS],
  contract: ContractRecord,
  actorUserId: string | undefined,
  meta: RequestMeta | undefined,
  metadata: Record<string, unknown>,
) {
  await recordAuditEvent({
    action,
    entityType: AUDIT_ENTITY_TYPES.CONTRACT,
    entityId: contract.id,
    actorUserId,
    organizationId: contract.organizationId,
    branchId: contract.branchId,
    metadata,
    meta,
  })
}

function openAssignment(rows: VehicleAssignmentRecord[]): VehicleAssignmentRecord | undefined {
  return rows
    .filter((row) => row.status === ASSIGNMENT_STATUSES.ACTIVE)
    .sort((a, b) => b.startsAt.getTime() - a.startsAt.getTime())[0]
}

async function assertVehicleWindowAvailable(
  vehicle: VehicleRecord,
  startsAt: Date,
  endsAt: Date,
  contractId?: string,
): Promise<void> {
  if (isNonOperationalStatus(vehicle.status)) {
    throw conflict(`Vehicle is ${toPublicEnum(vehicle.status)} and cannot be assigned.`)
  }
  const overlapping = (
    await findActiveAssignmentsOverlapping(vehicle.id, vehicle.organizationId, startsAt, endsAt)
  ).filter((assignment) => assignment.contractId !== contractId)
  if (!decideAssignment(overlapping, { startsAt, endsAt }).accepted) {
    throw conflict('That vehicle is no longer available for this period.')
  }
}

async function detail(contract: ContractRecord): Promise<ContractDetail> {
  const [assignments, charges, terms, signatures, extensions, replacements, amendments, handover, vehicleReturn, history, documents, damages, agreementHistory, settlements, liveVehicle] =
    await Promise.all([
      listAssignmentsForContract(contract.id, contract.organizationId),
      listCharges(contract.id),
      listTerms(contract.id),
      listSignatures(contract.id),
      listExtensions(contract.id),
      listReplacements(contract.id),
      listAmendments(contract.id),
      findHandover(contract.id),
      findReturn(contract.id),
      listStatusEvents(contract.id),
      listContractDocuments(contract.id, contract.organizationId),
      listContractDamages(contract.id, contract.organizationId),
      listAgreementHistory(contract.id, contract.organizationId),
      listSettlementsForContract(contract.id),
      !contract.currentVehicleName && contract.currentVehicleId
        ? findVehicleById(contract.currentVehicleId, { includeDeleted: true })
        : Promise.resolve(null),
    ])
  const enriched =
    contract.currentVehicleName || !liveVehicle
      ? contract
      : { ...contract, currentVehicleName: vehicleDisplayName(liveVehicle) }
  return toContractDetail({
    contract: enriched,
    assignments,
    charges,
    terms,
    signatures,
    extensions,
    replacements,
    amendments,
    handover,
    vehicleReturn,
    history,
    settlements,
    documents,
    damages,
    agreementHistory: agreementHistory.map((row) => ({
      id: row.id,
      reason: row.reason,
      originalFilename: row.originalFilename,
      byteSize: row.byteSize,
      mimeType: row.mimeType,
      createdAt: row.createdAt.toISOString(),
    })),
  })
}

export async function listContractDirectory(ctx: AccessContext, query: ListContractsQuery) {
  assertPermission(ctx, PERMISSIONS.CONTRACT_VIEW)
  const organizationId = resolveContractOrganization(ctx, query.organizationId)
  if (query.branchId && !hasBranchAccess(ctx, query.branchId, organizationId)) {
    throw notFound('Branch was not found.')
  }
  const orgWide = isOrganizationWide(ctx)
  const pagination = resolvePagination(query)
  const page = await listContracts({
    organizationId,
    branchIds: orgWide ? undefined : [...ctx.branchIds],
    legalEntityIds: !orgWide && ctx.legalEntityIds.length > 0 ? [...ctx.legalEntityIds] : undefined,
    skip: pagination.skip,
    take: pagination.take,
    search: query.search,
    status: query.status,
    type: query.type,
    branchId: query.branchId,
    customerId: query.customerId,
    vehicleId: query.vehicleId,
    plate: query.plate,
    startsFrom: query.startsFrom,
    startsTo: query.startsTo,
    activeOnly: query.activeOnly,
    deletedScope: query.deletedScope === 'trash' ? 'trash' : 'active',
    sort: query.sort ?? 'createdAt',
    order: query.order ?? 'desc',
  })
  const missingNameIds = [
    ...new Set(
      page.items
        .filter((row) => row.currentVehicleId && !row.currentVehicleName)
        .map((row) => row.currentVehicleId as string),
    ),
  ]
  const nameByVehicleId = new Map<string, string>()
  if (missingNameIds.length > 0) {
    const vehicles = await findVehiclesByIds(missingNameIds, { includeDeleted: true })
    for (const vehicle of vehicles) {
      nameByVehicleId.set(vehicle.id, vehicleDisplayName(vehicle))
    }
  }
  return toPaginated(
    page.items.map((row) =>
      toContractResource(
        row.currentVehicleName || !row.currentVehicleId
          ? row
          : {
              ...row,
              currentVehicleName: nameByVehicleId.get(row.currentVehicleId) || undefined,
            },
      ),
    ),
    pagination.page,
    pagination.limit,
    page.total,
  )
}

export async function getContractRegisterStats(ctx: AccessContext, query: ContractStatsQuery) {
  assertPermission(ctx, PERMISSIONS.CONTRACT_VIEW)
  const organizationId = resolveContractOrganization(ctx, query.organizationId)
  if (query.branchId && !hasBranchAccess(ctx, query.branchId, organizationId)) {
    throw notFound('Branch was not found.')
  }
  const orgWide = isOrganizationWide(ctx)
  const { total, byStatus, byType, draftSchedule } = await countContractsByStatusAndType({
    organizationId,
    branchIds: orgWide ? undefined : [...ctx.branchIds],
    legalEntityIds: !orgWide && ctx.legalEntityIds.length > 0 ? [...ctx.legalEntityIds] : undefined,
    branchId: query.branchId,
    type: query.type,
    search: query.search?.trim() ? query.search.trim() : undefined,
  })

  // Inactive = Draft B2C + Draft B2B that are still DRAFT (awaiting signature).
  const inactive =
    draftSchedule.today +
    draftSchedule.tomorrow +
    draftSchedule.upcoming +
    draftSchedule.other

  return {
    total,
    active: byStatus[CONTRACT_STATUSES.ACTIVE] ?? 0,
    inactive,
    inactiveToday: draftSchedule.today,
    inactiveTomorrow: draftSchedule.tomorrow,
    inactiveUpcoming: draftSchedule.upcoming,
    b2c: (byType[CONTRACT_TYPES.B2C] ?? 0) + (byType[CONTRACT_TYPES.DRAFT_B2C] ?? 0),
    b2b: (byType[CONTRACT_TYPES.B2B] ?? 0) + (byType[CONTRACT_TYPES.DRAFT_B2B] ?? 0),
  }
}

export async function getContract(ctx: AccessContext, id: string): Promise<ContractDetail> {
  assertPermission(ctx, PERMISSIONS.CONTRACT_VIEW)
  // Include trashed contracts so Trash detail / restore still works.
  return detail(await loadAccessibleContract(ctx, id, { includeDeleted: true }))
}

/** Contract-level ISO currency from form details, else org default. */
function resolveContractCurrency(details?: Record<string, unknown> | null): string {
  const raw = details?.currency
  const text = raw == null ? '' : String(raw).trim().toUpperCase()
  if (/^[A-Z]{3}$/.test(text)) return text
  return DEFAULT_CURRENCY
}

export async function quoteForCaller(
  ctx: AccessContext,
  input: { vehicleId: string; startsAt: Date; endsAt: Date; organizationId?: string },
) {
  assertPermission(ctx, PERMISSIONS.CONTRACT_VIEW)
  const organizationId = resolveContractOrganization(ctx, input.organizationId)
  const vehicle = await requireVehicle(ctx, input.vehicleId, organizationId, CONTRACT_TYPES.B2C)
  // const quote = await quoteContractWindow({
  //   vehicleId: vehicle.id,
  //   organizationId,
  //   startsAt: input.startsAt,
  //   endsAt: input.endsAt,
  //   kind: CHARGE_KINDS.RENTAL,
  // })
  // return quote ?? null
}

export async function createDraft(
  ctx: AccessContext,
  input: CreateContractBody,
  meta: RequestMeta,
): Promise<ContractDetail> {
  assertPermission(ctx, PERMISSIONS.CONTRACT_CREATE)
  assertPermission(ctx, PERMISSIONS.CONTRACT_ACTIVATE)
  const organizationId = resolveContractOrganization(ctx, input.organizationId)
  if (input.endsAt.getTime() <= input.startsAt.getTime()) {
    throw invalidField('endsAt', 'Return must be after pickup.')
  }
  if (!input.vehicleId) throw invalidField('vehicleId', 'Choose a vehicle before activation.')
  const vehicle = input.vehicleId
    ? await requireVehicle(ctx, input.vehicleId, organizationId, input.type)
    : undefined
  if (!vehicle) throw invalidField('vehicleId', 'Choose a vehicle before activation.')
  if (vehicle.status !== VEHICLE_STATUSES.AVAILABLE) {
    throw conflict('Choose an available vehicle.')
  }
  await assertVehicleWindowAvailable(vehicle, input.startsAt, input.endsAt)
  let customer: Awaited<ReturnType<typeof requireCustomer>>
  if (input.newCustomer) {
    assertNewCustomerType(input.type, input.newCustomer.type)
    const created = await addCustomer(
      ctx,
      {
        ...input.newCustomer,
        organizationId,
        branchId: vehicle.branchId ?? input.newCustomer.branchId,
      },
      meta,
    )
    customer = await requireCustomer(ctx, created.id, organizationId, input.type)
  } else if (input.customerId) {
    customer = await requireCustomer(ctx, input.customerId, organizationId, input.type)
  } else {
    throw invalidField('customerId', 'Choose a customer or provide new customer details.')
  }
  const branchId = vehicle.branchId ?? customer.branchId
  if (!canAccessContract(ctx, {
    organizationId,
    branchId,
    legalEntityId: vehicle.legalEntityId ?? customer.legalEntityId,
  } as ContractRecord)) {
    throw notFound('Branch was not found.')
  }
  const linkedDrivers = await linkContractDrivers(ctx, meta, {
    organizationId,
    branchId,
    details: input.details,
    hirerCustomerId: customer.id,
  })
  const contractNumber = await allocateContractNumber(organizationId)
  const currency = resolveContractCurrency(linkedDrivers.details)
  let contract: ContractRecord | undefined
  try {
    contract = await insertContract({
      organizationId,
      legalEntityId: vehicle.legalEntityId ?? customer.legalEntityId,
      branchId,
      contractNumber,
      type: input.type,
      status: CONTRACT_STATUSES.DRAFT,
      customerId: customer.id,
      customerSnapshot: snapshotOf(customer),
      currentVehicleId: vehicle.id,
      currentPlate: vehicle.plateNumber,
      currentVehicleName: vehicleDisplayName(vehicle),
      currentVin: vehicle.vin,
      startsAt: input.startsAt,
      endsAt: input.endsAt,
      currency,
      driverName: linkedDrivers.primaryDriverName || input.driverName,
      authorizedContactName: input.authorizedContactName,
      additionalDriverCustomerId: linkedDrivers.additionalDriverCustomerId ?? undefined,
      staffDriverEmployeeId: linkedDrivers.staffDriverEmployeeId ?? undefined,
      lenderName: input.lenderName ?? vehicle.ownership?.lenderName,
      borrowCost: input.borrowCost,
      notes: input.notes,
      details: {
        ...linkedDrivers.details,
        currency,
      },
      createdBy: ctx.userId,
    })
    await insertTerms({
      contractId: contract.id,
      organizationId,
      version: 1,
      content: input.terms,
      status: 'DRAFT',
      createdBy: ctx.userId,
    })
    await writeHistory(contract, undefined, CONTRACT_STATUSES.DRAFT, 'created', ctx.userId)
    await audit(AUDIT_ACTIONS.CONTRACT_CREATE, contract, ctx.userId, meta, {
      contractNumber,
      type: contract.type,
    })
    return await autoActivateContract(ctx, contract, input.signerName, meta)
  } catch (error) {
    if (contract) {
      await rollbackFailedContractCreate(contract, ctx.userId).catch(() => undefined)
    }
    throw error
  }
}

/** Undo a create that failed after insert so no draft/orphan contract remains. */
async function rollbackFailedContractCreate(
  contract: ContractRecord,
  actorUserId: string,
): Promise<void> {
  const live = await findContractById(contract.id, { includeDeleted: true })
  if (!live) return
  const rows = await listAssignmentsForContract(live.id, live.organizationId)
  const open = openAssignment(rows)
  if (open) {
    await releaseVehicleAssignment(open.vehicleId, open.organizationId, open.id)
  }
  const vehicleId = open?.vehicleId ?? live.currentVehicleId
  if (vehicleId) {
    await freeContractVehicle(vehicleId, live.organizationId)
  }
  await purgeFailedContractCreate(live.id, live.organizationId)
  await recordAuditEvent({
    action: AUDIT_ACTIONS.CONTRACT_DELETE,
    entityType: AUDIT_ENTITY_TYPES.CONTRACT,
    entityId: live.id,
    actorUserId,
    organizationId: live.organizationId,
    branchId: live.branchId,
    metadata: {
      purgedFailedCreate: true,
      contractNumber: live.contractNumber,
      status: live.status,
    },
    meta: {},
  }).catch(() => undefined)
}

export async function updateDraft(
  ctx: AccessContext,
  id: string,
  input: UpdateContractBody,
  meta: RequestMeta,
): Promise<ContractDetail> {
  assertPermission(ctx, PERMISSIONS.CONTRACT_UPDATE)
  const contract = await loadAccessibleContract(ctx, id)
  if (contract.status === CONTRACT_STATUSES.ACTIVE) {
    return updateActive(ctx, contract, input, meta)
  }
  if (contract.status !== CONTRACT_STATUSES.DRAFT) {
    throw invalidField('status', 'Only a draft contract can be edited.')
  }
  assertPermission(ctx, PERMISSIONS.CONTRACT_ACTIVATE)
  const type = input.type ?? contract.type
  const vehicleId = input.vehicleId === null ? undefined : (input.vehicleId ?? contract.currentVehicleId)
  const vehicle = vehicleId
    ? await requireVehicle(ctx, vehicleId, contract.organizationId, type)
    : undefined
  if (!vehicle) throw invalidField('vehicleId', 'Choose a vehicle before activation.')
  const startsAt = input.startsAt ?? contract.startsAt
  const endsAt = input.endsAt ?? contract.endsAt
  if (endsAt.getTime() <= startsAt.getTime()) throw invalidField('endsAt', 'Return must be after pickup.')
  await assertVehicleWindowAvailable(vehicle, startsAt, endsAt, contract.id)
  let customer: Awaited<ReturnType<typeof requireCustomer>>
  if (input.newCustomer) {
    assertNewCustomerType(type, input.newCustomer.type)
    const created = await addCustomer(
      ctx,
      {
        ...input.newCustomer,
        organizationId: contract.organizationId,
        branchId: vehicle?.branchId ?? input.newCustomer.branchId,
      },
      meta,
    )
    customer = await requireCustomer(ctx, created.id, contract.organizationId, type)
  } else {
    customer = await requireCustomer(
      ctx,
      input.customerId ?? contract.customerId,
      contract.organizationId,
      type,
    )
  }
  if (input.terms) {
    const updated = await updateDraftTerms(contract.id, input.terms)
    if (!updated) throw conflict('The signed terms cannot be edited. Add a new version.')
  }
  const draftBranchId = vehicle?.branchId ?? customer.branchId
  const linkedDrivers = await linkContractDrivers(ctx, meta, {
    organizationId: contract.organizationId,
    branchId: draftBranchId,
    details: input.details ?? contract.details,
    hirerCustomerId: customer.id,
    existingAdditionalDriverCustomerId: contract.additionalDriverCustomerId,
    existingStaffDriverEmployeeId: contract.staffDriverEmployeeId,
  })
  const currency = resolveContractCurrency(linkedDrivers.details)
  const saved = await updateDraftContract(contract.id, contract.organizationId, {
    type,
    customerId: customer.id,
    customerSnapshot: snapshotOf(customer),
    legalEntityId: vehicle?.legalEntityId ?? customer.legalEntityId,
    branchId: draftBranchId,
    currentVehicleId: vehicle?.id ?? null,
    currentPlate: vehicle?.plateNumber ?? null,
    currentVehicleName: vehicle ? vehicleDisplayName(vehicle) : null,
    currentVin: vehicle?.vin ?? null,
    startsAt,
    endsAt,
    currency,
    driverName: linkedDrivers.primaryDriverName || input.driverName,
    authorizedContactName: input.authorizedContactName,
    additionalDriverCustomerId: linkedDrivers.additionalDriverCustomerId,
    staffDriverEmployeeId: linkedDrivers.staffDriverEmployeeId,
    lenderName: input.lenderName,
    borrowCost: input.borrowCost,
    notes: input.notes,
    details: {
      ...linkedDrivers.details,
      currency,
    },
  })
  if (!saved) throw conflict('Contract changed in the meantime. Reload and retry.')
  await audit(AUDIT_ACTIONS.CONTRACT_UPDATE, saved, ctx.userId, meta, { contractNumber: saved.contractNumber })
  return autoActivateContract(ctx, saved, input.signerName, meta)
}

const LOCKED_ACTIVE_DETAIL_KEYS = [
  'custName',
  'custMobile',
  'custEmail',
  'custNationality',
  'custDob',
  'custAddress',
  'custIdNumber',
  'custIdExpiry',
  'custIdIssueDate',
  'custIdIssuePlace',
  'custLicenseNumber',
  'custLicenseIssue',
  'custLicenseExpiry',
  'customerKind',
  'vatNumber',
  'residency',
] as const

async function updateActive(
  ctx: AccessContext,
  contract: ContractRecord,
  input: UpdateContractBody,
  meta: RequestMeta,
): Promise<ContractDetail> {
  if (
    input.type !== undefined ||
    input.customerId !== undefined ||
    input.newCustomer !== undefined ||
    input.vehicleId !== undefined ||
    input.startsAt !== undefined ||
    input.endsAt !== undefined ||
    input.terms !== undefined ||
    input.signerName !== undefined
  ) {
    throw invalidField('status', 'Customer, vehicle, dates, terms, and signature cannot be changed on an active contract.')
  }

  for (const key of LOCKED_ACTIVE_DETAIL_KEYS) {
    if (
      input.details &&
      Object.prototype.hasOwnProperty.call(input.details, key) &&
      JSON.stringify(input.details[key]) !== JSON.stringify(contract.details?.[key])
    ) {
      throw invalidField('details', 'Customer profile details cannot be changed on an active contract.')
    }
  }

  const mergedDetails = input.details ? { ...contract.details, ...input.details } : contract.details
  const linkedDrivers = await linkContractDrivers(ctx, meta, {
    organizationId: contract.organizationId,
    branchId: contract.branchId,
    details: mergedDetails,
    hirerCustomerId: contract.customerId,
    existingAdditionalDriverCustomerId: contract.additionalDriverCustomerId,
    existingStaffDriverEmployeeId: contract.staffDriverEmployeeId,
  })
  // Active window is locked; keep rentalDays/units aligned with contract starts/ends (incl. extensions).
  const syncedDetails = syncContractWindowDetailsAfterExtension(
    linkedDrivers.details,
    contract.startsAt,
    contract.endsAt,
  )

  const saved = await updateActiveContractRecord(contract.id, contract.organizationId, {
    driverName: linkedDrivers.primaryDriverName || input.driverName,
    authorizedContactName: input.authorizedContactName,
    additionalDriverCustomerId: linkedDrivers.additionalDriverCustomerId,
    staffDriverEmployeeId: linkedDrivers.staffDriverEmployeeId,
    lenderName: input.lenderName,
    borrowCost: input.borrowCost,
    notes: input.notes,
    details: syncedDetails,
  })
  if (!saved) throw conflict('Contract changed in the meantime. Reload and retry.')
  await audit(AUDIT_ACTIONS.CONTRACT_UPDATE, saved, ctx.userId, meta, { contractNumber: saved.contractNumber })
  try {
    const { generateContractPdfDocument } = await import('../pdf/operational-documents.service.js')
    await generateContractPdfDocument(ctx, saved, meta, { reason: 'updated' })
  } catch {
    // Updates must succeed even if PDF regeneration fails.
  }
  try {
    const { syncInvoiceOnContractUpdate } = await import('../finance/contract-invoice.service.js')
    await syncInvoiceOnContractUpdate(ctx, saved, meta, { reason: 'updated' })
  } catch {
    // Updates must succeed even if invoice sync fails.
  }
  return detail(saved)
}

async function move(
  ctx: AccessContext,
  id: string,
  to: ContractStatus,
  reason: string,
  meta: RequestMeta,
  patch: Record<string, unknown> = {},
  permission: (typeof PERMISSIONS)[keyof typeof PERMISSIONS] = PERMISSIONS.CONTRACT_UPDATE,
): Promise<ContractRecord> {
  assertPermission(ctx, permission)
  const contract = await loadAccessibleContract(ctx, id)
  if (contract.status === to) return contract
  assertMove(contract.status, to)
  const saved = await transitionContract(contract.id, contract.organizationId, contract.status, to, patch)
  if (!saved) throw conflict('Contract changed in the meantime. Reload and retry.')
  await writeHistory(saved, contract.status, to, reason, ctx.userId)
  return saved
}

export async function submitForApproval(ctx: AccessContext, id: string, meta: RequestMeta) {
  const contract = await loadAccessibleContract(ctx, id)
  const customer = await requireCustomer(ctx, contract.customerId, contract.organizationId, contract.type)
  const saved = await move(ctx, id, CONTRACT_STATUSES.PENDING_APPROVAL, 'submit', meta, {
    customerSnapshot: snapshotOf(customer),
  }, PERMISSIONS.CONTRACT_UPDATE)
  await audit(AUDIT_ACTIONS.CONTRACT_SUBMIT, saved, ctx.userId, meta, { contractNumber: saved.contractNumber })
  return detail(saved)
}

export async function approveContract(ctx: AccessContext, id: string, meta: RequestMeta) {
  const contract = await loadAccessibleContract(ctx, id)
  if (contract.status === CONTRACT_STATUSES.APPROVED) return detail(contract)
  const terms = await latestTerms(contract.id)
  if (terms) await acceptTerms(String(terms._id))
  const saved = await move(ctx, id, CONTRACT_STATUSES.APPROVED, 'approved', meta, {
    approvedBy: ctx.userId,
    approvedAt: new Date(),
    acceptedTermsVersionId: terms ? String(terms._id) : undefined,
  }, PERMISSIONS.CONTRACT_APPROVE)
  await audit(AUDIT_ACTIONS.CONTRACT_APPROVE, saved, ctx.userId, meta, { contractNumber: saved.contractNumber })
  return detail(saved)
}

export async function rejectContract(ctx: AccessContext, id: string, reason: string, meta: RequestMeta) {
  const saved = await move(ctx, id, CONTRACT_STATUSES.CANCELLED, reason, meta, {}, PERMISSIONS.CONTRACT_APPROVE)
  await audit(AUDIT_ACTIONS.CONTRACT_REJECT, saved, ctx.userId, meta, { contractNumber: saved.contractNumber })
  return detail(saved)
}

export async function cancelContract(ctx: AccessContext, id: string, reason: string, meta: RequestMeta) {
  const contract = await loadAccessibleContract(ctx, id)
  if (contract.status === CONTRACT_STATUSES.CANCELLED) return detail(contract)
  const rows = await listAssignmentsForContract(contract.id, contract.organizationId)
  const open = openAssignment(rows)
  if (open && contract.status !== CONTRACT_STATUSES.ACTIVE) {
    await releaseVehicleAssignment(open.vehicleId, open.organizationId, open.id)
  }
  const saved = await move(ctx, id, CONTRACT_STATUSES.CANCELLED, reason, meta, {}, PERMISSIONS.CONTRACT_CANCEL)
  await audit(AUDIT_ACTIONS.CONTRACT_CANCEL, saved, ctx.userId, meta, { contractNumber: saved.contractNumber })
  try {
    const { voidUnpaidContractInvoices } = await import('../finance/contract-invoice.service.js')
    await voidUnpaidContractInvoices(ctx, saved, meta, reason || 'Contract cancelled')
  } catch {
    // Cancel must succeed even if invoice void / GL reverse fails.
  }
  return detail(saved)
}

/**
 * Soft-delete → Trash (reversible).
 * Keeps contract status and finance as-is. Releases the open vehicle window and
 * stores a trashSnapshot so restore can re-rent the same vehicle when still available.
 * Held deposits still block trash.
 */
export async function deleteContract(ctx: AccessContext, id: string, meta: RequestMeta): Promise<void> {
  assertPermission(ctx, PERMISSIONS.CONTRACT_DELETE)
  const contract = await loadAccessibleContract(ctx, id)
  if (contract.deletedAt) throw conflict('Contract is already in trash.')

  const heldDeposits = await listDeposits({
    organizationId: contract.organizationId,
    contractId: contract.id,
    status: DEPOSIT_STATUSES.HELD,
    skip: 0,
    take: 1,
    sort: 'createdAt',
    order: 'desc',
  })
  if (heldDeposits.total > 0) {
    throw conflict('Cannot trash a contract with a held security deposit. Release or apply it first.')
  }

  const rows = await listAssignmentsForContract(contract.id, contract.organizationId)
  const open = openAssignment(rows)
  const vehicleId = open?.vehicleId ?? contract.currentVehicleId
  const trashSnapshot = {
    vehicleId,
    assignmentStartsAt: open?.startsAt,
    assignmentEndsAt: open?.endsAt,
    hadOpenAssignment: Boolean(open),
  }

  if (open) {
    await releaseVehicleAssignment(open.vehicleId, open.organizationId, open.id)
  }
  if (vehicleId) {
    await freeContractVehicle(vehicleId, contract.organizationId)
  }

  const deleted = await softDeleteContract(
    contract.id,
    contract.organizationId,
    ctx.userId,
    trashSnapshot,
  )
  if (!deleted) throw notFound('Contract was not found.')

  await insertStatusEvent({
    contractId: deleted.id,
    organizationId: deleted.organizationId,
    branchId: deleted.branchId,
    fromStatus: deleted.status,
    toStatus: deleted.status,
    reason: 'moved_to_trash',
    actorUserId: ctx.userId,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.CONTRACT_DELETE,
    entityType: AUDIT_ENTITY_TYPES.CONTRACT,
    entityId: deleted.id,
    actorUserId: ctx.userId,
    organizationId: deleted.organizationId,
    branchId: deleted.branchId,
    metadata: {
      softDelete: true,
      contractNumber: deleted.contractNumber,
      status: deleted.status,
      trashSnapshot,
    },
    meta,
  })
}

/**
 * Restore from Trash as the same contract (status unchanged).
 * If the previous vehicle is still Available and the rental window is still open,
 * recreates the assignment and sets the vehicle to Rented.
 */
export async function restoreContract(ctx: AccessContext, id: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.CONTRACT_DELETE)
  const existing = await loadAccessibleContract(ctx, id, { includeDeleted: true })
  if (!existing.deletedAt) throw conflict('Contract is not in trash.')

  const snapshot = existing.trashSnapshot
  const restored = await restoreContractRecord(existing.id, existing.organizationId)
  if (!restored) throw notFound('Contract was not found.')

  let vehicleReassigned = false
  const vehicleId = snapshot?.vehicleId ?? restored.currentVehicleId
  const endsAt = snapshot?.assignmentEndsAt ?? restored.endsAt
  const startsAt = snapshot?.assignmentStartsAt ?? restored.startsAt
  const shouldReRent =
    Boolean(snapshot?.hadOpenAssignment || restored.status === CONTRACT_STATUSES.ACTIVE || restored.status === CONTRACT_STATUSES.SUSPENDED) &&
    Boolean(vehicleId) &&
    endsAt.getTime() > Date.now()

  if (shouldReRent && vehicleId) {
    vehicleReassigned = await reassignVehicleAfterRestore({
      contract: restored,
      vehicleId,
      startsAt,
      endsAt,
      actorUserId: ctx.userId,
    })
  }

  await insertStatusEvent({
    contractId: restored.id,
    organizationId: restored.organizationId,
    branchId: restored.branchId,
    fromStatus: restored.status,
    toStatus: restored.status,
    reason: 'restored_from_trash',
    actorUserId: ctx.userId,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.CONTRACT_RESTORE,
    entityType: AUDIT_ENTITY_TYPES.CONTRACT,
    entityId: restored.id,
    actorUserId: ctx.userId,
    organizationId: restored.organizationId,
    branchId: restored.branchId,
    metadata: {
      softDelete: false,
      contractNumber: restored.contractNumber,
      status: restored.status,
      vehicleReassigned,
      vehicleId: vehicleId ?? null,
    },
    meta,
  })
  return detail(restored)
}

/** Re-opens the rental window on restore when the same vehicle is free. */
async function reassignVehicleAfterRestore(input: {
  contract: ContractRecord
  vehicleId: string
  startsAt: Date
  endsAt: Date
  actorUserId: string
}): Promise<boolean> {
  const { contract, vehicleId, startsAt, endsAt, actorUserId } = input
  const vehicle = await findVehicleById(vehicleId)
  if (!vehicle || vehicle.organizationId !== contract.organizationId) return false
  if (vehicle.status !== VEHICLE_STATUSES.AVAILABLE) return false
  if (!canTransitionVehicleStatus(vehicle.status, VEHICLE_STATUSES.RENTED)) return false

  try {
    await withVehicleLock(vehicle.id, async () => {
      const live = await findVehicleById(vehicle.id)
      if (!live || live.status !== VEHICLE_STATUSES.AVAILABLE) {
        throw conflict('Vehicle is no longer available.')
      }
      const overlapping = await findActiveAssignmentsOverlapping(
        live.id,
        live.organizationId,
        startsAt,
        endsAt,
      )
      if (!decideAssignment(overlapping, { startsAt, endsAt }).accepted) {
        throw conflict('Vehicle window is no longer free.')
      }
      await insertVehicleAssignment({
        vehicleId: live.id,
        organizationId: live.organizationId,
        branchId: live.branchId,
        startsAt,
        endsAt,
        reason: `Contract ${contract.contractNumber} (restored)`,
        createdBy: actorUserId,
        contractId: contract.id,
        assignmentType: ASSIGNMENT_TYPES.CONTRACT,
        vehiclePlate: live.plateNumber,
      })
      const moved = await transitionVehicleStatus(
        live.id,
        live.organizationId,
        live.status,
        VEHICLE_STATUSES.RENTED,
      )
      if (!moved) throw conflict('Vehicle status changed while restoring.')
    })
    return true
  } catch {
    // Contract is still restored; vehicle simply stays free for another booking.
    return false
  }
}

async function ensureWindow(
  contract: ContractRecord,
  vehicle: VehicleRecord,
  actorUserId: string,
): Promise<VehicleAssignmentRecord> {
  const rows = await listAssignmentsForContract(contract.id, contract.organizationId)
  const existing = openAssignment(rows)
  if (existing) {
    const others = (
      await findActiveAssignmentsOverlapping(
        existing.vehicleId,
        existing.organizationId,
        contract.startsAt,
        contract.endsAt,
      )
    ).filter((row) => row.id !== existing.id)
    if (others.length > 0) throw conflict('That vehicle is no longer available for this period.')
    return existing
  }
  if (!contract.currentVehicleId) throw invalidField('vehicleId', 'Choose a vehicle before activation.')
  return withVehicleLock(vehicle.id, async () => {
    const current = await findVehicleById(vehicle.id)
    if (!current) throw notFound('Vehicle was not found.')
    if (isNonOperationalStatus(current.status)) {
      throw conflict(`Vehicle is ${toPublicEnum(current.status)} and cannot be assigned.`)
    }
    const overlapping = await findActiveAssignmentsOverlapping(
      current.id,
      current.organizationId,
      contract.startsAt,
      contract.endsAt,
    )
    const decision = decideAssignment(overlapping, { startsAt: contract.startsAt, endsAt: contract.endsAt })
    if (!decision.accepted) throw conflict('That vehicle is no longer available for this period.')
    return insertVehicleAssignment({
      vehicleId: current.id,
      organizationId: current.organizationId,
      branchId: current.branchId,
      startsAt: contract.startsAt,
      endsAt: contract.endsAt,
      reason: `Contract ${contract.contractNumber}`,
      createdBy: actorUserId,
      contractId: contract.id,
      assignmentType: ASSIGNMENT_TYPES.CONTRACT,
      vehiclePlate: current.plateNumber,
    })
  })
}

async function hasCustomerSignaturePad(
  contractId: string,
  organizationId: string,
): Promise<boolean> {
  const document = await findContractDocumentByType(
    contractId,
    organizationId,
    CONTRACT_DOCUMENT_TYPES.CUSTOMER_SIGNATURE,
  )
  return Boolean(document && document.byteSize > 0)
}

/**
 * Draft B2C / Draft B2B stay DRAFT until a customer signature pad image exists.
 * When the pad is present, activation also promotes the type to B2C / B2B.
 */
export async function activateDraftContractAfterSignature(
  ctx: AccessContext,
  contractId: string,
  meta: RequestMeta,
  signerName?: string,
): Promise<ContractDetail> {
  assertPermission(ctx, PERMISSIONS.CONTRACT_ACTIVATE)
  const contract = await loadAccessibleContract(ctx, contractId)
  if (!requiresCustomerSignatureForActivation(contract.type)) {
    return detail(contract)
  }
  if (contract.status === CONTRACT_STATUSES.ACTIVE) return detail(contract)
  if (contract.status !== CONTRACT_STATUSES.DRAFT) {
    throw invalidField('status', 'Only a draft contract can be activated after signature.')
  }
  return autoActivateContract(ctx, contract, signerName, meta)
}

async function autoActivateContract(
  ctx: AccessContext,
  contract: ContractRecord,
  signerName: string | undefined,
  meta: RequestMeta,
): Promise<ContractDetail> {
  if (contract.status !== CONTRACT_STATUSES.DRAFT) {
    throw invalidField('status', 'Only a draft contract can be activated on save.')
  }
  if (!contract.currentVehicleId) throw invalidField('vehicleId', 'Choose a vehicle before activation.')

  // Signature-gated drafts remain inactive until the pad image is uploaded.
  if (requiresCustomerSignatureForActivation(contract.type)) {
    const signedPad = await hasCustomerSignaturePad(contract.id, contract.organizationId)
    if (!signedPad) {
      return detail(contract)
    }
  }

  const terms = await latestTerms(contract.id)
  if (!terms) throw invalidField('terms', 'Add contract terms before activation.')
  const vehicle = await requireVehicle(ctx, contract.currentVehicleId, contract.organizationId, contract.type)
  const existingAssignment = openAssignment(await listAssignmentsForContract(contract.id, contract.organizationId))
  const assignment = await ensureWindow(contract, vehicle, ctx.userId)
  let activated = false
  const liveType = promoteDraftLeaseType(contract.type)

  try {
    const termsId = String(terms._id)
    if (terms.status === 'DRAFT') await acceptTerms(termsId)
    const signature = await findSignedTerms(contract.id, termsId)
    if (!signature) {
      try {
        await insertSignature({
          contractId: contract.id,
          organizationId: contract.organizationId,
          termsVersionId: termsId,
          signerName: signerName?.trim() || contract.customerSnapshot?.displayName || 'Customer',
          status: SIGNATURE_STATUSES.SIGNED,
          provider: 'internal',
          signedAt: new Date(),
        })
      } catch (error) {
        const code = (error as { code?: number }).code
        if (code !== 11000) throw error
      }
      await audit(AUDIT_ACTIONS.CONTRACT_SIGN, contract, ctx.userId, meta, {
        contractNumber: contract.contractNumber,
        termsVersionId: termsId,
        provider: 'internal',
        automatic: true,
      })
    }

    let current = contract
    if (current.acceptedTermsVersionId !== termsId || liveType !== current.type) {
      const accepted = await transitionContract(
        current.id,
        current.organizationId,
        current.status,
        current.status,
        {
          acceptedTermsVersionId: termsId,
          ...(liveType !== current.type ? { type: liveType } : {}),
        },
      )
      if (!accepted) throw conflict('Contract changed in the meantime. Reload and retry.')
      current = accepted
    }

    assertMove(current.status, CONTRACT_STATUSES.PENDING_APPROVAL)
    const submitted = await transitionContract(
      current.id,
      current.organizationId,
      current.status,
      CONTRACT_STATUSES.PENDING_APPROVAL,
      {
        customerSnapshot: contract.customerSnapshot,
        ...(liveType !== contract.type ? { type: liveType } : {}),
      },
    )
    if (!submitted) throw conflict('Contract changed in the meantime. Reload and retry.')
    await writeHistory(submitted, current.status, CONTRACT_STATUSES.PENDING_APPROVAL, 'saved', ctx.userId)

    assertMove(submitted.status, CONTRACT_STATUSES.APPROVED)
    const approved = await transitionContract(
      submitted.id,
      submitted.organizationId,
      submitted.status,
      CONTRACT_STATUSES.APPROVED,
      {
        approvedBy: ctx.userId,
        approvedAt: new Date(),
        acceptedTermsVersionId: termsId,
        ...(liveType !== contract.type ? { type: liveType } : {}),
      },
    )
    if (!approved) throw conflict('Contract changed in the meantime. Reload and retry.')
    await writeHistory(approved, submitted.status, CONTRACT_STATUSES.APPROVED, 'auto-approved on save', ctx.userId)
    await audit(AUDIT_ACTIONS.CONTRACT_APPROVE, approved, ctx.userId, meta, {
      contractNumber: approved.contractNumber,
      automatic: true,
    })

    assertMove(approved.status, CONTRACT_STATUSES.ACTIVE)
    const activatedRow = await transitionContract(
      approved.id,
      approved.organizationId,
      approved.status,
      CONTRACT_STATUSES.ACTIVE,
      {
        activatedAt: new Date(),
        originalEndsAt: approved.endsAt,
        currentPlate: assignment.vehiclePlate ?? vehicle.plateNumber,
        currentVehicleName: vehicleDisplayName(vehicle),
        currentVin: vehicle.vin,
        currentVehicleId: vehicle.id,
        ...(liveType !== contract.type ? { type: liveType } : {}),
      },
    )
    if (!activatedRow) throw conflict('Contract changed in the meantime. Reload and retry.')
    activated = true
    await writeHistory(activatedRow, approved.status, CONTRACT_STATUSES.ACTIVE, 'activated on save', ctx.userId)
    await audit(AUDIT_ACTIONS.CONTRACT_ACTIVATE, activatedRow, ctx.userId, meta, {
      contractNumber: activatedRow.contractNumber,
      assignmentId: assignment.id,
      automatic: true,
      activatedOnSave: true,
    })

    const liveVehicle = await findVehicleById(assignment.vehicleId)
    if (
      liveVehicle &&
      liveVehicle.status !== VEHICLE_STATUSES.RENTED &&
      (liveVehicle.status === VEHICLE_STATUSES.AVAILABLE || liveVehicle.status === VEHICLE_STATUSES.RESERVED)
    ) {
      const moved = await transitionVehicleStatus(
        liveVehicle.id,
        liveVehicle.organizationId,
        liveVehicle.status,
        VEHICLE_STATUSES.RENTED,
      )
      if (!moved) {
        await updateVehicle(liveVehicle.id, liveVehicle.organizationId, { status: VEHICLE_STATUSES.RENTED })
      }
    }

    const { syncContractProtectionCharges } = await import('./contract-charges.service.js')
    await syncContractProtectionCharges(activatedRow, ctx.userId)

    const sealed = await sealPartySnapshot(activatedRow)

    let invoiceId: string | undefined
    try {
      const { ensureInvoiceOnContractActivation } = await import('../finance/contract-invoice.service.js')
      const invoiceResult = await ensureInvoiceOnContractActivation(ctx, sealed, meta)
      invoiceId = invoiceResult.invoiceId
    } catch {
      // Activation must succeed even if invoicing fails.
    }

    try {
      const { generateOperationalPdfsOnActivation } = await import('../pdf/operational-documents.service.js')
      await generateOperationalPdfsOnActivation(ctx, sealed, invoiceId, meta)
    } catch {
      // Activation must succeed even if PDF generation fails.
    }

    return detail(sealed)
  } catch (error) {
    if (!activated && !existingAssignment) {
      await releaseVehicleAssignment(assignment.vehicleId, assignment.organizationId, assignment.id)
    }
    throw error
  }
}

/**
 * Activate an approved contract (manual path for rows that never went through save auto-activate).
 */
export async function activateContract(ctx: AccessContext, id: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.CONTRACT_ACTIVATE)
  const contract = await loadAccessibleContract(ctx, id)
  if (contract.status === CONTRACT_STATUSES.ACTIVE) return detail(contract)
  if (contract.status !== CONTRACT_STATUSES.APPROVED) {
    throw invalidField('status', 'Only an approved contract can be activated.')
  }
  if (!contract.acceptedTermsVersionId) throw invalidField('terms', 'Approve the contract terms first.')
  const signed = await findSignedTerms(contract.id, contract.acceptedTermsVersionId)
  if (!signed) throw invalidField('signature', 'The accepted terms must be signed before activation.')
  if (!contract.currentVehicleId) throw invalidField('vehicleId', 'Choose a vehicle before activation.')
  const vehicle = await requireVehicle(ctx, contract.currentVehicleId, contract.organizationId, contract.type)
  const assignment = await ensureWindow(contract, vehicle, ctx.userId)
  assertMove(CONTRACT_STATUSES.APPROVED, CONTRACT_STATUSES.ACTIVE)
  const saved = await transitionContract(
    contract.id,
    contract.organizationId,
    CONTRACT_STATUSES.APPROVED,
    CONTRACT_STATUSES.ACTIVE,
    {
      activatedAt: new Date(),
      originalEndsAt: contract.originalEndsAt ?? contract.endsAt,
      currentPlate: assignment.vehiclePlate ?? vehicle.plateNumber,
      currentVehicleName: vehicleDisplayName(vehicle),
      currentVin: vehicle.vin,
      currentVehicleId: vehicle.id,
    },
  )
  if (!saved) throw conflict('Contract changed in the meantime. Reload and retry.')
  await writeHistory(saved, CONTRACT_STATUSES.APPROVED, CONTRACT_STATUSES.ACTIVE, 'activated', ctx.userId)
  await audit(AUDIT_ACTIONS.CONTRACT_ACTIVATE, saved, ctx.userId, meta, {
    contractNumber: saved.contractNumber,
    assignmentId: assignment.id,
  })

  const liveVehicle = await findVehicleById(assignment.vehicleId)
  if (
    liveVehicle &&
    liveVehicle.status !== VEHICLE_STATUSES.RENTED &&
    (liveVehicle.status === VEHICLE_STATUSES.AVAILABLE || liveVehicle.status === VEHICLE_STATUSES.RESERVED)
  ) {
    const moved = await transitionVehicleStatus(
      liveVehicle.id,
      liveVehicle.organizationId,
      liveVehicle.status,
      VEHICLE_STATUSES.RENTED,
    )
    if (!moved) {
      await updateVehicle(liveVehicle.id, liveVehicle.organizationId, { status: VEHICLE_STATUSES.RENTED })
    }
  }

  const { syncContractProtectionCharges } = await import('./contract-charges.service.js')
  await syncContractProtectionCharges(saved, ctx.userId)

  const sealed = await sealPartySnapshot(saved)

  let invoiceId: string | undefined
  try {
    const { ensureInvoiceOnContractActivation } = await import('../finance/contract-invoice.service.js')
    const invoiceResult = await ensureInvoiceOnContractActivation(ctx, sealed, meta)
    invoiceId = invoiceResult.invoiceId
  } catch {
    // Activation must succeed even if invoicing fails.
  }

  try {
    const { generateOperationalPdfsOnActivation } = await import('../pdf/operational-documents.service.js')
    await generateOperationalPdfsOnActivation(ctx, sealed, invoiceId, meta)
  } catch {
    // Activation must succeed even if PDF generation fails.
  }

  return detail(sealed)
}

export async function suspendContract(ctx: AccessContext, id: string, meta: RequestMeta) {
  const saved = await move(ctx, id, CONTRACT_STATUSES.SUSPENDED, 'suspended', meta, {}, PERMISSIONS.CONTRACT_UPDATE)
  await audit(AUDIT_ACTIONS.CONTRACT_SUSPEND, saved, ctx.userId, meta, { contractNumber: saved.contractNumber })
  return detail(saved)
}

export async function resumeContract(ctx: AccessContext, id: string, meta: RequestMeta) {
  const saved = await move(ctx, id, CONTRACT_STATUSES.ACTIVE, 'resumed', meta, {}, PERMISSIONS.CONTRACT_ACTIVATE)
  await audit(AUDIT_ACTIONS.CONTRACT_RESUME, saved, ctx.userId, meta, { contractNumber: saved.contractNumber })
  return detail(saved)
}

export async function completeContract(ctx: AccessContext, id: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.CONTRACT_UPDATE)
  const contract = await loadAccessibleContract(ctx, id)
  const vehicleReturn = await findReturn(contract.id)
  if (contract.status === CONTRACT_STATUSES.COMPLETED) {
    const rows = await listAssignmentsForContract(contract.id, contract.organizationId)
    const open = openAssignment(rows)
    if (open) await releaseVehicleAssignment(open.vehicleId, open.organizationId, open.id)
    await freeContractVehicle(contract.currentVehicleId ?? open?.vehicleId, contract.organizationId)
    const closure = await recomputeClosureState(contract, ctx.userId)
    const refreshed = (await patchContractClosure(contract.id, contract.organizationId, closure)) ?? contract
    return detail(refreshed)
  }
  if (!vehicleReturn) throw invalidField('return', 'Record the vehicle return before completing the contract.')
  const rows = await listAssignmentsForContract(contract.id, contract.organizationId)
  const open = openAssignment(rows)
  const saved = await move(ctx, id, CONTRACT_STATUSES.COMPLETED, 'completed', meta)
  if (open) {
    const returnedAt = new Date(vehicleReturn.occurredAt)
    if (returnedAt > open.startsAt && returnedAt < open.endsAt) {
      await moveAssignmentEnd({
        assignmentId: open.id,
        vehicleId: open.vehicleId,
        organizationId: open.organizationId,
        expectedEndsAt: open.endsAt,
        endsAt: returnedAt,
      })
    }
    await releaseVehicleAssignment(open.vehicleId, open.organizationId, open.id)
  }
  await freeContractVehicle(
    open?.vehicleId ?? saved.currentVehicleId ?? contract.currentVehicleId,
    saved.organizationId,
  )
  // D040 — operational close is independent of financial/deposit/readiness.
  const closure = await recomputeClosureState(saved, ctx.userId)
  const withClosure = (await patchContractClosure(saved.id, saved.organizationId, closure)) ?? saved
  await audit(AUDIT_ACTIONS.CONTRACT_COMPLETE, withClosure, ctx.userId, meta, {
    contractNumber: withClosure.contractNumber,
    operationalStatus: closure.operationalStatus,
  })
  return detail(withClosure)
}

/** After completion, free the vehicle for new rentals. */
async function freeContractVehicle(vehicleId: string | undefined, organizationId: string) {
  if (!vehicleId) return
  const vehicle = await findVehicleById(vehicleId)
  if (!vehicle || vehicle.organizationId !== organizationId) return

  if (vehicle.preparationRequired || vehicle.physicalStatus !== PHYSICAL_STATUSES.READY) {
    await updateVehicle(vehicle.id, vehicle.organizationId, {
      preparationRequired: false,
      physicalStatus: PHYSICAL_STATUSES.READY,
    })
  }

  if (
    vehicle.status === VEHICLE_STATUSES.RENTED ||
    vehicle.status === VEHICLE_STATUSES.RESERVED ||
    vehicle.status === VEHICLE_STATUSES.INSPECTION
  ) {
    const freed = await transitionVehicleStatus(
      vehicle.id,
      vehicle.organizationId,
      vehicle.status,
      VEHICLE_STATUSES.AVAILABLE,
    )
    if (!freed) {
      throw conflict('Vehicle status changed while completing the contract. Reload and retry.')
    }
  }
}

export async function terminateContract(ctx: AccessContext, id: string, reason: string, meta: RequestMeta) {
  const contract = await loadAccessibleContract(ctx, id)
  const rows = await listAssignmentsForContract(contract.id, contract.organizationId)
  const open = openAssignment(rows)
  if (open) await releaseVehicleAssignment(open.vehicleId, open.organizationId, open.id)
  const saved = await move(ctx, id, CONTRACT_STATUSES.TERMINATED, reason, meta, {}, PERMISSIONS.CONTRACT_CANCEL)
  await audit(AUDIT_ACTIONS.CONTRACT_TERMINATE, saved, ctx.userId, meta, { contractNumber: saved.contractNumber })
  try {
    const { voidUnpaidContractInvoices } = await import('../finance/contract-invoice.service.js')
    await voidUnpaidContractInvoices(ctx, saved, meta, reason || 'Contract terminated')
  } catch {
    // Terminate must succeed even if invoice void / GL reverse fails.
  }
  return detail(saved)
}

export async function extendContract(ctx: AccessContext, id: string, input: ExtendContractBody, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.CONTRACT_EXTEND)
  const contract = await loadAccessibleContract(ctx, id)
  if (contract.status !== CONTRACT_STATUSES.ACTIVE) {
    throw invalidField('status', 'Only an active contract can be extended.')
  }
  const rows = await listAssignmentsForContract(contract.id, contract.organizationId)
  const open = openAssignment(rows)
  if (!open) throw conflict('The contract has no open vehicle assignment.')
  const continuity = extensionContinuity(open.endsAt, input.startsAt, input.endsAt)
  if (continuity === 'empty') throw invalidField('endsAt', 'The extension must have a positive length.')
  if (continuity === 'gap') throw invalidField('startsAt', 'The extension must start when the current assignment ends.')
  if (continuity === 'overlap') throw conflict('The extension overlaps the current assignment.')
  const existing = await findExtensionWindow(contract.id, input.startsAt)
  if (existing) return detail(contract)

  if (!input.renewalConsent) {
    throw invalidField(
      'renewalConsent',
      'Renewal consent is required. A recurring invoice alone does not extend rental.',
    )
  }

  const vehicle = await requireVehicle(ctx, open.vehicleId, contract.organizationId, contract.type)
  const liveVehicle = await findVehicleById(vehicle.id)
  if (liveVehicle) {
    const { assertComplianceAllowsHandover } = await import('../vehicles/fleet-ops.service.js')
    assertComplianceAllowsHandover(liveVehicle)
  }
  if (liveVehicle && isNonOperationalStatus(liveVehicle.status) && liveVehicle.status !== VEHICLE_STATUSES.RENTED) {
    throw conflict(`Vehicle is ${toPublicEnum(liveVehicle.status)} and cannot be extended.`)
  }

  // Bill only the added interval: unit price pro-rated by calendar days.
  const quote = await resolveExtensionQuote(contract, vehicle.id, input)

  const extended = await withVehicleLock(vehicle.id, async () => {
    const fresh = (await listAssignmentsForContract(contract.id, contract.organizationId)).find((row) => row.id === open.id)
    if (!fresh || fresh.status !== ASSIGNMENT_STATUSES.ACTIVE) throw conflict('The assignment changed. Reload and retry.')
    if (fresh.endsAt.getTime() !== input.startsAt.getTime()) {
      const again = await findExtensionWindow(contract.id, input.startsAt)
      if (again) return fresh
      throw conflict('The assignment end changed. Reload and retry.')
    }
    const overlapping = (
      await findActiveAssignmentsOverlapping(vehicle.id, vehicle.organizationId, input.startsAt, input.endsAt)
    ).filter((row) => row.id !== fresh.id)
    if (!decideAssignment(overlapping, { startsAt: input.startsAt, endsAt: input.endsAt }).accepted) {
      throw conflict('That vehicle is no longer available for this extension.')
    }
    const moved = await moveAssignmentEnd({
      assignmentId: fresh.id,
      vehicleId: fresh.vehicleId,
      organizationId: fresh.organizationId,
      expectedEndsAt: fresh.endsAt,
      endsAt: input.endsAt,
    })
    if (!moved) throw conflict('The assignment changed. Reload and retry.')
    return moved
  })

  let extensionId = ''
  const billedChargeIds: string[] = []
  try {
    const extension = await insertExtension({
      contractId: contract.id,
      organizationId: contract.organizationId,
      assignmentId: extended.id,
      startsAt: input.startsAt,
      endsAt: input.endsAt,
      currency: quote.currency,
      unitAmount: quote.unitAmount,
      quantityDays: quote.quantityDays,
      totalAmount: quote.totalAmount,
      rateType: quote.rateType,
      renewalConsent: true,
      renewalConsentBy: ctx.userId,
      createdBy: ctx.userId,
    })
    extensionId = String(extension._id)
    const extensionCharge = await insertCharge({
      contractId: contract.id,
      organizationId: contract.organizationId,
      kind: CHARGE_KINDS.EXTENSION,
      sourceId: extensionId,
      currency: quote.currency,
      unitAmount: quote.billUnitAmount,
      quantityDays: quote.chargeQuantity,
      totalAmount: quote.billTotalAmount,
      rateType: quote.rateType,
      periodStart: input.startsAt,
      periodEnd: input.endsAt,
      taxRatePercent: quote.taxRatePercent,
      taxAmount: quote.extensionTaxAmount,
      createdBy: ctx.userId,
    })
    if (extensionCharge?._id) billedChargeIds.push(String(extensionCharge._id))

    if (!isZeroMoney(quote.additionalCharges)) {
      const addonCharge = await insertCharge({
        contractId: contract.id,
        organizationId: contract.organizationId,
        kind: CHARGE_KINDS.ADDON,
        sourceId: `${extensionId}:additional`,
        currency: quote.currency,
        unitAmount: quote.billAdditionalAmount,
        quantityDays: 1,
        totalAmount: quote.billAdditionalAmount,
        rateType: 'FIXED',
        periodStart: input.startsAt,
        periodEnd: input.endsAt,
        taxRatePercent: quote.taxRatePercent,
        taxAmount: quote.additionalTaxAmount,
        createdBy: ctx.userId,
      })
      if (addonCharge?._id) billedChargeIds.push(String(addonCharge._id))
    }

    // Recurring contract add-ons / protection for the extension period (skip one-time delivery).
    const { insertExtensionPeriodAddonCharges } = await import('./contract-charges.service.js')
    const periodAddons = await insertExtensionPeriodAddonCharges({
      contract,
      rentalPeriod: quote.rentalPeriod,
      units: quote.quantityDays,
      extensionId,
      startsAt: input.startsAt,
      endsAt: input.endsAt,
      actorUserId: ctx.userId,
      taxRatePercent: quote.taxRatePercent,
      amountContainsVat: quote.amountContainsVat,
    })
    billedChargeIds.push(...periodAddons.chargeIds)
    quote.periodAddonsNet = periodAddons.netTotal
    quote.periodAddonsTax = periodAddons.taxTotal
  } catch (error) {
    const code = (error as { code?: number }).code
    if (code !== 11000) throw error
  }
  const nextDetails = syncContractWindowDetailsAfterExtension(
    bumpContractTotalsForExtension((contract.details ?? {}) as Record<string, unknown>, quote),
    contract.startsAt,
    input.endsAt,
  )
  const saved = await transitionContract(
    contract.id,
    contract.organizationId,
    CONTRACT_STATUSES.ACTIVE,
    CONTRACT_STATUSES.ACTIVE,
    {
      endsAt: input.endsAt,
      details: nextDetails,
    },
  )
  await audit(AUDIT_ACTIONS.CONTRACT_EXTEND, saved ?? contract, ctx.userId, meta, {
    contractNumber: contract.contractNumber,
    extensionId,
    startsAt: input.startsAt.toISOString(),
    endsAt: input.endsAt.toISOString(),
    renewalConsent: true,
    rentalPeriod: quote.rentalPeriod,
    additionalCharges: quote.additionalCharges,
    addVat: quote.addVat,
    amountContainsVat: quote.amountContainsVat,
    grandTotal: nextDetails.grandTotal,
    rentalDays: nextDetails.rentalDays,
  })
  const extendedContract = saved ?? { ...contract, endsAt: input.endsAt, details: nextDetails }

  // Keep source booking return window aligned (edit / booking views / availability).
  await syncLinkedBookingWindowAfterExtension(extendedContract, input.endsAt).catch(() => undefined)

  let extensionInvoiceId: string | undefined
  try {
    const { ensureSupplementalInvoiceForContract } = await import('../finance/contract-invoice.service.js')
    const invoiceResult = await ensureSupplementalInvoiceForContract(ctx, extendedContract, meta, {
      reason: 'extension',
      chargeIds: billedChargeIds.length ? billedChargeIds : undefined,
      rentalStartsAt: input.startsAt,
      rentalEndsAt: input.endsAt,
    })
    extensionInvoiceId = invoiceResult.invoiceId
  } catch {
    // Extension must succeed even if supplemental invoicing fails.
  }

  try {
    const {
      generateContractPdfDocument,
      generateExtensionInvoicePdfDocument,
    } = await import('../pdf/operational-documents.service.js')
    // Latest agreement in Contract documents; previous generations already live in history.
    await generateContractPdfDocument(ctx, extendedContract, meta, { reason: 'extended' })
    if (extensionInvoiceId) {
      const { findInvoiceById } = await import('../../repositories/finance/finance.repository.js')
      const invoice = await findInvoiceById(extensionInvoiceId)
      if (invoice) {
        // Distinct from the original tax invoice PDF.
        await generateExtensionInvoicePdfDocument(ctx, extendedContract, invoice, meta, {
          reason: 'extension',
        })
      }
    }
  } catch {
    // Extension must succeed even if PDF generation fails.
  }

  return detail(extendedContract)
}

/**
 * Align snapshot booking/rental window fields with the extended contract span
 * (e.g. 3-day rental + 2-day extension → rentalDays = 5).
 */
function syncContractWindowDetailsAfterExtension(
  details: Record<string, unknown>,
  startsAt: Date,
  endsAt: Date,
): Record<string, unknown> {
  const next = { ...details }
  const days = Math.max(
    1,
    Math.ceil((endsAt.getTime() - startsAt.getTime()) / (24 * 60 * 60 * 1000)),
  )
  const rawPeriod = String(details.rentalPeriod ?? 'daily').toLowerCase()
  const period: RentalPeriod =
    rawPeriod === 'weekly' || rawPeriod === 'monthly' ? rawPeriod : 'daily'
  next.rentalDays = days
  next.rentalUnits = periodUnits(days, period)

  const endIso = endsAt.toISOString()
  const endDate = endIso.slice(0, 10)
  const endTime = endIso.slice(11, 16)

  if (typeof next.endsAt === 'string') next.endsAt = endIso
  if (typeof next.endDate === 'string' && next.endDate.trim()) next.endDate = endDate
  if (typeof next.endTime === 'string' && next.endTime.trim()) next.endTime = endTime
  if (typeof next.returnDate === 'string' && next.returnDate.trim()) next.returnDate = endDate
  if (typeof next.returnTime === 'string' && next.returnTime.trim()) next.returnTime = endTime

  if (Array.isArray(next.vehicles)) {
    next.vehicles = next.vehicles.map((row) => {
      if (!row || typeof row !== 'object') return row
      const vehicle = { ...(row as Record<string, unknown>) }
      if (typeof vehicle.endsAt === 'string') vehicle.endsAt = endIso
      if (typeof vehicle.endDate === 'string' && vehicle.endDate.trim()) vehicle.endDate = endDate
      if (typeof vehicle.endTime === 'string' && vehicle.endTime.trim()) vehicle.endTime = endTime
      return vehicle
    })
  }

  return next
}

/** Push the new return instant onto the converted/source booking when present. */
async function syncLinkedBookingWindowAfterExtension(
  contract: ContractRecord,
  endsAt: Date,
): Promise<void> {
  if (!contract.bookingId) return
  const booking = await findBookingById(contract.bookingId)
  if (!booking || booking.organizationId !== contract.organizationId) return
  if (
    booking.status !== BOOKING_STATUSES.CONVERTED &&
    booking.status !== BOOKING_STATUSES.CONFIRMED
  ) {
    return
  }
  if (booking.endsAt.getTime() === endsAt.getTime()) return
  if (endsAt.getTime() <= booking.startsAt.getTime()) return

  const days = billableDays(booking.startsAt, endsAt)
  const pricing = booking.pricing
    ? {
        ...booking.pricing,
        quantityDays: days,
      }
    : undefined

  await transitionBooking(booking.id, booking.organizationId, booking.status, booking.status, {
    endsAt,
    ...(pricing ? { pricing } : {}),
  })
}

/** Add extension rental + period add-ons + extras (+ VAT on that combined total) onto snapshot totals. */
function bumpContractTotalsForExtension(
  details: Record<string, unknown>,
  quote: {
    totalAmount: string
    additionalCharges: string
    billTotalAmount: string
    billAdditionalAmount: string
    extensionTaxAmount: string
    additionalTaxAmount: string
    periodAddonsNet?: string
    periodAddonsTax?: string
    addVat: boolean
    amountContainsVat: boolean
  },
): Record<string, unknown> {
  const next = { ...details }
  const moneyLike = (value: unknown) => {
    const raw = typeof value === 'string' ? value.replace(/,/g, '').trim() : ''
    return /^-?\d+(\.\d+)?$/.test(raw) ? normalizeMoney(raw) : null
  }

  const addonsNet = normalizeMoney(String(quote.periodAddonsNet ?? '0'))
  // VAT always applies to the combined extension total (rental + add-ons + additional).
  const netIncrement = addMoney(
    addMoney(quote.billTotalAmount, quote.billAdditionalAmount),
    addonsNet,
  )
  let taxIncrement: string
  let grandIncrement: string
  if (quote.amountContainsVat) {
    // Inclusive: recompute VAT on the combined gross so tax is never line-sliced only.
    const grossIncrement = addMoney(
      addMoney(quote.totalAmount, quote.additionalCharges),
      // addonsNet was stored net after extract; rebuild approximate gross = net + tax
      addMoney(addonsNet, normalizeMoney(String(quote.periodAddonsTax ?? '0'))),
    )
    const extracted = (() => {
      const normalized = normalizeMoney(grossIncrement)
      if (isZeroMoney(normalized)) return { net: '0.00', vat: '0.00' }
      const [whole = '0', fraction = '00'] = normalized.replace(/^-/, '').split('.')
      const cents = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0').slice(0, 2))
      const vatCents = (cents * 5n + 52n) / 105n
      const netCents = cents - vatCents
      const fmt = (value: bigint) => `${value / 100n}.${(value % 100n).toString().padStart(2, '0')}`
      return { net: fmt(netCents), vat: fmt(vatCents) }
    })()
    taxIncrement = extracted.vat
    grandIncrement = grossIncrement
  } else if (quote.addVat) {
    taxIncrement = percentOfMoney(netIncrement, '5.00')
    grandIncrement = addMoney(netIncrement, taxIncrement)
  } else {
    taxIncrement = '0.00'
    grandIncrement = netIncrement
  }

  const priorGrand = moneyLike(details.grandTotal)
  if (priorGrand) next.grandTotal = addMoney(priorGrand, grandIncrement)
  else next.grandTotal = grandIncrement

  const priorNet = moneyLike(details.netAmount)
  if (priorNet) next.netAmount = addMoney(priorNet, netIncrement)

  const priorVat = moneyLike(details.vatAmount)
  if (priorVat || !isZeroMoney(taxIncrement)) {
    next.vatAmount = addMoney(priorVat ?? '0.00', taxIncrement)
  }

  const priorBalance = moneyLike(details.balanceDue)
  if (priorBalance) next.balanceDue = addMoney(priorBalance, grandIncrement)

  return next
}

/**
 * Price an extension from the staff-entered period unit amount × calendar days
 * (monthly ÷30, weekly ÷7, daily × days) — not ceil(period units).
 */
async function resolveExtensionQuote(
  contract: ContractRecord,
  _vehicleId: string,
  input: ExtendContractBody,
): Promise<{
  currency: string
  unitAmount: string
  quantityDays: number
  totalAmount: string
  rateType: string
  rentalPeriod: RentalPeriod
  additionalCharges: string
  addVat: boolean
  amountContainsVat: boolean
  taxRatePercent: string
  billUnitAmount: string
  billTotalAmount: string
  billAdditionalAmount: string
  chargeQuantity: number
  extensionTaxAmount: string
  additionalTaxAmount: string
  periodAddonsNet: string
  periodAddonsTax: string
}> {
  const details = (contract.details ?? {}) as Record<string, unknown>
  const rawPeriod = String(input.rentalPeriod ?? details.rentalPeriod ?? 'daily').toLowerCase()
  const rentalPeriod: RentalPeriod =
    rawPeriod === 'weekly' || rawPeriod === 'monthly' ? rawPeriod : 'daily'
  const quantityDays = Math.max(
    1,
    Math.ceil((input.endsAt.getTime() - input.startsAt.getTime()) / (24 * 60 * 60 * 1000)),
  )
  const additionalCharges = '0.00'
  const amountContainsVat = input.amountContainsVat === true
  const addVat = !amountContainsVat && input.addVat === true
  const taxRatePercent = amountContainsVat || addVat ? '5.00' : '0.00'

  const unitAmount = normalizeMoney(String(input.unitAmount ?? '0'))
  if (unitAmount === '0.00') {
    throw invalidField('unitAmount', 'Enter the unit amount for this extension.')
  }
  const currency = (contract.currency ?? DEFAULT_CURRENCY).toUpperCase()

  const grossTotal = extensionRentalAmount(unitAmount, quantityDays, rentalPeriod)

  // Inclusive: store net so exclusive invoice tax rebuilds the same gross.
  // Add VAT / none: store entered amounts; invoice uses taxRatePercent.
  const rentalBilled = amountContainsVat
    ? netFromInclusiveGross(grossTotal)
    : {
        net: grossTotal,
        vat: addVat ? percentOfMoney(grossTotal, '5.00') : '0.00',
      }

  // Daily exclusive: unit × days. Weekly/monthly (and inclusive) bill as one line so
  // pro-rata remainder cents stay exact.
  const chargeQuantity = amountContainsVat || rentalPeriod !== 'daily' ? 1 : quantityDays
  const billUnitAmount =
    amountContainsVat || rentalPeriod !== 'daily' ? rentalBilled.net : unitAmount

  return {
    currency,
    unitAmount,
    quantityDays,
    totalAmount: grossTotal,
    rateType: rentalPeriod.toUpperCase(),
    rentalPeriod,
    additionalCharges,
    addVat,
    amountContainsVat,
    taxRatePercent,
    billUnitAmount,
    billTotalAmount: rentalBilled.net,
    billAdditionalAmount: '0.00',
    chargeQuantity,
    extensionTaxAmount: rentalBilled.vat,
    additionalTaxAmount: '0.00',
    periodAddonsNet: '0.00',
    periodAddonsTax: '0.00',
  }
}

/** Extract VAT from a VAT-inclusive gross (5/105), matching contract form amountContainsVat. */
function netFromInclusiveGross(gross: string): { net: string; vat: string } {
  const normalized = normalizeMoney(gross)
  if (isZeroMoney(normalized)) return { net: '0.00', vat: '0.00' }
  const [whole = '0', fraction = '00'] = normalized.replace(/^-/, '').split('.')
  const cents = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0').slice(0, 2))
  // vat = round_half_up(cents * 5 / 105)
  const vatCents = (cents * 5n + 52n) / 105n
  const netCents = cents - vatCents
  const fmt = (value: bigint) => `${value / 100n}.${(value % 100n).toString().padStart(2, '0')}`
  return { net: fmt(netCents), vat: fmt(vatCents) }
}

export async function amendPricing(ctx: AccessContext, id: string, input: AmendPricingBody, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.CONTRACT_AMEND_PRICING)
  const contract = await loadAccessibleContract(ctx, id)
  if (contract.status !== CONTRACT_STATUSES.ACTIVE && contract.status !== CONTRACT_STATUSES.APPROVED) {
    throw invalidField('status', 'Pricing can be amended on an approved or active contract.')
  }
  const charges = await listCharges(contract.id)
  const current = [...charges].reverse().find((charge) => !charge.supersededBy && charge.kind !== 'EXTENSION')
  if (!current) throw conflict('There is no pricing row to amend.')
  const days = Number(current.quantityDays)
  const newTotal = multiplyMoney(input.unitAmount, days)
  const amendment = await insertAmendment({
    contractId: contract.id,
    organizationId: contract.organizationId,
    previousChargeId: String(current._id),
    previousTotal: String(current.totalAmount),
    newUnitAmount: input.unitAmount,
    newTotal,
    currency: String(current.currency),
    quantityDays: days,
    reason: input.reason,
    effectiveAt: input.effectiveAt,
    createdBy: ctx.userId,
  })
  const amendmentId = String(amendment._id)
  const previousChargeId = String(current._id)
  const amendmentCharge = await insertCharge({
    contractId: contract.id,
    organizationId: contract.organizationId,
    kind: CHARGE_KINDS.AMENDMENT,
    sourceId: amendmentId,
    currency: String(current.currency),
    unitAmount: input.unitAmount,
    quantityDays: days,
    totalAmount: newTotal,
    rateType: String(current.rateType),
    periodStart: new Date(current.periodStart),
    periodEnd: new Date(current.periodEnd),
    createdBy: ctx.userId,
  })
  await supersedeCharge(previousChargeId, amendmentId)
  await audit(AUDIT_ACTIONS.CONTRACT_AMEND, contract, ctx.userId, meta, {
    contractNumber: contract.contractNumber,
    amendmentId,
  })
  try {
    const {
      creditInvoicedChargeForAmendment,
      ensureSupplementalInvoiceForContract,
    } = await import('../finance/contract-invoice.service.js')
    await creditInvoicedChargeForAmendment(
      ctx,
      contract,
      previousChargeId,
      meta,
      input.reason || 'Pricing amendment credit',
    )
    const amendmentChargeId = amendmentCharge?._id ? String(amendmentCharge._id) : undefined
    await ensureSupplementalInvoiceForContract(ctx, contract, meta, {
      reason: 'amendment',
      chargeIds: amendmentChargeId ? [amendmentChargeId] : undefined,
    })
  } catch {
    // Amendment must succeed even if credit / supplemental invoicing fails.
  }
  return detail(contract)
}

export async function replaceVehicle(ctx: AccessContext, id: string, input: ReplaceVehicleBody, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.CONTRACT_REPLACE_VEHICLE)
  const contract = await loadAccessibleContract(ctx, id)
  if (contract.status !== CONTRACT_STATUSES.ACTIVE) {
    throw invalidField('status', 'Only an active contract can replace a vehicle.')
  }
  const already = await findReplacementAt(contract.id, input.occurredAt, input.vehicleId)
  if (already) return detail(contract)
  const rows = await listAssignmentsForContract(contract.id, contract.organizationId)
  const open = openAssignment(rows)
  if (!open) throw conflict('The contract has no open vehicle assignment.')
  if (input.occurredAt <= open.startsAt || input.occurredAt >= open.endsAt) {
    throw invalidField('occurredAt', 'The replacement must fall inside the open assignment.')
  }
  const next = await requireVehicle(ctx, input.vehicleId, contract.organizationId, contract.type)
  if (next.id === open.vehicleId) throw invalidField('vehicleId', 'Choose a different vehicle.')

  const newMileageKm = input.newMileageKm ?? input.mileageKm
  const newFuelPercent = input.newFuelPercent
  if (newMileageKm == null) throw invalidField('newMileageKm', 'Enter KM Out for the new vehicle.')
  if (newFuelPercent == null) throw invalidField('newFuelPercent', 'Enter fuel level for the new vehicle.')

  const handover = await findHandover(contract.id)
  if (handover && input.previousMileageKm < Number(handover.mileageKm)) {
    throw invalidField(
      'previousMileageKm',
      'KM In on the previous vehicle cannot be lower than KM Out from handover.',
    )
  }

  const created = await withVehicleLock(next.id, async () => {
    const current = await findVehicleById(next.id)
    if (!current || isNonOperationalStatus(current.status)) {
      throw conflict('The replacement vehicle is not available.')
    }
    const overlapping = await findActiveAssignmentsOverlapping(
      current.id,
      current.organizationId,
      input.occurredAt,
      open.endsAt,
    )
    if (!decideAssignment(overlapping, { startsAt: input.occurredAt, endsAt: open.endsAt }).accepted) {
      throw conflict('The replacement vehicle is not available for this period.')
    }
    return insertVehicleAssignment({
      vehicleId: current.id,
      organizationId: current.organizationId,
      branchId: current.branchId,
      startsAt: input.occurredAt,
      endsAt: open.endsAt,
      reason: `Replacement on ${contract.contractNumber}`,
      createdBy: ctx.userId,
      contractId: contract.id,
      assignmentType: ASSIGNMENT_TYPES.REPLACEMENT,
      sourceAssignmentId: open.id,
      vehiclePlate: current.plateNumber,
    })
  })

  const closed = await moveAssignmentEnd({
    assignmentId: open.id,
    vehicleId: open.vehicleId,
    organizationId: open.organizationId,
    expectedEndsAt: open.endsAt,
    endsAt: input.occurredAt,
  })
  if (!closed) {
    await releaseVehicleAssignment(created.vehicleId, created.organizationId, created.id)
    throw conflict('The current assignment changed. The replacement was not applied.')
  }

  // End previous assignment so the old vehicle is no longer tied to this contract window.
  await releaseVehicleAssignment(open.vehicleId, open.organizationId, open.id)

  const replacementKind =
    String(input.replacementKind ?? 'permanent').toUpperCase() === 'TEMPORARY'
      ? ('TEMPORARY' as const)
      : ('PERMANENT' as const)

  const otherNotes = input.previousOtherNotes?.trim() || input.notes?.trim() || undefined
  const damageNotes = input.previousDamageNotes?.trim() || undefined
  const otherCharges = (
    input.otherCharges?.length
      ? input.otherCharges
      : input.otherChargeType && input.otherChargeAmount
        ? [{ type: input.otherChargeType, amount: input.otherChargeAmount }]
        : []
  )
    .map((row) => ({
      type: String(row.type ?? '').trim(),
      amount: String(row.amount ?? '').trim(),
    }))
    .filter((row) => row.type && row.amount && !isZeroMoney(row.amount))
  const otherChargeType = otherCharges[0]?.type
  const otherChargeAmount = otherCharges[0]?.amount
  const otherChargesTotal = otherCharges.reduce((sum, row) => sum + (Number(row.amount) || 0), 0)
  const otherChargesTotalMoney =
    otherChargesTotal > 0 ? formatMoney(otherChargesTotal) : undefined

  // Persist odometer on both vehicles when the reading advances.
  const previousVehicleLive = await findVehicleById(open.vehicleId)
  if (previousVehicleLive && input.previousMileageKm > previousVehicleLive.mileageKm) {
    await updateVehicle(previousVehicleLive.id, previousVehicleLive.organizationId, {
      mileageKm: input.previousMileageKm,
    })
  }
  if (newMileageKm > next.mileageKm) {
    await updateVehicle(next.id, next.organizationId, { mileageKm: newMileageKm })
  }

  const details = (contract.details ?? {}) as Record<string, unknown>
  const periodRaw = String(details.rentalPeriod ?? 'daily').toLowerCase()
  const period: RentalPeriod =
    periodRaw === 'weekly' || periodRaw === 'monthly' ? periodRaw : 'daily'
  const addVat = details.addVat === true || details.addVat === 'true'
  const amountContainsVat =
    details.amountContainsVat === true || details.amountContainsVat === 'true'
  const totalDaysForOriginal = Math.max(
    1,
    Math.ceil((contract.endsAt.getTime() - contract.startsAt.getTime()) / (24 * 60 * 60 * 1000)),
  )
  const originalRental = resolveOriginalRentalAmount(details, totalDaysForOriginal)
  const originalUnitRate = normalizeMoney(String(details.dailyRate ?? '0'))

  // Map legacy rateAdjustment* into billing methods when clients omit billingMethod.
  let billingMethod: ReplacementBillingMethod =
    (input.billingMethod as ReplacementBillingMethod | undefined) ??
    REPLACEMENT_BILLING_METHODS.ADJUST_AMOUNT
  let additionalAmount = input.additionalAmount
  let additionalCalcType: AdditionalCalcType = (input.additionalCalcType as AdditionalCalcType) ?? 'fixed'
  let replacementUnitRate = input.replacementUnitRate

  if (!input.billingMethod && input.rateAdjustmentKind && input.rateAdjustmentAmount) {
    if (input.rateAdjustmentKind === 'additional') {
      billingMethod = REPLACEMENT_BILLING_METHODS.ADDITIONAL_AMOUNT
      additionalAmount = input.rateAdjustmentAmount
      additionalCalcType = 'fixed'
    } else {
      billingMethod = REPLACEMENT_BILLING_METHODS.RECALCULATE
      const discounted = Math.max(0, toNumber(originalUnitRate) - toNumber(input.rateAdjustmentAmount))
      replacementUnitRate = formatMoney(discounted)
    }
  }

  const billingQuote = quoteReplacementBilling({
    billingMethod,
    contractStartsAt: contract.startsAt,
    contractEndsAt: open.endsAt,
    occurredAt: input.occurredAt,
    originalRentalAmount: originalRental,
    originalUnitRate,
    rentalPeriod: period,
    replacementUnitRate: replacementUnitRate || originalUnitRate,
    additionalCalcType,
    additionalAmount,
    addVat,
    amountContainsVat,
  })

  const replacement = await insertReplacement({
    contractId: contract.id,
    organizationId: contract.organizationId,
    previousVehicleId: open.vehicleId,
    replacementVehicleId: next.id,
    previousAssignmentId: open.id,
    replacementAssignmentId: created.id,
    previousPlate: open.vehiclePlate ?? contract.currentPlate ?? '',
    replacementPlate: next.plateNumber,
    reason: input.reason,
    notes: otherNotes,
    status: REPLACEMENT_STATUSES.COMPLETED,
    occurredAt: input.occurredAt,
    replacementKind,
    mileageKm: newMileageKm,
    newMileageKm,
    newFuelPercent,
    previousMileageKm: input.previousMileageKm,
    previousFuelPercent: input.previousFuelPercent,
    previousDamageNotes: damageNotes,
    previousOtherNotes: otherNotes,
    otherChargeType,
    otherChargeAmount,
    otherCharges,
    billingMethod,
    billingSnapshot: {
      ...billingQuote,
      replacementBillingReason: input.replacementBillingReason ?? null,
    },
    expectedReturnAt: input.expectedReturnAt,
    requestedBy: ctx.userId,
    approvedBy: ctx.userId,
  })
  const replacementId = String(replacement._id)

  for (const [index, row] of otherCharges.entries()) {
    const normalized = row.type.toLowerCase()
    const otherKind =
      normalized === 'fuel' || normalized.includes('fuel')
        ? CHARGE_KINDS.FUEL
        : normalized === 'mileage' || normalized.includes('mileage')
          ? CHARGE_KINDS.MILEAGE
          : normalized === 'toll' || normalized.includes('toll')
            ? CHARGE_KINDS.TOLL_RECOVERY
            : CHARGE_KINDS.ADDON
    await insertCharge({
      contractId: contract.id,
      organizationId: contract.organizationId,
      kind: otherKind,
      sourceId: `replacement:${replacementId}:other:${index}:${normalized.slice(0, 40)}`,
      currency: String(contract.currency || 'AED'),
      unitAmount: row.amount,
      quantityDays: 1,
      totalAmount: row.amount,
      rateType: 'FIXED',
      periodStart: input.occurredAt,
      periodEnd: input.occurredAt,
      createdBy: ctx.userId,
    })
  }

  // Customer-facing rental delta only (adjust_amount is internal allocation — no charge).
  let adjustmentTotal: string | null = null
  if (billingQuote.needsSupplementalInvoice && !isZeroMoney(billingQuote.additionalRentalAmount)) {
    adjustmentTotal = billingQuote.additionalRentalAmount
    await insertCharge({
      contractId: contract.id,
      organizationId: contract.organizationId,
      kind: CHARGE_KINDS.VEHICLE_ADJUSTMENT,
      sourceId: `replacement:${replacementId}:rental`,
      currency: String(contract.currency || 'AED'),
      unitAmount: billingQuote.additionalRentalAmount,
      quantityDays: 1,
      totalAmount: billingQuote.additionalRentalAmount,
      rateType: period.toUpperCase(),
      periodStart: input.occurredAt,
      periodEnd: open.endsAt,
      taxRatePercent: addVat || amountContainsVat ? '5.00' : '0.00',
      taxAmount: billingQuote.vatOnDelta,
      createdBy: ctx.userId,
    })
  } else if (billingQuote.needsCreditNote && !isZeroMoney(billingQuote.creditAmount)) {
    // Record a negative adjustment so statements show the credit; also try a credit note.
    adjustmentTotal = `-${billingQuote.creditAmount}`
    await insertCharge({
      contractId: contract.id,
      organizationId: contract.organizationId,
      kind: CHARGE_KINDS.VEHICLE_ADJUSTMENT,
      sourceId: `replacement:${replacementId}:credit`,
      currency: String(contract.currency || 'AED'),
      unitAmount: adjustmentTotal,
      quantityDays: 1,
      totalAmount: adjustmentTotal,
      rateType: period.toUpperCase(),
      periodStart: input.occurredAt,
      periodEnd: open.endsAt,
      createdBy: ctx.userId,
    })
  }

  const chargeRows = await listCharges(contract.id)
  const chargeTotal = chargeRows
    .filter((row) => !row.supersededBy)
    .reduce((sum, row) => sum + (Number(row.totalAmount) || 0), 0)
  const advancePaid = Number(details.advancePaid ?? details.paidTotal ?? 0) || 0
  const balanceFromDetails = Number(details.balanceDue)
  let pendingBase = Number.isFinite(balanceFromDetails)
    ? balanceFromDetails
    : Math.round((chargeTotal - advancePaid) * 100) / 100
  if (adjustmentTotal && Number.isFinite(balanceFromDetails)) {
    pendingBase += Number(adjustmentTotal) || 0
  }
  if (otherChargesTotalMoney && Number.isFinite(balanceFromDetails)) {
    pendingBase += otherChargesTotal || 0
  }
  const pendingAmount = Math.round(pendingBase * 100) / 100
  const pendingMoney = pendingAmount.toFixed(2)
  const priorAdjustment =
    typeof details.replacementChargeAmount === 'string' && details.replacementChargeAmount.trim()
      ? String(details.replacementChargeAmount)
      : '0.00'
  const cumulativeAdjustment = adjustmentTotal
    ? addMoney(priorAdjustment, adjustmentTotal)
    : priorAdjustment

  const nextDetails: Record<string, unknown> = {
    ...details,
    replacementPendingAmount: pendingMoney,
    replacementPreviousVehicleId: open.vehicleId,
    replacementPreviousPlate: open.vehiclePlate ?? contract.currentPlate ?? '',
    replacementChargeAmount: cumulativeAdjustment,
    balanceDue: pendingMoney,
    replacementBillingMethod: billingMethod,
    replacementPreviousAllocation: billingQuote.previousVehicleAllocation,
    replacementVehicleAllocation: billingQuote.replacementVehicleAllocation,
    replacementRevisedRental: billingQuote.revisedContractRental,
    replacementAdditionalRental: billingQuote.additionalRentalAmount,
    replacementCreditAmount: billingQuote.creditAmount,
    replacementRemainingDays: billingQuote.remainingChargeableDays,
    replacementPreviousDays: billingQuote.previousChargeableDays,
    lastReplacementCloseout: {
      replacementId,
      billingMethod,
      billingQuote,
      previousVehicleId: open.vehicleId,
      previousPlate: open.vehiclePlate ?? contract.currentPlate ?? '',
      previousMileageKm: input.previousMileageKm,
      previousFuelPercent: input.previousFuelPercent,
      previousDamageNotes: damageNotes ?? '',
      previousOtherNotes: otherNotes ?? '',
      otherChargeType: otherChargeType ?? '',
      otherChargeAmount: otherChargeAmount ?? '',
      otherCharges,
      newVehicleId: next.id,
      newPlate: next.plateNumber,
      newMileageKm,
      newFuelPercent,
      occurredAt: input.occurredAt.toISOString(),
      expectedReturnAt: input.expectedReturnAt?.toISOString() ?? null,
    },
  }

  if (billingMethod === REPLACEMENT_BILLING_METHODS.RECALCULATE && replacementUnitRate) {
    nextDetails.dailyRate = normalizeMoney(replacementUnitRate)
  }
  if (
    billingMethod === REPLACEMENT_BILLING_METHODS.ADDITIONAL_AMOUNT ||
    billingMethod === REPLACEMENT_BILLING_METHODS.RECALCULATE
  ) {
    nextDetails.amountOverride = billingQuote.revisedContractRental
    const priorGrandRaw =
      typeof details.grandTotal === 'string' ? details.grandTotal.replace(/,/g, '').trim() : ''
    if (adjustmentTotal && /^-?\d+(\.\d+)?$/.test(priorGrandRaw)) {
      nextDetails.grandTotal = addMoney(priorGrandRaw, adjustmentTotal)
    } else if (billingMethod === REPLACEMENT_BILLING_METHODS.ADDITIONAL_AMOUNT) {
      nextDetails.grandTotal = billingQuote.revisedContractRental
    } else {
      nextDetails.grandTotal = billingQuote.revisedContractRental
    }
  }
  if (otherChargesTotalMoney) {
    const priorGrandRaw =
      typeof nextDetails.grandTotal === 'string'
        ? String(nextDetails.grandTotal).replace(/,/g, '').trim()
        : typeof details.grandTotal === 'string'
          ? details.grandTotal.replace(/,/g, '').trim()
          : ''
    if (/^-?\d+(\.\d+)?$/.test(priorGrandRaw)) {
      nextDetails.grandTotal = addMoney(priorGrandRaw, otherChargesTotalMoney)
    }
  }

  // Permanent: previous vehicle becomes Available. Temporary: keep Reserved for return.
  const previousVehicle = await findVehicleById(open.vehicleId)
  if (
    previousVehicle &&
    (previousVehicle.status === VEHICLE_STATUSES.RENTED ||
      previousVehicle.status === VEHICLE_STATUSES.RESERVED)
  ) {
    const nextPrevStatus =
      replacementKind === 'TEMPORARY' ? VEHICLE_STATUSES.RESERVED : VEHICLE_STATUSES.AVAILABLE
    if (previousVehicle.status !== nextPrevStatus) {
      await transitionVehicleStatus(
        previousVehicle.id,
        previousVehicle.organizationId,
        previousVehicle.status,
        nextPrevStatus,
      )
    }
  }

  if (next.status === VEHICLE_STATUSES.AVAILABLE || next.status === VEHICLE_STATUSES.RESERVED) {
    await transitionVehicleStatus(next.id, next.organizationId, next.status, VEHICLE_STATUSES.RENTED)
  }

  const saved = await transitionContract(contract.id, contract.organizationId, CONTRACT_STATUSES.ACTIVE, CONTRACT_STATUSES.ACTIVE, {
    currentVehicleId: next.id,
    currentPlate: next.plateNumber,
    currentVehicleName: vehicleDisplayName(next),
    currentVin: next.vin,
    details: nextDetails,
  })
  await audit(AUDIT_ACTIONS.CONTRACT_REPLACE, saved ?? contract, ctx.userId, meta, {
    contractNumber: contract.contractNumber,
    previousVehicleId: open.vehicleId,
    replacementVehicleId: next.id,
    previousAssignmentId: open.id,
    replacementAssignmentId: created.id,
    replacementKind,
    billingMethod,
    billingQuote,
    mileageKm: newMileageKm,
    newMileageKm,
    newFuelPercent,
    previousMileageKm: input.previousMileageKm,
    previousFuelPercent: input.previousFuelPercent,
    previousDamageNotes: damageNotes ?? null,
    previousOtherNotes: otherNotes ?? null,
    otherChargeType: otherChargeType ?? null,
    otherChargeAmount: otherChargeAmount ?? null,
    otherCharges,
    pendingAmount: pendingMoney,
    chargeAmount: adjustmentTotal,
    replacementId,
    expectedReturnAt: input.expectedReturnAt?.toISOString() ?? null,
  })

  if (saved) {
    try {
      const { generateContractPdfDocument } = await import('../pdf/operational-documents.service.js')
      await generateContractPdfDocument(ctx, saved, meta, { reason: 'updated' })
      const { generateReplacementAgreementPdf } = await import(
        '../pdf/generate-replacement-agreement.service.js'
      )
      await generateReplacementAgreementPdf(ctx, saved, meta)
    } catch {
      // Replacement must succeed even if PDF regeneration fails.
    }

    const needsInvoiceWork =
      Boolean(adjustmentTotal) ||
      Boolean(otherChargesTotalMoney) ||
      billingQuote.needsCreditNote

    if (needsInvoiceWork) {
      try {
        const {
          syncInvoiceOnContractUpdate,
          ensureSupplementalInvoiceForContract,
        } = await import('../finance/contract-invoice.service.js')
        await syncInvoiceOnContractUpdate(ctx, saved, meta, { reason: 'vehicle_replaced' })
        if (billingQuote.needsSupplementalInvoice || otherChargesTotalMoney) {
          await ensureSupplementalInvoiceForContract(ctx, saved, meta, {
            reason: 'vehicle_replaced',
          })
        }
        if (billingQuote.needsCreditNote && !isZeroMoney(billingQuote.creditAmount)) {
          await issueReplacementCreditNote(ctx, saved, billingQuote.creditAmount, meta, replacementId)
        }
      } catch {
        // Replacement must succeed even if invoice sync / supplemental fails.
      }
    }
  }

  return detail(saved ?? contract)
}

/** Credit the difference when recalculate lowers rental vs already-invoiced amount. */
async function issueReplacementCreditNote(
  ctx: AccessContext,
  contract: ContractRecord,
  creditAmount: string,
  meta: RequestMeta,
  replacementId: string,
): Promise<void> {
  const { listInvoices } = await import('../../repositories/finance/finance.repository.js')
  const { DOC_STATUSES } = await import('../../constants/finance.js')
  const page = await listInvoices({
    organizationId: contract.organizationId,
    contractId: contract.id,
    skip: 0,
    take: 20,
    sort: 'createdAt',
    order: 'desc',
  })
  const posted = page.items.find((row) => row.status === DOC_STATUSES.POSTED)
  if (!posted) return

  const { createCreditNoteDraft, postCreditNote } = await import('../finance/note.service.js')
  if (!hasPermission(ctx, PERMISSIONS.CREDIT_NOTE_CREATE)) return

  const draft = await createCreditNoteDraft(
    ctx,
    {
      invoiceId: posted.id,
      documentDate: new Date(),
      reason: `Vehicle replacement recalculation credit (${replacementId})`,
      lines: [
        {
          description: 'Vehicle replacement — rental recalculation credit',
          quantity: 1,
          unitPrice: normalizeMoney(creditAmount),
          discountAmount: '0.00',
          taxRatePercent: '0.00',
        },
      ],
    },
    meta,
  )
  if (hasPermission(ctx, PERMISSIONS.CREDIT_NOTE_POST)) {
    try {
      await postCreditNote(ctx, draft.id, meta)
    } catch {
      // Draft remains for manual post.
    }
  }
}

async function inspection(
  ctx: AccessContext,
  id: string,
  permission: (typeof PERMISSIONS)[keyof typeof PERMISSIONS],
  options: { allowApproved?: boolean } = {},
) {
  assertPermission(ctx, permission)
  const contract = await loadAccessibleContract(ctx, id)
  const allowed =
    contract.status === CONTRACT_STATUSES.ACTIVE ||
    contract.status === CONTRACT_STATUSES.SUSPENDED ||
    (Boolean(options.allowApproved) && contract.status === CONTRACT_STATUSES.APPROVED)
  if (!allowed) {
    throw invalidField(
      'status',
      options.allowApproved
        ? 'Handover applies to an approved or active contract.'
        : 'Return applies to an active contract.',
    )
  }
  const rows = await listAssignmentsForContract(contract.id, contract.organizationId)
  const open = openAssignment(rows)
  if (!open) throw conflict('The contract has no open vehicle assignment.')
  return { contract, open }
}

/** D034 — actual handover activates rental; signature alone does not. */
export async function recordHandover(ctx: AccessContext, id: string, input: HandoverBody, meta: RequestMeta) {
  const { contract, open } = await inspection(ctx, id, PERMISSIONS.CONTRACT_HANDOVER, { allowApproved: true })
  const existing = await findHandover(contract.id)
  if (existing) {
    if (contract.status === CONTRACT_STATUSES.APPROVED) {
      // Self-heal older rows that recorded handover before activation wiring.
      return activateFromHandover(ctx, contract, open, meta)
    }
    return detail(contract)
  }
  if (!contract.acceptedTermsVersionId) {
    throw invalidField('terms', 'Approve and sign the contract terms before handover.')
  }
  const signed = await findSignedTerms(contract.id, contract.acceptedTermsVersionId)
  if (!signed) throw invalidField('signature', 'The accepted terms must be signed before handover.')

  // D027 — expired required compliance blocks eligible handover.
  const liveVehicle = await findVehicleById(open.vehicleId)
  if (liveVehicle) {
    const { assertComplianceAllowsHandover } = await import('../vehicles/fleet-ops.service.js')
    assertComplianceAllowsHandover(liveVehicle)
  }
  await insertHandover({
    contractId: contract.id,
    organizationId: contract.organizationId,
    assignmentId: open.id,
    occurredAt: input.occurredAt,
    mileageKm: input.mileageKm,
    fuelPercent: input.fuelPercent,
    condition: input.condition,
    notes: input.notes,
    acknowledged: input.acknowledged,
    staffUserId: ctx.userId,
  })
  await audit(AUDIT_ACTIONS.CONTRACT_HANDOVER, contract, ctx.userId, meta, {
    contractNumber: contract.contractNumber,
  })
  return activateFromHandover(ctx, contract, open, meta)
}

async function activateFromHandover(
  ctx: AccessContext,
  contract: ContractRecord,
  open: VehicleAssignmentRecord,
  meta: RequestMeta,
) {
  let current = contract
  if (current.status === CONTRACT_STATUSES.APPROVED) {
    assertMove(current.status, CONTRACT_STATUSES.ACTIVE)
    const vehicle = await findVehicleById(open.vehicleId)
    const saved = await transitionContract(
      current.id,
      current.organizationId,
      CONTRACT_STATUSES.APPROVED,
      CONTRACT_STATUSES.ACTIVE,
      {
        activatedAt: new Date(),
        originalEndsAt: current.originalEndsAt ?? current.endsAt,
        currentPlate: open.vehiclePlate ?? vehicle?.plateNumber ?? current.currentPlate,
        currentVehicleName: vehicle ? vehicleDisplayName(vehicle) : current.currentVehicleName,
        currentVin: vehicle?.vin ?? current.currentVin,
        currentVehicleId: open.vehicleId,
      },
    )
    if (!saved) {
      const latest = await loadAccessibleContract(ctx, current.id)
      if (latest.status !== CONTRACT_STATUSES.ACTIVE) {
        throw conflict('Contract changed in the meantime. Reload and retry.')
      }
      current = latest
    } else {
      await writeHistory(saved, CONTRACT_STATUSES.APPROVED, CONTRACT_STATUSES.ACTIVE, 'activated on handover', ctx.userId)
      await audit(AUDIT_ACTIONS.CONTRACT_ACTIVATE, saved, ctx.userId, meta, {
        contractNumber: saved.contractNumber,
        assignmentId: open.id,
        activatedByHandover: true,
      })
      current = saved
    }
  }

  const liveVehicle = await findVehicleById(open.vehicleId)
  if (
    liveVehicle &&
    liveVehicle.status !== VEHICLE_STATUSES.RENTED &&
    (liveVehicle.status === VEHICLE_STATUSES.AVAILABLE || liveVehicle.status === VEHICLE_STATUSES.RESERVED)
  ) {
    const moved = await transitionVehicleStatus(
      liveVehicle.id,
      liveVehicle.organizationId,
      liveVehicle.status,
      VEHICLE_STATUSES.RENTED,
    )
    if (!moved) {
      await updateVehicle(liveVehicle.id, liveVehicle.organizationId, { status: VEHICLE_STATUSES.RENTED })
    }
  }

  // D035 — materialize protection/addon charges at custody start (idempotent / no duplicates).
  const { syncContractProtectionCharges } = await import('./contract-charges.service.js')
  await syncContractProtectionCharges(current, ctx.userId)

  const sealed = await sealPartySnapshot(current)

  let invoiceId: string | undefined
  try {
    const { ensureInvoiceOnContractActivation } = await import('../finance/contract-invoice.service.js')
    const invoiceResult = await ensureInvoiceOnContractActivation(ctx, sealed, meta)
    invoiceId = invoiceResult.invoiceId
  } catch {
    // Handover must succeed even if invoicing fails; failures are audited in the invoice service.
  }

  try {
    const { generateOperationalPdfsOnActivation } = await import('../pdf/operational-documents.service.js')
    await generateOperationalPdfsOnActivation(ctx, sealed, invoiceId, meta)
  } catch {
    // Handover must succeed even if PDF generation fails.
  }

  return detail(sealed)
}

export async function recordReturn(ctx: AccessContext, id: string, input: ReturnBody, meta: RequestMeta) {
  const { contract, open } = await inspection(ctx, id, PERMISSIONS.CONTRACT_RETURN)
  const existing = await findReturn(contract.id)
  if (existing) return detail(contract)
  const handover = await findHandover(contract.id)
  if (handover) {
    if (input.occurredAt < new Date(handover.occurredAt)) {
      throw invalidField('occurredAt', 'Return cannot be before handover.')
    }
    if (input.mileageKm < Number(handover.mileageKm)) {
      throw invalidField('mileageKm', 'Return mileage cannot be less than the handover mileage.')
    }
  }
  await insertReturn({
    contractId: contract.id,
    organizationId: contract.organizationId,
    assignmentId: open.id,
    occurredAt: input.occurredAt,
    mileageKm: input.mileageKm,
    fuelPercent: input.fuelPercent,
    condition: input.condition,
    damageNotes: input.damageNotes,
    notes: input.notes,
    acknowledged: input.acknowledged,
    staffUserId: ctx.userId,
  })
  // D022 — return does not mark ready before inspection and preparation.
  const { markReturnedForPreparation } = await import('../vehicles/fleet-ops.service.js')
  await markReturnedForPreparation(open.vehicleId, contract.organizationId)

  // D035 — optional mileage/fuel event charges (unique sourceId; duplicates rejected).
  const details = (contract.details ?? {}) as Record<string, unknown>
  const { insertUniqueEventCharge } = await import('./contract-charges.service.js')
  const { CHARGE_KINDS } = await import('../../constants/contracts.js')
  const mileageFee = typeof details.excessMileageAmount === 'string' ? details.excessMileageAmount : undefined
  const fuelFee = typeof details.excessFuelAmount === 'string' ? details.excessFuelAmount : undefined
  if (mileageFee) {
    await insertUniqueEventCharge({
      contract,
      kind: CHARGE_KINDS.MILEAGE,
      sourceId: `return:${contract.id}:mileage`,
      amount: mileageFee,
      actorUserId: ctx.userId,
    })
  }
  if (fuelFee) {
    await insertUniqueEventCharge({
      contract,
      kind: CHARGE_KINDS.FUEL,
      sourceId: `return:${contract.id}:fuel`,
      amount: fuelFee,
      actorUserId: ctx.userId,
    })
  }

  if (mileageFee || fuelFee) {
    try {
      const { ensureSupplementalInvoiceForContract } = await import('../finance/contract-invoice.service.js')
      await ensureSupplementalInvoiceForContract(ctx, contract, meta, { reason: 'return_charges' })
    } catch {
      // Return must succeed even if supplemental invoicing fails.
    }
  }

  // D040 — return advances operational closure without completing the contract.
  const closure = await recomputeClosureState(contract, ctx.userId)
  const withClosure = (await patchContractClosure(contract.id, contract.organizationId, closure)) ?? contract
  await audit(AUDIT_ACTIONS.CONTRACT_RETURN, withClosure, ctx.userId, meta, {
    contractNumber: withClosure.contractNumber,
    operationalStatus: closure.operationalStatus,
  })
  return detail(withClosure)
}

export async function addTerms(ctx: AccessContext, id: string, content: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.CONTRACT_UPDATE)
  const contract = await loadAccessibleContract(ctx, id)
  if (
    contract.status === CONTRACT_STATUSES.COMPLETED ||
    contract.status === CONTRACT_STATUSES.CANCELLED ||
    contract.status === CONTRACT_STATUSES.TERMINATED
  ) {
    throw invalidField('status', 'Terms cannot be added to a closed contract.')
  }
  const latest = await latestTerms(contract.id)
  const version = latest ? Number(latest.version) + 1 : 1
  await insertTerms({
    contractId: contract.id,
    organizationId: contract.organizationId,
    version,
    content,
    status: 'DRAFT',
    createdBy: ctx.userId,
  })
  await audit(AUDIT_ACTIONS.CONTRACT_TERMS, contract, ctx.userId, meta, {
    contractNumber: contract.contractNumber,
    version,
  })
  return detail(contract)
}

export async function regenerateContractDocuments(
  ctx: AccessContext,
  id: string,
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.CONTRACT_UPDATE)
  const contract = await loadAccessibleContract(ctx, id)
  const { regenerateContractOperationalDocuments } = await import(
    '../pdf/operational-documents.service.js'
  )
  await regenerateContractOperationalDocuments(ctx, contract, meta)
  await audit(AUDIT_ACTIONS.CONTRACT_UPDATE, contract, ctx.userId, meta, {
    contractNumber: contract.contractNumber,
    regeneratedDocuments: true,
  })
  return detail(contract)
}

export async function signContract(ctx: AccessContext, id: string, input: SignatureBody, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.CONTRACT_UPDATE)
  const contract = await loadAccessibleContract(ctx, id)
  const terms = await latestTerms(contract.id)
  if (!terms) throw invalidField('terms', 'Add contract terms before signing.')
  const termsId = String(terms._id)
  const existing = await findSignedTerms(contract.id, termsId)
  if (existing && existing.signerName === input.signerName) return detail(contract)
  if (terms.status === 'DRAFT') await acceptTerms(termsId)
  try {
    await insertSignature({
      contractId: contract.id,
      organizationId: contract.organizationId,
      termsVersionId: termsId,
      signerName: input.signerName,
      status: SIGNATURE_STATUSES.SIGNED,
      provider: input.provider ?? 'internal',
      signedAt: new Date(),
    })
  } catch (error) {
    const code = (error as { code?: number }).code
    if (code !== 11000) throw error
  }
  if (contract.acceptedTermsVersionId !== termsId) {
    await transitionContract(contract.id, contract.organizationId, contract.status, contract.status, {
      acceptedTermsVersionId: termsId,
    })
  }
  await audit(AUDIT_ACTIONS.CONTRACT_SIGN, contract, ctx.userId, meta, {
    contractNumber: contract.contractNumber,
    termsVersionId: termsId,
    provider: input.provider ?? 'internal',
  })
  const fresh = await loadAccessibleContract(ctx, id)
  return detail(fresh)
}

export async function applySignatureCallback(ctx: AccessContext, input: SignatureCallbackBody, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.CONTRACT_UPDATE)
  const contract = await loadAccessibleContract(ctx, input.contractId)
  const duplicate = await findSignatureByEvent(contract.organizationId, input.externalEventId)
  if (duplicate) {
    await audit(AUDIT_ACTIONS.CONTRACT_SIGNATURE_DUPLICATE, contract, ctx.userId, meta, {
      externalEventId: input.externalEventId,
    })
    return { contract: await detail(contract), duplicate: true }
  }
  try {
    await insertSignature({
      contractId: contract.id,
      organizationId: contract.organizationId,
      termsVersionId: input.termsVersionId,
      signerName: input.signerName,
      status: input.status,
      provider: input.provider,
      signedAt: input.status === SIGNATURE_STATUSES.SIGNED ? new Date() : undefined,
      externalEventId: input.externalEventId,
    })
  } catch (error) {
    const code = (error as { code?: number }).code
    if (code !== 11000) throw error
    return { contract: await detail(contract), duplicate: true }
  }
  if (input.status === SIGNATURE_STATUSES.SIGNED) {
    await transitionContract(contract.id, contract.organizationId, contract.status, contract.status, {
      acceptedTermsVersionId: input.termsVersionId,
    })
  }
  await audit(AUDIT_ACTIONS.CONTRACT_SIGN, contract, ctx.userId, meta, {
    contractNumber: contract.contractNumber,
    externalEventId: input.externalEventId,
    provider: input.provider,
  })
  return { contract: await detail(await loadAccessibleContract(ctx, contract.id)), duplicate: false }
}

export async function convertBookingToContract(ctx: AccessContext, bookingId: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.BOOKING_CONVERT)
  assertPermission(ctx, PERMISSIONS.CONTRACT_CREATE)
  const booking = await loadAccessibleBooking(ctx, bookingId)
  const key = `booking:${booking.id}`
  const existing = await findContractByBookingId(booking.id)
  if (existing) {
    if (!canAccessContract(ctx, existing)) throw notFound('Contract was not found.')
    return detail(existing)
  }
  const claim = await claimContractKey(booking.organizationId, key, hashContractRequest({ bookingId: booking.id }))
  if (claim === 'replay') {
    const id = await contractIdForKey(booking.organizationId, key)
    if (id) return detail(await loadAccessibleContract(ctx, id))
  }
  if (claim === 'mismatch') throw conflict('This booking conversion was already used with a different request.')
  if (claim === 'busy') throw conflict('This conversion is already in progress. Retry.')

  try {
    const again = await findContractByBookingId(booking.id)
    if (again) {
      await attachContractKey(booking.organizationId, key, again.id)
      return detail(again)
    }
    if (booking.status !== BOOKING_STATUSES.CONFIRMED && booking.status !== BOOKING_STATUSES.CONVERTED) {
      throw invalidField('status', 'Only a confirmed booking can become a contract.')
    }
    if (!booking.vehicleId) throw invalidField('vehicleId', 'The booking has no vehicle.')
    // Resolve type from the customer first. Passing B2C here would reject a corporate booking.
    const customerProbe = await findCustomerById(booking.customerId)
    if (
      !customerProbe ||
      customerProbe.organizationId !== booking.organizationId ||
      !canAccessCustomer(ctx, customerProbe)
    ) {
      throw notFound('Customer was not found.')
    }
    const type =
      customerProbe.type === CUSTOMER_TYPES.CORPORATE ? CONTRACT_TYPES.B2B : CONTRACT_TYPES.B2C
    const customer = await requireCustomer(ctx, booking.customerId, booking.organizationId, type)
    const vehicle = await requireVehicle(ctx, booking.vehicleId, booking.organizationId, type)
    const contractNumber = await allocateContractNumber(booking.organizationId)
    const currency = (
      booking.pricing?.currency ||
      DEFAULT_CURRENCY
    )
      .toString()
      .trim()
      .toUpperCase() || DEFAULT_CURRENCY
    const contract = await insertContract({
      organizationId: booking.organizationId,
      legalEntityId: booking.legalEntityId,
      branchId: booking.branchId,
      contractNumber,
      type,
      status: CONTRACT_STATUSES.APPROVED,
      customerId: customer.id,
      customerSnapshot: snapshotOf(customer),
      bookingId: booking.id,
      currentVehicleId: vehicle.id,
      currentPlate: vehicle.plateNumber,
      currentVehicleName: vehicleDisplayName(vehicle),
      currentVin: vehicle.vin,
      startsAt: booking.startsAt,
      endsAt: booking.endsAt,
      currency,
      createdBy: ctx.userId,
    })
    const terms = await insertTerms({
      contractId: contract.id,
      organizationId: contract.organizationId,
      version: 1,
      content: `Terms carried from booking ${booking.bookingNumber}.`,
      status: 'ACCEPTED',
      createdBy: ctx.userId,
      effectiveAt: new Date(),
    })
    await transitionContract(contract.id, contract.organizationId, CONTRACT_STATUSES.APPROVED, CONTRACT_STATUSES.APPROVED, {
      acceptedTermsVersionId: String(terms._id),
      approvedBy: ctx.userId,
      approvedAt: new Date(),
    })
    if (booking.assignmentId) {
      const linked = await linkAssignmentToContract(booking.assignmentId, booking.organizationId, contract.id)
      if (!linked) throw conflict('The booking assignment could not be linked. No second assignment was created.')
    }
    if (booking.pricing) {
      await insertCharge({
        contractId: contract.id,
        organizationId: contract.organizationId,
        kind: CHARGE_KINDS.RENTAL,
        sourceId: contract.id,
        currency: (booking.pricing.currency || currency || DEFAULT_CURRENCY).toUpperCase(),
        unitAmount: booking.pricing.unitAmount,
        quantityDays: booking.pricing.quantityDays,
        totalAmount: booking.pricing.totalAmount,
        rateType: booking.pricing.rateType,
        periodStart: booking.startsAt,
        periodEnd: booking.endsAt,
        createdBy: ctx.userId,
      })
    }
    if (booking.status === BOOKING_STATUSES.CONFIRMED) {
      await transitionBooking(booking.id, booking.organizationId, BOOKING_STATUSES.CONFIRMED, BOOKING_STATUSES.CONVERTED, {
        conversionKey: key,
      })
    }
    await attachContractKey(contract.organizationId, key, contract.id)
    await writeHistory(contract, undefined, CONTRACT_STATUSES.APPROVED, 'booking', ctx.userId)
    await audit(AUDIT_ACTIONS.CONTRACT_CONVERT, contract, ctx.userId, meta, {
      contractNumber,
      bookingId: booking.id,
    })
    return detail(await loadAccessibleContract(ctx, contract.id))
  } catch (error) {
    await releaseContractKey(booking.organizationId, key)
    throw error
  }
}

export function billableOf(charges: { id: string; kind: string; sourceId: string; supersededBy?: string }[]) {
  return selectBillableCharges(charges)
}
