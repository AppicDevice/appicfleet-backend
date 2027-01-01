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
import { EMPLOYEE_CATEGORIES, WORKING_EMPLOYMENT_STATUSES } from '../../constants/hr.js'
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
  claimContractCreateKey,
  claimContractKey,
  countContractsByStatusAndType,
  contractIdForKey,
  deleteContractKey,
  findContractByBookingId,
  findContractByCreateKey,
  findContractById,
  isContractCreateCancelled,
  markContractCreateCancelled,
  findExtensionWindow,
  findExtensionByIdempotency,
  findReplacementByIdempotency,
  findAmendmentByIdempotency,
  findChargeBySource,
  findHandover,
  findReplacementAt,
  listReplacements,
  markReplacementRestored,
  setReplacementHoldAssignment,
  findReturn,
  findSignatureByEvent,
  findSignedTerms,
  hashContractRequest,
  insertAmendment,
  insertCharge,
  insertContract,
  insertExtension,
  updateExtensionFinanceLinks,
  insertHandover,
  insertReplacement,
  updatePendingChargeAmounts,
  updateReplacementBillingSnapshot,
  insertReturn,
  insertSignature,
  insertStatusEvent,
  insertTerms,
  latestTerms,
  listAmendments,
  listCharges,
  listContracts,
  listExtensions,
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
import { withMongoTransaction } from '../../database/with-transaction.js'
import { listDeposits } from '../../repositories/finance/finance.repository.js'
import { DEFAULT_CURRENCY, DEPOSIT_STATUSES } from '../../constants/finance.js'
import { recomputeClosureState } from './contract-closure.service.js'
import { listAgreementHistory } from '../../repositories/contracts/contract-agreement-history.repository.js'
import { listContractDamages } from '../../repositories/contracts/contract-damage.repository.js'
import {
  listContractDocuments,
} from '../../repositories/contracts/contract-document.repository.js'
import { findCustomerById } from '../../repositories/customers/customer.repository.js'
import {
  deleteAssignmentsForContract,
  insertVehicleAssignment,
  linkAssignmentToContract,
  listAssignmentsForContract,
  moveAssignmentEnd,
  releaseVehicleAssignment,
  suspendVehicleAssignment,
  updateAssignmentCustody,
  updateAssignmentSnapshot,
  type VehicleAssignmentRecord,
} from '../../repositories/vehicles/vehicle-assignment.repository.js'
import {
  advanceVehicleMileage,
  findVehicleById,
  findVehiclesByIds,
  transitionVehicleStatus,
  updateVehicle,
  type VehicleRecord,
} from '../../repositories/vehicles/vehicle.repository.js'
import {
  evaluateMileageReading,
  isDuplicateKeyError,
} from '../vehicles/vehicle-mileage.js'
import { applyVehicleCustodyReading } from '../vehicles/vehicle-custody-sync.service.js'
import {
  latestInspectionReading,
  resolveCurrentCustodyReadings,
} from './custody-readings.js'
import { VehicleInspection } from '../../models/vehicle-fleet.model.js'
import type { AccessContext, RequestMeta } from '../../types/access.js'
import { conflict, invalidField, notFound } from '../../utils/httpErrors.js'
import { addMoney, compareMoney, isZeroMoney, multiplyMoney, normalizeMoney, percentOfMoney, subtractMoney } from '../../utils/money.js'
import {
  assignmentHandoverInsert,
  handoverPatchIsEmpty,
  missingAssignmentHandoverPatch,
  isOriginalContractAssignment,
  originalContractAssignment,
  originalHandoverFromDetails,
  withOriginalHandoverAliases,
} from './assignment-handover.js'
import {
  extensionRentalAmount,
  money as formatMoney,
  periodUnits,
  toNumber,
  type RentalPeriod,
} from './contract-pricing.js'
import { findOrganizationById } from '../../repositories/organizations/organization.repository.js'
import {
  applyCanonicalContractPricing,
  applyProratedRentalFromDetails,
  applyVatToAmount,
  rentalDurationDays,
  resolveCustomPeriodDays,
  resolveRentalPeriod,
  vatFlagsFromDetails,
} from '../pricing/rental-pricing.service.js'
import {
  quoteReplacementBilling,
  resolveOriginalRentalAmount,
  originalUnitRateFromDetails,
  buildRentalPricingSegments,
  sumSegmentAmounts,
  type RentalPricingSegment,
  REPLACEMENT_BILLING_METHODS,
  type AdditionalCalcType,
  type ReplacementBillingMethod,
} from './replacement-billing.js'
import { resolvePreviousVehicleStatus } from './replacement-assignment.js'
import {
  abortAmendmentIdempotency,
  beginAmendmentIdempotency,
  finishAmendmentIdempotency,
} from './contract-amendment-idempotency.js'
import { resolvePagination, toPaginated } from '../../utils/pagination.js'
import { BOOKING_STATUSES } from '../../constants/bookings.js'
import type {
  AmendPricingBody,
  ContractStatsQuery,
  AbortContractCreateBody,
  CreateContractBody,
  ExtendContractBody,
  HandoverBody,
  ListContractsQuery,
  ReplaceVehicleBody,
  RestoreOriginalVehicleBody,
  ReturnBody,
  SignatureBody,
  SignatureCallbackBody,
  UpdateContractBody,
} from '../../validations/contract.validation.js'
import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES, recordAuditEvent } from '../audit/audit.service.js'
import { assertPermission, hasBranchAccess, hasPermission } from '../authorization/authorization.service.js'
import { loadAccessibleBooking } from '../bookings/booking-access.js'
import { billableDays } from '../bookings/booking-rules.js'
import { canAccessCustomer } from '../customers/customer-access.js'
import { addCustomer, changeCustomer } from '../customers/customer.service.js'
import { canTransition as canTransitionVehicleStatus, isNonOperationalStatus } from '../vehicles/status-rules.js'
import { assertVehicleAssignable } from '../vehicles/vehicle-availability.service.js'
import { withVehicleLock } from '../vehicles/vehicle-lock.service.js'
import { canAccessContract, isOrganizationWide, loadAccessibleContract, resolveContractOrganization } from './contract-access.js'
import { resolveBranchTimezone } from './contract-timezone.js'
import {
  contractCreateHasPayments,
  contractCreateIdempotencyKey,
  purgeFailedContractFinance,
  rollbackCreatedCustomers,
} from './contract-create-rollback.service.js'
// import { quoteContractWindow } from '../../services/contracts/contract-pricing.js'
import {
  activatesImmediatelyOnCreate,
  canTransition,
  canonicalContractType,
  extensionContinuity,
  freezeSnapshot,
  promoteDraftLeaseType,
  requiredCustomerType,
  requiresCustomerSignatureForActivation,
  selectBillableCharges,
} from './contract-rules.js'
import {
  replacementAssignmentAmounts,
  snapshotFromContractDetails,
} from './assignment-snapshot.js'
import { findBranchesByOrganization } from '../../repositories/branches/branch.repository.js'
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
    createdIds?: string[]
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
  input.createdIds?.push(created.id)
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
    createdIds?: string[]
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
      createdIds: input.createdIds,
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
    createdIds?: string[]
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
    createdIds: input.createdIds,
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
  if (!WORKING_EMPLOYMENT_STATUSES.includes(employee.status as never)) {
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
    createdIds?: string[]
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
    createdIds: input.createdIds,
  })
  const additional = await resolveAdditionalDriverCustomer(ctx, meta, {
    organizationId: input.organizationId,
    branchId: input.branchId,
    details: primary.details,
    existingCustomerId: input.existingAdditionalDriverCustomerId,
    createdIds: input.createdIds,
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

function isHoldAssignment(row: VehicleAssignmentRecord): boolean {
  return row.assignmentType === ASSIGNMENT_TYPES.HOLD
}

/** The live rental window. HOLD rows keep the original vehicle reserved and are never the open rental. */
function openAssignment(rows: VehicleAssignmentRecord[]): VehicleAssignmentRecord | undefined {
  return rows
    .filter((row) => row.status === ASSIGNMENT_STATUSES.ACTIVE && !isHoldAssignment(row))
    .sort((a, b) => b.startsAt.getTime() - a.startsAt.getTime())[0]
}

async function releaseContractHolds(contract: { id: string; organizationId: string }, freeReserved = false) {
  const rows = await listAssignmentsForContract(contract.id, contract.organizationId)
  for (const row of rows.filter((item) => item.status === ASSIGNMENT_STATUSES.ACTIVE && isHoldAssignment(item))) {
    await releaseVehicleAssignment(row.vehicleId, row.organizationId, row.id)
    if (!freeReserved) continue
    const vehicle = await findVehicleById(row.vehicleId)
    if (vehicle?.status === VEHICLE_STATUSES.RESERVED) {
      await freeContractVehicle(vehicle.id, vehicle.organizationId)
    }
  }
}

async function assertVehicleWindowAvailable(
  vehicle: VehicleRecord,
  startsAt: Date,
  endsAt: Date,
  contractId?: string,
  assignmentOnly = false,
): Promise<void> {
  await assertVehicleAssignable(
    vehicle,
    { startsAt, endsAt },
    {
      excludeContractId: contractId,
      assignmentOnly,
      message: 'That vehicle is no longer available for this period.',
    },
  )
}

async function latestVehicleInspection(organizationId: string, vehicleId: string) {
  return VehicleInspection.findOne({
    organizationId,
    vehicleId,
  })
    .sort({ occurredAt: -1 })
    .lean()
}

async function detail(contract: ContractRecord): Promise<ContractDetail> {
  const [loadedAssignments, charges, terms, signatures, extensions, replacements, amendments, handover, vehicleReturn, history, documents, damages, agreementHistory, settlements, liveVehicle, latestInspection] =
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
      contract.currentVehicleId
        ? findVehicleById(contract.currentVehicleId, { includeDeleted: true })
        : Promise.resolve(null),
      contract.currentVehicleId
        ? latestVehicleInspection(contract.organizationId, contract.currentVehicleId)
        : Promise.resolve(null),
    ])
  const assignments = await persistOriginalAssignmentHandover(
    contract,
    loadedAssignments,
    handover
      ? {
          mileageKm: Number(handover.mileageKm),
          fuelPercent: Number(handover.fuelPercent),
          occurredAt: handover.occurredAt instanceof Date ? handover.occurredAt : new Date(String(handover.occurredAt)),
          condition: handover.condition ? String(handover.condition) : undefined,
          notes: handover.notes ? String(handover.notes) : undefined,
        }
      : null,
  )
  if (vehicleReturn) {
    const returnedAssignment =
      assignments.find((row) => row.id === String(vehicleReturn.assignmentId)) ??
      assignments.find((row) => row.kmIn != null)
    const returnedVehicleId = returnedAssignment?.vehicleId ?? contract.currentVehicleId
    if (returnedVehicleId) {
      try {
        await syncVehicleMileageFromReading(
          returnedVehicleId,
          contract.organizationId,
          Number(vehicleReturn.mileageKm),
        )
        if (vehicleReturn.fuelPercent != null) {
          await updateVehicle(returnedVehicleId, contract.organizationId, {
            fuelPercent: Number(vehicleReturn.fuelPercent),
          })
        }
      } catch {
        // Contract details must still load if the returned vehicle was removed.
      }
    }
  }
  const enriched =
    contract.currentVehicleName || !liveVehicle
      ? contract
      : { ...contract, currentVehicleName: vehicleDisplayName(liveVehicle) }
  let withTotals = enriched
  let financialsPayload: Record<string, unknown> | undefined
  try {
    const { loadContractFinancials, applyContractFinancialOverlay } = await import(
      './contract-financial-summary.service.js'
    )
    const financials = await loadContractFinancials(enriched)
    const storedGrand = String(((enriched.details ?? {}) as Record<string, unknown>).grandTotal ?? '')
    if (storedGrand !== financials.summary.contractGrandTotal) {
      const { persistContractFinancialSnapshot } = await import('./contract-financial-summary.service.js')
      const persisted = await persistContractFinancialSnapshot(enriched).catch(() => enriched)
      withTotals = applyContractFinancialOverlay(persisted, financials)
    } else {
      withTotals = applyContractFinancialOverlay(enriched, financials)
    }
    financialsPayload = {
      ...financials.summary,
      originalRentalRewritten: financials.originalRentalRewritten,
      correctionPlan: financials.originalRentalRewritten
        ? [
            'Leave every issued invoice, credit note, debit note, payment allocation, and journal unchanged.',
            'Restore the original RENTAL charge quantity, net, VAT, and period from the original posted invoice line.',
            'Keep each EXTENSION charge and its separate extension invoice.',
            'Recompute contract.details totals from unique original + extension + other charge events.',
            'Do not void, reissue, or edit INV amounts that already posted correctly.',
          ]
        : [],
      reconciliation: financials.reconciliation,
    }
    if (financials.issuedOriginalRental) {
      const issued = financials.issuedOriginalRental
      for (const row of charges) {
        if (String(row._id) !== issued.chargeId) continue
        row.unitAmount = issued.taxableAmount
        row.quantityDays = 1
        row.totalAmount = issued.taxableAmount
        row.taxAmount = issued.taxAmount
      }
    }
  } catch {
    // Opening a contract must succeed even if finance documents cannot be rolled up.
  }
  const replacementPricing = buildContractReplacementPricing(withTotals, extensions, replacements, assignments)
  withTotals = {
    ...withTotals,
    details: {
      ...((withTotals.details ?? {}) as Record<string, unknown>),
      replacementPricing,
      rentalObligationNet: replacementPricing.obligationNet,
    },
  }
  const liveCustody = openAssignment(assignments)
  const inspectionReading = latestInspectionReading(
    latestInspection
      ? [
          {
            mileageKm: latestInspection.mileageKm,
            fuelPercent: latestInspection.fuelPercent,
            occurredAt:
              latestInspection.occurredAt instanceof Date
                ? latestInspection.occurredAt.toISOString()
                : String(latestInspection.occurredAt ?? ''),
          },
        ]
      : [],
  )
  const currentReadings = resolveCurrentCustodyReadings({
    vehicleMileageKm: liveVehicle?.mileageKm,
    assignmentKmOut: liveCustody?.kmOut,
    assignmentFuelOut: liveCustody?.fuelOut,
    inspectionMileageKm: inspectionReading.mileageKm,
    inspectionFuelPercent: inspectionReading.fuelPercent,
    originalHandoverMileageKm: handover ? Number(handover.mileageKm) : undefined,
    originalHandoverFuelPercent: handover ? Number(handover.fuelPercent) : undefined,
    useOriginalHandover: Boolean(liveCustody && isOriginalContractAssignment(liveCustody)),
  })
  return toContractDetail({
    contract: withTotals,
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
    financials: financialsPayload,
    replacementPricing,
    currentMileageKm: currentReadings.mileageKm,
    currentFuelPercent: currentReadings.fuelPercent,
  })
}

function buildContractReplacementPricing(
  contract: ContractRecord,
  extensions: Array<Record<string, unknown>>,
  replacements: Array<Record<string, unknown>>,
  assignments: Array<{ dailyRate?: string; rateAmount?: string; sourceAssignmentId?: string | null; startsAt: Date }>,
) {
  const details = (contract.details ?? {}) as Record<string, unknown>
  const period = resolveRentalPeriod(details.rentalPeriod)
  const customPeriodDays = resolveCustomPeriodDays(details.customPeriodDays)
  const originalEndsAt =
    contract.originalEndsAt ??
    (extensions[0]?.startsAt ? new Date(String(extensions[0].startsAt)) : contract.endsAt)
  const originalDays = Math.max(1, rentalDurationDays(contract.startsAt, originalEndsAt) || 1)
  const originalAssignment = originalContractAssignment(assignments)
  const originalUnitRate = normalizeMoney(
    String(
      details.originalDailyRate ??
        originalAssignment?.dailyRate ??
        originalAssignment?.rateAmount ??
        details.dailyRate ??
        '0',
    ),
  )
  const originalRental = resolveOriginalRentalAmount(
    { ...details, originalDailyRate: originalUnitRate },
    originalDays,
  )
  const segments = buildRentalPricingSegments({
    contractStartsAt: contract.startsAt,
    originalEndsAt,
    originalUnitRate,
    originalAgreedAmount: originalRental,
    rentalPeriod: period,
    customPeriodDays,
    extensions: extensions.map((row) => ({
      startsAt: new Date(String(row.startsAt)),
      endsAt: new Date(String(row.endsAt)),
      unitAmount: String(row.unitAmount ?? '0'),
      rentalPeriod: row.rentalPeriod ? String(row.rentalPeriod) : period,
    })),
    replacements: replacements.map((row) => {
      const snapshot =
        row.billingSnapshot && typeof row.billingSnapshot === 'object'
          ? (row.billingSnapshot as Record<string, unknown>)
          : {}
      return {
        occurredAt: new Date(String(row.occurredAt)),
        billingMethod: row.billingMethod ? String(row.billingMethod) : undefined,
        replacementUnitRate:
          typeof snapshot.replacementUnitRate === 'string' ? snapshot.replacementUnitRate : undefined,
      }
    }),
  })
  return {
    obligationNet: sumSegmentAmounts(segments),
    originalUnitRate,
    currentUnitRate: String(details.currentRentalRate ?? originalUnitRate),
    originalEndsAt: originalEndsAt.toISOString(),
    segments: segments.map((segment: RentalPricingSegment) => ({
      startsAt: segment.startsAt.toISOString(),
      endsAt: segment.endsAt.toISOString(),
      unitRate: segment.unitRate,
      rentalPeriod: segment.rentalPeriod,
      agreedAmount: segment.agreedAmount,
      source: segment.source,
    })),
  }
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

  // Inactive = contracts that are still drafts, regardless of commercial type.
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
    byStatus: Object.fromEntries(
      Object.values(CONTRACT_STATUSES).map((status) => [
        status.toLowerCase(),
        byStatus[status] ?? 0,
      ]),
    ),
  }
}

