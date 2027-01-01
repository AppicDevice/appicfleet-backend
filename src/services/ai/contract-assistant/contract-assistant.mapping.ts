import { CONTRACT_TYPES, type ContractType } from '../../../constants/contracts.js'
import { CUSTOMER_DOCUMENT_TYPES, CUSTOMER_TYPES } from '../../../constants/customers.js'
import {
  applyCanonicalContractPricing,
  calculateContractRental,
} from '../../pricing/rental-pricing.service.js'
import { getZonedYmd, zonedLocalToUtc } from '../../vehicles/fleet-timezone.js'
import type {
  ContractAssistantDraft,
  ContractAssistantOcrPending,
  ContractAssistantPricingPreview,
  ContractAssistantRentalPeriod,
  ContractAssistantType,
  ContractAssistantVatMode,
} from './contract-assistant.types.js'

export const ASSISTANT_CONTRACT_TYPES: ContractAssistantType[] = [
  'b2c',
  'b2b',
  'draft_b2c',
  'draft_b2b',
  'lpo',
  'borrow',
  'old_contract',
  'non_revenue',
]

const PAYMENT_METHODS = new Set([
  'Cash',
  'Online Transfer',
  'Cheque',
  'Banker Draft',
  'Bank Deposit',
  'Pre Auth',
  'POS',
  'Crypto',
])

export function text(value: unknown): string | undefined {
  if (value == null) return undefined
  const trimmed = String(value).trim()
  return trimmed || undefined
}

export function isCustomerReference(value: unknown): boolean {
  return /^CUS-\d+$/i.test(String(value ?? '').trim())
}

/** Customer numbers and other CUS- tokens are never vehicle registrations. */
export function sanitizeVehiclePlate(value: unknown): string | undefined {
  const raw = text(value)
  if (!raw || isCustomerReference(raw)) return undefined
  if (/\bCUS-\d+\b/i.test(raw) && !/\d{2,}/.test(raw.replace(/\bCUS-\d+\b/gi, ''))) return undefined
  return raw
}

export function clearCustomerReferenceFromVehicleFields(draft: ContractAssistantDraft): ContractAssistantDraft {
  const next = { ...draft }
  if (isCustomerReference(next.vehiclePlate) || (next.vehiclePlate && !sanitizeVehiclePlate(next.vehiclePlate))) {
    next.vehiclePlate = undefined
    if (!next.createNewVehicle) {
      next.vehicleId = undefined
      next.vehicleVerified = false
    }
  } else {
    next.vehiclePlate = sanitizeVehiclePlate(next.vehiclePlate)
  }
  if (isCustomerReference(next.vehicleName)) next.vehicleName = undefined
  if (isCustomerReference(next.vehicleMake)) next.vehicleMake = undefined
  if (isCustomerReference(next.vehicleModel)) next.vehicleModel = undefined
  if (!next.createNewVehicle && !next.vehicleId) {
    next.vehicleMake = undefined
    next.vehicleModel = undefined
    next.vehicleYear = undefined
    next.vehicleCategory = undefined
    next.vehicleColor = undefined
    next.vehicleTransmission = undefined
    next.vehicleFuelType = undefined
    next.vehicleSeatingCapacity = undefined
    if (isCustomerReference(next.vehicleName) || !next.vehiclePlate) next.vehicleName = undefined
  }
  return next
}

/** Keep assistant draft values as strings the API and UI schemas accept. */
export function serializeAssistantDraft(draft: ContractAssistantDraft): ContractAssistantDraft {
  const next = { ...draft }
  if (next.vehicleYear != null) next.vehicleYear = String(next.vehicleYear)
  if (next.vehicleSeatingCapacity != null) next.vehicleSeatingCapacity = String(next.vehicleSeatingCapacity)
  if (next.dailyRate != null) next.dailyRate = String(next.dailyRate)
  if (next.discount != null) next.discount = String(next.discount)
  if (next.advanceAmount != null) next.advanceAmount = String(next.advanceAmount)
  if (next.depositAmount != null) next.depositAmount = String(next.depositAmount)
  if (next.customerId && next.vehicleId && next.customerId === next.vehicleId) {
    next.vehicleId = undefined
    next.vehicleVerified = false
  }
  return clearCustomerReferenceFromVehicleFields(next)
}

export function sanitizeCustomerPhone(value: unknown): string | undefined {
  const raw = text(value)
  if (!raw || isCustomerReference(raw)) return undefined
  if (!/\d/.test(raw)) return undefined
  return raw
}

export function formatCustomerAddress(address?: {
  line1?: string
  city?: string
  country?: string
} | null): string | undefined {
  if (!address) return undefined
  return [address.line1, address.city, address.country].map((part) => text(part)).filter(Boolean).join(', ') || undefined
}

export type AssistantCustomerRecord = {
  id: string
  customerNumber?: string
  displayName: string
  phone?: string
  email?: string
  type?: string
  vatNumber?: string
  creditLimitAmount?: string | null
  address?: { line1?: string; city?: string; country?: string } | null
  corporate?: { legalName?: string; tradeName?: string; taxNumber?: string } | null
  individual?: { nationality?: string; dateOfBirth?: Date | string } | null
  identityDocumentType?: string
  identityNumber?: string
  identityIssuedOn?: Date | string
  identityExpiresOn?: Date | string
  licenseNumber?: string
  licenseIssuedOn?: Date | string
  licenseExpiresOn?: Date | string
}

export type AssistantVehicleRecord = {
  id: string
  plateNumber: string
  make: string
  model: string
  year: number
  color?: string
  category: string
  transmission?: string
  fuelType?: string
  seatingCapacity?: number
}

