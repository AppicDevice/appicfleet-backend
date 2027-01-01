import { CUSTOMER_STATUSES, CUSTOMER_TYPES } from '../../../constants/customers.js'
import { PERMISSIONS } from '../../../constants/permissions.js'
import { ENTITY_STATUSES } from '../../../constants/roles.js'
import {
  FLEET_DEFAULT_TIMEZONE,
  OWNERSHIP_TYPES,
  VEHICLE_FUEL_TYPES,
  VEHICLE_STATUSES,
  VEHICLE_TRANSMISSIONS,
} from '../../../constants/vehicles.js'
import { listAddons, type AddonRecord } from '../../../repositories/addons/addon.repository.js'
import { findBranchesByIds, findBranchesByOrganization } from '../../../repositories/branches/branch.repository.js'
import { findCustomerById } from '../../../repositories/customers/customer.repository.js'
import { findContractByCreateKey } from '../../../repositories/contracts/contract.repository.js'
import { logger } from '../../../lib/logger/index.js'
import { findOrganizationById } from '../../../repositories/organizations/organization.repository.js'
import {
  findVehicleById,
  findVehicleByPlateInOrganization,
  listVehicles,
} from '../../../repositories/vehicles/vehicle.repository.js'
import { env } from '../../../config/env.js'
import type { AccessContext, RequestMeta } from '../../../types/access.js'
import { AppError } from '../../../exceptions/AppError.js'
import { ERROR_CODES } from '../../../exceptions/errorCodes.js'
import { conflict, invalidField, notFound } from '../../../utils/httpErrors.js'
import { assertPermission, hasPermission } from '../../authorization/authorization.service.js'
import { resolveContractOrganization } from '../../contracts/contract-access.js'
import { requiredCustomerType } from '../../contracts/contract-rules.js'
import { createDraft, getContract, submitForApproval } from '../../contracts/contract.service.js'
import { canAccessCustomer } from '../../customers/customer-access.js'
import { addVehicle } from '../../vehicles/vehicle.service.js'
import { vehicleRentabilityReasons } from '../../vehicles/availability-rules.js'
import {
  evaluateVehicleAvailability,
  findUnavailableVehicleIds,
} from '../../vehicles/vehicle-availability.service.js'
import { formatFleetDate, formatFleetTime, reclockWallTime, resolveFleetTimezone } from '../../vehicles/fleet-timezone.js'
import { resolveBranchTimezone } from '../../contracts/contract-timezone.js'
import { addonAppliesToVehicleType } from '../../addons/addon-vehicle-types.js'
import { resolveAddonFeeString } from '../../addons/addon-period-fee.js'
import { createChatCompletion, isOpenAiConfigured } from '../openai.client.js'
import {
  applyCustomerRecordToDraft,
  applyDriverConversation,
  applyStaffDriverConversation,
  applyUserDocumentEdits,
  applyVehicleRecordToDraft,
  clearCustomerReferenceFromVehicleFields,
  coerceMoney,
  confirmPendingOcr,
  customerSearchTerm,
  extractPlateCandidate,
  keepConfirmedRentalWindow,
  mapAssistantDraftToCreateBody,
  missingFieldsOf,
  serializeAssistantDraft,
  normalizeAssistantInstant,
  normalizeAssistantType,
  normalizePaymentMethod,
  normalizeRentalPeriod,
  parseNaturalRentalWindow,
  preserveProvidedFacts,
  rentalWindowIsComplete,
  previewAssistantPricing,
  rejectPendingOcr,
  sanitizeCustomerPhone,
  sanitizeVehiclePlate,
  type AssistantAddonCatalogItem,
  sanitizeModelTrustFlags,
  text,
  toContractType,
  userConfirmedOcr,
  userRejectedOcr,
} from './contract-assistant.mapping.js'
import {
  buildUserContextBlock,
  CONTRACT_ASSISTANT_SYSTEM_PROMPT,
} from './contract-assistant.prompt.js'
import type {
  AssistantChatMessage,
  ContractAssistantCustomerVerification,
  ContractAssistantDraft,
  ContractAssistantTurnResult,
  ModelTurnPayload,
} from './contract-assistant.types.js'
import {
  assistantChecklist,
  assistantTurnResultSchema,
  checkAssistantVehicleAvailability,
  customerSuggestionsOf,
  deliveryRequired,
  extractCustomerReference,
  priceAssistantDraft,
  redactAssistantLogValue,
  searchAssistantCustomers,
  searchAssistantDrivers,
  validateAssistantContract,
  type CustomerSearchResponse,
} from './contract-assistant.tools.js'

const DEFAULT_TERMS =
  'Rental terms confirmed via the AI contract assistant. Standard company terms and conditions apply upon activation and handover.'

function mergeDraft(
  base: ContractAssistantDraft | undefined,
  next: ContractAssistantDraft | undefined,
): ContractAssistantDraft {
  const merged: ContractAssistantDraft = { ...(base ?? {}) }
  if (!next) return merged
  for (const [key, value] of Object.entries(next) as Array<
    [keyof ContractAssistantDraft, ContractAssistantDraft[keyof ContractAssistantDraft]]
  >) {
    if (value === undefined || value === null) continue
    if (typeof value === 'string' && !value.trim()) continue
    if (key === 'selectedAddons' && Array.isArray(value)) {
      merged.selectedAddons = value
      continue
    }
    if (key === 'ocrPending' && typeof value === 'object') {
      merged.ocrPending = value as ContractAssistantDraft['ocrPending']
      continue
    }
    ;(merged as Record<string, unknown>)[key] = value
  }
  return merged
}

function parseModelPayload(raw: string): ModelTurnPayload {
  try {
    const parsed = JSON.parse(raw) as ModelTurnPayload
    if (!parsed || typeof parsed.reply !== 'string') {
      throw new Error('invalid')
    }
    return {
      reply: parsed.reply.trim(),
      draft: (parsed.draft ?? {}) as ContractAssistantDraft,
      askNext: text(parsed.askNext),
    }
  } catch {
    return {
      reply: raw.trim() || 'I could not parse that. Please share customer, vehicle, and rental dates.',
      draft: {},
    }
  }
}

function isObjectId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f\d]{24}$/i.test(value.trim())
}

function sanitizeDraftIds(draft: ContractAssistantDraft): ContractAssistantDraft {
  const next = { ...draft }
  if (next.customerId != null && !isObjectId(next.customerId)) next.customerId = undefined
  if (next.vehicleId != null && !isObjectId(next.vehicleId)) next.vehicleId = undefined
  if (next.staffDriverEmployeeId != null && !isObjectId(next.staffDriverEmployeeId)) {
    next.staffDriverEmployeeId = undefined
  }
  const type = normalizeAssistantType(next.type)
  next.type = type
  if (next.customerPhone) next.customerPhone = sanitizeCustomerPhone(next.customerPhone)
  if (next.driverPhone) next.driverPhone = sanitizeCustomerPhone(next.driverPhone) ?? next.driverPhone
  Object.assign(next, clearCustomerReferenceFromVehicleFields(next))
  next.vehiclePlate = sanitizeVehiclePlate(next.vehiclePlate)
  if (next.dailyRate) next.dailyRate = coerceMoney(next.dailyRate) ?? next.dailyRate
  if (next.discount) next.discount = coerceMoney(next.discount) ?? next.discount
  if (next.advanceAmount) next.advanceAmount = coerceMoney(next.advanceAmount) ?? next.advanceAmount
  if (next.depositAmount) next.depositAmount = coerceMoney(next.depositAmount) ?? next.depositAmount
  if (next.advanceMethod) next.advanceMethod = normalizePaymentMethod(next.advanceMethod)
  if (next.depositMethod) next.depositMethod = normalizePaymentMethod(next.depositMethod)
  if (next.vehicleTransmission) {
    const transmission = String(next.vehicleTransmission).trim().toLowerCase()
    next.vehicleTransmission = transmission === 'manual' ? 'manual' : transmission === 'automatic' ? 'automatic' : undefined
  }
  if (next.vehicleFuelType) {
    const fuel = String(next.vehicleFuelType).trim().toLowerCase()
    next.vehicleFuelType =
      fuel === 'diesel' || fuel === 'hybrid' || fuel === 'electric' || fuel === 'petrol' ? fuel : undefined
  }
  return next
}