export async function getContract(ctx: AccessContext, id: string): Promise<ContractDetail> {
  assertPermission(ctx, PERMISSIONS.CONTRACT_VIEW)
  // Include trashed contracts so Trash detail / restore still works.
  const contract = await loadAccessibleContract(ctx, id, { includeDeleted: true })
  try {
    const { repairMissingContractAddonInvoice } = await import('../finance/contract-invoice.service.js')
    await repairMissingContractAddonInvoice(ctx, contract, {})
  } catch {
    // Opening a contract must succeed even if add-on invoice repair fails.
  }
  const closure = await recomputeClosureState(contract, ctx.userId)
  const withClosure =
    (await patchContractClosure(contract.id, contract.organizationId, closure)) ?? {
      ...contract,
      closure,
    }
  return detail(withClosure)
}

/** Contract-level ISO currency from form details, else org default. */
function resolveContractCurrency(details?: Record<string, unknown> | null): string {
  const raw = details?.currency
  const text = raw == null ? '' : String(raw).trim().toUpperCase()
  if (/^[A-Z]{3}$/.test(text)) return text
  return DEFAULT_CURRENCY
}

async function loadApplyProratedRental(organizationId: string): Promise<boolean> {
  const organization = await findOrganizationById(organizationId)
  return organization?.applyProratedRental === true
}

async function detailsWithResolvedTaxRate(
  organizationId: string,
  legalEntityId: string,
  details: Record<string, unknown> | undefined,
  at: Date,
  required: boolean,
): Promise<Record<string, unknown> | undefined> {
  if (!details) return details
  const flags = vatFlagsFromDetails(details)
  const vatApplicable = flags.addVat || flags.amountContainsVat
  try {
    const { resolveApplicableTax } = await import('../tax/tax-engine.service.js')
    const resolved = await resolveApplicableTax({
      organizationId,
      legalEntityId,
      at,
      vatApplicable,
      pricingMode: flags.amountContainsVat ? 'INCLUSIVE' : 'EXCLUSIVE',
      transactionType: 'CONTRACT',
    })
    return {
      ...details,
      taxRatePercent: vatApplicable ? resolved.taxRatePercent : '0.00',
    }
  } catch (error) {
    if (!required) return details
    const { taxConfigurationFailure } = await import('../tax/tax-engine.service.js')
    throw taxConfigurationFailure(error)
  }
}

async function canonicalContractDetails(
  details: Record<string, unknown> | undefined,
  startsAt: Date,
  endsAt: Date,
  organizationId: string,
  options?: { allowIncomplete?: boolean },
): Promise<Record<string, unknown> | undefined> {
  if (!details) return details
  try {
    const applyProratedRental = await loadApplyProratedRental(organizationId)
    return withOriginalHandoverAliases(
      applyCanonicalContractPricing(details, startsAt, endsAt, applyProratedRental),
    )
  } catch (error) {
    if (options?.allowIncomplete) return withOriginalHandoverAliases(details)
    throw invalidField('details', error instanceof Error ? error.message : 'Invalid rental pricing.')
  }
}

function originalHandoverForContract(
  contract: Pick<ContractRecord, 'details' | 'startsAt' | 'notes'>,
  extras?: {
    mileageKm?: number | null
    fuelPercent?: number | null
    occurredAt?: Date | string | null
    condition?: string | null
    handoverNotes?: string | null
    vehicleCondition?: string | null
  },
) {
  return originalHandoverFromDetails((contract.details ?? {}) as Record<string, unknown>, {
    startsAt: contract.startsAt,
    mileageKm: extras?.mileageKm,
    fuelPercent: extras?.fuelPercent,
    occurredAt: extras?.occurredAt,
    condition: extras?.condition ?? extras?.vehicleCondition,
    handoverNotes: extras?.handoverNotes,
  })
}

async function persistOriginalAssignmentHandover(
  contract: Pick<ContractRecord, 'id' | 'organizationId' | 'details' | 'startsAt' | 'notes'>,
  rows: VehicleAssignmentRecord[],
  officialHandover?: {
    mileageKm?: number
    fuelPercent?: number
    occurredAt?: Date
    condition?: string
    notes?: string
  } | null,
): Promise<VehicleAssignmentRecord[]> {
  const original = originalContractAssignment(rows)
  if (!original || !isOriginalContractAssignment(original)) return rows
  const handover = originalHandoverForContract(contract, {
    mileageKm: officialHandover?.mileageKm,
    fuelPercent: officialHandover?.fuelPercent,
    occurredAt: officialHandover?.occurredAt,
    condition: officialHandover?.condition,
    handoverNotes: officialHandover?.notes,
  })
  const patch = missingAssignmentHandoverPatch(original, handover)
  if (handoverPatchIsEmpty(patch)) return rows
  const saved = await updateAssignmentCustody({
    assignmentId: original.id,
    organizationId: contract.organizationId,
    patch,
  })
  if (!saved) return rows
  return rows.map((row) => (row.id === saved.id ? saved : row))
}

function defaultDraftWindow(startsAt?: Date, endsAt?: Date): { startsAt: Date; endsAt: Date } {
  const start = startsAt ?? new Date()
  const end = endsAt ?? new Date(start.getTime() + 24 * 60 * 60 * 1000)
  if (end.getTime() <= start.getTime()) throw invalidField('endsAt', 'Return must be after pickup.')
  return { startsAt: start, endsAt: end }
}

async function resolveDraftPlacement(
  ctx: AccessContext,
  organizationId: string,
  input: { vehicleBranchId?: string; vehicleLegalEntityId?: string; customerBranchId?: string; customerLegalEntityId?: string },
): Promise<{ branchId: string; legalEntityId: string }> {
  if (input.vehicleBranchId && input.vehicleLegalEntityId) {
    return { branchId: input.vehicleBranchId, legalEntityId: input.vehicleLegalEntityId }
  }
  if (input.customerBranchId && input.customerLegalEntityId) {
    return { branchId: input.customerBranchId, legalEntityId: input.customerLegalEntityId }
  }
  const branches = await findBranchesByOrganization(organizationId)
  const allowed = isOrganizationWide(ctx)
    ? branches
    : branches.filter((branch) => ctx.branchIds.includes(branch.id))
  const branch = allowed[0] ?? branches[0]
  if (!branch) throw invalidField('branchId', 'Create a branch before saving a draft contract.')
  return { branchId: branch.id, legalEntityId: branch.legalEntityId }
}

function draftTerms(terms?: string): string {
  const text = terms?.trim()
  return text && text.length >= 3 ? text : 'Draft'
}

async function assertContractReadyToActivate(contract: ContractRecord): Promise<void> {
  if (!contract.customerId) throw invalidField('customerId', 'Choose a customer before activation.')
  if (!contract.currentVehicleId) throw invalidField('vehicleId', 'Choose a vehicle before activation.')
  if (contract.endsAt.getTime() <= contract.startsAt.getTime()) {
    throw invalidField('endsAt', 'Return must be after pickup.')
  }
  const details = (contract.details ?? {}) as Record<string, unknown>
  const rate = details.dailyRate ?? details.rate ?? details.amountOverride ?? details.grandTotal
  if (contract.type !== 'NON_REVENUE' && contract.type !== 'BORROW' && (rate == null || String(rate).trim() === '')) {
    throw invalidField('details', 'Enter rental pricing before activation.')
  }
  const driver =
    contract.driverName?.trim() ||
    (typeof details.drvName === 'string' ? details.drvName.trim() : '') ||
    (details.hirerActingAsDriver === false ? '' : contract.customerSnapshot?.displayName ?? '')
  if (!driver && contract.type !== 'BORROW') {
    throw invalidField('driverName', 'Enter driver information before activation.')
  }
}

export async function quoteForCaller(
  ctx: AccessContext,
  input: {
    vehicleId: string
    startsAt: Date
    endsAt: Date
    organizationId?: string
    rentalPeriod?: string
  },
) {
  assertPermission(ctx, PERMISSIONS.CONTRACT_VIEW)
  const organizationId = resolveContractOrganization(ctx, input.organizationId)
  const vehicle = await requireVehicle(ctx, input.vehicleId, organizationId, CONTRACT_TYPES.B2C)
  const { contractQuoteTotals, resolveVehicleUnitRate } = await import('../pricing/vehicle-rate-quote.js')
  const resolved = await resolveVehicleUnitRate({
    vehicleId: vehicle.id,
    organizationId,
    startsAt: input.startsAt,
    endsAt: input.endsAt,
    rentalPeriod: input.rentalPeriod,
  })
  if (!resolved) return null
  const totals = contractQuoteTotals({
    startsAt: input.startsAt,
    endsAt: input.endsAt,
    rentalPeriod: input.rentalPeriod,
    unitAmount: resolved.unitAmount,
  })
  return {
    currency: resolved.currency,
    unitAmount: resolved.unitAmount,
    quantityDays: totals.quantityDays,
    totalAmount: totals.totalAmount,
    rateType: resolved.rateType,
    kind: CHARGE_KINDS.RENTAL,
  }
}

type CreateAttemptOptions = {
  isCancelled?: () => boolean
  /** Assistant saves stay Draft until the normal activation gate. */
  keepDraft?: boolean
}

async function assertCreateStillOpen(
  organizationId: string,
  createKey: string | undefined,
  options?: CreateAttemptOptions,
) {
  if (options?.isCancelled?.()) {
    throw conflict('Contract create was cancelled.')
  }
  if (createKey && (await isContractCreateCancelled(organizationId, contractCreateIdempotencyKey(createKey)))) {
    throw conflict('Contract create was cancelled.')
  }
}

export async function createDraft(
  ctx: AccessContext,
  input: CreateContractBody,
  meta: RequestMeta,
  options?: CreateAttemptOptions,
): Promise<ContractDetail> {
  assertPermission(ctx, PERMISSIONS.CONTRACT_CREATE)
  const organizationId = resolveContractOrganization(ctx, input.organizationId)
  const createKey = input.createKey?.trim() || undefined
  const idempotencyKey = createKey ? contractCreateIdempotencyKey(createKey) : undefined
  let claimedCreateKey = false
  if (idempotencyKey) {
    const claim = await claimContractCreateKey(organizationId, idempotencyKey, ctx.userId)
    if (claim === 'cancelled') throw conflict('Contract create was cancelled.')
    if (claim === 'busy') throw conflict('This contract create is already in progress.')
    claimedCreateKey = true
  }
  const createdCustomerIds: string[] = []
  const type = input.type
  const window = defaultDraftWindow(input.startsAt, input.endsAt)
  let contract: ContractRecord | undefined
  try {
    await assertCreateStillOpen(organizationId, createKey, options)
    const vehicle = input.vehicleId
      ? await requireVehicle(ctx, input.vehicleId, organizationId, canonicalContractType(type))
      : undefined
    let customer: Awaited<ReturnType<typeof requireCustomer>> | undefined
    if (input.newCustomer) {
      assertNewCustomerType(type, input.newCustomer.type)
      const created = await addCustomer(
        ctx,
        {
          ...input.newCustomer,
          organizationId,
          branchId: vehicle?.branchId ?? input.newCustomer.branchId,
        },
        meta,
      )
      createdCustomerIds.push(created.id)
      customer = await requireCustomer(ctx, created.id, organizationId, type)
    } else if (input.customerId) {
      customer = await requireCustomer(ctx, input.customerId, organizationId, type)
    }
    await assertCreateStillOpen(organizationId, createKey, options)
    const placement = await resolveDraftPlacement(ctx, organizationId, {
      vehicleBranchId: vehicle?.branchId,
      vehicleLegalEntityId: vehicle?.legalEntityId,
      customerBranchId: customer?.branchId,
      customerLegalEntityId: customer?.legalEntityId,
    })
    if (!canAccessContract(ctx, {
      organizationId,
      branchId: placement.branchId,
      legalEntityId: placement.legalEntityId,
    } as ContractRecord)) {
      throw notFound('Branch was not found.')
    }
    if (vehicle) {
      await assertVehicleWindowAvailable(vehicle, window.startsAt, window.endsAt)
    }
    const linkedDrivers = await linkContractDrivers(ctx, meta, {
      organizationId,
      branchId: placement.branchId,
      details: input.details,
      hirerCustomerId: customer?.id,
      createdIds: createdCustomerIds,
    })
    const contractNumber = await allocateContractNumber(organizationId)
    const currency = resolveContractCurrency(linkedDrivers.details)
    await assertCreateStillOpen(organizationId, createKey, options)
    const timezone = await resolveBranchTimezone(placement.branchId)
    const willActivate = !options?.keepDraft && activatesImmediatelyOnCreate(type)
    const taxedDetails = await detailsWithResolvedTaxRate(
      organizationId,
      placement.legalEntityId,
      {
        ...linkedDrivers.details,
        currency,
      },
      new Date(),
      willActivate,
    )
    contract = await insertContract({
      organizationId,
      legalEntityId: placement.legalEntityId,
      branchId: placement.branchId,
      contractNumber,
      type,
      status: CONTRACT_STATUSES.DRAFT,
      customerId: customer?.id,
      customerSnapshot: customer ? snapshotOf(customer) : undefined,
      currentVehicleId: vehicle?.id,
      currentPlate: vehicle?.plateNumber,
      currentVehicleName: vehicle ? vehicleDisplayName(vehicle) : undefined,
      currentVin: vehicle?.vin,
      startsAt: window.startsAt,
      endsAt: window.endsAt,
      timezone,
      currency,
      driverName: linkedDrivers.primaryDriverName || input.driverName,
      authorizedContactName: input.authorizedContactName,
      additionalDriverCustomerId: linkedDrivers.additionalDriverCustomerId ?? undefined,
      staffDriverEmployeeId: linkedDrivers.staffDriverEmployeeId ?? undefined,
      lenderName: input.lenderName ?? vehicle?.ownership?.lenderName,
      borrowCost: input.borrowCost,
      notes: input.notes,
      details: await canonicalContractDetails(
        taxedDetails,
        window.startsAt,
        window.endsAt,
        organizationId,
        { allowIncomplete: true },
      ),
      createdBy: ctx.userId,
      createKey,
      createCustomerIds: createdCustomerIds,
    })
    if (idempotencyKey) await attachContractKey(organizationId, idempotencyKey, contract.id)
    await insertTerms({
      contractId: contract.id,
      organizationId,
      version: 1,
      content: draftTerms(input.terms),
      status: 'DRAFT',
      createdBy: ctx.userId,
    })
    await writeHistory(contract, undefined, CONTRACT_STATUSES.DRAFT, 'created', ctx.userId)
    await audit(AUDIT_ACTIONS.CONTRACT_CREATE, contract, ctx.userId, meta, {
      contractNumber,
      type: contract.type,
      status: CONTRACT_STATUSES.DRAFT,
    })
    await assertCreateStillOpen(organizationId, createKey, options)
    const saved =
      willActivate
        ? await activateLeaseFromDraft(ctx, contract, meta, 'activated on create', {
            requirePostedInvoice: true,
            deferPdfs: true,
          })
        : detail(contract)
    await assertCreateStillOpen(organizationId, createKey, options)
    return saved
  } catch (error) {
    if (contract) {
      await rollbackFailedContractCreate(contract, ctx.userId, createdCustomerIds).catch(() => undefined)
    } else {
      await rollbackCreatedCustomers(organizationId, createdCustomerIds, ctx.userId).catch(() => undefined)
    }
    if (claimedCreateKey && idempotencyKey) {
      await deleteContractKey(organizationId, idempotencyKey).catch(() => undefined)
    }
    throw error
  }
}

