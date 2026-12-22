import { CONTRACT_TYPES, type ContractType } from '../../../constants/contracts.js'
import { CUSTOMER_DOCUMENT_TYPES, CUSTOMER_TYPES } from '../../../constants/customers.js'
import {
  applyCanonicalContractPricing,
  calculateContractRental,
} from '../../pricing/rental-pricing.service.js'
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
    Boolean(draft.customerPhone?.trim()) &&
    (!isCorporateContract(draft.type) || Boolean(draft.companyName?.trim() || draft.customerName?.trim()))
  if (!existingReady && !newReady) missing.push('customer')

  if (draft.type === 'borrow' && draft.createNewVehicle) {
    missing.push('vehicle')
  } else if (draft.createNewVehicle) {
    if (newVehicleMissing(draft)) missing.push('vehicle')
  } else if (!draft.vehicleId || draft.vehicleVerified !== true) {
    missing.push('vehicle')
  }

  if (draft.driverConfirmed !== true || !draft.driverName?.trim()) missing.push('driver')
  if (!draft.startsAt) missing.push('startsAt')
  if (!draft.endsAt) missing.push('endsAt')

  if (requiresRentalPricing(draft.type)) {
    if (!draft.rentalPeriod) missing.push('rentalPeriod')
    if (!draft.dailyRate?.trim()) missing.push('rate')
    if (draft.discountConfirmed !== true) missing.push('discount')
    if (!draft.vatMode) missing.push('vat')
  }

  if (draft.wantAddons === undefined || !draft.addonsConfirmed) missing.push('addons')
  if (draft.paymentConfirmed !== true) missing.push('payment')
  return missing
}

export function sanitizeModelTrustFlags(
  prior: ContractAssistantDraft,
  modelDraft: ContractAssistantDraft,
): ContractAssistantDraft {
  const next = { ...modelDraft }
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
  return next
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
  if (draft.customerName) details.custName = draft.customerName
  if (draft.customerPhone) details.custMobile = draft.customerPhone
  if (draft.customerEmail) details.custEmail = draft.customerEmail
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
  if (draft.vehiclePlate) details.plateNumber = draft.vehiclePlate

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
      phone: draft.customerPhone,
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
    phone: draft.customerPhone,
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
])

export function customerSearchTerm(
  draft: ContractAssistantDraft,
  latestUserText: string,
): string | undefined {
  const fromDraft = text(draft.customerPhone) || text(draft.customerName) || text(draft.companyName)
  if (fromDraft) return fromDraft
  const query = latestUserText.trim()
  if (query.length < 2) return undefined
  if (NON_SEARCH_PHRASES.has(query.toLowerCase())) return undefined
  if (/^use customer\b/i.test(query) || /^استخدم العميل\b/.test(query)) return undefined
  return query
}