function restoreVerifiedFacts(
  prior: ContractAssistantDraft,
  draft: ContractAssistantDraft,
): ContractAssistantDraft {
  const next = { ...draft }
  if (prior.customerId && prior.customerId === next.customerId && prior.customerVerified) {
    next.customerVerified = true
    next.customerName = prior.customerName ?? next.customerName
    next.customerPhone = sanitizeCustomerPhone(prior.customerPhone) ?? sanitizeCustomerPhone(next.customerPhone)
    next.customerEmail = prior.customerEmail ?? next.customerEmail
    next.customerNumber = prior.customerNumber ?? next.customerNumber
    next.billingAddress = prior.billingAddress ?? next.billingAddress
    next.vatNumber = prior.vatNumber ?? next.vatNumber
    next.creditLimitAmount = prior.creditLimitAmount ?? next.creditLimitAmount
  } else if (prior.createNewCustomer && next.createNewCustomer && prior.customerVerified) {
    next.customerVerified = true
  } else if (next.customerId && prior.customerId === next.customerId && prior.customerVerified !== true) {
    next.customerVerified = prior.customerVerified
  }
  if (prior.vehicleId && prior.vehicleId === next.vehicleId && prior.vehicleVerified) {
    next.vehicleVerified = true
    next.vehiclePlate = prior.vehiclePlate ?? next.vehiclePlate
    next.vehicleName = prior.vehicleName ?? next.vehicleName
  }
  if (prior.ocrConfirmed && !next.ocrPending) next.ocrConfirmed = true
  if (prior.discountConfirmed && (next.discount ?? prior.discount) === prior.discount) {
    next.discountConfirmed = true
    next.discount = prior.discount ?? next.discount
  }
  if (prior.hirerActingAsDriver !== undefined && next.hirerActingAsDriver === undefined) {
    next.hirerActingAsDriver = prior.hirerActingAsDriver
  }
  if (prior.driverConfirmed && (next.driverName ?? prior.driverName) === prior.driverName) {
    next.driverConfirmed = true
    next.driverName = prior.driverName ?? next.driverName
    next.hirerActingAsDriver = prior.hirerActingAsDriver ?? next.hirerActingAsDriver
  }
  if (prior.paymentConfirmed) next.paymentConfirmed = prior.paymentConfirmed
  if (prior.vehicleId && next.vehicleId && prior.vehicleId !== next.vehicleId) {
    next.addonsConfirmed = false
    next.wantAddons = undefined
    next.selectedAddons = []
  } else if (prior.addonsConfirmed && next.addonsConfirmed !== false) {
    next.addonsConfirmed = prior.addonsConfirmed
    next.wantAddons = prior.wantAddons ?? next.wantAddons
    next.selectedAddons = next.selectedAddons ?? prior.selectedAddons
  }
  if (prior.ocrPending && !next.ocrPending) next.ocrPending = prior.ocrPending
  return next
}

async function loadAssistantVehicle(vehicleId: string | undefined) {
  if (!vehicleId) return null
  try {
    return await findVehicleById(vehicleId)
  } catch (error) {
    logger.warn('Contract assistant vehicle lookup failed', {
      error: error instanceof Error ? error.message : 'unknown',
    })
    throw error
  }
}

async function resolveAssistantTimezone(
  ctx: AccessContext,
  organizationId: string,
  draft?: ContractAssistantDraft,
): Promise<string> {
  // Browser/client timezone is ignored. Rental clocks use the branch IANA zone.
  if (draft?.vehicleId && !draft.createNewVehicle) {
    const vehicle = await loadAssistantVehicle(draft.vehicleId)
    if (vehicle?.organizationId === organizationId && vehicle.branchId) {
      return resolveBranchTimezone(vehicle.branchId)
    }
  }
  const scopedIds = ctx.accessAllBranches ? [] : [...ctx.branchIds]
  if (scopedIds.length === 1) return resolveBranchTimezone(scopedIds[0])
  const branches =
    scopedIds.length > 1
      ? await findBranchesByIds(scopedIds)
      : await findBranchesByOrganization(organizationId)
  const zones = [
    ...new Set(branches.map((branch) => branch.timezone?.trim()).filter((zone): zone is string => Boolean(zone))),
  ]
  if (zones.length === 1) return resolveFleetTimezone(zones[0])
  if (draft?.timezone?.trim()) return resolveFleetTimezone(draft.timezone)
  return FLEET_DEFAULT_TIMEZONE
}

async function resolveDraftTimezone(
  draft: ContractAssistantDraft,
  fallback = FLEET_DEFAULT_TIMEZONE,
  organizationId?: string,
): Promise<string> {
  if (draft.vehicleId && !draft.createNewVehicle) {
    const vehicle = await loadAssistantVehicle(draft.vehicleId)
    if (vehicle?.branchId && (!organizationId || vehicle.organizationId === organizationId)) {
      return resolveBranchTimezone(vehicle.branchId)
    }
  }
  return resolveFleetTimezone(draft.timezone || fallback)
}

function applyDraftTimezone(draft: ContractAssistantDraft, nextTimezone: string, previousTimezone?: string): void {
  const fromZone = previousTimezone || draft.timezone || FLEET_DEFAULT_TIMEZONE
  if (draft.startsAt && fromZone !== nextTimezone) {
    draft.startsAt = reclockWallTime(draft.startsAt, fromZone, nextTimezone)
  }
  if (draft.endsAt && fromZone !== nextTimezone) {
    draft.endsAt = reclockWallTime(draft.endsAt, fromZone, nextTimezone)
  }
  draft.timezone = nextTimezone
}

function assistantInstantDisplay(value: string | undefined, timeZone: string): string | undefined {
  if (!value) return undefined
  const date = formatFleetDate(value, timeZone)
  const time = formatFleetTime(value, timeZone)
  if (!date || !time) return undefined
  return `${date} ${time} (${timeZone})`
}