/** Undo a create that failed after insert so no draft/orphan contract remains. */
async function rollbackFailedContractCreate(
  contract: ContractRecord,
  actorUserId: string,
  createdCustomerIds: readonly string[] = [],
): Promise<void> {
  const live = await findContractById(contract.id, { includeDeleted: true })
  if (!live) return
  await purgeFailedContractFinance(live.organizationId, live.id)
  const rows = await listAssignmentsForContract(live.id, live.organizationId)
  const open = openAssignment(rows)
  if (open) {
    await releaseVehicleAssignment(open.vehicleId, open.organizationId, open.id)
  }
  const vehicleId = open?.vehicleId ?? live.currentVehicleId
  if (vehicleId) {
    await freeContractVehicle(vehicleId, live.organizationId)
  }
  await deleteAssignmentsForContract(live.id, live.organizationId)
  await purgeFailedContractCreate(live.id, live.organizationId)
  await rollbackCreatedCustomers(
    live.organizationId,
    [...createdCustomerIds, ...(live.createCustomerIds ?? [])],
    actorUserId,
  )
  if (live.createKey) {
    await deleteContractKey(live.organizationId, contractCreateIdempotencyKey(live.createKey)).catch(() => undefined)
  }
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

const CREATE_ABORT_WINDOW_MS = 15 * 60 * 1000

/**
 * Roll back a create the client never accepted.
 * Used after a timeout, a later upload error, or a dropped connection.
 */
export async function abortContractCreate(
  ctx: AccessContext,
  input: AbortContractCreateBody,
  _meta: RequestMeta,
): Promise<{ aborted: boolean }> {
  assertPermission(ctx, PERMISSIONS.CONTRACT_CREATE)
  const organizationId = resolveContractOrganization(ctx, input.organizationId)
  const createKey = input.createKey?.trim() || undefined
  if (createKey) {
    await markContractCreateCancelled(organizationId, contractCreateIdempotencyKey(createKey))
  }

  let contract =
    (input.contractId ? await findContractById(input.contractId, { includeDeleted: true }) : null) ??
    (createKey ? await findContractByCreateKey(organizationId, createKey) : null)
  if (!contract && createKey) {
    const attachedId = await contractIdForKey(organizationId, contractCreateIdempotencyKey(createKey))
    if (attachedId) contract = await findContractById(attachedId, { includeDeleted: true })
  }
  if (!contract || contract.organizationId !== organizationId) return { aborted: true }
  if (!canAccessContract(ctx, contract)) throw notFound('Contract was not found.')
  if (contract.createdBy !== ctx.userId) throw notFound('Contract was not found.')
  if (Date.now() - contract.createdAt.getTime() > CREATE_ABORT_WINDOW_MS) {
    throw conflict('This contract can no longer be rolled back from the create attempt.')
  }
  if (await contractCreateHasPayments(contract.organizationId, contract.id)) {
    throw conflict('This contract already has a payment and cannot be rolled back.')
  }
  await rollbackFailedContractCreate(contract, ctx.userId)
  return { aborted: true }
}

export async function updateDraft(
  ctx: AccessContext,
  id: string,
  input: UpdateContractBody,
  meta: RequestMeta,
): Promise<ContractDetail> {
  assertPermission(ctx, PERMISSIONS.CONTRACT_UPDATE)
  const contract = await loadAccessibleContract(ctx, id)
  if (
    contract.status === CONTRACT_STATUSES.ACTIVE ||
    contract.status === CONTRACT_STATUSES.SUSPENDED
  ) {
    return updateActive(ctx, contract, input, meta)
  }
  if (contract.status !== CONTRACT_STATUSES.DRAFT) {
    throw invalidField('status', 'Only a draft, active, or suspended contract can be edited.')
  }
  const type = input.type ?? contract.type
  const vehicleId = input.vehicleId === null ? undefined : (input.vehicleId ?? contract.currentVehicleId)
  const vehicle = vehicleId
    ? await requireVehicle(ctx, vehicleId, contract.organizationId, canonicalContractType(type))
    : undefined
  const startsAt = input.startsAt ?? contract.startsAt
  const endsAt = input.endsAt ?? contract.endsAt
  if (endsAt.getTime() <= startsAt.getTime()) throw invalidField('endsAt', 'Return must be after pickup.')
  if (vehicle) {
    await assertVehicleWindowAvailable(vehicle, startsAt, endsAt, contract.id)
  }
  let customer: Awaited<ReturnType<typeof requireCustomer>> | undefined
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
  } else if (input.customerId || contract.customerId) {
    customer = await requireCustomer(
      ctx,
      input.customerId ?? contract.customerId,
      contract.organizationId,
      type,
    )
  }
  if (input.terms) {
    const updated = await updateDraftTerms(contract.id, draftTerms(input.terms))
    if (!updated) throw conflict('The signed terms cannot be edited. Add a new version.')
  }
  const placement = await resolveDraftPlacement(ctx, contract.organizationId, {
    vehicleBranchId: vehicle?.branchId,
    vehicleLegalEntityId: vehicle?.legalEntityId,
    customerBranchId: customer?.branchId ?? contract.branchId,
    customerLegalEntityId: customer?.legalEntityId ?? contract.legalEntityId,
  })
  const linkedDrivers = await linkContractDrivers(ctx, meta, {
    organizationId: contract.organizationId,
    branchId: placement.branchId,
    details: input.details ?? contract.details,
    hirerCustomerId: customer?.id,
    existingAdditionalDriverCustomerId: contract.additionalDriverCustomerId,
    existingStaffDriverEmployeeId: contract.staffDriverEmployeeId,
  })
  const currency = resolveContractCurrency(linkedDrivers.details)
  const saved = await updateDraftContract(contract.id, contract.organizationId, {
    type,
    customerId: customer?.id ?? null,
    customerSnapshot: customer ? snapshotOf(customer) : null,
    legalEntityId: placement.legalEntityId,
    branchId: placement.branchId,
    currentVehicleId: vehicle?.id ?? null,
    currentPlate: vehicle?.plateNumber ?? null,
    currentVehicleName: vehicle ? vehicleDisplayName(vehicle) : null,
    currentVin: vehicle?.vin ?? null,
    startsAt,
    endsAt,
    timezone: await resolveBranchTimezone(placement.branchId),
    currency,
    driverName: linkedDrivers.primaryDriverName || input.driverName,
    authorizedContactName: input.authorizedContactName,
    additionalDriverCustomerId: linkedDrivers.additionalDriverCustomerId,
    staffDriverEmployeeId: linkedDrivers.staffDriverEmployeeId,
    lenderName: input.lenderName,
    borrowCost: input.borrowCost,
    notes: input.notes,
    details: await canonicalContractDetails(
      await detailsWithResolvedTaxRate(
        contract.organizationId,
        placement.legalEntityId,
        {
          ...linkedDrivers.details,
          currency,
        },
        new Date(),
        activatesImmediatelyOnCreate(type),
      ),
      startsAt,
      endsAt,
      contract.organizationId,
      { allowIncomplete: true },
    ),
  })
  if (!saved) throw conflict('Contract changed in the meantime. Reload and retry.')
  await audit(AUDIT_ACTIONS.CONTRACT_UPDATE, saved, ctx.userId, meta, { contractNumber: saved.contractNumber })
  if (activatesImmediatelyOnCreate(saved.type)) {
    return activateLeaseFromDraft(ctx, saved, meta, 'activated on create', {
      requirePostedInvoice: true,
    })
  }
  return activateSignedDraftLease(ctx, saved.id, meta)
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
    throw invalidField('status', 'Customer, vehicle, dates, terms, and signature cannot be changed on an active or suspended contract.')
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
  await assertContractReadyToActivate(contract)
  const customer = await requireCustomer(ctx, contract.customerId, contract.organizationId, contract.type)
  const saved = await move(ctx, id, CONTRACT_STATUSES.PENDING_APPROVAL, 'submit', meta, {
    customerSnapshot: snapshotOf(customer),
    type: contract.type,
  }, PERMISSIONS.CONTRACT_UPDATE)
  await audit(AUDIT_ACTIONS.CONTRACT_SUBMIT, saved, ctx.userId, meta, { contractNumber: saved.contractNumber })
  return detail(saved)
}

async function reserveApprovedContract(ctx: AccessContext, contract: ContractRecord): Promise<ContractRecord> {
  if (contract.status !== CONTRACT_STATUSES.APPROVED || !contract.currentVehicleId) return contract
  const vehicle = await requireVehicle(ctx, contract.currentVehicleId, contract.organizationId, contract.type)
  try {
    await assertVehicleWindowAvailable(
      vehicle,
      contract.startsAt,
      contract.endsAt,
      contract.id,
      Boolean(contract.bookingId),
    )
  } catch {
    return contract
  }
  await ensureWindow(contract, vehicle, ctx.userId)
  if (vehicle.status === VEHICLE_STATUSES.AVAILABLE) {
    await transitionVehicleStatus(vehicle.id, vehicle.organizationId, vehicle.status, VEHICLE_STATUSES.RESERVED)
  }
  assertMove(CONTRACT_STATUSES.APPROVED, CONTRACT_STATUSES.RESERVED)
  const reserved = await transitionContract(
    contract.id,
    contract.organizationId,
    CONTRACT_STATUSES.APPROVED,
    CONTRACT_STATUSES.RESERVED,
    {},
  )
  if (!reserved) return contract
  await writeHistory(reserved, CONTRACT_STATUSES.APPROVED, CONTRACT_STATUSES.RESERVED, 'reserved', ctx.userId)
  return reserved
}

export async function approveContract(ctx: AccessContext, id: string, meta: RequestMeta) {
  const contract = await loadAccessibleContract(ctx, id)
  if (contract.status === CONTRACT_STATUSES.APPROVED || contract.status === CONTRACT_STATUSES.RESERVED) {
    return detail(contract)
  }
  await assertContractReadyToActivate(contract)
  const terms = await latestTerms(contract.id)
  if (terms) await acceptTerms(String(terms._id))
  const saved = await move(ctx, id, CONTRACT_STATUSES.APPROVED, 'approved', meta, {
    approvedBy: ctx.userId,
    approvedAt: new Date(),
    acceptedTermsVersionId: terms ? String(terms._id) : undefined,
    type: contract.type,
  }, PERMISSIONS.CONTRACT_APPROVE)
  await audit(AUDIT_ACTIONS.CONTRACT_APPROVE, saved, ctx.userId, meta, { contractNumber: saved.contractNumber })
  return detail(await reserveApprovedContract(ctx, saved))
}

export async function rejectContract(ctx: AccessContext, id: string, reason: string, meta: RequestMeta) {
  const contract = await loadAccessibleContract(ctx, id)
  const rows = await listAssignmentsForContract(contract.id, contract.organizationId)
  for (const row of rows.filter((item) => item.status === ASSIGNMENT_STATUSES.ACTIVE)) {
    await releaseVehicleAssignment(row.vehicleId, row.organizationId, row.id)
    await freeContractVehicle(row.vehicleId, contract.organizationId)
  }
  const saved = await move(ctx, id, CONTRACT_STATUSES.CANCELLED, reason, meta, {}, PERMISSIONS.CONTRACT_APPROVE)
  await audit(AUDIT_ACTIONS.CONTRACT_REJECT, saved, ctx.userId, meta, { contractNumber: saved.contractNumber })
  return detail(saved)
}

export async function cancelContract(ctx: AccessContext, id: string, reason: string, meta: RequestMeta) {
  const contract = await loadAccessibleContract(ctx, id)
  if (contract.status === CONTRACT_STATUSES.CANCELLED) return detail(contract)
  const rows = await listAssignmentsForContract(contract.id, contract.organizationId)
  const openRows = rows.filter((row) => row.status === ASSIGNMENT_STATUSES.ACTIVE)
  if (openRows.length > 0 && contract.status !== CONTRACT_STATUSES.ACTIVE) {
    for (const row of openRows) {
      await releaseVehicleAssignment(row.vehicleId, row.organizationId, row.id)
      await freeContractVehicle(row.vehicleId, contract.organizationId)
    }
  }
  const saved = await move(ctx, id, CONTRACT_STATUSES.CANCELLED, reason, meta, {}, PERMISSIONS.CONTRACT_CANCEL)
  await audit(AUDIT_ACTIONS.CONTRACT_CANCEL, saved, ctx.userId, meta, { contractNumber: saved.contractNumber })
  try {
    const { voidUnpaidContractInvoices } = await import('../finance/contract-invoice.service.js')
    await voidUnpaidContractInvoices(ctx, saved, meta, reason || 'Contract cancelled')
  } catch {
    // Cancel must succeed even if invoice void / GL reverse fails.
  }
  try {
    const { syncContractRevenueSchedule } = await import('../accounting/accrual.service.js')
    await syncContractRevenueSchedule(ctx, saved.id, { cancelled: true })
  } catch {
    // Cancel must succeed even if the revenue schedule cannot be updated.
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
  const openRows = rows.filter((row) => row.status === ASSIGNMENT_STATUSES.ACTIVE)
  const open = openAssignment(rows)
  const vehicleId = open?.vehicleId ?? contract.currentVehicleId
  const trashSnapshot = {
    vehicleId,
    assignmentStartsAt: open?.startsAt,
    assignmentEndsAt: open?.endsAt,
    hadOpenAssignment: Boolean(open),
  }

  for (const row of openRows) {
    await releaseVehicleAssignment(row.vehicleId, row.organizationId, row.id)
    await freeContractVehicle(row.vehicleId, contract.organizationId)
  }
  if (vehicleId && !openRows.some((row) => row.vehicleId === vehicleId)) {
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
  const openRental =
    restored.status === CONTRACT_STATUSES.ACTIVE || restored.status === CONTRACT_STATUSES.SUSPENDED
  const shouldReRent =
    Boolean(snapshot?.hadOpenAssignment || openRental) &&
    Boolean(vehicleId) &&
    (endsAt.getTime() > Date.now() || openRental)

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
      await assertVehicleAssignable(live, { startsAt, endsAt }, { message: 'Vehicle window is no longer free.' })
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
        ...assignmentHandoverInsert(
          originalHandoverForContract(contract, { vehicleCondition: live.physicalStatus }),
        ),
        ...snapshotFromContractDetails((contract.details ?? {}) as Record<string, unknown>, {
          currency: contract.currency,
        }),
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
    return withVehicleLock(existing.vehicleId, async () => {
      const current = await findVehicleById(existing.vehicleId)
      if (!current) throw notFound('Vehicle was not found.')
      await assertVehicleAssignable(
        current,
        { startsAt: contract.startsAt, endsAt: contract.endsAt },
        {
          excludeAssignmentIds: [existing.id],
          excludeContractId: contract.id,
          assignmentOnly: Boolean(contract.bookingId),
          message: 'That vehicle is no longer available for this period.',
        },
      )
      let currentAssignment = existing
      if (!existing.dailyRate && !existing.rentalAmount) {
        const filled = await updateAssignmentSnapshot({
          assignmentId: existing.id,
          organizationId: existing.organizationId,
          patch: snapshotFromContractDetails((contract.details ?? {}) as Record<string, unknown>, {
            currency: contract.currency,
          }),
        })
        if (filled) currentAssignment = filled
      }
      const original = originalContractAssignment(rows)
      if (original && original.id === currentAssignment.id) {
        const filledHandover = (
          await persistOriginalAssignmentHandover(contract, [currentAssignment])
        )[0]
        if (filledHandover) return filledHandover
      }
      return currentAssignment
    })
  }
  if (!contract.currentVehicleId) throw invalidField('vehicleId', 'Choose a vehicle before activation.')
  return withVehicleLock(vehicle.id, async () => {
    const current = await findVehicleById(vehicle.id)
    if (!current) throw notFound('Vehicle was not found.')
    await assertVehicleAssignable(
      current,
      { startsAt: contract.startsAt, endsAt: contract.endsAt },
      {
        excludeContractId: contract.id,
        assignmentOnly: Boolean(contract.bookingId),
        message: 'That vehicle is no longer available for this period.',
      },
    )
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
      ...assignmentHandoverInsert(
        originalHandoverForContract(contract, { vehicleCondition: current.physicalStatus }),
      ),
      ...snapshotFromContractDetails((contract.details ?? {}) as Record<string, unknown>, {
        currency: contract.currency,
      }),
    })
  })
}