/** Copy structured vehicle-record fields onto the assistant draft. Never keep AI-invented vehicle facts. */
export function applyVehicleRecordToDraft(
  draft: ContractAssistantDraft,
  vehicle: AssistantVehicleRecord,
): ContractAssistantDraft {
  const next = { ...draft }
  const transmission = String(vehicle.transmission ?? '')
    .trim()
    .toLowerCase()
  const fuel = String(vehicle.fuelType ?? '')
    .trim()
    .toLowerCase()
  next.vehicleId = vehicle.id
  next.createNewVehicle = false
  next.vehiclePlate = vehicle.plateNumber
  next.vehicleMake = vehicle.make
  next.vehicleModel = vehicle.model
  next.vehicleYear = String(vehicle.year)
  next.vehicleCategory = vehicle.category
  next.vehicleColor = text(vehicle.color)
  next.vehicleTransmission = transmission === 'manual' ? 'manual' : transmission === 'automatic' ? 'automatic' : next.vehicleTransmission
  next.vehicleFuelType =
    fuel === 'diesel' || fuel === 'hybrid' || fuel === 'electric' || fuel === 'petrol' ? fuel : next.vehicleFuelType
  next.vehicleSeatingCapacity =
    vehicle.seatingCapacity != null ? String(vehicle.seatingCapacity) : next.vehicleSeatingCapacity
  next.vehicleName = `${vehicle.make} ${vehicle.model}`.trim()
  return next
}

/** Copy structured customer-record fields onto the assistant draft. Never use CUS- as a phone. */
export function applyCustomerRecordToDraft(
  draft: ContractAssistantDraft,
  customer: AssistantCustomerRecord,
): ContractAssistantDraft {
  const next = { ...draft }
  next.customerId = customer.id
  next.createNewCustomer = false
  next.customerNumber = text(customer.customerNumber) ?? next.customerNumber
  next.customerName = text(customer.displayName) ?? next.customerName
  next.customerPhone = sanitizeCustomerPhone(customer.phone)
  next.customerEmail = text(customer.email)
  next.companyName =
    text(customer.corporate?.legalName) || text(customer.corporate?.tradeName) || next.companyName
  next.billingAddress = formatCustomerAddress(customer.address)
  next.vatNumber = text(customer.vatNumber) || text(customer.corporate?.taxNumber)
  next.creditLimitAmount = text(customer.creditLimitAmount)
  if (customer.individual?.nationality && !next.nationality) {
    next.nationality = customer.individual.nationality
  }
  if (customer.identityNumber && !next.identityNumber) next.identityNumber = customer.identityNumber
  if (customer.licenseNumber && !next.licenseNumber) next.licenseNumber = customer.licenseNumber
  if (customer.identityIssuedOn && !next.identityIssuedOn) next.identityIssuedOn = String(customer.identityIssuedOn).slice(0, 10)
  if (customer.identityExpiresOn && !next.identityExpiresOn) next.identityExpiresOn = String(customer.identityExpiresOn).slice(0, 10)
  if (customer.licenseIssuedOn && !next.licenseIssuedOn) next.licenseIssuedOn = String(customer.licenseIssuedOn).slice(0, 10)
  if (customer.licenseExpiresOn && !next.licenseExpiresOn) next.licenseExpiresOn = String(customer.licenseExpiresOn).slice(0, 10)
  if (customer.identityDocumentType) {
    const key = customer.identityDocumentType.toUpperCase()
    if (key.includes('PASSPORT')) next.identityDocumentType = 'passport'
    if (key.includes('EMIRATES')) next.identityDocumentType = 'emirates_id'
  }
  return next
}

const PRESERVED_FACT_KEYS: Array<keyof ContractAssistantDraft> = [
  'type',
  'emirate',
  'customerId',
  'customerNumber',
  'customerName',
  'customerPhone',
  'customerEmail',
  'companyName',
  'billingAddress',
  'vatNumber',
  'creditLimitAmount',
  'vehicleId',
  'vehiclePlate',
  'vehicleName',
  'vehicleMake',
  'vehicleModel',
  'vehicleYear',
  'vehicleCategory',
  'vehicleColor',
  'vehicleTransmission',
  'vehicleFuelType',
  'vehicleSeatingCapacity',
  'startsAt',
  'endsAt',
  'rentalPeriod',
  'dailyRate',
  'discount',
  'vatMode',
  'driverName',
  'driverPhone',
  'hirerActingAsDriver',
  'identityNumber',
  'licenseNumber',
  'staffDriverEmployeeId',
  'staffDriverName',
  'timezone',
  'advanceMethod',
  'advanceType',
  'advanceAmount',
  'depositMethod',
  'depositAmount',
]

function userIsCorrecting(userText: string): boolean {
  return /\b(change|correct|edit|update|instead|wrong|replace|غير|صحح|عدل)\b/i.test(userText)
}

function missingKeyForFact(key: keyof ContractAssistantDraft): string | undefined {
  if (key === 'dailyRate') return 'rate'
  if (key === 'startsAt') return 'startsAt'
  if (key === 'endsAt') return 'endsAt'
  if (key === 'rentalPeriod') return 'rentalPeriod'
  if (key === 'vatMode') return 'vat'
  if (key === 'discount') return 'discount'
  if (
    key === 'customerId' ||
    key === 'customerName' ||
    key === 'customerPhone' ||
    key === 'customerEmail' ||
    key === 'customerNumber' ||
    key === 'companyName'
  ) {
    return 'customer'
  }
  if (
    key === 'vehicleId' ||
    key === 'vehiclePlate' ||
    key === 'vehicleName' ||
    key === 'vehicleMake' ||
    key === 'vehicleModel' ||
    key === 'vehicleYear' ||
    key === 'vehicleCategory' ||
    key === 'vehicleColor' ||
    key === 'vehicleTransmission' ||
    key === 'vehicleFuelType' ||
    key === 'vehicleSeatingCapacity'
  ) {
    return 'vehicle'
  }
  if (key === 'driverName' || key === 'driverPhone' || key === 'hirerActingAsDriver') return 'driver'
  if (
    key === 'advanceMethod' ||
    key === 'advanceType' ||
    key === 'advanceAmount' ||
    key === 'depositMethod' ||
    key === 'depositAmount'
  ) {
    return 'payment'
  }
  if (key === 'type' || key === 'emirate') return key
  return undefined
}

/** Keep facts the user already provided unless this turn is an explicit correction. */
export function preserveProvidedFacts(
  prior: ContractAssistantDraft,
  next: ContractAssistantDraft,
  userText: string,
  priorMissing: string[],
): ContractAssistantDraft {
  const out = { ...next }
  const correcting = userIsCorrecting(userText)
  for (const key of PRESERVED_FACT_KEYS) {
    const priorValue = prior[key]
    if (priorValue == null || priorValue === '') continue
    const missingKey = missingKeyForFact(key)
    const wasMissing = missingKey ? priorMissing.includes(missingKey) : false
    if (wasMissing || correcting) continue
    if (out[key] == null || out[key] === '') {
      ;(out as Record<string, unknown>)[key] = priorValue
      continue
    }
    if (String(out[key]) !== String(priorValue)) {
      ;(out as Record<string, unknown>)[key] = priorValue
    }
  }
  out.customerPhone = sanitizeCustomerPhone(out.customerPhone)
  if (out.driverPhone) out.driverPhone = sanitizeCustomerPhone(out.driverPhone) ?? out.driverPhone
  return clearCustomerReferenceFromVehicleFields(out)
}