function nextStepPrompt(
  locale: 'en' | 'ar',
  key: string,
  draft: ContractAssistantDraft,
  timeZone: string,
): string {
  const ar = locale === 'ar'
  if (key === 'type') {
    return ar
      ? 'الخطوة التالية: اختر نوع العقد من الخيارات أدناه.'
      : 'Next step: choose the contract type from the options below.'
  }
  if (key === 'emirate') {
    return ar
      ? 'الخطوة التالية: اختر الإمارة للتقرير الضريبي.'
      : 'Next step: choose the emirate for the tax report.'
  }
  if (key === 'ocr') {
    return ar
      ? 'الخطوة التالية: أكّد القيم المستخرجة من المستند أو تجاهلها.'
      : 'Next step: confirm the extracted document values, or discard them.'
  }
  if (key === 'customer') {
    if (draft.createNewCustomer) {
      return ar
        ? 'الخطوة التالية: أدخل اسم العميل الجديد ورقم الجوال، ثم أكّد.'
        : 'Next step: enter the new customer’s full name and mobile number, then confirm.'
    }
    if (draft.customerId) {
      return ar ? 'الخطوة التالية: أكّد العميل المحدد.' : 'Next step: confirm the selected customer.'
    }
    return ar
      ? 'الخطوة التالية: اختر عميلاً من القائمة، أو ابحث بالاسم أو الهاتف أو رقم العميل، أو أضف عميلاً جديدًا.'
      : 'Next step: pick a customer from the list, search by name, phone, or customer number, or add a new customer.'
  }
  if (key === 'vehicle') {
    return draft.createNewVehicle
      ? ar
        ? 'الخطوة التالية: أدخل بيانات المركبة الجديدة في الحقول أدناه: رقم اللوحة، الماركة، الطراز، السنة، الفئة، ناقل الحركة، نوع الوقود، وعدد المقاعد.'
        : 'Next step: fill the new vehicle fields below: plate number, make, model, year, category, transmission, fuel type, and seating capacity.'
      : draft.vehicleId
        ? ar
          ? `الخطوة التالية: أكّد المركبة ${[draft.vehiclePlate, draft.vehicleName].filter(Boolean).join(' · ')}.`
          : `Next step: confirm the selected vehicle ${[draft.vehiclePlate, draft.vehicleName].filter(Boolean).join(' · ')}.`
        : ar
          ? 'الخطوة التالية: اختر مركبة متاحة من القائمة، أو أضف مركبة جديدة.'
          : 'Next step: pick an available vehicle from the list, or add a new vehicle.'
  }
  if (key === 'identity') {
    return ar
      ? 'الخطوة التالية: أدخل رقم الهوية أو جواز السفر، أو ارفع المستند.'
      : 'Next step: enter the identity or passport number, or upload the document.'
  }
  if (key === 'license') {
    return ar
      ? 'الخطوة التالية: أدخل رقم رخصة القيادة، أو ارفع الرخصة.'
      : 'Next step: enter the driving licence number, or upload the licence.'
  }
  if (key === 'deliveryDriver') {
    return ar
      ? 'الخطوة التالية: اختر سائق التوصيل من موظفي السائقين.'
      : 'Next step: choose the delivery driver from the staff driver list.'
  }
  if (key === 'driver') {
    return draft.hirerActingAsDriver === false
      ? ar
        ? 'الخطوة التالية: أدخل الاسم الكامل للسائق ورقم هاتفه.'
        : 'Next step: enter the driver’s full name and phone number.'
      : ar
        ? 'الخطوة التالية: هل المستأجر هو السائق؟ اختر أحد الخيارين أدناه.'
        : 'Next step: is the hirer also the driver? Choose one of the options below.'
  }
  if (key === 'startsAt' || key === 'endsAt') {
    return ar
      ? `الخطوة التالية: اختر تاريخ ووقت الاستلام والإرجاع. الأوقات حسب ${timeZone}.`
      : `Next step: choose the pickup and return date and time. Times use ${timeZone}.`
  }
  if (key === 'rentalPeriod') {
    return ar
      ? 'الخطوة التالية: اختر فترة التسعير — يومي، أسبوعي، شهري، أو سنوي.'
      : 'Next step: choose the rental period — daily, weekly, monthly, or yearly.'
  }
  if (key === 'rate') {
    return ar
      ? `الخطوة التالية: أدخل أجرة الفترة ${draft.rentalPeriod ?? 'المختارة'} بالدرهم.`
      : `Next step: enter the ${draft.rentalPeriod ?? 'selected'} rate in AED.`
  }
  if (key === 'discount') {
    return ar
      ? 'الخطوة التالية: أدخل مبلغ الخصم بالدرهم، أو اختر بدون خصم.'
      : 'Next step: enter a discount amount in AED, or choose no discount.'
  }
  if (key === 'vat') {
    return ar
      ? 'الخطوة التالية: اختر طريقة ضريبة القيمة المضافة.'
      : 'Next step: choose how VAT should apply.'
  }
  if (key === 'addons') {
    return ar
      ? 'الخطوة التالية: اختر الإضافات ثم أكّد، أو اختر بدون إضافات.'
      : 'Next step: select add-ons, then confirm — or choose no add-ons.'
  }
  if (key === 'payment') {
    return ar
      ? 'الخطوة التالية: اختر طريقة الدفع ونوع الدفعة المقدمة.'
      : 'Next step: choose the payment method and advance type.'
  }
  return ar ? 'الخطوة التالية: أكمل البيان المطلوب.' : 'Next step: provide the next required detail.'
}

function normalizeDraftInstant(
  value: string | undefined,
  timeZone: string,
  options?: { reinterpretUtcClockAsLocal?: boolean; priorValue?: string },
): string | undefined {
  return normalizeAssistantInstant(value, timeZone, options)
}

function vehicleLabel(row: { plateNumber: string; make: string; model: string }): string {
  return `${row.plateNumber} · ${row.make} ${row.model}`.trim()
}

function lastUserText(messages: AssistantChatMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const row = messages[i]
    if (row?.role === 'user' && row.content.trim()) return row.content.trim()
  }
  return ''
}

async function loadVerifiedCustomer(
  ctx: AccessContext,
  organizationId: string,
  draft: ContractAssistantDraft,
): Promise<ContractAssistantCustomerVerification | null> {
  if (!draft.customerId) return null
  const customer = await findCustomerById(draft.customerId)
  if (!customer || customer.organizationId !== organizationId || !canAccessCustomer(ctx, customer)) {
    return null
  }
  return {
    id: customer.id,
    customerNumber: customer.customerNumber,
    displayName: customer.displayName,
    phone: sanitizeCustomerPhone(customer.phone),
    email: customer.email,
    billingAddress: [customer.address?.line1, customer.address?.city, customer.address?.country]
      .filter(Boolean)
      .join(', ') || undefined,
    vatNumber: customer.vatNumber ?? customer.corporate?.taxNumber,
    creditLimitAmount: customer.creditLimitAmount ?? undefined,
    companyName: customer.corporate?.legalName ?? customer.corporate?.tradeName,
    type: customer.type,
    status: customer.status,
    blacklisted: customer.blacklisted === true,
  }
}

async function hydrateCustomerFromRecord(
  ctx: AccessContext,
  organizationId: string,
  draft: ContractAssistantDraft,
): Promise<ContractAssistantDraft> {
  if (!draft.customerId || draft.createNewCustomer) {
    return { ...draft, customerPhone: sanitizeCustomerPhone(draft.customerPhone) }
  }
  const customer = await findCustomerById(draft.customerId)
  if (!customer || customer.organizationId !== organizationId || !canAccessCustomer(ctx, customer)) {
    return {
      ...draft,
      customerId: undefined,
      customerVerified: false,
      customerPhone: sanitizeCustomerPhone(draft.customerPhone),
    }
  }
  return applyCustomerRecordToDraft(draft, customer)
}

async function assertCustomerReady(
  ctx: AccessContext,
  organizationId: string,
  draft: ContractAssistantDraft,
): Promise<void> {
  if (draft.customerId && !draft.createNewCustomer) {
    const customer = await findCustomerById(draft.customerId)
    if (!customer || customer.organizationId !== organizationId || !canAccessCustomer(ctx, customer)) {
      throw notFound('Customer was not found.')
    }
    if (customer.blacklisted) throw invalidField('customerId', 'Customer is blacklisted in this organization')
    if (customer.status !== CUSTOMER_STATUSES.ACTIVE) {
      throw invalidField('customerId', 'The customer must be active.')
    }
    const required = requiredCustomerType(toContractType(draft.type))
    if (required && customer.type !== required) {
      throw invalidField('customerId', `This contract type requires a ${required.toLowerCase()} customer.`)
    }
    return
  }
  if (!draft.createNewCustomer) throw invalidField('draft.customerId', 'Verify the customer before creating the contract.')
  const required = requiredCustomerType(toContractType(draft.type))
  if (required === CUSTOMER_TYPES.CORPORATE && !(draft.companyName || draft.customerName)) {
    throw invalidField('draft.companyName', 'B2B and LPO contracts require a corporate customer.')
  }
}

function currentAvailabilityWindow(now = new Date()) {
  return { startsAt: now, endsAt: new Date(now.getTime() + 60 * 1000) }
}

async function vehicleCurrentlyAvailable(
  organizationId: string,
  vehicle: NonNullable<Awaited<ReturnType<typeof findVehicleById>>>,
  draft: Pick<ContractAssistantDraft, 'type'>,
): Promise<boolean> {
  if (vehicle.organizationId !== organizationId) return false
  if (vehicle.status !== VEHICLE_STATUSES.AVAILABLE) return false
  if (vehicleRentabilityReasons(vehicle).length) return false
  if (draft.type === 'borrow' && vehicle.ownershipType !== OWNERSHIP_TYPES.BORROWED) return false
  const result = await evaluateVehicleAvailability(vehicle, currentAvailabilityWindow())
  return result.available
}

async function vehicleAvailableForDraft(
  organizationId: string,
  vehicleId: string,
  draft: ContractAssistantDraft,
): Promise<boolean> {
  const vehicle = await findVehicleById(vehicleId)
  if (!vehicle) return false
  return vehicleCurrentlyAvailable(organizationId, vehicle, draft)
}