async function contractHasCustomerSignature(contract: ContractRecord): Promise<boolean> {
  const documents = await listContractDocuments(contract.id, contract.organizationId)
  if (documents.some((document) => document.documentType === CONTRACT_DOCUMENT_TYPES.CUSTOMER_SIGNATURE)) {
    return true
  }
  const signatures = await listSignatures(contract.id)
  return signatures.some((row) => String((row as { status?: string }).status) === SIGNATURE_STATUSES.SIGNED)
}

/**
 * B2C / B2B created as a live rental, or a signed Draft B2C / Draft B2B.
 * Draft contracts stay unsynced until this activation writes the assignment, invoice, and journal.
 */
async function activateLeaseFromDraft(
  ctx: AccessContext,
  contract: ContractRecord,
  meta: RequestMeta,
  reason: string,
  options?: { requirePostedInvoice?: boolean; deferPdfs?: boolean },
): Promise<ContractDetail> {
  if (contract.status === CONTRACT_STATUSES.ACTIVE) return detail(contract)
  if (contract.status !== CONTRACT_STATUSES.DRAFT) {
    throw invalidField('status', 'Only a draft contract can be activated from this path.')
  }
  await assertContractReadyToActivate(contract)
  const taxedDetails = await detailsWithResolvedTaxRate(
    contract.organizationId,
    contract.legalEntityId,
    (contract.details ?? {}) as Record<string, unknown>,
    new Date(),
    true,
  )
  const pricedDetails = await canonicalContractDetails(
    taxedDetails,
    contract.startsAt,
    contract.endsAt,
    contract.organizationId,
  )
  const taxedContract = await updateDraftContract(contract.id, contract.organizationId, {
    details: pricedDetails,
  })
  if (taxedContract) contract = taxedContract
  else contract = { ...contract, details: pricedDetails }
  if (!contract.currentVehicleId) throw invalidField('vehicleId', 'Choose a vehicle before activation.')
  const vehicle = await requireVehicle(
    ctx,
    contract.currentVehicleId,
    contract.organizationId,
    canonicalContractType(contract.type),
  )
  await assertVehicleWindowAvailable(
    vehicle,
    contract.startsAt,
    contract.endsAt,
    contract.id,
    Boolean(contract.bookingId),
  )
  const terms = await latestTerms(contract.id)
  if (terms && terms.status === 'DRAFT') await acceptTerms(String(terms._id))
  const assignment = await ensureWindow(contract, vehicle, ctx.userId)
  const saved = await transitionContract(
    contract.id,
    contract.organizationId,
    CONTRACT_STATUSES.DRAFT,
    CONTRACT_STATUSES.ACTIVE,
    {
      activatedAt: new Date(),
      originalEndsAt: contract.originalEndsAt ?? contract.endsAt,
      currentPlate: assignment.vehiclePlate ?? vehicle.plateNumber,
      currentVehicleName: vehicleDisplayName(vehicle),
      currentVin: vehicle.vin,
      currentVehicleId: vehicle.id,
      acceptedTermsVersionId: terms ? String(terms._id) : contract.acceptedTermsVersionId,
      type: promoteDraftLeaseType(contract.type),
    },
  )
  if (!saved) throw conflict('Contract changed in the meantime. Reload and retry.')
  await writeHistory(saved, CONTRACT_STATUSES.DRAFT, CONTRACT_STATUSES.ACTIVE, reason, ctx.userId)
  await audit(AUDIT_ACTIONS.CONTRACT_ACTIVATE, saved, ctx.userId, meta, {
    contractNumber: saved.contractNumber,
    assignmentId: assignment.id,
    activatedFromDraft: true,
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
  const sealed = await persistOriginalPricingSnapshot(await sealPartySnapshot(saved))

  let invoiceId: string | undefined
  try {
    const { ensureInvoiceOnContractActivation } = await import('../finance/contract-invoice.service.js')
    const invoiceResult = await ensureInvoiceOnContractActivation(ctx, sealed, meta, {
      rethrowPostFailure: Boolean(options?.requirePostedInvoice),
    })
    invoiceId = invoiceResult.invoiceId
    if (
      options?.requirePostedInvoice &&
      !invoiceResult.posted &&
      invoiceResult.skippedReason !== 'no_contract_charges' &&
      invoiceResult.skippedReason !== 'contract_not_billable'
    ) {
      throw conflict(
        invoiceResult.skippedReason === 'auto_post_failed'
          ? 'The contract invoice could not be posted. Check tax configuration, account mappings, and invoice lines, then retry.'
          : 'The contract invoice could not be posted.',
      )
    }
  } catch (error) {
    if (options?.requirePostedInvoice) throw error
    // Signature activation stays in place. Opening the contract retries invoice and journal posting.
  }

  if (!options?.deferPdfs) {
    try {
      const { generateOperationalPdfsOnActivation } = await import('../pdf/operational-documents.service.js')
      await generateOperationalPdfsOnActivation(ctx, sealed, invoiceId, meta)
    } catch {
      // PDF generation must not undo an activated rental.
    }
  }

  return detail(sealed)
}

/** PDFs run after a successful create response so submit is not held open for document rendering. */
export async function generateDeferredContractCreatePdfs(
  ctx: AccessContext,
  contract: ContractDetail,
  meta: RequestMeta,
) {
  if (contract.status !== 'active') return
  try {
    const live = await findContractById(contract.id)
    if (!live) return
    const { listInvoices } = await import('../../repositories/finance/finance.repository.js')
    const page = await listInvoices({
      organizationId: live.organizationId,
      contractId: live.id,
      skip: 0,
      take: 5,
      sort: 'createdAt',
      order: 'asc',
    })
    const invoiceId = page.items.find((row) => row.status !== 'VOIDED')?.id
    const { generateOperationalPdfsOnActivation } = await import('../pdf/operational-documents.service.js')
    await generateOperationalPdfsOnActivation(ctx, live, invoiceId, meta)
  } catch {
    // PDF generation must not undo an activated rental.
  }
}

/** Draft B2C / Draft B2B activate only after the customer signature is stored. */
export async function activateSignedDraftLease(
  ctx: AccessContext,
  contractId: string,
  meta: RequestMeta,
): Promise<ContractDetail> {
  const contract = await loadAccessibleContract(ctx, contractId)
  if (!requiresCustomerSignatureForActivation(contract.type)) return detail(contract)
  if (contract.status !== CONTRACT_STATUSES.DRAFT) return detail(contract)
  if (!(await contractHasCustomerSignature(contract))) return detail(contract)
  return activateLeaseFromDraft(ctx, contract, meta, 'activated after signature')
}

/** @deprecated Use activateSignedDraftLease. Kept for existing signature callers. */
export async function activateDraftContractAfterSignature(
  ctx: AccessContext,
  contractId: string,
  meta: RequestMeta,
  _signerName?: string,
): Promise<ContractDetail> {
  return activateSignedDraftLease(ctx, contractId, meta)
}

/**
 * Activate an approved or reserved contract. Drafts never activate from save.
 */
export async function activateContract(ctx: AccessContext, id: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.CONTRACT_ACTIVATE)
  let contract = await loadAccessibleContract(ctx, id)
  if (contract.status === CONTRACT_STATUSES.ACTIVE) return detail(contract)
  if (contract.status !== CONTRACT_STATUSES.APPROVED && contract.status !== CONTRACT_STATUSES.RESERVED) {
    throw invalidField('status', 'Only an approved or reserved contract can be activated.')
  }
  await assertContractReadyToActivate(contract)
  const taxedDetails = await detailsWithResolvedTaxRate(
    contract.organizationId,
    contract.legalEntityId,
    (contract.details ?? {}) as Record<string, unknown>,
    new Date(),
    true,
  )
  const pricedDetails = await canonicalContractDetails(
    taxedDetails,
    contract.startsAt,
    contract.endsAt,
    contract.organizationId,
  )
  contract = { ...contract, details: pricedDetails }
  if (!contract.acceptedTermsVersionId) throw invalidField('terms', 'Approve the contract terms first.')
  if (!contract.currentVehicleId) throw invalidField('vehicleId', 'Choose a vehicle before activation.')
  const vehicle = await requireVehicle(ctx, contract.currentVehicleId, contract.organizationId, contract.type)
  await assertVehicleWindowAvailable(
    vehicle,
    contract.startsAt,
    contract.endsAt,
    contract.id,
    Boolean(contract.bookingId),
  )
  const assignment = await ensureWindow(contract, vehicle, ctx.userId)
  assertMove(contract.status, CONTRACT_STATUSES.ACTIVE)
  const saved = await transitionContract(
    contract.id,
    contract.organizationId,
    contract.status,
    CONTRACT_STATUSES.ACTIVE,
    {
      activatedAt: new Date(),
      originalEndsAt: contract.originalEndsAt ?? contract.endsAt,
      currentPlate: assignment.vehiclePlate ?? vehicle.plateNumber,
      currentVehicleName: vehicleDisplayName(vehicle),
      currentVin: vehicle.vin,
      currentVehicleId: vehicle.id,
      type: canonicalContractType(contract.type),
      details: pricedDetails,
    },
  )
  if (!saved) throw conflict('Contract changed in the meantime. Reload and retry.')
  await writeHistory(saved, contract.status, CONTRACT_STATUSES.ACTIVE, 'activated', ctx.userId)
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

  const sealed = await persistOriginalPricingSnapshot(await sealPartySnapshot(saved))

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
    throw conflict('This contract is already closed.')
  }
  if (
    contract.status !== CONTRACT_STATUSES.ACTIVE &&
    contract.status !== CONTRACT_STATUSES.SUSPENDED
  ) {
    throw invalidField('status', 'Only an active or suspended contract can be closed.')
  }
  if (!vehicleReturn) throw invalidField('return', 'Record the vehicle return before completing the contract.')
  const rows = await listAssignmentsForContract(contract.id, contract.organizationId)
  const open = openAssignment(rows)
  const returnedVehicleId = open?.vehicleId ?? contract.currentVehicleId
  if (returnedVehicleId) {
    await syncVehicleMileageFromReading(
      returnedVehicleId,
      contract.organizationId,
      Number(vehicleReturn.mileageKm),
    )
  }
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
  await releaseContractHolds(saved, true)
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
  for (const row of rows.filter((item) => item.status === ASSIGNMENT_STATUSES.ACTIVE)) {
    await releaseVehicleAssignment(row.vehicleId, row.organizationId, row.id)
    await freeContractVehicle(row.vehicleId, contract.organizationId)
  }
  const saved = await move(ctx, id, CONTRACT_STATUSES.TERMINATED, reason, meta, {}, PERMISSIONS.CONTRACT_CANCEL)
  await audit(AUDIT_ACTIONS.CONTRACT_TERMINATE, saved, ctx.userId, meta, { contractNumber: saved.contractNumber })
  try {
    const { voidUnpaidContractInvoices } = await import('../finance/contract-invoice.service.js')
    await voidUnpaidContractInvoices(ctx, saved, meta, reason || 'Contract terminated')
  } catch {
    // Terminate must succeed even if invoice void / GL reverse fails.
  }
  try {
    const { syncContractRevenueSchedule } = await import('../accounting/accrual.service.js')
    await syncContractRevenueSchedule(ctx, saved.id, { terminatedAt: new Date() })
  } catch {
    // Terminate must succeed even if the revenue schedule cannot be updated.
  }
  return detail(saved)
}

async function replayAmendmentFinance(
  ctx: AccessContext,
  contract: ContractRecord,
  meta: RequestMeta,
  reason: string,
) {
  const fresh = (await findContractById(contract.id)) ?? contract
  try {
    const { ensureSupplementalInvoiceForContract } = await import('../finance/contract-invoice.service.js')
    await ensureSupplementalInvoiceForContract(ctx, fresh, meta, { reason })
  } catch {
    // Replay still returns the saved contract if invoice repair fails.
  }
  return detail(fresh)
}

export async function extendContract(ctx: AccessContext, id: string, input: ExtendContractBody, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.CONTRACT_EXTEND)
  const contract = await loadAccessibleContract(ctx, id)
  const gate = await beginAmendmentIdempotency({
    organizationId: contract.organizationId,
    contractId: contract.id,
    operation: 'extend',
    clientKey: input.idempotencyKey,
    payload: {
      startsAt: input.startsAt.toISOString(),
      endsAt: input.endsAt.toISOString(),
      unitAmount: input.unitAmount,
      rentalPeriod: input.rentalPeriod ?? '',
      addVat: Boolean(input.addVat),
      amountContainsVat: Boolean(input.amountContainsVat),
    },
  })
  let committed = false
  try {
    if (gate.replay) return replayAmendmentFinance(ctx, contract, meta, 'extension')
    const existingByKey = input.idempotencyKey
      ? await findExtensionByIdempotency(contract.id, input.idempotencyKey)
      : null
    const existing = existingByKey ?? (await findExtensionWindow(contract.id, input.startsAt))
    if (existing) {
      if (contract.endsAt.getTime() < new Date(existing.endsAt).getTime()) {
        const quote = await resolveExtensionQuote(contract, contract.currentVehicleId ?? '', {
          ...input,
          startsAt: new Date(existing.startsAt),
          endsAt: new Date(existing.endsAt),
        })
        const extensionId = String(existing._id)
        if (!(await findChargeBySource(contract.id, CHARGE_KINDS.EXTENSION, extensionId))) {
          await insertCharge({
            contractId: contract.id,
            organizationId: contract.organizationId,
            kind: CHARGE_KINDS.EXTENSION,
            sourceId: extensionId,
            currency: quote.currency,
            unitAmount: quote.billUnitAmount,
            quantityDays: quote.chargeQuantity,
            totalAmount: quote.billTotalAmount,
            rateType: quote.rateType,
            periodStart: new Date(existing.startsAt),
            periodEnd: new Date(existing.endsAt),
            taxRatePercent: quote.taxRatePercent,
            taxAmount: quote.extensionTaxAmount,
            createdBy: ctx.userId,
          })
        }
        const nextDetails = syncContractWindowDetailsAfterExtension(
          preserveOriginalContractPricingSnapshot((contract.details ?? {}) as Record<string, unknown>, {
            firstExtension: false,
          }),
          contract.startsAt,
          new Date(existing.endsAt),
        )
        await transitionContract(
          contract.id,
          contract.organizationId,
          CONTRACT_STATUSES.ACTIVE,
          CONTRACT_STATUSES.ACTIVE,
          {
            endsAt: new Date(existing.endsAt),
            originalEndsAt: contract.originalEndsAt ?? contract.endsAt,
            details: nextDetails,
          },
        )
      }
      committed = true
      await finishAmendmentIdempotency(contract.organizationId, gate.key, contract.id)
      return replayAmendmentFinance(ctx, contract, meta, 'extension')
    }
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
    const live = await findVehicleById(vehicle.id)
    if (!live) throw notFound('Vehicle was not found.')
    await assertVehicleAssignable(
      live,
      { startsAt: input.startsAt, endsAt: input.endsAt },
      {
        excludeAssignmentIds: [fresh.id],
        excludeContractId: contract.id,
        message: 'That vehicle is no longer available for this extension.',
      },
    )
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
  const priorAssignmentAmount = extended.rentalAmount
  await updateAssignmentSnapshot({
    assignmentId: extended.id,
    organizationId: extended.organizationId,
    patch: {
      dailyRate: extended.dailyRate || quote.billUnitAmount,
      rateAmount: extended.rateAmount || quote.billUnitAmount,
      ratePeriod: extended.ratePeriod || String(quote.rateType || 'daily').toLowerCase(),
      rentalPeriod: extended.rentalPeriod || String(quote.rentalPeriod || 'daily').toLowerCase(),
      rentalAmount: priorAssignmentAmount
        ? addMoney(priorAssignmentAmount, quote.billTotalAmount)
        : quote.billTotalAmount,
      currency: extended.currency || quote.currency,
    },
  })

  let extensionId = ''
  const billedChargeIds: string[] = []
  const priorExtensions = await listExtensions(contract.id)
  const extensionReference = `EXT-${String(priorExtensions.length + 1).padStart(2, '0')}`
  const previousEndsAt = contract.endsAt
  const discountAmount = '0.00'
  const extensionNet = quote.billTotalAmount
  const extensionVat = quote.extensionTaxAmount
  const extensionGross = quote.amountContainsVat
    ? quote.totalAmount
    : addMoney(extensionNet, extensionVat)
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
      idempotencyKey: input.idempotencyKey,
      extensionReference,
      previousEndsAt,
      newEndsAt: input.endsAt,
      rentalPeriod: quote.rentalPeriod,
      pricingPolicy: quote.amountContainsVat
        ? 'vat_inclusive'
        : quote.addVat
          ? 'vat_exclusive'
          : 'no_vat',
      discountAmount,
      netAmount: extensionNet,
      vatCode: quote.addVat || quote.amountContainsVat ? 'VAT5' : 'OUT_OF_SCOPE',
      taxRatePercent: quote.taxRatePercent,
      vatAmount: extensionVat,
      grossAmount: extensionGross,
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
    if (extensionCharge?._id) {
      billedChargeIds.push(String(extensionCharge._id))
      await updateExtensionFinanceLinks(extensionId, { financialEventId: String(extensionCharge._id) })
    }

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
    preserveOriginalContractPricingSnapshot((contract.details ?? {}) as Record<string, unknown>, {
      firstExtension: priorExtensions.length === 0,
    }),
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
      originalEndsAt: contract.originalEndsAt ?? previousEndsAt,
      details: nextDetails,
    },
  )
  committed = true
  await finishAmendmentIdempotency(contract.organizationId, gate.key, contract.id)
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
    if (extensionId && extensionInvoiceId) {
      await updateExtensionFinanceLinks(extensionId, { invoiceId: extensionInvoiceId }).catch(() => undefined)
    }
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

  const latestExtended = (await findContractById(contract.id)) ?? extendedContract
  const { persistContractFinancialSnapshot } = await import('./contract-financial-summary.service.js')
  const syncedExtended = await persistContractFinancialSnapshot(latestExtended).catch(() => latestExtended)
  try {
    const { syncContractRevenueSchedule } = await import('../accounting/accrual.service.js')
    await syncContractRevenueSchedule(ctx, latestExtended.id)
  } catch {
    // Extension must succeed even if the revenue schedule cannot be updated.
  }
  return detail(syncedExtended)
  } catch (error) {
    if (!committed) await abortAmendmentIdempotency(contract.organizationId, gate.key)
    throw error
  }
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
  const days = Math.max(1, rentalDurationDays(startsAt, endsAt) || 1)
  const period: RentalPeriod = resolveRentalPeriod(details.rentalPeriod)
  next.rentalDays = days
  next.rentalUnits = applyProratedRentalFromDetails(details)
    ? days
    : periodUnits(days, period, resolveCustomPeriodDays(details.customPeriodDays))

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

