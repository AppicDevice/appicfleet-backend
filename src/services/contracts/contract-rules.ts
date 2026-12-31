import { CONTRACT_STATUSES, CONTRACT_TYPES, type ContractStatus, type ContractType } from '../../constants/contracts.js'
import { CUSTOMER_TYPES, type CustomerType } from '../../constants/customers.js'
import { intervalsOverlap, type Interval } from '../vehicles/intervals.js'

const S = CONTRACT_STATUSES

/** Type is commercial kind. Status is lifecycle. Draft B2C / Draft B2B stay draft until signature. */
export const CONTRACT_TRANSITIONS: Readonly<Record<ContractStatus, readonly ContractStatus[]>> = {
  [S.DRAFT]: [S.PENDING_APPROVAL, S.CANCELLED],
  [S.PENDING_APPROVAL]: [S.APPROVED, S.CANCELLED],
  [S.APPROVED]: [S.RESERVED, S.ACTIVE, S.CANCELLED],
  [S.RESERVED]: [S.ACTIVE, S.CANCELLED],
  [S.ACTIVE]: [S.SUSPENDED, S.COMPLETED, S.TERMINATED],
  [S.SUSPENDED]: [S.ACTIVE, S.COMPLETED, S.TERMINATED],
  [S.COMPLETED]: [],
  [S.CANCELLED]: [],
  [S.TERMINATED]: [],
}

export function canTransition(from: ContractStatus, to: ContractStatus): boolean {
  return CONTRACT_TRANSITIONS[from].includes(to)
}

/** Soft-deleted contracts stay in finance history and leave operational views. */
export const CONTRACT_NOT_DELETED = { deletedAt: null } as const

export const FLEET_CALENDAR_CONTRACT_STATUSES: readonly ContractStatus[] = [
  S.PENDING_APPROVAL,
  S.APPROVED,
  S.RESERVED,
  S.ACTIVE,
  S.SUSPENDED,
  S.COMPLETED,
  S.TERMINATED,
]

export function contractIsTrashed(deletedAt?: Date | null): boolean {
  return deletedAt != null
}

/** Reserved holds a vehicle before the rental is active. Draft never reserves. */
export function contractIsReserved(status: string): boolean {
  return status === S.RESERVED || status === S.APPROVED || status === S.PENDING_APPROVAL
}

export function contractIsDraft(status: string): boolean {
  return status === S.DRAFT
}

export function contractCanBeInvoiced(status: string): boolean {
  return status === S.ACTIVE || status === S.SUSPENDED || status === S.COMPLETED || status === S.TERMINATED
}

export function contractIsOpenRental(status: string): boolean {
  return status === S.ACTIVE || status === S.SUSPENDED
}

export function contractVisibleOnFleetCalendar(input: {
  status: string
  deletedAt?: Date | null
}): boolean {
  if (contractIsTrashed(input.deletedAt)) return false
  if (input.status === S.CANCELLED) return false
  return (FLEET_CALENDAR_CONTRACT_STATUSES as readonly string[]).includes(input.status)
}

export function assignmentBlocksAvailability(contract?: {
  status?: string
  deletedAt?: Date | null
} | null): boolean {
  if (!contract) return true
  if (contractIsTrashed(contract.deletedAt)) return false
  if (contract.status === S.CANCELLED) return false
  if (contract.status === S.DRAFT) return false
  if (contract.status === S.COMPLETED || contract.status === S.TERMINATED) return false
  return true
}

export function assignmentVisibleOnFleetCalendar(input: {
  assignmentStatus: string
  contract?: { status: string; deletedAt?: Date | null } | null
}): boolean {
  if (!input.contract) {
    return (
      input.assignmentStatus === 'ACTIVE' ||
      input.assignmentStatus === 'RELEASED' ||
      input.assignmentStatus === 'SUSPENDED'
    )
  }
  if (!contractVisibleOnFleetCalendar(input.contract)) return false
  // Released and suspended replacement segments stay visible while the contract is still open.
  return (
    input.assignmentStatus === 'ACTIVE' ||
    input.assignmentStatus === 'RELEASED' ||
    input.assignmentStatus === 'SUSPENDED'
  )
}

/** Open rentals stay on the calendar after the planned end until they are closed. */
export function calendarEventEnd(input: {
  status: string
  endsAt: Date
  now: Date
  viewTo: Date
}): Date {
  if (!contractIsOpenRental(input.status)) return input.endsAt
  if (input.endsAt.getTime() >= input.now.getTime()) return input.endsAt
  return input.now.getTime() < input.viewTo.getTime() ? input.now : input.viewTo
}

/** B2C is an individual. B2B and LPO are companies. Borrow may use either; the vehicle must be borrowed.
 *  OLD_CONTRACT and NON_REVENUE accept any customer type. */