async function resolveSuggestions(
  ctx: AccessContext,
  organizationId: string,
  draft: ContractAssistantDraft,
  options?: {
    latestUserText?: string
    includeAvailableFleet?: boolean
    includeCustomers?: boolean
    includeAddons?: boolean
    includeDrivers?: boolean
  },
): Promise<{
  suggestions: ContractAssistantTurnResult['suggestions']
  customerSearch?: CustomerSearchResponse
}> {
  const customers: ContractAssistantTurnResult['suggestions']['customers'] = []
  const vehicles: ContractAssistantTurnResult['suggestions']['vehicles'] = []
  const addons: ContractAssistantTurnResult['suggestions']['addons'] = []
  const drivers: ContractAssistantTurnResult['suggestions']['drivers'] = []
  const seenVehicleIds = new Set<string>()
  const seenCustomerIds = new Set<string>()
  let customerSearch: CustomerSearchResponse | undefined

  const pushVehicle = (id: string, label: string) => {
    if (seenVehicleIds.has(id)) return
    seenVehicleIds.add(id)
    vehicles.push({ id, label })
  }

  const pushCustomer = (id: string, label: string) => {
    if (seenCustomerIds.has(id)) return
    seenCustomerIds.add(id)
    customers.push({ id, label })
  }

  if (options?.includeCustomers && hasPermission(ctx, PERMISSIONS.CONTRACT_CREATE)) {
    const search = customerSearchTerm(draft, options.latestUserText ?? '') ?? ''
    customerSearch = await searchAssistantCustomers(ctx, {
      organizationId,
      query: search,
      contractType: draft.type,
    })
    for (const row of customerSuggestionsOf(customerSearch)) pushCustomer(row.id, row.label)
  }

  const vehicleSearch =
    sanitizeVehiclePlate(draft.vehiclePlate) ||
    (draft.vehicleName && !/^CUS-\d+$/i.test(draft.vehicleName) ? draft.vehicleName : undefined) ||
    extractPlateCandidate(options?.latestUserText ?? '') ||
    undefined

  const currentWindow = currentAvailabilityWindow()
  const unavailableIds = new Set(
    await findUnavailableVehicleIds(organizationId, currentWindow.startsAt, currentWindow.endsAt),
  )

  async function considerVehicle(row: Awaited<ReturnType<typeof findVehicleById>>) {
    if (!row) return
    if (unavailableIds.has(row.id)) return
    const availability = await checkAssistantVehicleAvailability({
      organizationId,
      vehicleId: row.id,
    })
    if (!availability.available) return
    if (draft.type === 'borrow' && row.ownershipType !== OWNERSHIP_TYPES.BORROWED) return
    pushVehicle(row.id, vehicleLabel(row))
  }

  const availableList = {
    organizationId,
    skip: 0,
    status: VEHICLE_STATUSES.AVAILABLE,
    excludeVehicleIds: unavailableIds.size ? [...unavailableIds] : undefined,
    sort: 'plateNumber' as const,
    order: 'asc' as const,
  }

  if (vehicleSearch) {
    const plate = sanitizeVehiclePlate(draft.vehiclePlate)
    const exact = plate ? await findVehicleByPlateInOrganization(organizationId, plate) : null
    await considerVehicle(exact)
    const page = await listVehicles({
      ...availableList,
      take: 8,
      search: vehicleSearch,
    })
    for (const row of page.items) await considerVehicle(row)
  }

  const needsFleet =
    options?.includeAvailableFleet ||
    (!draft.vehicleId && vehicles.length === 0) ||
    /\b(vehicle|vehicles|car|cars|fleet|available|plate|plates|مركبة|مركبات|سيارة|سيارات|لوحة)\b/i.test(
      options?.latestUserText ?? '',
    )

  if (needsFleet && vehicles.length < 8) {
    const page = await listVehicles({
      ...availableList,
      take: 24,
    })
    for (const row of page.items) {
      await considerVehicle(row)
      if (vehicles.length >= 8) break
    }
  }

  if (options?.includeAddons) {
    const catalog = await listApplicableContractAddons(organizationId, draft)
    for (const row of catalog) {
      const fee = resolveAddonFeeString(row, draft.rentalPeriod)
      const money = fee != null && Number(fee) > 0 ? Number(fee).toFixed(2) : undefined
      addons.push({
        id: row.code,
        label: money ? `${row.name} · ${money} AED` : row.name,
        fee: money,
        category: row.category,
      })
    }
  }

  if (options?.includeDrivers) {
    drivers.push(...(await searchAssistantDrivers(ctx, organizationId)))
  }

  return { suggestions: { customers, vehicles, addons, drivers }, customerSearch }
}

async function hydrateDraftIds(
  organizationId: string,
  draft: ContractAssistantDraft,
): Promise<ContractAssistantDraft> {
  let next = clearCustomerReferenceFromVehicleFields({ ...draft })

  if (!next.createNewVehicle && !next.vehicleId && next.vehiclePlate) {
    const plate = sanitizeVehiclePlate(next.vehiclePlate)
    const vehicle = plate ? await findVehicleByPlateInOrganization(organizationId, plate) : null
    if (vehicle && (await vehicleCurrentlyAvailable(organizationId, vehicle, next))) {
      next = applyVehicleRecordToDraft(next, vehicle)
    } else if (!vehicle) {
      next.vehicleVerified = false
    }
  }

  if (next.vehicleId && !next.createNewVehicle) {
    if (next.customerId && next.vehicleId === next.customerId) {
      next.vehicleId = undefined
      next.vehicleVerified = false
    } else {
      const vehicle = await loadAssistantVehicle(next.vehicleId)
      if (vehicle && vehicle.organizationId === organizationId) {
        const verified = next.vehicleVerified
        next = applyVehicleRecordToDraft(next, vehicle)
        next.vehicleVerified = verified
      } else {
        next.vehicleId = undefined
        next.vehicleVerified = false
        next.vehiclePlate = sanitizeVehiclePlate(next.vehiclePlate)
      }
    }
  }

  return serializeAssistantDraft(clearCustomerReferenceFromVehicleFields(next))
}

async function resolveDraftVehicleCategory(draft: ContractAssistantDraft): Promise<string | undefined> {
  const fromDraft = draft.vehicleCategory?.trim()
  if (fromDraft) return fromDraft
  if (!draft.vehicleId) return undefined
  const vehicle = await findVehicleById(draft.vehicleId)
  return vehicle?.category?.trim() || undefined
}

async function listApplicableContractAddons(
  organizationId: string,
  draft: ContractAssistantDraft,
): Promise<AddonRecord[]> {
  const category = await resolveDraftVehicleCategory(draft)
  if (!category) return []
  const page = await listAddons({
    organizationId,
    skip: 0,
    take: 500,
    status: ENTITY_STATUSES.ACTIVE,
    showOnContract: true,
  })
  return page.items.filter((row) => addonAppliesToVehicleType(row, category))
}

function catalogOf(rows: AddonRecord[]): AssistantAddonCatalogItem[] {
  return rows.map((row) => ({
    code: row.code,
    category: row.category,
    chargeType: row.chargeType,
  }))
}

async function alignSelectedAddons(
  organizationId: string,
  draft: ContractAssistantDraft,
): Promise<{ draft: ContractAssistantDraft; catalog: AddonRecord[] }> {
  const catalog = await listApplicableContractAddons(organizationId, draft)
  const byCode = new Map(catalog.map((row) => [row.code.toUpperCase(), row]))
  const next = { ...draft }
  if (!next.selectedAddons?.length) return { draft: next, catalog }
  const selected = []
  for (const addon of next.selectedAddons) {
    const row = byCode.get(addon.code.trim().toUpperCase())
    if (!row) continue
    const catalogFee = resolveAddonFeeString(row, next.rentalPeriod)
    const fee = addon.fee?.trim() || (catalogFee != null ? Number(catalogFee).toFixed(2) : '')
    selected.push({
      code: row.code,
      name: addon.name?.trim() || row.name,
      fee,
      qty: addon.qty?.trim() || '1',
    })
  }
  next.selectedAddons = selected
  if (next.wantAddons && selected.length === 0) {
    next.addonsConfirmed = false
  }
  return { draft: next, catalog }
}