async function persistOriginalPricingSnapshot(contract: ContractRecord): Promise<ContractRecord> {
  const details = preserveOriginalContractPricingSnapshot(
    (contract.details ?? {}) as Record<string, unknown>,
    { firstExtension: true },
  )
  const saved = await transitionContract(contract.id, contract.organizationId, contract.status, contract.status, {
    details,
    originalEndsAt: contract.originalEndsAt ?? contract.endsAt,
  })
  return saved ?? { ...contract, details, originalEndsAt: contract.originalEndsAt ?? contract.endsAt }
}

/**
 * Keep the issued original rental snapshot intact. Cumulative totals are derived
 * later from unique charge events, never by adding an extension onto original net/VAT.
 */
function preserveOriginalContractPricingSnapshot(
  details: Record<string, unknown>,
  options?: { firstExtension?: boolean },
): Record<string, unknown> {
  const next = { ...details }
  const copyIfMissing = (from: string, to: string) => {
    if (next[to] == null && next[from] != null && next[from] !== '') next[to] = next[from]
  }
  if (options?.firstExtension !== false) {
    copyIfMissing('netAmount', 'originalNetAmount')
    copyIfMissing('vatAmount', 'originalVatAmount')
    copyIfMissing('grandTotal', 'originalGrandTotal')
    copyIfMissing('discount', 'originalDiscount')
    copyIfMissing('dailyRate', 'originalDailyRate')
  }
  if (next.originalNetAmount != null) next.netAmount = next.originalNetAmount
  if (next.originalVatAmount != null) next.vatAmount = next.originalVatAmount
  if (next.originalGrandTotal != null) next.grandTotal = next.originalGrandTotal
  if (next.originalDiscount != null) next.discount = next.originalDiscount
  if (next.originalDailyRate != null) next.dailyRate = next.originalDailyRate
  return next
}

function moneyLikeDetail(value: unknown): string | null {
  const raw = typeof value === 'string' ? value.replace(/,/g, '').trim() : ''
  return /^-?\d+(\.\d+)?$/.test(raw) ? normalizeMoney(raw) : null
}

/**
 * Customer-facing replacement money: keep exclusive additional/credit amounts intact
 * and add VAT once. Inclusive contracts already store the entered gross.
 */
function replacementCustomerDelta(
  quote: {
    additionalRentalAmount: string
    creditAmount: string
    vatOnDelta: string
    newInvoiceAmount: string
    needsSupplementalInvoice: boolean
    needsCreditNote: boolean
  },
  flags: { addVat: boolean; amountContainsVat: boolean; taxRatePercent?: string },
): { net: string; vat: string; grand: string } {
  const taxRatePercent = flags.taxRatePercent ?? '0.00'
  if (quote.needsSupplementalInvoice && !isZeroMoney(quote.additionalRentalAmount)) {
    if (flags.amountContainsVat) {
      const priced = applyVatToAmount(
        quote.additionalRentalAmount,
        {
          addVat: true,
          amountContainsVat: true,
        },
        taxRatePercent,
      )
      return { net: priced.net, vat: priced.vat, grand: priced.total }
    }
    if (flags.addVat) {
      return {
        net: quote.additionalRentalAmount,
        vat: quote.vatOnDelta,
        grand: quote.newInvoiceAmount,
      }
    }
    return { net: quote.additionalRentalAmount, vat: '0.00', grand: quote.additionalRentalAmount }
  }
  if (quote.needsCreditNote && !isZeroMoney(quote.creditAmount)) {
    if (flags.amountContainsVat) {
      const priced = applyVatToAmount(
        quote.creditAmount,
        {
          addVat: true,
          amountContainsVat: true,
        },
        taxRatePercent,
      )
      return {
        net: `-${priced.net}`,
        vat: `-${priced.vat}`,
        grand: `-${priced.total}`,
      }
    }
    if (flags.addVat) {
      const vat = percentOfMoney(quote.creditAmount, taxRatePercent)
      return {
        net: `-${quote.creditAmount}`,
        vat: `-${vat}`,
        grand: `-${addMoney(quote.creditAmount, vat)}`,
      }
    }
    return { net: `-${quote.creditAmount}`, vat: '0.00', grand: `-${quote.creditAmount}` }
  }
  return { net: '0.00', vat: '0.00', grand: '0.00' }
}

/** Push a replacement rental delta onto snapshot totals without rewriting the original rental charge. */
function bumpContractTotalsForReplacement(
  details: Record<string, unknown>,
  delta: { net: string; vat: string; grand: string },
): Record<string, unknown> {
  if (isZeroMoney(delta.grand) && isZeroMoney(delta.net) && isZeroMoney(delta.vat)) return details
  const next = { ...details }
  const priorGrand = moneyLikeDetail(next.grandTotal)
  if (priorGrand) next.grandTotal = addMoney(priorGrand, delta.grand)
  else next.grandTotal = delta.grand

  const priorNet = moneyLikeDetail(next.netAmount)
  if (priorNet) next.netAmount = addMoney(priorNet, delta.net)
  else if (!isZeroMoney(delta.net)) next.netAmount = delta.net

  const priorVat = moneyLikeDetail(next.vatAmount)
  if (priorVat || !isZeroMoney(delta.vat)) {
    next.vatAmount = addMoney(priorVat ?? '0.00', delta.vat)
  }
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
  const rentalPeriod: RentalPeriod = resolveRentalPeriod(input.rentalPeriod ?? details.rentalPeriod)
  const customPeriodDays = resolveCustomPeriodDays(details.customPeriodDays)
  const quantityDays = Math.max(1, rentalDurationDays(input.startsAt, input.endsAt) || 1)
  const additionalCharges = '0.00'
  const amountContainsVat = input.amountContainsVat === true
  const addVat = !amountContainsVat && input.addVat === true
  const taxedDetails = await detailsWithResolvedTaxRate(
    contract.organizationId,
    contract.legalEntityId,
    { ...details, addVat, amountContainsVat },
    new Date(),
    addVat || amountContainsVat,
  )
  const taxRatePercent =
    addVat || amountContainsVat
      ? String(taxedDetails?.taxRatePercent ?? details.taxRatePercent ?? '0.00')
      : '0.00'

  const unitAmount = normalizeMoney(String(input.unitAmount ?? '0'))
  if (unitAmount === '0.00') {
    throw invalidField('unitAmount', 'Enter the unit amount for this extension.')
  }
  const currency = (contract.currency ?? DEFAULT_CURRENCY).toUpperCase()

  const grossTotal = extensionRentalAmount(unitAmount, quantityDays, rentalPeriod, customPeriodDays)

  // Inclusive: store net so exclusive invoice tax rebuilds the same gross.
  // Add VAT / none: store entered amounts; invoice uses taxRatePercent.
  const rentalBilled = amountContainsVat
    ? (() => {
        const split = applyVatToAmount(grossTotal, { addVat: true, amountContainsVat: true }, taxRatePercent)
        return { net: split.net, vat: split.vat }
      })()
    : {
        net: grossTotal,
        vat: addVat ? percentOfMoney(grossTotal, taxRatePercent) : '0.00',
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
  const gate = await beginAmendmentIdempotency({
    organizationId: contract.organizationId,
    contractId: contract.id,
    operation: 'amend',
    clientKey: input.idempotencyKey,
    payload: {
      unitAmount: input.unitAmount,
      reason: input.reason,
      effectiveAt: input.effectiveAt.toISOString(),
    },
  })
  let committed = false
  try {
    if (gate.replay) return replayAmendmentFinance(ctx, contract, meta, 'amendment')
    if (input.idempotencyKey) {
      const existing = await findAmendmentByIdempotency(contract.id, input.idempotencyKey)
      if (existing) {
        committed = true
        await finishAmendmentIdempotency(contract.organizationId, gate.key, contract.id)
        return replayAmendmentFinance(ctx, contract, meta, 'amendment')
      }
    }
    if (
      contract.status !== CONTRACT_STATUSES.ACTIVE &&
      contract.status !== CONTRACT_STATUSES.APPROVED &&
      contract.status !== CONTRACT_STATUSES.RESERVED
    ) {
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
      idempotencyKey: input.idempotencyKey,
    })
    committed = true
    await finishAmendmentIdempotency(contract.organizationId, gate.key, contract.id)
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
  const openAmendmentAssignment = openAssignment(
    await listAssignmentsForContract(contract.id, contract.organizationId),
  )
  if (openAmendmentAssignment) {
    await updateAssignmentSnapshot({
      assignmentId: openAmendmentAssignment.id,
      organizationId: openAmendmentAssignment.organizationId,
      overwriteRate: true,
      patch: {
        dailyRate: input.unitAmount,
        rateAmount: input.unitAmount,
        rentalAmount: newTotal,
        currency: String(current.currency),
      },
    })
  }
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
  const latestAmended = (await findContractById(contract.id)) ?? contract
  const { persistContractFinancialSnapshot } = await import('./contract-financial-summary.service.js')
  const syncedAmended = await persistContractFinancialSnapshot(latestAmended).catch(() => latestAmended)
  try {
    const { syncContractRevenueSchedule } = await import('../accounting/accrual.service.js')
    await syncContractRevenueSchedule(ctx, latestAmended.id)
  } catch {
    // Amendment must succeed even if the revenue schedule cannot be updated.
  }
  return detail(syncedAmended)
  } catch (error) {
    if (!committed) await abortAmendmentIdempotency(contract.organizationId, gate.key)
    throw error
  }
}