export function isValidAssistantInstant(value: string | undefined): boolean {
  if (!value?.trim()) return false
  return !Number.isNaN(new Date(value).getTime())
}

/**
 * Persist pickup/return as UTC instants.
 * Naive YYYY-MM-DDTHH:mm values are Asia/Dubai (or the supplied zone) wall clocks.
 * Newly extracted Z timestamps keep their clock face and are treated as local wall time,
 * so 10:00Z from the model stays 10:00 in Dubai instead of shifting to 14:00.
 * Already-persisted UTC instants must pass reinterpretUtcClockAsLocal=false.
 */
export function normalizeAssistantInstant(
  value: string | undefined,
  timeZone: string,
  options?: { reinterpretUtcClockAsLocal?: boolean; priorValue?: string },
): string | undefined {
  if (!value?.trim()) return value
  const raw = value.trim()
  const prior = options?.priorValue?.trim()
  if (prior) {
    const priorInstant = new Date(prior)
    const nextInstant = new Date(raw)
    if (
      !Number.isNaN(priorInstant.getTime()) &&
      !Number.isNaN(nextInstant.getTime()) &&
      priorInstant.getTime() === nextInstant.getTime()
    ) {
      return priorInstant.toISOString()
    }
  }
  if (/[zZ]$/.test(raw)) {
    const instant = new Date(raw)
    if (Number.isNaN(instant.getTime())) return raw
    if (options?.reinterpretUtcClockAsLocal) {
      const ymd = `${instant.getUTCFullYear()}-${String(instant.getUTCMonth() + 1).padStart(2, '0')}-${String(instant.getUTCDate()).padStart(2, '0')}`
      const hm = `${String(instant.getUTCHours()).padStart(2, '0')}:${String(instant.getUTCMinutes()).padStart(2, '0')}`
      try {
        return zonedLocalToUtc(ymd, hm, timeZone).toISOString()
      } catch {
        return instant.toISOString()
      }
    }
    return instant.toISOString()
  }
  if (/[+-]\d{2}:\d{2}$/.test(raw)) {
    const instant = new Date(raw)
    return Number.isNaN(instant.getTime()) ? raw : instant.toISOString()
  }
  const match = raw.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})/)
  if (!match) return raw
  try {
    return zonedLocalToUtc(match[1]!, match[2]!, timeZone).toISOString()
  } catch {
    return raw
  }
}

export function isValidAssistantRate(value: string | undefined): boolean {
  const money = coerceMoney(value)
  return Boolean(money && Number(money) > 0)
}

export function coerceMoney(value: unknown): string | undefined {
  const raw = text(value)
  if (!raw) return undefined
  const cleaned = raw.replace(/[^\d.]/g, '')
  if (!cleaned) return undefined
  const amount = Number(cleaned)
  if (!Number.isFinite(amount) || amount < 0) return undefined
  return amount.toFixed(2)
}

export function dateOnlyOrUndefined(value: string | undefined): string | undefined {
  const trimmed = text(value)
  if (!trimmed) return undefined
  return /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? trimmed : undefined
}

export function normalizeAssistantType(value: unknown): ContractAssistantType | undefined {
  const raw = String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_')
  if (raw === 'draft_b2c') return 'draft_b2c'
  if (raw === 'b2c') return 'b2c'
  if (raw === 'draft_b2b') return 'draft_b2b'
  if (raw === 'b2b') return 'b2b'
  if (raw === 'lpo') return 'lpo'
  if (raw === 'borrow') return 'borrow'
  if (raw === 'old_contract' || raw === 'old') return 'old_contract'
  if (raw === 'non_revenue' || raw === 'nrc' || raw === 'nonrevenue') return 'non_revenue'
  return undefined
}

export function toContractType(value: ContractAssistantType | undefined): ContractType {
  switch (normalizeAssistantType(value) ?? value) {
    case 'draft_b2c':
      return CONTRACT_TYPES.DRAFT_B2C
    case 'draft_b2b':
      return CONTRACT_TYPES.DRAFT_B2B
    case 'b2b':
      return CONTRACT_TYPES.B2B
    case 'lpo':
      return CONTRACT_TYPES.LPO
    case 'borrow':
      return CONTRACT_TYPES.BORROW
    case 'old_contract':
      return CONTRACT_TYPES.OLD_CONTRACT
    case 'non_revenue':
      return CONTRACT_TYPES.NON_REVENUE
    case 'b2c':
    default:
      return CONTRACT_TYPES.B2C
  }
}

export function isCorporateContract(type: ContractAssistantType | undefined): boolean {
  const normalized = normalizeAssistantType(type)
  return normalized === 'b2b' || normalized === 'draft_b2b' || normalized === 'lpo'
}

export function requiresRentalPricing(type: ContractAssistantType | undefined): boolean {
  const normalized = normalizeAssistantType(type)
  return normalized !== 'non_revenue' && normalized !== 'borrow'
}

export function vatFlagsFromMode(mode: ContractAssistantVatMode | undefined): {
  addVat: boolean
  amountContainsVat: boolean
} {
  if (mode === 'included') return { addVat: true, amountContainsVat: true }
  if (mode === 'add') return { addVat: true, amountContainsVat: false }
  return { addVat: false, amountContainsVat: false }
}

export function normalizeRentalPeriod(value: unknown): ContractAssistantRentalPeriod | undefined {
  const raw = String(value ?? '')
    .trim()
    .toLowerCase()
  if (raw === 'daily' || raw === 'day' || raw === 'يوم' || raw === 'يومي') return 'daily'
  if (raw === 'weekly' || raw === 'week' || raw === 'أسبوع' || raw === 'اسبوعي' || raw === 'أسبوعي') {
    return 'weekly'
  }
  if (raw === 'monthly' || raw === 'month' || raw === 'شهر' || raw === 'شهري') return 'monthly'
  if (raw === 'yearly' || raw === 'year' || raw === 'annual' || raw === 'سنة' || raw === 'سنوي') {
    return 'yearly'
  }
  return undefined
}