function applyConversationConfirmations(
  draft: ContractAssistantDraft,
  latestUserText: string,
  prior: ContractAssistantDraft,
): ContractAssistantDraft {
  let next = applyUserDocumentEdits(draft, latestUserText)
  if (next.ocrPending && userConfirmedOcr(latestUserText) && !userRejectedOcr(latestUserText)) {
    next = confirmPendingOcr(next)
  } else if (next.ocrPending && userRejectedOcr(latestUserText)) {
    next = rejectPendingOcr(next)
  }
  if (
    prior.customerId &&
    next.customerId === prior.customerId &&
    /\b(confirm|confirmed|yes|use this customer|مؤكد|نعم)\b/i.test(latestUserText)
  ) {
    next.customerVerified = true
  }
  if (
    next.createNewCustomer &&
    next.customerName &&
    next.customerPhone &&
    /\b(confirm|confirmed|yes|مؤكد|نعم)\b/i.test(latestUserText)
  ) {
    next.customerVerified = true
  }
  if (
    next.vehicleId &&
    /\b(confirm|confirmed|yes|use this vehicle|مؤكد|نعم)\b/i.test(latestUserText)
  ) {
    next.vehicleVerified = true
  }
  next = applyDriverConversation(next, latestUserText)
  if (/\b(no discount|without discount|zero discount|بدون خصم)\b/i.test(latestUserText)) {
    next.discount = '0.00'
    next.discountConfirmed = true
  }
  if (next.discount && /\b(confirm discount|discount confirmed)\b/i.test(latestUserText)) {
    next.discountConfirmed = true
  }
  if (/\b(no advance|no payment|pay later|بدون دفعة)\b/i.test(latestUserText)) {
    next.advanceType = 'none'
    next.advanceMethod = next.advanceMethod || 'Cash'
    next.depositMethod = next.depositMethod || 'Cash'
    next.depositAmount = next.depositAmount || '0.00'
    next.paymentConfirmed = true
  }
  if (/\b(confirm payment|payment confirmed)\b/i.test(latestUserText) && next.advanceMethod) {
    next.paymentConfirmed = true
  }
  return next
}