export async function replaceVehicle(ctx: AccessContext, id: string, input: ReplaceVehicleBody, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.CONTRACT_REPLACE_VEHICLE)
  const contract = await loadAccessibleContract(ctx, id)
  const gate = await beginAmendmentIdempotency({
    organizationId: contract.organizationId,
    contractId: contract.id,
    operation: 'replace',
    clientKey: input.idempotencyKey,
    payload: {
      vehicleId: input.vehicleId,
      occurredAt: input.occurredAt.toISOString(),
      billingMethod: input.billingMethod ?? 'adjust_amount',
      additionalAmount: input.additionalAmount ?? '',
      replacementUnitRate: input.replacementUnitRate ?? '',
      replacementKind: input.replacementKind ?? 'permanent',
    },
  })
  let committed = false
  try {
    if (gate.replay) return replayAmendmentFinance(ctx, contract, meta, 'vehicle_replaced')
    const existingReplacement =
      (input.idempotencyKey
        ? await findReplacementByIdempotency(contract.id, input.idempotencyKey)
        : null) ?? (await findReplacementAt(contract.id, input.occurredAt, input.vehicleId))
    if (existingReplacement) {
      if (contract.currentVehicleId !== String(existingReplacement.replacementVehicleId)) {
        const nextVehicle = await findVehicleById(String(existingReplacement.replacementVehicleId))
        if (nextVehicle) {
          await transitionContract(
            contract.id,
            contract.organizationId,
            CONTRACT_STATUSES.ACTIVE,
            CONTRACT_STATUSES.ACTIVE,
            {
              currentVehicleId: nextVehicle.id,
              currentPlate: nextVehicle.plateNumber,
              currentVehicleName: vehicleDisplayName(nextVehicle),
              currentVin: nextVehicle.vin,
            },
          )
        }
      }
      committed = true
      await finishAmendmentIdempotency(contract.organizationId, gate.key, contract.id)
      return replayAmendmentFinance(ctx, contract, meta, 'vehicle_replaced')
    }
    if (contract.currentVehicleId === input.vehicleId) {
      const history = await listReplacements(contract.id)
      const latest = history[history.length - 1]
      if (latest && String(latest.replacementVehicleId) === input.vehicleId) {
        committed = true
        await finishAmendmentIdempotency(contract.organizationId, gate.key, contract.id)
        return replayAmendmentFinance(ctx, contract, meta, 'vehicle_replaced')
      }
    }
    if (contract.status !== CONTRACT_STATUSES.ACTIVE) {
      throw invalidField('status', 'Only an active contract can replace a vehicle.')
    }
  const loadedRows = await listAssignmentsForContract(contract.id, contract.organizationId)
  const handover = await findHandover(contract.id)
  const rows = await persistOriginalAssignmentHandover(
    contract,
    loadedRows,
    handover
      ? {
          mileageKm: Number(handover.mileageKm),
          fuelPercent: Number(handover.fuelPercent),
          occurredAt: handover.occurredAt instanceof Date ? handover.occurredAt : new Date(String(handover.occurredAt)),
          condition: handover.condition ? String(handover.condition) : undefined,
          notes: handover.notes ? String(handover.notes) : undefined,
        }
      : null,
  )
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
  if (newMileageKm < next.mileageKm) {
    throw invalidField(
      'newMileageKm',
      'KM Out on the replacement vehicle cannot be lower than that vehicle\'s recorded mileage.',
    )
  }

  const original = originalContractAssignment(rows)
  const originalHandover = originalHandoverForContract(contract, {
    mileageKm: handover ? Number(handover.mileageKm) : undefined,
    fuelPercent: handover ? Number(handover.fuelPercent) : undefined,
  })
  const previousKmOut =
    open.kmOut ??
    (original && original.id === open.id ? originalHandover.kmOut : undefined) ??
    (handover ? Number(handover.mileageKm) : undefined)
  if (previousKmOut != null && input.previousMileageKm < previousKmOut) {
    throw invalidField(
      'previousMileageKm',
      'KM In on the previous vehicle cannot be lower than KM Out for that assignment.',
    )
  }
  const previousVehicleBeforeReplace = await findVehicleById(open.vehicleId)
  const previousMileageCheck = evaluateMileageReading({
    mileageKm: input.previousMileageKm,
    vehicleMileageKm: previousVehicleBeforeReplace?.mileageKm,
    assignmentKmOut: previousKmOut,
  })
  if (!previousMileageCheck.ok) {
    throw invalidField(
      'previousMileageKm',
      previousMileageCheck.code === 'decrease'
        ? 'KM In on the previous vehicle cannot be lower than the last recorded mileage.'
        : 'Enter a valid KM In for the previous vehicle.',
    )
  }

  const created = await withVehicleLock(next.id, async () => {
    const current = await findVehicleById(next.id)
    if (!current) {
      throw conflict('The replacement vehicle is not available.')
    }
    await assertVehicleAssignable(
      current,
      { startsAt: input.occurredAt, endsAt: open.endsAt },
      { message: 'The replacement vehicle is not available for this period.' },
    )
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
      kmOut: newMileageKm,
      fuelOut: newFuelPercent,
      handoverAt: input.occurredAt,
      condition: current.physicalStatus,
      inspectionNotes: input.notes?.trim() || undefined,
      approvedBy: ctx.userId,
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

  const replacementKind =
    String(input.replacementKind ?? 'permanent').toUpperCase() === 'TEMPORARY'
      ? ('TEMPORARY' as const)
      : ('PERMANENT' as const)

  await updateAssignmentCustody({
    assignmentId: open.id,
    organizationId: open.organizationId,
    patch: {
      kmIn: input.previousMileageKm,
      fuelIn: input.previousFuelPercent,
      damageNotes: input.previousDamageNotes?.trim() || undefined,
      returnAt: input.occurredAt,
      approvedBy: ctx.userId,
    },
  })

  // Keep the original assignment row. Temporary swaps suspend it; permanent swaps release it.
  if (replacementKind === 'TEMPORARY') {
    await suspendVehicleAssignment(open.vehicleId, open.organizationId, open.id)
  } else {
    await releaseVehicleAssignment(open.vehicleId, open.organizationId, open.id)
  }
  const activeAfterSwap = (await listAssignmentsForContract(contract.id, contract.organizationId)).filter(
    (row) => row.status === ASSIGNMENT_STATUSES.ACTIVE && !isHoldAssignment(row),
  )
  if (activeAfterSwap.length !== 1 || activeAfterSwap[0]?.id !== created.id) {
    await releaseVehicleAssignment(created.vehicleId, created.organizationId, created.id)
    throw conflict('Replacement would leave overlapping active assignments.')
  }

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

  // Persist odometer and fuel on both vehicles. Never decrease without an authorized correction.
  const previousVehicleLive = await findVehicleById(open.vehicleId)
  if (previousVehicleLive) {
    await applyVehicleCustodyReading({
      vehicleId: previousVehicleLive.id,
      organizationId: previousVehicleLive.organizationId,
      mileageKm: input.previousMileageKm,
      fuelPercent: input.previousFuelPercent,
      source: 'REPLACEMENT',
      contractId: contract.id,
      occurredAt: input.occurredAt,
      createdBy: ctx.userId,
    })
  }
  await applyVehicleCustodyReading({
    vehicleId: next.id,
    organizationId: next.organizationId,
    mileageKm: newMileageKm,
    fuelPercent: newFuelPercent,
    source: 'REPLACEMENT',
    contractId: contract.id,
    occurredAt: input.occurredAt,
    createdBy: ctx.userId,
  })
  try {
    await VehicleInspection.create({
      organizationId: contract.organizationId,
      vehicleId: open.vehicleId,
      contractId: contract.id,
      kind: 'RETURN',
      status: 'COMPLETED',
      occurredAt: input.occurredAt,
      mileageKm: input.previousMileageKm,
      fuelPercent: input.previousFuelPercent,
      damageNotes: damageNotes ?? '',
      createdBy: ctx.userId,
    })
    await VehicleInspection.create({
      organizationId: contract.organizationId,
      vehicleId: next.id,
      contractId: contract.id,
      kind: 'HANDOVER',
      status: 'COMPLETED',
      occurredAt: input.occurredAt,
      mileageKm: newMileageKm,
      fuelPercent: newFuelPercent,
      damageNotes: '',
      createdBy: ctx.userId,
    })
  } catch {
    // Assignment custody remains the source of truth if a vehicle inspection row cannot be stored.
  }

  const details = (contract.details ?? {}) as Record<string, unknown>
  const period: RentalPeriod = resolveRentalPeriod(details.rentalPeriod)
  const customPeriodDays = resolveCustomPeriodDays(details.customPeriodDays)
  const addVat = details.addVat === true || details.addVat === 'true'
  const amountContainsVat =
    details.amountContainsVat === true || details.amountContainsVat === 'true'
  const extensionRowsForWindow = await listExtensions(contract.id)
  const originalEndsAt =
    contract.originalEndsAt ??
    (extensionRowsForWindow[0]?.startsAt ? new Date(extensionRowsForWindow[0].startsAt) : contract.endsAt)
  const originalDays = Math.max(1, rentalDurationDays(contract.startsAt, originalEndsAt) || 1)
  const originalRental = resolveOriginalRentalAmount(details, originalDays)
  const originalAssignment = originalContractAssignment(rows)
  const originalUnitRate = normalizeMoney(
    String(
      details.originalDailyRate ??
        originalAssignment?.dailyRate ??
        originalAssignment?.rateAmount ??
        details.dailyRate ??
        '0',
    ),
  )
  const priorReplacements = await listReplacements(contract.id)
  const extensionRows = extensionRowsForWindow
  const pricingSegments = buildRentalPricingSegments({
    contractStartsAt: contract.startsAt,
    originalEndsAt,
    originalUnitRate,
    originalAgreedAmount: originalRental,
    rentalPeriod: period,
    customPeriodDays,
    extensions: extensionRows.map((row) => ({
      startsAt: new Date(row.startsAt),
      endsAt: new Date(row.endsAt),
      unitAmount: String(row.unitAmount ?? '0'),
      rentalPeriod: row.rentalPeriod ? String(row.rentalPeriod) : period,
    })),
    replacements: priorReplacements.map((row) => {
      const snapshot =
        row.billingSnapshot && typeof row.billingSnapshot === 'object'
          ? (row.billingSnapshot as Record<string, unknown>)
          : {}
      return {
        occurredAt: new Date(row.occurredAt),
        billingMethod: row.billingMethod ? String(row.billingMethod) : undefined,
        replacementUnitRate:
          typeof snapshot.replacementUnitRate === 'string' ? snapshot.replacementUnitRate : undefined,
      }
    }),
  })
  const currentRentalObligation = sumSegmentAmounts(pricingSegments)

  // Map legacy rateAdjustment* into billing methods when clients omit billingMethod.
  let billingMethod: ReplacementBillingMethod =
    (input.billingMethod as ReplacementBillingMethod | undefined) ??
    REPLACEMENT_BILLING_METHODS.ADJUST_AMOUNT
  if (replacementKind === 'TEMPORARY' && !input.billingMethod && !input.rateAdjustmentKind) {
    billingMethod = REPLACEMENT_BILLING_METHODS.ADJUST_AMOUNT
  }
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
    originalRentalAmount: currentRentalObligation,
    currentRentalObligation,
    originalUnitRate,
    rentalPeriod: period,
    customPeriodDays,
    replacementUnitRate: replacementUnitRate || originalUnitRate,
    additionalCalcType,
    additionalAmount,
    addVat,
    amountContainsVat,
    segments: pricingSegments,
    taxRatePercent: await (async () => {
      if (!addVat && !amountContainsVat) return '0.00'
      const taxed = await detailsWithResolvedTaxRate(
        contract.organizationId,
        contract.legalEntityId,
        { ...details, addVat, amountContainsVat },
        new Date(),
        true,
      )
      return String(taxed?.taxRatePercent ?? details.taxRatePercent ?? '0.00')
    })(),
  })
  const customerDelta = replacementCustomerDelta(billingQuote, {
    addVat,
    amountContainsVat,
    taxRatePercent: billingQuote.taxRatePercent,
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
    previousVehicleStatus: resolvePreviousVehicleStatus({
      replacementKind,
      requested: input.previousVehicleStatus,
      physicalStatus: previousVehicleLive?.physicalStatus,
      preparationRequired: previousVehicleLive?.preparationRequired,
      damageNotes,
    }),
    requestedBy: ctx.userId,
    approvedBy: ctx.userId,
    idempotencyKey: input.idempotencyKey,
  })
  const replacementId = String(replacement._id)
  const assignmentAmounts = replacementAssignmentAmounts({
    billingMethod,
    previousVehicleAllocation: billingQuote.previousVehicleAllocation,
    replacementVehicleAllocation: billingQuote.replacementVehicleAllocation,
    additionalRentalAmount: billingQuote.additionalRentalAmount,
    originalUnitRate: billingQuote.originalUnitRate,
    replacementUnitRate: billingQuote.replacementUnitRate,
  })
  const periodSnapshot = snapshotFromContractDetails(details, { currency: contract.currency })
  await updateAssignmentSnapshot({
    assignmentId: open.id,
    organizationId: open.organizationId,
    patch: {
      dailyRate: open.dailyRate || assignmentAmounts.previous.dailyRate || originalUnitRate,
      rateAmount: open.rateAmount || assignmentAmounts.previous.rateAmount || originalUnitRate,
      ratePeriod: open.ratePeriod || periodSnapshot.ratePeriod,
      rentalPeriod: open.rentalPeriod || periodSnapshot.rentalPeriod,
      rentalAmount: assignmentAmounts.previous.rentalAmount,
      currency: open.currency || periodSnapshot.currency,
      replacementId,
    },
  })
  await updateAssignmentSnapshot({
    assignmentId: created.id,
    organizationId: created.organizationId,
    overwriteRate: true,
    patch: {
      dailyRate: assignmentAmounts.next.dailyRate || originalUnitRate,
      rateAmount: assignmentAmounts.next.rateAmount || originalUnitRate,
      ratePeriod: periodSnapshot.ratePeriod,
      rentalPeriod: periodSnapshot.rentalPeriod,
      rentalAmount: assignmentAmounts.next.rentalAmount,
      currency: periodSnapshot.currency,
      replacementId,
    },
  })

  for (const [index, row] of otherCharges.entries()) {
    const normalized = row.type.toLowerCase()
    const otherKind =
      normalized === 'fuel' || normalized.includes('fuel')
        ? CHARGE_KINDS.FUEL
        : normalized === 'mileage' || normalized.includes('mileage')
          ? CHARGE_KINDS.MILEAGE
          : normalized === 'toll' || normalized.includes('toll') || normalized.includes('salik')
            ? CHARGE_KINDS.TOLL_RECOVERY
            : CHARGE_KINDS.ADDON
    const sourceId = `replacement:${replacementId}:other:${index}:${normalized.slice(0, 40)}`
    const existingCharge = await findChargeBySource(contract.id, otherKind, sourceId)
    if (existingCharge) continue
    await insertCharge({
      contractId: contract.id,
      organizationId: contract.organizationId,
      kind: otherKind,
      sourceId,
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
    const rentalSource =
      billingMethod === REPLACEMENT_BILLING_METHODS.ADDITIONAL_AMOUNT
        ? `replacement:${replacementId}:additional`
        : `replacement:${replacementId}:rental`
    if (!(await findChargeBySource(contract.id, CHARGE_KINDS.VEHICLE_ADJUSTMENT, rentalSource))) {
      await insertCharge({
        contractId: contract.id,
        organizationId: contract.organizationId,
        kind: CHARGE_KINDS.VEHICLE_ADJUSTMENT,
        sourceId: rentalSource,
        currency: String(contract.currency || 'AED'),
        unitAmount: billingQuote.additionalRentalAmount,
        quantityDays: 1,
        totalAmount: billingQuote.additionalRentalAmount,
        rateType: period.toUpperCase(),
        periodStart: input.occurredAt,
        periodEnd: open.endsAt,
        taxRatePercent: addVat || amountContainsVat ? billingQuote.taxRatePercent : '0.00',
        taxAmount: billingQuote.vatOnDelta,
        createdBy: ctx.userId,
      })
    }
  } else if (billingQuote.needsCreditNote && !isZeroMoney(billingQuote.creditAmount)) {
    // Record a negative adjustment so statements show the credit; also try a credit note.
    adjustmentTotal = `-${billingQuote.creditAmount}`
    const creditSource = `replacement:${replacementId}:credit`
    if (!(await findChargeBySource(contract.id, CHARGE_KINDS.VEHICLE_ADJUSTMENT, creditSource))) {
      await insertCharge({
        contractId: contract.id,
        organizationId: contract.organizationId,
        kind: CHARGE_KINDS.VEHICLE_ADJUSTMENT,
        sourceId: creditSource,
        currency: String(contract.currency || 'AED'),
        unitAmount: adjustmentTotal,
        quantityDays: 1,
        totalAmount: adjustmentTotal,
        rateType: period.toUpperCase(),
        periodStart: input.occurredAt,
        periodEnd: open.endsAt,
        billingStatus: 'CREDITED',
        createdBy: ctx.userId,
      })
    }
  }

  const chargeRows = await listCharges(contract.id)
  const { chargeAmountsFromStoredCharge } = await import('./contract-financial-summary.js')
  const { vatFlagsFromDetails } = await import('../pricing/rental-pricing.service.js')
  const vatFlags = vatFlagsFromDetails(details)
  const chargeTotal = chargeRows
    .filter((row) => !row.supersededBy)
    .reduce(
      (sum, row) =>
        addMoney(
          sum,
          chargeAmountsFromStoredCharge(
            {
              kind: String(row.kind),
              unitAmount: row.unitAmount,
              quantityDays: row.quantityDays,
              totalAmount: row.totalAmount,
              taxAmount: row.taxAmount,
            },
            vatFlags,
          ).gross,
        ),
      '0.00',
    )
  const advancePaidRaw =
    typeof details.advancePaid === 'string'
      ? details.advancePaid
      : typeof details.paidTotal === 'string'
        ? details.paidTotal
        : '0.00'
  const advancePaid = /^-?\d+(\.\d+)?$/.test(advancePaidRaw.replace(/,/g, '').trim())
    ? normalizeMoney(advancePaidRaw.replace(/,/g, '').trim())
    : '0.00'
  const balanceFromDetails = moneyLikeDetail(details.balanceDue)
  let pendingMoney = balanceFromDetails ?? subtractMoney(chargeTotal, advancePaid, true)
  if (!isZeroMoney(customerDelta.grand) && balanceFromDetails) {
    pendingMoney = addMoney(pendingMoney, customerDelta.grand)
  }
  if (otherChargesTotalMoney && balanceFromDetails) {
    pendingMoney = addMoney(pendingMoney, otherChargesTotalMoney)
  }
  if (compareMoney(pendingMoney, '0.00') < 0) pendingMoney = '0.00'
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

  if (nextDetails.originalDailyRate == null) nextDetails.originalDailyRate = originalUnitRate
  if (nextDetails.originalNetAmount == null) nextDetails.originalNetAmount = originalRental
  if (billingMethod === REPLACEMENT_BILLING_METHODS.RECALCULATE && replacementUnitRate) {
    nextDetails.currentRentalRate = normalizeMoney(replacementUnitRate)
  }
  nextDetails.rentalObligationNet = billingQuote.revisedContractRental
  if (
    billingMethod === REPLACEMENT_BILLING_METHODS.ADDITIONAL_AMOUNT ||
    billingMethod === REPLACEMENT_BILLING_METHODS.RECALCULATE
  ) {
    // Original issued rental stays on the first invoice. Incremental amounts live on
    // separate replacement charges; canonical totals are persisted from unique charges.
    Object.assign(nextDetails, bumpContractTotalsForReplacement(nextDetails, customerDelta))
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

  const previousVehicle = await findVehicleById(open.vehicleId)
  const nextPrevStatus = resolvePreviousVehicleStatus({
    replacementKind,
    requested: input.previousVehicleStatus,
    physicalStatus: previousVehicle?.physicalStatus,
    preparationRequired: previousVehicle?.preparationRequired,
    damageNotes,
  })
  if (previousVehicle && previousVehicle.status !== nextPrevStatus) {
    const allowed = canTransitionVehicleStatus(previousVehicle.status, nextPrevStatus)
      ? nextPrevStatus
      : VEHICLE_STATUSES.INSPECTION
    if (previousVehicle.status !== allowed && canTransitionVehicleStatus(previousVehicle.status, allowed)) {
      await transitionVehicleStatus(
        previousVehicle.id,
        previousVehicle.organizationId,
        previousVehicle.status,
        allowed,
      )
    }
  }
  if (replacementKind === 'TEMPORARY' && nextPrevStatus === VEHICLE_STATUSES.RESERVED) {
    const holdEnd =
      input.expectedReturnAt && input.expectedReturnAt > input.occurredAt
        ? input.expectedReturnAt
        : open.endsAt
    if (holdEnd > input.occurredAt) {
      const hold = await insertVehicleAssignment({
        vehicleId: open.vehicleId,
        organizationId: open.organizationId,
        branchId: open.branchId,
        startsAt: input.occurredAt,
        endsAt: holdEnd,
        reason: `Temporary hold for ${contract.contractNumber}`,
        createdBy: ctx.userId,
        contractId: contract.id,
        assignmentType: ASSIGNMENT_TYPES.HOLD,
        sourceAssignmentId: open.id,
        vehiclePlate: open.vehiclePlate,
        approvedBy: ctx.userId,
      })
      await setReplacementHoldAssignment({
        replacementId,
        organizationId: contract.organizationId,
        holdAssignmentId: hold.id,
      })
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
  committed = true
  await finishAmendmentIdempotency(contract.organizationId, gate.key, contract.id)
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
          const creditGross = customerDelta.grand.startsWith('-')
            ? customerDelta.grand.slice(1)
            : billingQuote.creditAmount
          const unbilledCredit = await reduceUnbilledRentalForReplacementCredit({
            contract: saved,
            creditNet: billingQuote.creditAmount,
            occurredAt: input.occurredAt,
          })
          if (compareMoney(unbilledCredit.remainingNet, '0.00') > 0) {
            const remainingGross =
              addVat && !amountContainsVat
                ? addMoney(
                    unbilledCredit.remainingNet,
                    percentOfMoney(unbilledCredit.remainingNet, billingQuote.taxRatePercent),
                  )
                : amountContainsVat
                  ? unbilledCredit.remainingNet
                  : unbilledCredit.remainingNet
            await issueReplacementCreditNote(
              ctx,
              saved,
              compareMoney(unbilledCredit.reducedNet, '0.00') > 0 ? remainingGross : creditGross,
              meta,
              replacementId,
            )
          }
        }
        const latestInvoice = await import('../../repositories/finance/finance.repository.js').then((mod) =>
          mod.listInvoices({
            organizationId: saved.organizationId,
            contractId: saved.id,
            skip: 0,
            take: 1,
            sort: 'createdAt',
            order: 'desc',
          }),
        )
        if (latestInvoice.items[0] && replacementId) {
          await updateReplacementBillingSnapshot(replacementId, {
            ...billingQuote,
            replacementBillingReason: input.replacementBillingReason ?? null,
            invoiceId: latestInvoice.items[0].id,
            financialEventId: replacementId,
          }).catch(() => undefined)
        }
      } catch {
        // Replacement must succeed even if invoice sync / supplemental fails.
      }
    }
  }

  const latestReplaced = saved ? ((await findContractById(saved.id)) ?? saved) : contract
  const { persistContractFinancialSnapshot } = await import('./contract-financial-summary.service.js')
  const syncedReplaced = await persistContractFinancialSnapshot(latestReplaced).catch(() => latestReplaced)
  return detail(syncedReplaced)
  } catch (error) {
    if (!committed) await abortAmendmentIdempotency(contract.organizationId, gate.key)
    throw error
  }
}