function newVehicleMissing(draft: ContractAssistantDraft): boolean {
  return (
    !draft.vehiclePlate?.trim() ||
    !draft.vehicleMake?.trim() ||
    !draft.vehicleModel?.trim() ||
    !draft.vehicleYear?.trim() ||
    !draft.vehicleCategory?.trim() ||
    !draft.vehicleTransmission ||
    !draft.vehicleFuelType ||
    !draft.vehicleSeatingCapacity?.trim()
  )
}

export function missingFieldsOf(draft: ContractAssistantDraft): string[] {
  const missing: string[] = []
  if (!normalizeAssistantType(draft.type)) missing.push('type')
  if (!draft.emirate?.trim()) missing.push('emirate')

  if (draft.ocrPending) missing.push('ocr')

  const existingReady = Boolean(draft.customerId) && draft.customerVerified === true
  const newReady =
    Boolean(draft.createNewCustomer) &&
    draft.customerVerified === true &&
    Boolean(draft.customerName?.trim()) &&
    Boolean(sanitizeCustomerPhone(draft.customerPhone)) &&
    (!isCorporateContract(draft.type) || Boolean(draft.companyName?.trim() || draft.customerName?.trim()))
  if (!existingReady && !newReady) missing.push('customer')
  if ((existingReady || newReady) && !isCorporateContract(draft.type) && !draft.identityNumber?.trim()) {
    missing.push('identity')
  }

  if (draft.type === 'borrow' && draft.createNewVehicle) {
    missing.push('vehicle')
  } else if (draft.createNewVehicle) {
    if (newVehicleMissing(draft)) missing.push('vehicle')
  } else if (!draft.vehicleId || draft.vehicleVerified !== true) {
    missing.push('vehicle')
  }

  if (draft.driverConfirmed !== true || !draft.driverName?.trim()) missing.push('driver')
  if (draft.driverConfirmed === true && !draft.licenseNumber?.trim()) missing.push('license')
  if (!draft.startsAt || !isValidAssistantInstant(draft.startsAt)) missing.push('startsAt')
  if (!draft.endsAt || !isValidAssistantInstant(draft.endsAt)) missing.push('endsAt')
  if (
    isValidAssistantInstant(draft.startsAt) &&
    isValidAssistantInstant(draft.endsAt) &&
    !(new Date(draft.endsAt!) > new Date(draft.startsAt!))
  ) {
    missing.push('endsAt')
  }

  if (requiresRentalPricing(draft.type)) {
    if (!draft.rentalPeriod) missing.push('rentalPeriod')
    if (!isValidAssistantRate(draft.dailyRate)) missing.push('rate')
    if (draft.discountConfirmed !== true) missing.push('discount')
    if (!draft.vatMode) missing.push('vat')
  }

  if (draft.wantAddons === undefined || !draft.addonsConfirmed) missing.push('addons')
  if (draft.paymentConfirmed !== true) missing.push('payment')
  if (draft.selectedAddons?.some((row) => row.code.trim().toUpperCase() === 'DELIVER') && !draft.staffDriverEmployeeId) {
    missing.push('deliveryDriver')
  }
  return missing
}

export function sanitizeModelTrustFlags(
  prior: ContractAssistantDraft,
  modelDraft: ContractAssistantDraft,
): ContractAssistantDraft {
  const next = { ...modelDraft }
  next.customerPhone = sanitizeCustomerPhone(next.customerPhone)
  next.vehiclePlate = sanitizeVehiclePlate(next.vehiclePlate)
  next.customerVerified = undefined
  next.vehicleVerified = undefined
  next.ocrConfirmed = undefined
  next.discountConfirmed = undefined
  next.driverConfirmed = undefined
  next.paymentConfirmed = undefined
  next.ocrPending = undefined

  if (next.identityNumber && next.identityNumber !== prior.identityNumber) {
    next.identityNumber = prior.identityNumber
  }
  if (next.licenseNumber && next.licenseNumber !== prior.licenseNumber) {
    next.licenseNumber = prior.licenseNumber
  }
  return clearCustomerReferenceFromVehicleFields(next)
}