export async function runContractAssistantTurn(
  ctx: AccessContext,
  input: {
    organizationId?: string
    locale?: string
    timezone?: string
    messages: AssistantChatMessage[]
    draft?: ContractAssistantDraft
  },
): Promise<ContractAssistantTurnResult> {
  assertPermission(ctx, PERMISSIONS.CONTRACT_CREATE)
  if (!input.messages.length) {
    throw invalidField('messages', 'Send at least one user message.')
  }

  const organizationId = resolveContractOrganization(ctx, input.organizationId)
  const prior = serializeAssistantDraft(
    sanitizeDraftIds(clearCustomerReferenceFromVehicleFields(input.draft ?? {})),
  )
  const latestUserText = lastUserText(input.messages)
  const inferredPlate = extractPlateCandidate(latestUserText)
  const locale = input.locale === 'ar' ? 'ar' : 'en'
  let seededPrior: ContractAssistantDraft = prior
  try {
    const timeZone = await resolveAssistantTimezone(ctx, organizationId, prior)
    const priorTimezone = prior.timezone || timeZone
    seededPrior = {
      ...(!prior.vehiclePlate && inferredPlate ? { ...prior, vehiclePlate: inferredPlate } : prior),
      timezone: priorTimezone,
      startsAt: normalizeDraftInstant(prior.startsAt, priorTimezone),
      endsAt: normalizeDraftInstant(prior.endsAt, priorTimezone),
      customerPhone: sanitizeCustomerPhone(prior.customerPhone),
      vehiclePlate: sanitizeVehiclePlate(
        !prior.vehiclePlate && inferredPlate ? inferredPlate : prior.vehiclePlate,
      ),
    }
    const priorMissing = missingFieldsOf(seededPrior)
    const customerIsNext = priorMissing[0] === 'customer' && !seededPrior.createNewCustomer
    const vehicleIsNext =
      priorMissing[0] === 'vehicle' && !seededPrior.createNewVehicle && !seededPrior.vehicleId
    const addonsIsNext = priorMissing[0] === 'addons'
    const early = await resolveSuggestions(ctx, organizationId, seededPrior, {
      latestUserText,
      includeCustomers: customerIsNext,
      includeAvailableFleet: vehicleIsNext,
      includeAddons: addonsIsNext,
    })
    const earlySuggestions = early.suggestions

    let content = ''
    let modelFailed = !isOpenAiConfigured()
    let modelTimeout = false
    try {
      if (modelFailed) {
        throw new AppError(
          'OpenAI is not configured. Set OPENAI_API_KEY on the API server.',
          503,
          ERROR_CODES.INTERNAL_ERROR,
        )
      }
      content = await createChatCompletion({
        responseFormat: 'json_object',
        temperature: 0.2,
        messages: [
          { role: 'system', content: CONTRACT_ASSISTANT_SYSTEM_PROMPT },
          {
            role: 'system',
            content: buildUserContextBlock({
              nowIso: new Date().toISOString(),
              organizationId,
              locale,
              timezone: timeZone,
              priorDraft: seededPrior,
              customerSuggestions: earlySuggestions.customers,
              vehicleSuggestions: earlySuggestions.vehicles,
              addonSuggestions: earlySuggestions.addons,
              missingFields: priorMissing,
              pickupDisplay: assistantInstantDisplay(seededPrior.startsAt, timeZone),
              returnDisplay: assistantInstantDisplay(seededPrior.endsAt, timeZone),
            }),
          },
          ...input.messages.map((row) => ({
            role: row.role,
            content: row.content,
          })),
        ],
      })
    } catch (error) {
      modelFailed = true
      modelTimeout = error instanceof AppError && error.statusCode === 504
      logger.warn('Contract assistant model failed; continuing with deterministic lookups', {
        organizationId,
        timeout: modelTimeout,
        error: error instanceof Error ? error.message : 'unknown',
      })
    }

    const model = modelFailed ? { reply: '', draft: {} as ContractAssistantDraft } : parseModelPayload(content)
    const trustedModel = sanitizeModelTrustFlags(seededPrior, sanitizeDraftIds(model.draft ?? {}))
    let draft = sanitizeDraftIds(mergeDraft(seededPrior, trustedModel))
    draft = restoreVerifiedFacts(seededPrior, draft)
    if (seededPrior.customerVerified && seededPrior.customerId) {
      draft.customerId = seededPrior.customerId
      draft.customerVerified = true
      draft.createNewCustomer = false
    }
    if (seededPrior.vehicleVerified && seededPrior.vehicleId) {
      draft.vehicleId = seededPrior.vehicleId
      draft.vehicleVerified = true
      draft.createNewVehicle = false
    }
    if (!draft.vehiclePlate && inferredPlate) draft.vehiclePlate = inferredPlate
    draft = clearCustomerReferenceFromVehicleFields(draft)
    const inferredPeriod = normalizeRentalPeriod(model.draft?.rentalPeriod ?? latestUserText)
    if (!draft.rentalPeriod && inferredPeriod) draft.rentalPeriod = inferredPeriod
    const workingTimezone = seededPrior.timezone || timeZone
    draft.startsAt = normalizeDraftInstant(draft.startsAt, workingTimezone, {
      reinterpretUtcClockAsLocal: true,
      priorValue: seededPrior.startsAt,
    })
    draft.endsAt = normalizeDraftInstant(draft.endsAt, workingTimezone, {
      reinterpretUtcClockAsLocal: true,
      priorValue: seededPrior.endsAt,
    })
    draft.timezone = workingTimezone
    const naturalWindow = parseNaturalRentalWindow(latestUserText, new Date(), workingTimezone)
    if (naturalWindow.startsAt && naturalWindow.endsAt) {
      draft.startsAt = naturalWindow.startsAt
      draft.endsAt = naturalWindow.endsAt
    } else if (naturalWindow.startsAt && !draft.startsAt) {
      draft.startsAt = naturalWindow.startsAt
    } else if (naturalWindow.startsAt && draft.startsAt && !draft.endsAt) {
      draft.endsAt = naturalWindow.startsAt
    }
    if (draft.wantAddons === false) {
      draft.addonsConfirmed = true
      draft.selectedAddons = []
    }
    draft = applyConversationConfirmations(draft, latestUserText, seededPrior)
    if (seededPrior.hirerActingAsDriver === false && draft.hirerActingAsDriver !== true) {
      draft.hirerActingAsDriver = false
    }
    draft = await hydrateDraftIds(organizationId, draft)
    draft = sanitizeDraftIds(draft)
    const resolvedTimezone = await resolveDraftTimezone(draft, timeZone, organizationId)
    applyDraftTimezone(draft, resolvedTimezone, draft.timezone || timeZone)
    if (draft.createNewCustomer) draft.customerId = undefined
    if (draft.createNewVehicle) draft.vehicleId = undefined
    const alignedTurn = await alignSelectedAddons(organizationId, draft)
    draft = alignedTurn.draft
    const addonCatalog = catalogOf(alignedTurn.catalog)

    draft = preserveProvidedFacts(seededPrior, draft, latestUserText, priorMissing)
    if (seededPrior.vatMode && !/\b(change|correct|edit|update|instead|wrong|replace|غير|صحح|عدل)\b/i.test(latestUserText)) {
      draft.vatMode = seededPrior.vatMode
    }
    draft = applyDriverConversation(draft, latestUserText)
    draft = applyStaffDriverConversation(draft, latestUserText)
    if (seededPrior.hirerActingAsDriver === false && draft.hirerActingAsDriver !== true) {
      draft.hirerActingAsDriver = false
    }
    draft = await hydrateCustomerFromRecord(ctx, organizationId, draft)
    draft.customerPhone = sanitizeCustomerPhone(draft.customerPhone)
    if (draft.customerId) {
      const verification = await loadVerifiedCustomer(ctx, organizationId, draft)
      if (verification && (verification.blacklisted || verification.status !== CUSTOMER_STATUSES.ACTIVE)) {
        draft.customerVerified = false
      }
    }
    let selectedVehicleUnavailable = false
    let selectedVehicleInvalid = false
    const confirmingVehicle =
      /\b(confirm vehicle|use this vehicle|أكد المركبة|استخدم المركبة)\b/i.test(latestUserText) ||
      /^use vehicle\b/i.test(latestUserText)
    if (draft.vehicleId && !draft.createNewVehicle) {
      if (draft.customerId && draft.vehicleId === draft.customerId) {
        draft.vehicleId = undefined
        draft.vehicleVerified = false
        selectedVehicleInvalid = true
      } else {
        const vehicle = await loadAssistantVehicle(draft.vehicleId)
        if (!vehicle || vehicle.organizationId !== organizationId) {
          draft.vehicleId = undefined
          draft.vehicleVerified = false
          selectedVehicleInvalid = true
        } else {
          const verified = draft.vehicleVerified === true || confirmingVehicle
          draft = applyVehicleRecordToDraft(draft, vehicle)
          const available = await vehicleAvailableForDraft(organizationId, vehicle.id, draft)
          if (!available) {
            draft.vehicleVerified = false
            selectedVehicleUnavailable = true
          } else if (verified || (seededPrior.vehicleId === vehicle.id && seededPrior.vehicleVerified)) {
            draft.vehicleVerified = true
          }
        }
      }
    } else if (confirmingVehicle && !draft.createNewVehicle) {
      selectedVehicleInvalid = true
    }

    draft = keepConfirmedRentalWindow(
      seededPrior,
      draft,
      latestUserText,
      new Date(),
      draft.timezone || timeZone,
    )

    const missingFields = missingFieldsOf(draft)
    const resolved = await resolveSuggestions(ctx, organizationId, draft, {
      latestUserText,
      includeCustomers: missingFields[0] === 'customer' && !draft.createNewCustomer,
      includeAvailableFleet: missingFields[0] === 'vehicle' && !draft.createNewVehicle,
      includeAddons: missingFields[0] === 'addons',
      includeDrivers: missingFields[0] === 'deliveryDriver' || deliveryRequired(draft),
    })
    const suggestions = resolved.suggestions
    const customerSearch = resolved.customerSearch
    const userSelectedCustomer = /^use customer\b/i.test(latestUserText) || /^استخدم العميل\b/.test(latestUserText)
    if (
      customerSearch &&
      draft.customerId &&
      draft.customerId !== seededPrior.customerId &&
      !userSelectedCustomer
    ) {
      const allowed = customerSearch.matches.some((row) => row.id === draft.customerId)
      if (!allowed || customerSearch.status === 'multiple') {
        draft.customerId = seededPrior.customerId
        draft.customerVerified = seededPrior.customerVerified
        draft.customerNumber = seededPrior.customerNumber
        draft.customerName = seededPrior.customerName
      }
    }
    const organization = await findOrganizationById(organizationId)
    let pricing = null as ReturnType<typeof priceAssistantDraft>
    try {
      pricing = priceAssistantDraft(draft, organization?.applyProratedRental === true, addonCatalog)
    } catch (error) {
      logger.warn('Contract assistant pricing preview failed', {
        error: error instanceof Error ? error.message : 'unknown',
      })
    }
    const displayTimezone = draft.timezone || timeZone
    const customerVerification = draft.customerId
      ? await loadVerifiedCustomer(ctx, organizationId, draft)
      : null
    const validation = validateAssistantContract(draft, missingFields)
    const readyToCreate = validation.readyToCreate

    const pickupDisplay = assistantInstantDisplay(draft.startsAt, displayTimezone)
    const returnDisplay = assistantInstantDisplay(draft.endsAt, displayTimezone)
    const datesJustCaptured =
      !rentalWindowIsComplete(seededPrior.startsAt, seededPrior.endsAt) &&
      rentalWindowIsComplete(draft.startsAt, draft.endsAt)
    const ack = datesJustCaptured && pickupDisplay && returnDisplay
      ? locale === 'ar'
        ? `تم حفظ الاستلام ${pickupDisplay} والإرجاع ${returnDisplay}.`
        : `Pickup is ${pickupDisplay}. Return is ${returnDisplay}.`
      : ''

    let reply = ''
    if (modelFailed) {
      reply =
        locale === 'ar'
          ? 'تعذر إكمال الرد الآلي. المسودة محفوظة. أعد المحاولة أو تابع الاختيار من القائمة.'
          : 'The assistant could not finish the reply. The draft was kept. Retry, or continue from the list.'
    } else if (readyToCreate) {
      reply =
        locale === 'ar'
          ? `${ack ? `${ack}\n\n` : ''}المسودة مكتملة. راجع الملخص، ثم احفظ المسودة. لا يتم تفعيل العقد من المساعد.`
          : `${ack ? `${ack}\n\n` : ''}The draft is complete. Review the summary, then Save draft. The assistant does not activate the contract.`
    } else if (draft.ocrPending) {
      const pending = draft.ocrPending
      const lines = [
        locale === 'ar'
          ? 'استخرجت البيانات التالية من المستند. لا تُعتمد حتى تؤكدها:'
          : 'I extracted the following from the document. These values are not trusted until you confirm them:',
      ]
      if (pending.fullName) lines.push(`• ${pending.fullName}`)
      if (pending.identityNumber) lines.push(`• ${pending.identityNumber}`)
      if (pending.licenseNumber) lines.push(`• ${pending.licenseNumber}`)
      lines.push('')
      lines.push(nextStepPrompt(locale, 'ocr', draft, displayTimezone))
      reply = lines.join('\n')
    } else if (selectedVehicleInvalid) {
      reply =
        locale === 'ar'
          ? 'المركبة المحددة غير موجودة في الأسطول. اختر مركبة من القائمة.'
          : 'The selected vehicle is not a valid fleet vehicle. Choose a vehicle from the list.'
    } else if (selectedVehicleUnavailable) {
      const plate = draft.vehiclePlate || draft.vehicleName || 'The selected vehicle'
      reply =
        locale === 'ar'
          ? `${plate} غير متاحة حاليًا أو مستأجرة الآن. اختر مركبة أخرى.`
          : `${plate} is not currently available or is currently rented. Choose another vehicle.`
    } else if (missingFields[0]) {
      const prompt = nextStepPrompt(locale, missingFields[0], draft, displayTimezone)
      const extras: string[] = []
      if (missingFields[0] === 'customer' && !draft.createNewCustomer && customerSearch?.message) {
        extras.push(customerSearch.message)
      } else if (missingFields[0] === 'customer' && !draft.createNewCustomer && !suggestions.customers.length) {
        extras.push(
          locale === 'ar'
            ? 'لا يوجد عملاء مطابقون. جرّب بحثًا آخر أو أضف عميلاً جديدًا.'
            : 'No matching customers. Try another search, or add a new customer.',
        )
      }
      if (missingFields[0] === 'vehicle' && !draft.createNewVehicle && !suggestions.vehicles.length) {
        extras.push(
          locale === 'ar'
            ? 'لا توجد مركبات متاحة حاليًا. جرّب لوحة أخرى أو أضف مركبة جديدة.'
            : 'No vehicles are available right now. Try another plate, or add a new vehicle.',
        )
      }
      reply = [ack, prompt, ...extras].filter(Boolean).join('\n\n')
    }

    if (customerVerification && !draft.customerVerified) {
      const phone = customerVerification.phone ?? (locale === 'ar' ? 'لا يوجد هاتف' : 'no phone on file')
      const line =
        locale === 'ar'
          ? `تحقق من العميل قبل المتابعة: ${customerVerification.displayName} · ${customerVerification.customerNumber ?? ''} · ${phone} · ${customerVerification.email ?? ''} · ${customerVerification.status}`
          : `Verify this customer before continuing: ${customerVerification.displayName} · ${customerVerification.customerNumber ?? ''} · ${phone} · ${customerVerification.email ?? ''} · ${customerVerification.status}`
      reply = `${reply}\n\n${line}`
    }

    const lookupQuery = extractCustomerReference(latestUserText) || customerSearchTerm(draft, latestUserText)
    const lookup = customerSearch
      ? {
          status: modelTimeout ? 'timeout' as const : customerSearch.status,
          message: modelFailed
            ? locale === 'ar'
              ? 'تعذر إكمال الطلب. المسودة محفوظة. أعد المحاولة.'
              : 'The request could not be completed. The draft was kept. Retry.'
            : customerSearch.message,
          retryable:
            modelFailed ||
            customerSearch.status === 'empty' ||
            customerSearch.status === 'error' ||
            customerSearch.status === 'invalid',
        }
      : modelFailed
        ? {
            status: modelTimeout ? 'timeout' as const : 'error' as const,
            message:
              locale === 'ar'
                ? 'تعذر إكمال الطلب. المسودة محفوظة. أعد المحاولة.'
                : 'The request could not be completed. The draft was kept. Retry.',
            retryable: true,
          }
        : undefined

    draft = serializeAssistantDraft(draft)
    const result: ContractAssistantTurnResult = {
      reply: reply.trim() || nextStepPrompt(locale, missingFields[0] || 'customer', draft, displayTimezone),
      draft,
      missingFields,
      readyToCreate,
      pricing,
      customerVerification,
      suggestions,
      lookup,
      checklist: validation.checklist,
    }
    const parsed = assistantTurnResultSchema.safeParse(result)
    if (!parsed.success) {
      logger.warn('Contract assistant turn response failed schema validation', {
        issues: parsed.error.issues.map((issue) => issue.path.join('.')),
        query: redactAssistantLogValue(lookupQuery),
      })
      return {
        ...result,
        reply: locale === 'ar' ? 'تعذر تجهيز الرد. أعد المحاولة، المسودة محفوظة.' : 'The assistant reply could not be prepared. Retry; the draft was kept.',
        lookup: { status: 'error', message: 'Malformed assistant response.', retryable: true },
      }
    }
    logger.info('Contract assistant turn completed', {
      organizationId,
      missing: missingFields[0],
      lookup: lookup?.status,
      customerCount: suggestions.customers.length,
      query: redactAssistantLogValue(lookupQuery),
    })
    return result
  } catch (error) {
    if (error instanceof AppError && (error.statusCode === 401 || error.statusCode === 403)) throw error
    if (error instanceof AppError && (error.statusCode === 503 || error.statusCode === 504)) throw error
    logger.warn('Contract assistant turn failed; preserving draft', {
      organizationId,
      error: error instanceof Error ? error.message : 'unknown',
    })
    const missingFields = missingFieldsOf(seededPrior)
    const organization = await findOrganizationById(organizationId).catch(() => null)
    let pricing = null as ReturnType<typeof priceAssistantDraft>
    try {
      pricing = priceAssistantDraft(seededPrior, organization?.applyProratedRental === true)
    } catch {
      pricing = null
    }
    return {
      reply:
        locale === 'ar'
          ? 'تعذر تنفيذ البحث. المسودة والبيانات المؤكدة محفوظة. أعد المحاولة.'
          : 'The lookup failed. The draft and previously confirmed details were kept. Retry.',
      draft: serializeAssistantDraft(seededPrior),
      missingFields,
      readyToCreate: false,
      pricing,
      customerVerification: null,
      suggestions: { customers: [], vehicles: [], addons: [], drivers: [] },
      lookup: {
        status: error instanceof AppError && error.statusCode === 504 ? 'timeout' : 'error',
        message: 'Lookup failed. Retry.',
        retryable: true,
      },
      checklist: assistantChecklist(seededPrior, missingFields),
    }
  }
}