/** Restore the original vehicle after a temporary replacement. Same contract, new assignment row. */
export async function restoreOriginalVehicle(
  ctx: AccessContext,
  id: string,
  input: RestoreOriginalVehicleBody,
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.CONTRACT_REPLACE_VEHICLE)
  const contract = await loadAccessibleContract(ctx, id)
  if (contract.status !== CONTRACT_STATUSES.ACTIVE) {
    throw invalidField('status', 'Only an active contract can restore the original vehicle.')
  }
  const replacements = await listReplacements(contract.id)
  const latest = [...replacements].reverse().find((row) => String(row.replacementKind) === 'TEMPORARY')
  if (!latest || String(latest.status) === REPLACEMENT_STATUSES.RESTORED) {
    throw conflict('There is no open temporary replacement to restore.')
  }
  const rows = await listAssignmentsForContract(contract.id, contract.organizationId)
  const open = openAssignment(rows)
  if (!open) throw conflict('The contract has no open vehicle assignment.')
  if (open.vehicleId !== String(latest.replacementVehicleId)) {
    throw conflict('Restore the original vehicle only while that temporary replacement is still assigned.')
  }
  if (input.occurredAt <= open.startsAt || input.occurredAt >= open.endsAt) {
    throw invalidField('occurredAt', 'The restoration must fall inside the open assignment.')
  }
  if (open.kmOut != null && input.replacementMileageKm < open.kmOut) {
    throw invalidField('replacementMileageKm', 'KM In on the replacement vehicle cannot be lower than its KM Out.')
  }
  const replacementVehicleBeforeRestore = await findVehicleById(open.vehicleId)
  const replacementMileageCheck = evaluateMileageReading({
    mileageKm: input.replacementMileageKm,
    vehicleMileageKm: replacementVehicleBeforeRestore?.mileageKm,
    assignmentKmOut: open.kmOut,
  })
  if (!replacementMileageCheck.ok) {
    throw invalidField(
      'replacementMileageKm',
      replacementMileageCheck.code === 'decrease'
        ? 'KM In on the replacement vehicle cannot be lower than the last recorded mileage.'
        : 'Enter a valid KM In for the replacement vehicle.',
    )
  }

  const original = await findVehicleById(String(latest.previousVehicleId))
  if (!original) throw notFound('The original vehicle was not found.')
  const originalMileageCheck = evaluateMileageReading({
    mileageKm: input.originalMileageKm,
    vehicleMileageKm: original.mileageKm,
  })
  if (!originalMileageCheck.ok) {
    throw invalidField(
      'originalMileageKm',
      originalMileageCheck.code === 'decrease'
        ? 'KM Out on the original vehicle cannot be lower than the last recorded mileage.'
        : 'Enter a valid KM Out for the original vehicle.',
    )
  }

  const holds = rows.filter(
    (row) =>
      row.status === ASSIGNMENT_STATUSES.ACTIVE &&
      row.assignmentType === ASSIGNMENT_TYPES.HOLD &&
      row.vehicleId === original.id,
  )
  for (const hold of holds) {
    await releaseVehicleAssignment(hold.vehicleId, hold.organizationId, hold.id)
  }

  let restored
  try {
    restored = await withVehicleLock(original.id, async () => {
      const current = await findVehicleById(original.id)
      if (!current) throw notFound('The original vehicle was not found.')
      await assertVehicleAssignable(
        current,
        { startsAt: input.occurredAt, endsAt: open.endsAt },
        { message: 'The original vehicle is not ready to restore. Complete inspection or preparation first.' },
      )
      return insertVehicleAssignment({
        vehicleId: current.id,
        organizationId: current.organizationId,
        branchId: current.branchId,
        startsAt: input.occurredAt,
        endsAt: open.endsAt,
        reason: `Restored on ${contract.contractNumber}`,
        createdBy: ctx.userId,
        contractId: contract.id,
        assignmentType: ASSIGNMENT_TYPES.RESTORATION,
        sourceAssignmentId: open.id,
        vehiclePlate: current.plateNumber,
      kmOut: input.originalMileageKm,
      fuelOut: input.originalFuelPercent,
      handoverAt: input.occurredAt,
      condition: current.physicalStatus,
      approvedBy: ctx.userId,
        ...snapshotFromContractDetails((contract.details ?? {}) as Record<string, unknown>, {
          dailyRate: open.dailyRate,
          rentalAmount: open.rentalAmount,
          currency: contract.currency,
        }),
      })
    })
  } catch (error) {
    for (const hold of holds) {
      await insertVehicleAssignment({
        vehicleId: hold.vehicleId,
        organizationId: hold.organizationId,
        branchId: hold.branchId,
        startsAt: hold.startsAt,
        endsAt: hold.endsAt,
        reason: hold.reason,
        createdBy: ctx.userId,
        contractId: contract.id,
        assignmentType: ASSIGNMENT_TYPES.HOLD,
        sourceAssignmentId: hold.sourceAssignmentId,
        vehiclePlate: hold.vehiclePlate,
        approvedBy: ctx.userId,
      })
    }
    throw error
  }

  const closed = await moveAssignmentEnd({
    assignmentId: open.id,
    vehicleId: open.vehicleId,
    organizationId: open.organizationId,
    expectedEndsAt: open.endsAt,
    endsAt: input.occurredAt,
  })
  if (!closed) {
    await releaseVehicleAssignment(restored.vehicleId, restored.organizationId, restored.id)
    for (const hold of holds) {
      await insertVehicleAssignment({
        vehicleId: hold.vehicleId,
        organizationId: hold.organizationId,
        branchId: hold.branchId,
        startsAt: hold.startsAt,
        endsAt: hold.endsAt,
        reason: hold.reason,
        createdBy: ctx.userId,
        contractId: contract.id,
        assignmentType: ASSIGNMENT_TYPES.HOLD,
        sourceAssignmentId: hold.sourceAssignmentId,
        vehiclePlate: hold.vehiclePlate,
        approvedBy: ctx.userId,
      })
    }
    throw conflict('The replacement assignment changed. The original vehicle was not restored.')
  }
  await updateAssignmentCustody({
    assignmentId: open.id,
    organizationId: open.organizationId,
    patch: {
      kmIn: input.replacementMileageKm,
      fuelIn: input.replacementFuelPercent,
      damageNotes: input.replacementDamageNotes?.trim() || undefined,
      returnAt: input.occurredAt,
      approvedBy: ctx.userId,
    },
  })
  await releaseVehicleAssignment(open.vehicleId, open.organizationId, open.id)

  const replacementVehicle = await findVehicleById(open.vehicleId)
  if (replacementVehicle) {
    await applyVehicleCustodyReading({
      vehicleId: replacementVehicle.id,
      organizationId: replacementVehicle.organizationId,
      mileageKm: input.replacementMileageKm,
      fuelPercent: input.replacementFuelPercent,
      source: 'REPLACEMENT',
      contractId: contract.id,
      occurredAt: input.occurredAt,
      createdBy: ctx.userId,
    })
  }
  await applyVehicleCustodyReading({
    vehicleId: original.id,
    organizationId: original.organizationId,
    mileageKm: input.originalMileageKm,
    fuelPercent: input.originalFuelPercent,
    source: 'REPLACEMENT',
    contractId: contract.id,
    occurredAt: input.occurredAt,
    createdBy: ctx.userId,
  })
  const nextReplacementStatus = resolvePreviousVehicleStatus({
    replacementKind: 'PERMANENT',
    requested: input.replacementVehicleStatus,
    physicalStatus: replacementVehicle?.physicalStatus,
    preparationRequired: replacementVehicle?.preparationRequired,
    damageNotes: input.replacementDamageNotes,
  })
  if (
    replacementVehicle &&
    replacementVehicle.status !== nextReplacementStatus &&
    canTransitionVehicleStatus(replacementVehicle.status, nextReplacementStatus)
  ) {
    await transitionVehicleStatus(
      replacementVehicle.id,
      replacementVehicle.organizationId,
      replacementVehicle.status,
      nextReplacementStatus,
    )
  }
  const liveOriginal = await findVehicleById(original.id)
  if (
    liveOriginal &&
    (liveOriginal.status === VEHICLE_STATUSES.AVAILABLE || liveOriginal.status === VEHICLE_STATUSES.RESERVED)
  ) {
    await transitionVehicleStatus(
      liveOriginal.id,
      liveOriginal.organizationId,
      liveOriginal.status,
      VEHICLE_STATUSES.RENTED,
    )
  }

  await markReplacementRestored({
    replacementId: String(latest._id),
    organizationId: contract.organizationId,
    restorationAssignmentId: restored.id,
    restoredAt: input.occurredAt,
  })

  const saved = await transitionContract(
    contract.id,
    contract.organizationId,
    CONTRACT_STATUSES.ACTIVE,
    CONTRACT_STATUSES.ACTIVE,
    {
      currentVehicleId: original.id,
      currentPlate: original.plateNumber,
      currentVehicleName: vehicleDisplayName(original),
      currentVin: original.vin,
    },
  )
  await audit(AUDIT_ACTIONS.CONTRACT_REPLACE, saved ?? contract, ctx.userId, meta, {
    contractNumber: contract.contractNumber,
    restored: true,
    originalVehicleId: original.id,
    replacementVehicleId: open.vehicleId,
    restorationAssignmentId: restored.id,
  })
  return detail(saved ?? contract)
}