export function requiredCustomerType(type: ContractType): CustomerType | undefined {
  const live = promoteDraftLeaseType(type)
  if (live === CONTRACT_TYPES.B2C) return CUSTOMER_TYPES.INDIVIDUAL
  if (live === CONTRACT_TYPES.B2B || live === CONTRACT_TYPES.LPO) {
    return CUSTOMER_TYPES.CORPORATE
  }
  return undefined
}

export function isDraftType(type: ContractType, status: ContractStatus): boolean {
  void type
  return status === S.DRAFT
}

/** B2C and B2B activate when the contract is created. */
export function activatesImmediatelyOnCreate(type: ContractType): boolean {
  return type === CONTRACT_TYPES.B2C || type === CONTRACT_TYPES.B2B
}

/** Draft B2C / Draft B2B stay draft until the customer signature is received. */
export function requiresCustomerSignatureForActivation(type: ContractType): boolean {
  return type === CONTRACT_TYPES.DRAFT_B2C || type === CONTRACT_TYPES.DRAFT_B2B
}

/** Draft B2C / Draft B2B become B2C / B2B when they activate. */
export function promoteDraftLeaseType(type: ContractType): ContractType {
  if (type === CONTRACT_TYPES.DRAFT_B2C) return CONTRACT_TYPES.B2C
  if (type === CONTRACT_TYPES.DRAFT_B2B) return CONTRACT_TYPES.B2B
  return type
}

/** Customer and vehicle rules use the live lease type. Draft types stay draft until activation. */
export function canonicalContractType(type: ContractType): ContractType {
  return promoteDraftLeaseType(type)
}

/** Next slice must start where the current window ends. A later start is a gap. An earlier start overlaps. */
export function extensionContinuity(
  currentEnd: Date,
  extensionStart: Date,
  extensionEnd: Date,
): 'ok' | 'gap' | 'overlap' | 'empty' {
  if (extensionEnd.getTime() <= extensionStart.getTime()) return 'empty'
  if (extensionStart.getTime() === currentEnd.getTime()) return 'ok'
  if (extensionStart.getTime() > currentEnd.getTime()) return 'gap'
  return 'overlap'
}

export function assignmentsOverlap(a: Interval, b: Interval): boolean {
  return intervalsOverlap(a, b)
}

export type ChargeView = {
  id: string
  kind: string
  sourceId: string
  /** When set, this row is history. The amendment it points at is what a future invoice bills. */
  supersededBy?: string
}

/**
 * Original rental stays in storage after an amendment, but it is not billed twice.
 * Extensions each contribute once. Replacements are not charges.
 */
export function selectBillableCharges(charges: readonly ChargeView[]): ChargeView[] {
  return charges.filter((charge) => !charge.supersededBy && charge.kind !== 'REPLACEMENT')
}

export type ReplacementWindow = {
  id: string
  contractId: string
  vehicleId: string
  startsAt: number
  endsAt: number
}

/**
 * Splits one window at `at` without changing the old row's vehicle.
 * The contract id is copied onto the new window and is not replaced.
 */
export function projectReplacement(input: {
  contractId: string
  customerId: string
  termsVersionId?: string
  old: ReplacementWindow
  replacementVehicleId: string
  at: number
  available: boolean
}):
  | {
      ok: true
      contractId: string
      customerId: string
      termsVersionId?: string
      assignments: ReplacementWindow[]
    }
  | { ok: false; reason: string } {
  if (!input.available) return { ok: false, reason: 'unavailable' }
  if (input.replacementVehicleId === input.old.vehicleId) return { ok: false, reason: 'same_vehicle' }
  if (input.at <= input.old.startsAt || input.at >= input.old.endsAt) return { ok: false, reason: 'outside' }
  const closed: ReplacementWindow = { ...input.old, endsAt: input.at }
  const opened: ReplacementWindow = {
    id: 'next',
    contractId: input.contractId,
    vehicleId: input.replacementVehicleId,
    startsAt: input.at,
    endsAt: input.old.endsAt,
  }
  if (assignmentsOverlap(
    { starts: new Date(closed.startsAt), ends: new Date(closed.endsAt) },
    { starts: new Date(opened.startsAt), ends: new Date(opened.endsAt) },
  )) {
    return { ok: false, reason: 'overlap' }
  }
  return {
    ok: true,
    contractId: input.contractId,
    customerId: input.customerId,
    termsVersionId: input.termsVersionId,
    assignments: [closed, opened],
  }
}

export function decideConversion(existingContractId: string | undefined): 'replay' | 'create' {
  return existingContractId ? 'replay' : 'create'
}

/** Copies the fields a contract freezes. Later edits to the source object are not visible here. */
export function freezeSnapshot<T extends Record<string, unknown>>(source: T): T {
  return structuredClone(source)
}