async function resolveAssistantBranchId(ctx: AccessContext, organizationId: string): Promise<string | undefined> {
  if (ctx.branchIds.length) {
    const assigned = await findBranchesByIds(ctx.branchIds)
    const activeAssigned = assigned.find(
      (branch) => branch.organizationId === organizationId && branch.status === ENTITY_STATUSES.ACTIVE,
    )
    if (activeAssigned) return activeAssigned.id
  }
  if (ctx.accessAllBranches || ctx.accessAllOrganizations) {
    const branches = await findBranchesByOrganization(organizationId)
    return branches.find((branch) => branch.status === ENTITY_STATUSES.ACTIVE)?.id
  }
  return undefined
}

async function ensureVehicleForDraft(
  ctx: AccessContext,
  meta: RequestMeta,
  organizationId: string,
  draft: ContractAssistantDraft,
): Promise<ContractAssistantDraft> {
  const next = { ...draft }
  if (!next.createNewVehicle || next.vehicleId) return next
  if (next.type === 'borrow') {
    throw invalidField('draft.vehicleId', 'A borrow contract must use an existing borrowed vehicle.')
  }
  assertPermission(ctx, PERMISSIONS.VEHICLE_CREATE)
  next.vehiclePlate = sanitizeVehiclePlate(next.vehiclePlate)
  if (
    !next.vehiclePlate ||
    !next.vehicleMake ||
    !next.vehicleModel ||
    !next.vehicleYear ||
    !next.vehicleCategory ||
    !next.vehicleTransmission ||
    !next.vehicleFuelType ||
    !next.vehicleSeatingCapacity
  ) {
    throw invalidField(
      'draft.vehiclePlate',
      'New vehicles need plate, make, model, year, category, transmission, fuel type, and seating capacity.',
    )
  }
  const existing = await findVehicleByPlateInOrganization(organizationId, next.vehiclePlate)
  if (existing) {
    next.vehicleId = existing.id
    next.vehiclePlate = existing.plateNumber
    next.vehicleName = `${existing.make} ${existing.model}`.trim()
    next.createNewVehicle = false
    next.vehicleVerified = true
    return next
  }
  const year = Number.parseInt(String(next.vehicleYear), 10)
  if (!Number.isFinite(year) || year < 1980) {
    throw invalidField('draft.vehicleYear', 'Enter the vehicle year.')
  }
  const seatingCapacity = Number.parseInt(String(next.vehicleSeatingCapacity), 10)
  if (!Number.isFinite(seatingCapacity) || seatingCapacity < 1 || seatingCapacity > 60) {
    throw invalidField('draft.vehicleSeatingCapacity', 'Enter the vehicle seating capacity.')
  }
  const branchId = await resolveAssistantBranchId(ctx, organizationId)
  if (!branchId) {
    throw invalidField('branchId', 'Could not resolve a branch for the new vehicle.')
  }
  const created = await addVehicle(
    ctx,
    {
      organizationId,
      branchId,
      plateNumber: next.vehiclePlate,
      make: next.vehicleMake,
      model: next.vehicleModel,
      year,
      category: next.vehicleCategory,
      color: next.vehicleColor,
      transmission:
        next.vehicleTransmission === 'manual' ? VEHICLE_TRANSMISSIONS.MANUAL : VEHICLE_TRANSMISSIONS.AUTOMATIC,
      fuelType:
        next.vehicleFuelType === 'diesel'
          ? VEHICLE_FUEL_TYPES.DIESEL
          : next.vehicleFuelType === 'hybrid'
            ? VEHICLE_FUEL_TYPES.HYBRID
            : next.vehicleFuelType === 'electric'
              ? VEHICLE_FUEL_TYPES.ELECTRIC
              : VEHICLE_FUEL_TYPES.PETROL,
      seatingCapacity,
      mileageKm: 0,
      ownershipType: OWNERSHIP_TYPES.COMPANY,
    },
    meta,
  )
  next.vehicleId = created.id
  next.vehiclePlate = created.plateNumber
  next.vehicleName = `${created.make} ${created.model}`.trim()
  next.createNewVehicle = false
  next.vehicleVerified = true
  return next
}