/** Reduce pending future rental charges before issuing a credit against billed invoices. */
async function reduceUnbilledRentalForReplacementCredit(input: {
  contract: ContractRecord
  creditNet: string
  occurredAt: Date
}): Promise<{ reducedNet: string; remainingNet: string }> {
  const charges = await listCharges(input.contract.id)
  let remaining = normalizeMoney(input.creditNet)
  let reduced = '0.00'
  const pending = charges.filter((row) => {
    if (row.supersededBy) return false
    if (String(row.billingStatus ?? '').toUpperCase() !== 'PENDING') return false
    const kind = String(row.kind)
    if (kind !== CHARGE_KINDS.RENTAL && kind !== CHARGE_KINDS.EXTENSION && kind !== CHARGE_KINDS.VEHICLE_ADJUSTMENT) {
      return false
    }
    const source = String(row.sourceId ?? '')
    if (kind === CHARGE_KINDS.VEHICLE_ADJUSTMENT && source.includes(':additional')) return false
    const periodEnd = row.periodEnd instanceof Date ? row.periodEnd : new Date(String(row.periodEnd))
    return periodEnd.getTime() > input.occurredAt.getTime()
  })
  for (const charge of pending) {
    if (compareMoney(remaining, '0.00') <= 0) break
    const current = normalizeMoney(String(charge.totalAmount ?? '0'))
    if (compareMoney(current, '0.00') <= 0) continue
    const take = compareMoney(current, remaining) >= 0 ? remaining : current
    const nextTotal = subtractMoney(current, take, true)
    await updatePendingChargeAmounts(String(charge._id), {
      unitAmount: nextTotal,
      totalAmount: nextTotal,
      taxAmount: String(charge.taxRatePercent ?? '0') !== '0.00' ? percentOfMoney(nextTotal, String(charge.taxRatePercent)) : '0.00',
    })
    remaining = subtractMoney(remaining, take, true)
    reduced = addMoney(reduced, take)
  }
  return { reducedNet: reduced, remainingNet: remaining }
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

  const { requestOperationalCredit } = await import('../finance/financial-adjustment.service.js')
  await requestOperationalCredit({
    ctx,
    meta,
    invoiceId: posted.id,
    amount: creditAmount,
    reason: `Vehicle replacement recalculation credit (${replacementId})`,
    sourceModule: 'CONTRACTS',
    sourceType: 'VEHICLE_REPLACEMENT',
    sourceId: replacementId,
    contractId: contract.id,
  })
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
    (Boolean(options.allowApproved) &&
      (contract.status === CONTRACT_STATUSES.APPROVED || contract.status === CONTRACT_STATUSES.RESERVED))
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
    if (isOriginalContractAssignment(open)) {
      await syncVehicleMileageFromReading(
        open.vehicleId,
        contract.organizationId,
        Number(existing.mileageKm),
      )
    }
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
  const mileageCheck = evaluateMileageReading({
    mileageKm: input.mileageKm,
    vehicleMileageKm: liveVehicle?.mileageKm,
  })
  if (!mileageCheck.ok) {
    throw invalidField(
      'mileageKm',
      mileageCheck.code === 'decrease'
        ? 'Handover mileage cannot be less than the last recorded mileage.'
        : 'Enter a valid handover mileage.',
    )
  }
  await insertHandover({
    contractId: contract.id,
    organizationId: contract.organizationId,
    assignmentId: open.id,
    occurredAt: input.occurredAt,
    mileageKm: mileageCheck.mileageKm,
    fuelPercent: input.fuelPercent,
    condition: input.condition,
    notes: input.notes,
    acknowledged: input.acknowledged,
    staffUserId: ctx.userId,
  })
  await updateAssignmentCustody({
    assignmentId: open.id,
    organizationId: contract.organizationId,
    patch: {
      kmOut: mileageCheck.mileageKm,
      fuelOut: input.fuelPercent,
      inspectionNotes: input.notes,
      condition: input.condition,
      handoverAt: input.occurredAt,
      approvedBy: ctx.userId,
    },
  })
  await syncVehicleMileageFromReading(open.vehicleId, contract.organizationId, mileageCheck.mileageKm, null, {
    fuelPercent: input.fuelPercent,
    source: 'HANDOVER',
    contractId: contract.id,
    createdBy: ctx.userId,
    occurredAt: input.occurredAt,
  })
  try {
    await VehicleInspection.create({
      organizationId: contract.organizationId,
      vehicleId: open.vehicleId,
      contractId: contract.id,
      kind: 'HANDOVER',
      status: 'COMPLETED',
      occurredAt: input.occurredAt,
      mileageKm: mileageCheck.mileageKm,
      fuelPercent: input.fuelPercent,
      damageNotes: '',
      createdBy: ctx.userId,
    })
  } catch {
    // Assignment custody remains the source of truth if a vehicle inspection row cannot be stored.
  }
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
  if (current.status === CONTRACT_STATUSES.APPROVED || current.status === CONTRACT_STATUSES.RESERVED) {
    assertMove(current.status, CONTRACT_STATUSES.ACTIVE)
    const vehicle = await findVehicleById(open.vehicleId)
    const fromStatus = current.status
    const saved = await transitionContract(
      current.id,
      current.organizationId,
      fromStatus,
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
      await writeHistory(saved, fromStatus, CONTRACT_STATUSES.ACTIVE, 'activated on handover', ctx.userId)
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

  const sealed = await persistOriginalPricingSnapshot(await sealPartySnapshot(current))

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

async function syncVehicleMileageFromReading(
  vehicleId: string,
  organizationId: string,
  mileageKm: number,
  session?: import('mongoose').ClientSession | null,
  extras?: {
    fuelPercent?: number
    source: 'HANDOVER' | 'RETURN' | 'REPLACEMENT'
    contractId?: string
    createdBy?: string
    occurredAt?: Date
  },
) {
  if (extras?.createdBy) {
    return applyVehicleCustodyReading({
      vehicleId,
      organizationId,
      mileageKm,
      fuelPercent: extras.fuelPercent,
      source: extras.source,
      contractId: extras.contractId,
      occurredAt: extras.occurredAt,
      createdBy: extras.createdBy,
      session,
    })
  }
  const live = await findVehicleById(vehicleId)
  if (!live) throw notFound('The returned vehicle was not found.')
  const saved = await advanceVehicleMileage(vehicleId, organizationId, mileageKm, session)
  if (!saved) throw notFound('The returned vehicle was not found.')
  return saved
}

async function recordReturnInspection(input: {
  organizationId: string
  vehicleId: string
  contractId: string
  occurredAt: Date
  mileageKm: number
  fuelPercent: number
  damageNotes?: string
  createdBy: string
  session?: import('mongoose').ClientSession | null
}) {
  const existingQuery = VehicleInspection.findOne({
    contractId: input.contractId,
    vehicleId: input.vehicleId,
    kind: 'RETURN',
    occurredAt: input.occurredAt,
  })
  if (input.session) existingQuery.session(input.session)
  const existing = await existingQuery.lean()
  if (existing) return
  const payload = {
    organizationId: input.organizationId,
    vehicleId: input.vehicleId,
    contractId: input.contractId,
    kind: 'RETURN' as const,
    status: 'COMPLETED' as const,
    occurredAt: input.occurredAt,
    mileageKm: input.mileageKm,
    fuelPercent: input.fuelPercent,
    damageNotes: input.damageNotes ?? '',
    createdBy: input.createdBy,
  }
  if (input.session) {
    await VehicleInspection.create([payload], { session: input.session })
    return
  }
  await VehicleInspection.create(payload)
}

export async function recordReturn(ctx: AccessContext, id: string, input: ReturnBody, meta: RequestMeta) {
  const { contract, open } = await inspection(ctx, id, PERMISSIONS.CONTRACT_RETURN)
  const existing = await findReturn(contract.id)
  if (existing) {
    await syncVehicleMileageFromReading(
      open.vehicleId,
      contract.organizationId,
      Number(existing.mileageKm),
    )
    return detail(contract)
  }
  const handover = await findHandover(contract.id)
  if (handover && input.occurredAt < new Date(handover.occurredAt)) {
    throw invalidField('occurredAt', 'Return cannot be before handover.')
  }
  const kmOut =
    open.kmOut ??
    (handover && isOriginalContractAssignment(open) ? Number(handover.mileageKm) : undefined)
  const liveVehicle = await findVehicleById(open.vehicleId)
  if (!liveVehicle) throw notFound('The assigned vehicle was not found.')
  const mileageCheck = evaluateMileageReading({
    mileageKm: input.mileageKm,
    vehicleMileageKm: liveVehicle.mileageKm,
    assignmentKmOut: kmOut,
    handoverMileageKm:
      handover && isOriginalContractAssignment(open) ? Number(handover.mileageKm) : undefined,
  })
  if (!mileageCheck.ok) {
    throw invalidField(
      'mileageKm',
      mileageCheck.code === 'decrease'
        ? 'Return mileage cannot be less than the last recorded mileage.'
        : 'Enter a valid return mileage.',
    )
  }

  const { markReturnedForPreparation } = await import('../vehicles/fleet-ops.service.js')
  try {
    await withMongoTransaction(async (session) => {
      const raced = await findReturn(contract.id, session)
      if (raced) return
      await insertReturn(
        {
          contractId: contract.id,
          organizationId: contract.organizationId,
          assignmentId: open.id,
          occurredAt: input.occurredAt,
          mileageKm: mileageCheck.mileageKm,
          fuelPercent: input.fuelPercent,
          condition: input.condition,
          damageNotes: input.damageNotes,
          notes: input.notes,
          acknowledged: input.acknowledged,
          staffUserId: ctx.userId,
        },
        session,
      )
      await updateAssignmentCustody({
        assignmentId: open.id,
        organizationId: contract.organizationId,
        session,
        patch: {
          kmIn: mileageCheck.mileageKm,
          fuelIn: input.fuelPercent,
          damageNotes: input.damageNotes,
          returnAt: input.occurredAt,
          approvedBy: ctx.userId,
        },
      })
      await syncVehicleMileageFromReading(
        open.vehicleId,
        contract.organizationId,
        mileageCheck.mileageKm,
        session,
        {
          fuelPercent: input.fuelPercent,
          source: 'RETURN',
          contractId: contract.id,
          createdBy: ctx.userId,
          occurredAt: input.occurredAt,
        },
      )
      await recordReturnInspection({
        organizationId: contract.organizationId,
        vehicleId: open.vehicleId,
        contractId: contract.id,
        occurredAt: input.occurredAt,
        mileageKm: mileageCheck.mileageKm,
        fuelPercent: input.fuelPercent,
        damageNotes: input.damageNotes,
        createdBy: ctx.userId,
        session,
      })
      // D022 — return does not mark ready before inspection and preparation.
      await markReturnedForPreparation(open.vehicleId, contract.organizationId, session)
    })
  } catch (error) {
    if (!isDuplicateKeyError(error)) throw error
    const saved = await findReturn(contract.id)
    if (!saved) throw error
    await syncVehicleMileageFromReading(open.vehicleId, contract.organizationId, Number(saved.mileageKm), null, {
      fuelPercent: Number(saved.fuelPercent),
      source: 'RETURN',
      contractId: contract.id,
      createdBy: ctx.userId,
      occurredAt: saved.occurredAt instanceof Date ? saved.occurredAt : new Date(String(saved.occurredAt)),
    })
  }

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
  try {
    const { repairMissingContractAddonInvoice } = await import('../finance/contract-invoice.service.js')
    await repairMissingContractAddonInvoice(ctx, contract, meta)
  } catch {
    // Document regeneration still proceeds if VAT repair fails.
  }
  const refreshedForDocs = (await loadAccessibleContract(ctx, id)) ?? contract
  const { regenerateContractOperationalDocuments } = await import(
    '../pdf/operational-documents.service.js'
  )
  await regenerateContractOperationalDocuments(ctx, refreshedForDocs, meta)
  await audit(AUDIT_ACTIONS.CONTRACT_UPDATE, refreshedForDocs, ctx.userId, meta, {
    contractNumber: refreshedForDocs.contractNumber,
    regeneratedDocuments: true,
  })
  return detail(refreshedForDocs)
}

export async function signContract(ctx: AccessContext, id: string, input: SignatureBody, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.CONTRACT_UPDATE)
  const contract = await loadAccessibleContract(ctx, id)
  const terms = await latestTerms(contract.id)
  if (!terms) throw invalidField('terms', 'Add contract terms before signing.')
  const termsId = String(terms._id)
  const existing = await findSignedTerms(contract.id, termsId)
  if (existing && existing.signerName === input.signerName) {
    return activateSignedDraftLease(ctx, id, meta)
  }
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
  return activateSignedDraftLease(ctx, id, meta)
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
  if (input.status === SIGNATURE_STATUSES.SIGNED) {
    return { contract: await activateSignedDraftLease(ctx, contract.id, meta), duplicate: false }
  }
  return { contract: await detail(await loadAccessibleContract(ctx, contract.id)), duplicate: false }
}

function detailsFromBooking(
  booking: {
    emirate?: string
    addVat?: boolean
    amountContainsVat?: boolean
    paid?: boolean
    notes?: string
    addons?: Array<{
      code: string
      name: string
      category: string
      chargeType: string
      qty: number
      fee: string
      amount: string
      oneTime: boolean
    }>
    pricing?: {
      unitAmount: string
      quantityDays: number
      totalAmount: string
      extrasTotal?: string
      vatAmount?: string
      netAmount?: string
      grandTotal?: string
    }
  },
  customer: { displayName: string; phone?: string; email?: string },
): Record<string, unknown> {
  const customAddons: Record<string, { enabled: boolean; fee: string; qty: string; address: string; oneTime?: boolean }> =
    {}
  const protection: string[] = []
  const protectionFees: Record<string, string> = {}
  let deliver = false
  let deliveryFee = ''
  let babySeats = false
  let babySeatCount = '1'
  let babySeatFee = ''
  let insurance = false
  let insuranceFee = ''

  for (const addon of booking.addons ?? []) {
    const code = addon.code.trim().toUpperCase()
    const category = addon.category.trim().toUpperCase()
    if (category === 'PROTECTION') {
      protection.push(code)
      protectionFees[code] = addon.fee
      continue
    }
    if (code === 'DELIVER') {
      deliver = true
      deliveryFee = addon.fee
      continue
    }
    if (code === 'BABY_SEATS') {
      babySeats = true
      babySeatCount = String(addon.qty)
      babySeatFee = addon.fee
      continue
    }
    if (code === 'INSURANCE') {
      insurance = true
      insuranceFee = addon.fee
      continue
    }
    customAddons[code] = {
      enabled: true,
      fee: addon.fee,
      qty: String(addon.qty),
      address: '',
      oneTime: addon.oneTime,
    }
  }

  return {
    emirate: booking.emirate ?? '',
    addVat: booking.addVat !== false,
    amountContainsVat: booking.amountContainsVat === true,
    rentalPeriod: 'daily',
    dailyRate: booking.pricing?.unitAmount ?? '',
    rentalDays: booking.pricing?.quantityDays ?? 0,
    netAmount: booking.pricing?.netAmount ?? booking.pricing?.totalAmount ?? '',
    vatAmount: booking.pricing?.vatAmount ?? '0.00',
    grandTotal: booking.pricing?.grandTotal ?? booking.pricing?.totalAmount ?? '',
    paid: booking.paid === true,
    advanceType: booking.paid === true ? 'full' : 'custom',
    advanceAmount: booking.paid === true ? (booking.pricing?.grandTotal ?? booking.pricing?.totalAmount ?? '0.00') : '0.00',
    advancePaid: booking.paid === true ? (booking.pricing?.grandTotal ?? booking.pricing?.totalAmount ?? '0.00') : '0.00',
    paidTotal: booking.paid === true ? (booking.pricing?.grandTotal ?? booking.pricing?.totalAmount ?? '0.00') : '0.00',
    balanceDue: booking.paid === true ? '0.00' : (booking.pricing?.grandTotal ?? booking.pricing?.totalAmount ?? '0.00'),
    hirerActingAsDriver: true,
    custName: customer.displayName,
    custMobile: customer.phone ?? '',
    custEmail: customer.email ?? '',
    drvName: customer.displayName,
    drvMobile: customer.phone ?? '',
    deliver,
    deliveryFee,
    babySeats,
    babySeatCount,
    babySeatFee,
    insurance,
    insuranceFee,
    protection,
    protectionFees,
    customAddons,
    notes: booking.notes ?? '',
  }
}

async function settlePaidBookingInvoice(
  ctx: AccessContext,
  contract: ContractRecord,
  paid: boolean,
  meta: RequestMeta,
) {
  if (!paid) return
  if (!hasPermission(ctx, PERMISSIONS.PAYMENT_CREATE) || !hasPermission(ctx, PERMISSIONS.PAYMENT_COMPLETE)) {
    return
  }
  try {
    const { listInvoices } = await import('../../repositories/finance/finance.repository.js')
    const { createPayment, completePayment } = await import('../finance/payment.service.js')
    const page = await listInvoices({
      organizationId: contract.organizationId,
      contractId: contract.id,
      skip: 0,
      take: 20,
      sort: 'createdAt',
      order: 'asc',
    })
    const invoice = page.items.find(
      (row) => row.status !== 'VOIDED' && compareMoney(normalizeMoney(row.outstandingAmount ?? '0.00'), '0.00') > 0,
    )
    if (!invoice || !contract.customerId) return
    const amount = normalizeMoney(invoice.outstandingAmount ?? invoice.totalAmount ?? '0.00')
    if (compareMoney(amount, '0.00') <= 0) return
    const payment = await createPayment(
      ctx,
      {
        organizationId: contract.organizationId,
        customerId: contract.customerId,
        currency: (invoice.currency || contract.currency || 'AED').toUpperCase(),
        amount,
        method: 'CASH',
        paymentDate: new Date(),
        notes: `Paid on booking for contract ${contract.contractNumber}.`,
        idempotencyKey: `contract-pay-${contract.id}-${invoice.id}`,
        allocations: [{ invoiceId: invoice.id, amount }],
      },
      meta,
    )
    await completePayment(ctx, payment.id, meta)
    const refreshed = await loadAccessibleContract(ctx, contract.id)
    const { regenerateContractOperationalDocuments } = await import('../pdf/operational-documents.service.js')
    await regenerateContractOperationalDocuments(ctx, refreshed, meta)
  } catch {
    // Conversion stays successful even if the paid booking cannot be posted as a payment.
  }
}

async function activateConvertedContract(
  ctx: AccessContext,
  contract: ContractRecord,
  meta: RequestMeta,
  paid = false,
) {
  if (contract.status === CONTRACT_STATUSES.ACTIVE) {
    await settlePaidBookingInvoice(ctx, contract, paid, meta)
    return detail(await loadAccessibleContract(ctx, contract.id))
  }
  if (contract.startsAt.getTime() > Date.now()) {
    throw invalidField('startsAt', 'Convert this booking on or after the pickup date and time.')
  }
  assertPermission(ctx, PERMISSIONS.CONTRACT_ACTIVATE)
  await activateContract(ctx, contract.id, meta)
  const activated = await loadAccessibleContract(ctx, contract.id)
  await settlePaidBookingInvoice(ctx, activated, paid, meta)
  return detail(await loadAccessibleContract(ctx, contract.id))
}

export async function convertBookingToContract(ctx: AccessContext, bookingId: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.BOOKING_CONVERT)
  assertPermission(ctx, PERMISSIONS.CONTRACT_CREATE)
  assertPermission(ctx, PERMISSIONS.CONTRACT_ACTIVATE)
  const booking = await loadAccessibleBooking(ctx, bookingId)
  const key = `booking:${booking.id}`
  const existing = await findContractByBookingId(booking.id)
  if (existing) {
    if (!canAccessContract(ctx, existing)) throw notFound('Contract was not found.')
    return activateConvertedContract(ctx, existing, meta, booking.paid === true)
  }
  const claim = await claimContractKey(booking.organizationId, key, hashContractRequest({ bookingId: booking.id }))
  if (claim === 'replay') {
    const id = await contractIdForKey(booking.organizationId, key)
    if (id) return activateConvertedContract(ctx, await loadAccessibleContract(ctx, id), meta, booking.paid === true)
  }
  if (claim === 'mismatch') throw conflict('This booking conversion was already used with a different request.')
  if (claim === 'busy') throw conflict('This conversion is already in progress. Retry.')

  try {
    const again = await findContractByBookingId(booking.id)
    if (again) {
      await attachContractKey(booking.organizationId, key, again.id)
      return activateConvertedContract(ctx, again, meta, booking.paid === true)
    }
    if (booking.status !== BOOKING_STATUSES.CONFIRMED && booking.status !== BOOKING_STATUSES.CONVERTED) {
      throw invalidField('status', 'Only a confirmed booking can become a contract.')
    }
    if (booking.startsAt.getTime() > Date.now()) {
      throw invalidField('startsAt', 'Convert this booking on or after the pickup date and time.')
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
    const details = detailsFromBooking(booking, customer)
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
      timezone: booking.timezone || (await resolveBranchTimezone(booking.branchId)),
      currency,
      driverName: customer.displayName,
      notes: booking.notes,
      details,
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
    const approved = await loadAccessibleContract(ctx, contract.id)
    return activateConvertedContract(ctx, approved, meta, booking.paid === true)
  } catch (error) {
    await releaseContractKey(booking.organizationId, key)
    throw error
  }
}

export function billableOf(charges: { id: string; kind: string; sourceId: string; supersededBy?: string }[]) {
  return selectBillableCharges(charges)
}