export function applyUserDocumentEdits(
  draft: ContractAssistantDraft,
  userText: string,
): ContractAssistantDraft {
  const next = { ...draft }
  const compact = userText.replace(/\s+/g, '')
  const idMatch = userText.match(/\b784-?\d{4}-?\d{7}-?\d\b/)
  if (idMatch) {
    next.identityNumber = idMatch[0]
    next.identityDocumentType = next.identityDocumentType ?? 'emirates_id'
    next.ocrConfirmed = true
  }
  const licenseMatch = userText.match(/\b(?:licen[cs]e|رخصة)\s*[:#]?\s*([A-Z0-9-]{4,20})\b/i)
  if (licenseMatch?.[1] && compact.includes(licenseMatch[1].replace(/\s+/g, ''))) {
    next.licenseNumber = licenseMatch[1]
    next.ocrConfirmed = true
  }
  return next
}

export function applyStaffDriverConversation(
  draft: ContractAssistantDraft,
  userText: string,
): ContractAssistantDraft {
  const next = { ...draft }
  const selected = userText.match(/\b(?:use|select|choose|اختر)\s+(?:delivery\s+)?driver\s+(.+)$/i)
    ?? userText.match(/^driver\s+(.+)$/i)
  if (!selected?.[1]) return next
  const parts = selected[1].split(' · ').map((part) => part.trim()).filter(Boolean)
  const id = parts.find((part) => /^[a-f\d]{24}$/i.test(part))
  const name = parts.find((part) => !/^[a-f\d]{24}$/i.test(part))
  if (id) next.staffDriverEmployeeId = id
  if (name) next.staffDriverName = name
  return next
}

export function confirmPendingOcr(draft: ContractAssistantDraft): ContractAssistantDraft {
  const pending = draft.ocrPending
  if (!pending) return { ...draft, ocrConfirmed: true }
  const next: ContractAssistantDraft = { ...draft, ocrPending: undefined, ocrConfirmed: true }
  if (pending.fullName && !next.customerName) next.customerName = pending.fullName
  if (pending.identityDocumentType) next.identityDocumentType = pending.identityDocumentType
  if (pending.identityNumber) next.identityNumber = pending.identityNumber
  if (pending.nationality) next.nationality = pending.nationality
  if (pending.dateOfBirth) next.dateOfBirth = pending.dateOfBirth
  if (pending.identityIssuedOn) next.identityIssuedOn = pending.identityIssuedOn
  if (pending.identityExpiresOn) next.identityExpiresOn = pending.identityExpiresOn
  if (pending.identityIssuePlace) next.identityIssuePlace = pending.identityIssuePlace
  if (pending.licenseNumber) next.licenseNumber = pending.licenseNumber
  if (pending.licenseIssuedOn) next.licenseIssuedOn = pending.licenseIssuedOn
  if (pending.licenseExpiresOn) next.licenseExpiresOn = pending.licenseExpiresOn
  return next
}

export function rejectPendingOcr(draft: ContractAssistantDraft): ContractAssistantDraft {
  return { ...draft, ocrPending: undefined, ocrConfirmed: draft.ocrConfirmed }
}

export function userConfirmedOcr(userText: string): boolean {
  return /\b(confirmed|confirm|yes|correct|مؤكد|صحيح|نعم)\b/i.test(userText)
}

export function userRejectedOcr(userText: string): boolean {
  return /\b(reject|incorrect|wrong|no|غير صحيح|خطأ|لا)\b/i.test(userText)
}

export function userChoseHirerAsDriver(userText: string): boolean {
  return /\b(hirer is the driver|same as customer|customer is the driver|العميل هو السائق|المستأجر هو السائق)\b/i.test(
    userText,
  )
}

export function userChoseDifferentDriver(userText: string): boolean {
  return /\b(different driver|other driver|another driver|not the driver|hirer is not the driver)\b/i.test(userText) ||
    /سائق آخر|سائق مختلف|ليس السائق/.test(userText)
}

/** Apply the hirer/driver choice and confirm a named driver so the chat can continue. */
export function applyDriverConversation(
  draft: ContractAssistantDraft,
  userText: string,
): ContractAssistantDraft {
  const next = { ...draft }
  if (userChoseHirerAsDriver(userText)) {
    next.hirerActingAsDriver = true
    next.driverName = next.customerName || next.driverName
    next.driverPhone = sanitizeCustomerPhone(next.customerPhone) ?? next.driverPhone
    next.driverConfirmed = Boolean(next.driverName?.trim())
    return next
  }
  if (userChoseDifferentDriver(userText)) {
    next.hirerActingAsDriver = false
    if (!next.driverName?.trim() || next.driverName.trim() === next.customerName?.trim()) {
      next.driverName = undefined
      next.driverPhone = undefined
    }
    next.driverConfirmed = Boolean(next.driverName?.trim())
    return next
  }
  if (next.hirerActingAsDriver === false && !next.driverName?.trim()) {
    const phoneMatch = userText.match(/\+?\d[\d\s-]{7,}\d/)
    const name = userText
      .replace(phoneMatch?.[0] ?? '', ' ')
      .replace(/[,:]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
    const looksLikeName =
      Boolean(name) &&
      /[A-Za-z\u0600-\u06FF]/.test(name) &&
      name.length <= 80 &&
      !/\b(am|pm|january|february|march|april|may|june|july|august|september|october|november|december)\b/i.test(name)
    if (looksLikeName) {
      next.driverName = name
      if (phoneMatch) next.driverPhone = phoneMatch[0].replace(/\s+/g, '')
    }
  }
  if (next.hirerActingAsDriver === true && next.driverName?.trim()) {
    next.driverConfirmed = true
  }
  if (next.hirerActingAsDriver === false && next.driverName?.trim()) {
    next.driverConfirmed = true
  }
  return next
}

export function buildPendingOcr(input: ContractAssistantOcrPending): ContractAssistantOcrPending {
  return {
    kind: input.kind,
    detectedType: text(input.detectedType),
    fullName: text(input.fullName),
    identityDocumentType: input.identityDocumentType,
    identityNumber: text(input.identityNumber),
    nationality: text(input.nationality),
    dateOfBirth: dateOnlyOrUndefined(input.dateOfBirth),
    identityIssuedOn: dateOnlyOrUndefined(input.identityIssuedOn),
    identityExpiresOn: dateOnlyOrUndefined(input.identityExpiresOn),
    identityIssuePlace: text(input.identityIssuePlace),
    licenseNumber: text(input.licenseNumber),
    licenseIssuedOn: dateOnlyOrUndefined(input.licenseIssuedOn),
    licenseExpiresOn: dateOnlyOrUndefined(input.licenseExpiresOn),
  }
}

export type AssistantAddonCatalogItem = {
  code: string
  category?: string
  chargeType?: string
}

const SYSTEM_PROTECTION_CODES = new Set(['TC', 'WC', 'RSN', 'PAI', 'CDW', 'SCDW', 'COMPLETE'])

function catalogItemOf(
  catalog: AssistantAddonCatalogItem[] | undefined,
  code: string,
): AssistantAddonCatalogItem | undefined {
  return catalog?.find((row) => row.code.trim().toUpperCase() === code)
}

function isProtectionAddon(code: string, catalog?: AssistantAddonCatalogItem[]): boolean {
  const item = catalogItemOf(catalog, code)
  const category = item?.category?.trim().toUpperCase()
  if (category === 'PROTECTION') return true
  if (category === 'EXTRA') return false
  return SYSTEM_PROTECTION_CODES.has(code)
}

function isAddressAddon(code: string, catalog?: AssistantAddonCatalogItem[]): boolean {
  const chargeType = catalogItemOf(catalog, code)?.chargeType?.trim().toUpperCase()
  return chargeType === 'ADDRESS_FEE' || chargeType === 'ADDRESS FEE'
}

/**
 * Build contract details from collected facts.
 * Money totals are intentionally omitted — createDraft / canonical pricing owns them.
 */
export function buildContractDetails(
  draft: ContractAssistantDraft,
  catalog?: AssistantAddonCatalogItem[],
): Record<string, unknown> {
  const vat = vatFlagsFromMode(draft.vatMode)
  const type = normalizeAssistantType(draft.type)
  const details: Record<string, unknown> = {
    rentalPeriod: draft.rentalPeriod ?? 'daily',
    addVat: vat.addVat,
    amountContainsVat: vat.amountContainsVat,
    hirerActingAsDriver: draft.hirerActingAsDriver !== false,
    customerKind: isCorporateContract(type) ? 'organization' : 'individual',
  }
  if (draft.emirate) details.emirate = draft.emirate
  if (draft.dailyRate) details.dailyRate = coerceMoney(draft.dailyRate) ?? draft.dailyRate
  if (draft.discountConfirmed) details.discount = coerceMoney(draft.discount) ?? '0.00'
  if (draft.customerNumber) details.customerNumber = draft.customerNumber
  if (draft.customerName) details.custName = draft.customerName
  const phone = sanitizeCustomerPhone(draft.customerPhone)
  if (phone) details.custMobile = phone
  if (draft.customerEmail) details.custEmail = draft.customerEmail
  if (draft.billingAddress) details.custAddress = draft.billingAddress
  if (draft.vatNumber) details.custVatNumber = draft.vatNumber
  if (draft.creditLimitAmount) details.creditLimitAmount = draft.creditLimitAmount
  if (draft.nationality) details.custNationality = draft.nationality
  if (draft.dateOfBirth) details.custDob = draft.dateOfBirth
  if (draft.identityNumber) details.custIdNumber = draft.identityNumber
  if (draft.identityIssuedOn) details.custIdIssueDate = draft.identityIssuedOn
  if (draft.identityExpiresOn) details.custIdExpiry = draft.identityExpiresOn
  if (draft.identityIssuePlace) details.custIdIssuePlace = draft.identityIssuePlace
  if (draft.licenseNumber) details.custLicenseNumber = draft.licenseNumber
  if (draft.licenseIssuedOn) details.custLicenseIssue = draft.licenseIssuedOn
  if (draft.licenseExpiresOn) details.custLicenseExpiry = draft.licenseExpiresOn
  if (draft.companyName) details.businessName = draft.companyName
  if (draft.driverName) details.drvName = draft.driverName
  if (draft.driverPhone) details.drvMobile = draft.driverPhone
  if (draft.advanceMethod) details.advanceMethod = draft.advanceMethod
  if (draft.advanceType) details.advanceType = draft.advanceType
  if (draft.advanceAmount) details.advanceAmount = coerceMoney(draft.advanceAmount) ?? draft.advanceAmount
  if (draft.depositMethod) details.depositMethod = draft.depositMethod
  if (draft.depositAmount) details.depositAmount = coerceMoney(draft.depositAmount) ?? draft.depositAmount
  const plateNumber = sanitizeVehiclePlate(draft.vehiclePlate)
  if (plateNumber) details.plateNumber = plateNumber
  if (draft.staffDriverEmployeeId) {
    details.staffDriver = draft.staffDriverEmployeeId
    details.staffDriverEmployeeId = draft.staffDriverEmployeeId
    if (draft.staffDriverName) details.staffDriverName = draft.staffDriverName
  }

  const customAddons: Record<
    string,
    { enabled: boolean; fee: string; qty: string; address: string; oneTime?: boolean }
  > = {}
  const protection: string[] = []
  const protectionFees: Record<string, string> = {}
  if (draft.wantAddons && draft.selectedAddons?.length) {
    for (const addon of draft.selectedAddons) {
      const code = addon.code.trim().toUpperCase()
      if (!code) continue
      const fee = addon.fee?.trim() ?? ''
      const qty = addon.qty?.trim() || '1'
      if (code === 'DELIVER') {
        details.deliver = true
        details.deliveryFee = fee
        continue
      }
      if (code === 'BABY_SEATS') {
        details.babySeats = true
        details.babySeatFee = fee
        details.babySeatCount = qty
        continue
      }
      if (code === 'INSURANCE') {
        details.insurance = true
        details.insuranceFee = fee
        continue
      }
      if (isProtectionAddon(code, catalog)) {
        protection.push(code)
        if (fee) protectionFees[code] = fee
        continue
      }
      customAddons[code] = {
        enabled: true,
        fee,
        qty,
        address: '',
        ...(isAddressAddon(code, catalog) ? { oneTime: true } : {}),
      }
    }
  }
  details.protection = protection
  details.protectionFees = protectionFees
  details.customAddons = customAddons
  return details
}

export function previewAssistantPricing(
  draft: ContractAssistantDraft,
  applyProratedRental: boolean,
  catalog?: AssistantAddonCatalogItem[],
): ContractAssistantPricingPreview | null {
  if (!draft.startsAt || !draft.endsAt || !draft.dailyRate?.trim()) return null
  const startsAt = new Date(draft.startsAt)
  const endsAt = new Date(draft.endsAt)
  if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime()) || !(endsAt > startsAt)) {
    return null
  }
  const details = applyCanonicalContractPricing(
    buildContractDetails(draft, catalog),
    startsAt,
    endsAt,
    applyProratedRental,
  )
  const calc = calculateContractRental(details, startsAt, endsAt)
  return {
    rentalDays: calc.rentalDays,
    rentalUnits: calc.billableQuantity,
    rentalAmount: calc.rentalAmount,
    extrasTotal: calc.extrasTotal,
    discount: calc.discountAmount,
    netAmount: calc.netAmount,
    vatAmount: calc.vatAmount,
    grandTotal: calc.totalAmount,
    billingFrequency: calc.billingFrequency,
  }
}

function splitPersonName(fullName: string): { firstName: string; lastName: string } {
  const parts = fullName.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return { firstName: 'Customer', lastName: 'Guest' }
  if (parts.length === 1) return { firstName: parts[0]!, lastName: 'Guest' }
  return { firstName: parts[0]!, lastName: parts.slice(1).join(' ') }
}

function toCustomerIdentityDocumentType(
  value: string | undefined,
): typeof CUSTOMER_DOCUMENT_TYPES.EMIRATES_ID | typeof CUSTOMER_DOCUMENT_TYPES.PASSPORT | undefined {
  if (!value?.trim()) return undefined
  const key = value.trim().toUpperCase().replace(/[\s-]+/g, '_')
  if (key === 'EMIRATES_ID' || key === 'EMIRATESID' || key === 'EID') {
    return CUSTOMER_DOCUMENT_TYPES.EMIRATES_ID
  }
  if (key === 'PASSPORT') return CUSTOMER_DOCUMENT_TYPES.PASSPORT
  return undefined
}

export type AssistantCreateBody = {
  organizationId?: string
  type: ContractType
  customerId?: string
  newCustomer?: Record<string, unknown>
  vehicleId: string
  startsAt: Date
  endsAt: Date
  terms: string
  signerName?: string
  driverName?: string
  notes?: string
  details: Record<string, unknown>
}

export function mapAssistantDraftToCreateBody(input: {
  organizationId: string
  branchId: string
  draft: ContractAssistantDraft
  signerName?: string
  terms: string
  catalog?: AssistantAddonCatalogItem[]
}): AssistantCreateBody {
  const draft = input.draft
  const startsAt = new Date(draft.startsAt ?? '')
  const endsAt = new Date(draft.endsAt ?? '')
  const type = toContractType(draft.type)
  const details = buildContractDetails(draft, input.catalog)
  const driverName = text(draft.driverName) || text(draft.customerName)
  const body: AssistantCreateBody = {
    organizationId: input.organizationId,
    type,
    vehicleId: draft.vehicleId!,
    startsAt,
    endsAt,
    terms: input.terms,
    signerName: text(input.signerName) || driverName,
    driverName,
    notes: draft.notes,
    details,
  }


  if (draft.customerId && !draft.createNewCustomer) {
    body.customerId = draft.customerId
    return body
  }

  const corporate = isCorporateContract(draft.type)
  const displayName = text(draft.companyName) || text(draft.customerName) || 'Customer'
  if (corporate) {
    body.newCustomer = {
      organizationId: input.organizationId,
      branchId: input.branchId,
      type: CUSTOMER_TYPES.CORPORATE,
      displayName,
      phone: sanitizeCustomerPhone(draft.customerPhone),
      email: draft.customerEmail,
      corporate: { legalName: displayName },
    }
    return body
  }

  const { firstName, lastName } = splitPersonName(draft.customerName ?? displayName)
  body.newCustomer = {
    organizationId: input.organizationId,
    branchId: input.branchId,
    type: CUSTOMER_TYPES.INDIVIDUAL,
    displayName: draft.customerName,
    phone: sanitizeCustomerPhone(draft.customerPhone),
    email: draft.customerEmail,
    identityDocumentType: toCustomerIdentityDocumentType(draft.identityDocumentType),
    identityNumber: draft.ocrConfirmed ? draft.identityNumber : undefined,
    identityIssuedOn: draft.ocrConfirmed ? dateOnlyOrUndefined(draft.identityIssuedOn) : undefined,
    identityExpiresOn: draft.ocrConfirmed ? dateOnlyOrUndefined(draft.identityExpiresOn) : undefined,
    identityIssuePlace: draft.ocrConfirmed ? draft.identityIssuePlace : undefined,
    licenseNumber: draft.ocrConfirmed || draft.licenseNumber ? draft.licenseNumber : undefined,
    licenseIssuedOn: dateOnlyOrUndefined(draft.licenseIssuedOn),
    licenseExpiresOn: dateOnlyOrUndefined(draft.licenseExpiresOn),
    individual: {
      firstName,
      lastName,
      nationality: draft.nationality,
      dateOfBirth: dateOnlyOrUndefined(draft.dateOfBirth),
    },
  }
  return body
}

export function normalizePaymentMethod(value: unknown): string | undefined {
  const raw = text(value)
  if (!raw) return undefined
  const match = [...PAYMENT_METHODS].find((item) => item.toLowerCase() === raw.toLowerCase())
  if (match) return match
  if (/cash|نقد/i.test(raw)) return 'Cash'
  if (/pos|card|بطاقة/i.test(raw)) return 'POS'
  if (/transfer|تحويل/i.test(raw)) return 'Online Transfer'
  if (/cheque|check|شيك/i.test(raw)) return 'Cheque'
  return raw
}

const NON_SEARCH_PHRASES = new Set([
  'b2c',
  'b2b',
  'lpo',
  'borrow',
  'old contract',
  'non-revenue',
  'nrc',
  'abu dhabi',
  'ajman',
  'dubai',
  'fujairah',
  'ras al khaimah',
  'sharjah',
  'umm al quwain',
  'add new customer',
  'confirm customer',
  'show customers',
  'list customers',
  'search customers',
  'hirer is the driver',
  'different driver',
  'no discount',
  'no add-ons',
  'confirm add-ons',
  'إضافة عميل جديد',
  'تأكيد العميل',
  'عرض العملاء',
])

const PLATE_STOP_WORDS = new Set([
  'AT',
  'AM',
  'PM',
  'TO',
  'ON',
  'IN',
  'OF',
  'FOR',
  'THE',
  'AND',
  'FROM',
  'JAN',
  'FEB',
  'MAR',
  'APR',
  'MAY',
  'JUN',
  'JUL',
  'AUG',
  'SEP',
  'OCT',
  'NOV',
  'DEC',
  'CUS',
])

/** Pull a plate from staff text without treating times such as "at 10 AM" as a plate. */
export function extractPlateCandidate(textValue: string): string | undefined {
  const hyphenated = [...textValue.matchAll(/\b([A-Za-z]{1,4}(?:-[A-Za-z0-9]{1,4})+)\b/g)]
  for (const match of hyphenated) {
    const candidate = match[1]?.toUpperCase()
    if (!candidate || !/\d/.test(candidate) || isCustomerReference(candidate)) continue
    return candidate
  }
  const spaced = [...textValue.matchAll(/\b([A-Za-z]{1,4})[\s-]+(\d{2,6})\b/g)]
  for (const match of spaced) {
    const prefix = match[1]?.toUpperCase()
    const digits = match[2]
    if (!prefix || !digits || PLATE_STOP_WORDS.has(prefix) || prefix === 'CUS') continue
    return `${prefix} ${digits}`
  }
  return undefined
}

const RENTAL_MONTHS: Record<string, number> = {
  january: 0,
  jan: 0,
  february: 1,
  feb: 1,
  march: 2,
  mar: 2,
  april: 3,
  apr: 3,
  may: 4,
  june: 5,
  jun: 5,
  july: 6,
  jul: 6,
  august: 7,
  aug: 7,
  september: 8,
  sep: 8,
  sept: 8,
  october: 9,
  oct: 9,
  november: 10,
  nov: 10,
  december: 11,
  dec: 11,
}

const RENTAL_MONTH_PATTERN =
  'january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec'

type ParsedRentalPoint = {
  index: number
  year?: number
  month: number
  day: number
  hours: number
  minutes: number
  hasTime: boolean
}

function parseRentalClock(hoursRaw?: string, minutesRaw?: string, meridiemRaw?: string): {
  hours: number
  minutes: number
  hasTime: boolean
} {
  if (!hoursRaw) return { hours: 10, minutes: 0, hasTime: false }
  let hours = Number.parseInt(hoursRaw, 10)
  const minutes = Number.parseInt(minutesRaw || '0', 10)
  const meridiem = meridiemRaw?.toLowerCase()
  if (meridiem === 'pm' && hours < 12) hours += 12
  if (meridiem === 'am' && hours === 12) hours = 0
  if (!Number.isFinite(hours) || hours < 0 || hours > 23 || minutes < 0 || minutes > 59) {
    return { hours: 10, minutes: 0, hasTime: false }
  }
  return { hours, minutes, hasTime: true }
}

function wallTimeIso(
  year: number,
  monthIndex: number,
  day: number,
  hours: number,
  minutes: number,
  timeZone: string,
): string {
  const ymd = `${year}-${String(monthIndex + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
  const hm = `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`
  return zonedLocalToUtc(ymd, hm, timeZone).toISOString()
}

function collectRentalPoints(textValue: string): ParsedRentalPoint[] {
  const points: ParsedRentalPoint[] = []
  const time = String.raw`(?:,?\s*(?:at\s*)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?)?`
  const dayFirst = new RegExp(
    String.raw`\b(\d{1,2})(?:st|nd|rd|th)?\s+(${RENTAL_MONTH_PATTERN})\s*,?\s*(\d{4})?${time}`,
    'gi',
  )
  const monthFirst = new RegExp(
    String.raw`\b(${RENTAL_MONTH_PATTERN})\s+(\d{1,2})(?:st|nd|rd|th)?\s*,?\s*(\d{4})?${time}`,
    'gi',
  )
  const isoPoint = /\b(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2})(?::\d{2})?)?\b/g
  for (const match of textValue.matchAll(dayFirst)) {
    const month = RENTAL_MONTHS[match[2]!.toLowerCase()]
    if (month == null) continue
    const clock = parseRentalClock(match[4], match[5], match[6])
    points.push({
      index: match.index ?? 0,
      day: Number.parseInt(match[1]!, 10),
      month,
      year: match[3] ? Number.parseInt(match[3], 10) : undefined,
      ...clock,
    })
  }
  for (const match of textValue.matchAll(monthFirst)) {
    const month = RENTAL_MONTHS[match[1]!.toLowerCase()]
    if (month == null) continue
    const index = match.index ?? 0
    if (points.some((point) => Math.abs(point.index - index) < 3)) continue
    const clock = parseRentalClock(match[4], match[5], match[6])
    points.push({
      index,
      month,
      day: Number.parseInt(match[2]!, 10),
      year: match[3] ? Number.parseInt(match[3], 10) : undefined,
      ...clock,
    })
  }
  for (const match of textValue.matchAll(isoPoint)) {
    const index = match.index ?? 0
    if (points.some((point) => Math.abs(point.index - index) < 3)) continue
    const month = Number.parseInt(match[2]!, 10) - 1
    const day = Number.parseInt(match[3]!, 10)
    if (month < 0 || month > 11 || day < 1 || day > 31) continue
    const clock = parseRentalClock(match[4], match[5], undefined)
    points.push({
      index,
      year: Number.parseInt(match[1]!, 10),
      month,
      day,
      ...clock,
    })
  }
  return points.sort((a, b) => a.index - b.index)
}

/** Parse pickup and return from one staff reply, including `17 Dec 2026, 10PM`. */
export function parseNaturalRentalWindow(
  textValue: string,
  now: Date,
  timeZone: string,
): { startsAt?: string; endsAt?: string } {
  const points = collectRentalPoints(textValue)
  if (!points.length) return {}
  const localYear = Number.parseInt(getZonedYmd(now, timeZone).slice(0, 4), 10)
  const start = points[0]!
  const startIso = wallTimeIso(start.year ?? localYear, start.month, start.day, start.hours, start.minutes, timeZone)
  if (points.length === 1) return { startsAt: startIso }
  const end = points[1]!
  const hours = end.hasTime ? end.hours : start.hours
  const minutes = end.hasTime ? end.minutes : start.minutes
  return {
    startsAt: startIso,
    endsAt: wallTimeIso(end.year ?? start.year ?? localYear, end.month, end.day, hours, minutes, timeZone),
  }
}

export function rentalWindowIsComplete(startsAt?: string, endsAt?: string): boolean {
  return (
    isValidAssistantInstant(startsAt) &&
    isValidAssistantInstant(endsAt) &&
    new Date(endsAt!) > new Date(startsAt!)
  )
}

/** Keep a confirmed pickup/return window unless this reply supplies a new complete window. */
export function keepConfirmedRentalWindow(
  prior: ContractAssistantDraft,
  next: ContractAssistantDraft,
  latestUserText: string,
  now: Date,
  timeZone: string,
): ContractAssistantDraft {
  const parsed = parseNaturalRentalWindow(latestUserText, now, timeZone)
  if (parsed.startsAt && parsed.endsAt && rentalWindowIsComplete(parsed.startsAt, parsed.endsAt)) {
    return { ...next, startsAt: parsed.startsAt, endsAt: parsed.endsAt }
  }
  if (rentalWindowIsComplete(next.startsAt, next.endsAt)) return next
  if (rentalWindowIsComplete(prior.startsAt, prior.endsAt)) {
    return { ...next, startsAt: prior.startsAt, endsAt: prior.endsAt }
  }
  return next
}

export function customerSearchTerm(
  draft: ContractAssistantDraft,
  latestUserText: string,
): string | undefined {
  const query = latestUserText.trim()
  const reference = query.toUpperCase().match(/\bCUS-\d+\b/)?.[0]
  if (reference) return reference
  if (query.length >= 2 && !NON_SEARCH_PHRASES.has(query.toLowerCase()) && !/^use customer\b/i.test(query) && !/^استخدم العميل\b/.test(query)) {
    return query
  }
  const fromDraft =
    text(draft.customerNumber) ||
    sanitizeCustomerPhone(draft.customerPhone) ||
    text(draft.customerName) ||
    text(draft.companyName)
  return fromDraft
}