/**
 * Creates a contract from a completed assistant draft through the shared createDraft path.
 * Review submits the draft for approval and never skips lifecycle permissions.
 */
export async function createContractFromAssistantDraft(
  ctx: AccessContext,
  meta: RequestMeta,
  input: {
    organizationId?: string
    draft: ContractAssistantDraft
    signerName?: string
    action?: 'draft' | 'review'
    createKey?: string
  },
  options?: { isCancelled?: () => boolean },
) {
  assertPermission(ctx, PERMISSIONS.CONTRACT_CREATE)
  if (input.action === 'review') assertPermission(ctx, PERMISSIONS.CONTRACT_UPDATE)
  const organizationId = resolveContractOrganization(ctx, input.organizationId)
  const createKey = input.createKey?.trim()
  if (!createKey) {
    throw invalidField('createKey', 'A create key is required so draft creation can be retried safely.')
  }
  const existing = await findContractByCreateKey(organizationId, createKey)
  if (existing) {
    logger.info('Contract assistant create replayed', { organizationId, createKey: '[redacted]', contractId: existing.id })
    return getContract(ctx, existing.id)
  }
  let draft = sanitizeDraftIds(clearCustomerReferenceFromVehicleFields({ ...input.draft }))
  const createTimezone = await resolveAssistantTimezone(ctx, organizationId, draft)
  draft.startsAt = normalizeDraftInstant(draft.startsAt, createTimezone)
  draft.endsAt = normalizeDraftInstant(draft.endsAt, createTimezone)
  draft.timezone = createTimezone
  draft = await hydrateDraftIds(organizationId, draft)
  draft = await hydrateCustomerFromRecord(ctx, organizationId, draft)
  draft = sanitizeDraftIds(draft)
  if (draft.createNewCustomer) draft.customerId = undefined
  const alignedCreate = await alignSelectedAddons(organizationId, draft)
  draft = alignedCreate.draft
  let addonCatalog = catalogOf(alignedCreate.catalog)
  const missing = missingFieldsOf(draft)
  if (missing.length || (!draft.vehicleId && !draft.createNewVehicle) || !draft.startsAt || !draft.endsAt) {
    throw invalidField(
      'draft',
      `Draft is incomplete (${(missing.length ? missing : ['vehicleId']).join(', ')}). Continue the chat first.`,
    )
  }
  if (draft.ocrPending) {
    throw invalidField('draft.ocrPending', 'Confirm extracted document values before creating the contract.')
  }
  if (deliveryRequired(draft) && !draft.staffDriverEmployeeId) {
    throw invalidField('draft.staffDriverEmployeeId', 'Assign a delivery driver before saving the draft.')
  }
  if (draft.staffDriverEmployeeId) {
    const drivers = await searchAssistantDrivers(ctx, organizationId)
    const assigned = drivers.find((row) => row.id === draft.staffDriverEmployeeId)
    if (!assigned) {
      throw invalidField('draft.staffDriverEmployeeId', 'The delivery driver is not available for assignment.')
    }
    draft.staffDriverName = assigned.label
  }

  await assertCustomerReady(ctx, organizationId, draft)
  draft = await ensureVehicleForDraft(ctx, meta, organizationId, draft)
  if (!draft.vehicleId) {
    throw invalidField('draft.vehicleId', 'A vehicle is required to create the contract.')
  }
  if (draft.customerId && draft.vehicleId === draft.customerId) {
    throw invalidField('draft.vehicleId', 'Customer and vehicle must be different records.')
  }
  const confirmedVehicle = await findVehicleById(draft.vehicleId)
  if (!confirmedVehicle || confirmedVehicle.organizationId !== organizationId) {
    throw invalidField('draft.vehicleId', 'The selected vehicle was not found in this organization.')
  }
  if (draft.customerId && !draft.createNewCustomer) {
    const confirmedCustomer = await findCustomerById(draft.customerId)
    if (!confirmedCustomer || confirmedCustomer.organizationId !== organizationId) {
      throw invalidField('draft.customerId', 'The selected customer was not found in this organization.')
    }
  }
  const branchTimezone = await resolveDraftTimezone(draft, draft.timezone || FLEET_DEFAULT_TIMEZONE, organizationId)
  applyDraftTimezone(draft, branchTimezone, draft.timezone)
  if (!(await vehicleAvailableForDraft(organizationId, draft.vehicleId, draft))) {
    throw conflict('That vehicle is not currently available or is currently rented.')
  }
  draft = await hydrateDraftIds(organizationId, draft)
  const alignedAfterVehicle = await alignSelectedAddons(organizationId, draft)
  draft = alignedAfterVehicle.draft
  addonCatalog = catalogOf(alignedAfterVehicle.catalog)

  const startsAt = new Date(draft.startsAt!)
  const endsAt = new Date(draft.endsAt!)
  if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime())) {
    throw invalidField('draft.startsAt', 'Use valid start and end date-times.')
  }
  if (!(endsAt > startsAt)) {
    throw invalidField('draft.endsAt', 'Return must be after pickup.')
  }

  const vehicle = await findVehicleById(draft.vehicleId)
  const branchId = vehicle?.branchId || (await resolveAssistantBranchId(ctx, organizationId))
  if (!branchId) {
    throw invalidField('branchId', 'Could not resolve a branch for the new contract.')
  }

  const body = mapAssistantDraftToCreateBody({
    organizationId,
    branchId,
    draft,
    signerName: input.signerName,
    terms: DEFAULT_TERMS,
    catalog: addonCatalog,
  })

  const created = await createDraft(
    ctx,
    {
      organizationId: body.organizationId,
      type: body.type,
      customerId: body.customerId,
      newCustomer: body.newCustomer as never,
      vehicleId: body.vehicleId,
      startsAt: body.startsAt,
      endsAt: body.endsAt,
      terms: body.terms,
      signerName: body.signerName,
      driverName: body.driverName,
      notes: body.notes,
      details: body.details,
      createKey,
    },
    meta,
    { ...options, keepDraft: true },
  ).catch(async (error) => {
    const replay = await findContractByCreateKey(organizationId, createKey)
    if (replay) return getContract(ctx, replay.id)
    throw error
  })

  try {
    if (created.status === 'active' || created.type === 'draft_b2c' || created.type === 'draft_b2b') {
      return created
    }
    if (input.action === 'review') {
      assertPermission(ctx, PERMISSIONS.CONTRACT_UPDATE)
      return await submitForApproval(ctx, created.id, meta)
    }
    return created
  } catch (error) {
    const { abortContractCreate } = await import('../../contracts/contract.service.js')
    await abortContractCreate(
      ctx,
      { organizationId, createKey, contractId: created.id },
      meta,
    ).catch(() => undefined)
    throw error
  }
}

export function contractAssistantStatus() {
  const configured = isOpenAiConfigured()
  return {
    configured,
    model: configured ? env.openaiModel || process.env.OPENAI_MODEL || 'gpt-4o' : null,
  }
}
