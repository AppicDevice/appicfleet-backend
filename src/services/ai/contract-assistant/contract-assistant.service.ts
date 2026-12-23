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
import { findCustomerById, listCustomers } from '../../../repositories/customers/customer.repository.js'
import { findOrganizationById } from '../../../repositories/organizations/organization.repository.js'
import {
  findVehicleById,
  findVehicleByPlateInOrganization,
  listVehicles,
} from '../../../repositories/vehicles/vehicle.repository.js'
import { env } from '../../../config/env.js'
import type { AccessContext, RequestMeta } from '../../../types/access.js'
import { conflict, invalidField, notFound } from '../../../utils/httpErrors.js'
import { assertPermission, hasPermission } from '../../authorization/authorization.service.js'
import { resolveContractOrganization } from '../../contracts/contract-access.js'
import { requiredCustomerType } from '../../contracts/contract-rules.js'
import { createDraft, submitForApproval } from '../../contracts/contract.service.js'
import { canAccessCustomer } from '../../customers/customer-access.js'
import { addVehicle } from '../../vehicles/vehicle.service.js'
import { vehicleRentabilityReasons } from '../../vehicles/availability-rules.js'
import {
  evaluateVehicleAvailability,
  findUnavailableVehicleIds,
} from '../../vehicles/vehicle-availability.service.js'
import { formatFleetDate, formatFleetTime } from '../../vehicles/fleet-timezone.js'
import { addonAppliesToVehicleType } from '../../addons/addon-vehicle-types.js'
import { resolveAddonFeeString } from '../../addons/addon-period-fee.js'
import { createChatCompletion, isOpenAiConfigured } from '../openai.client.js'
import {
  applyCustomerRecordToDraft,
  applyDriverConversation,
  applyUserDocumentEdits,
  coerceMoney,
  confirmPendingOcr,
  customerSearchTerm,
  extractPlateCandidate,
  mapAssistantDraftToCreateBody,
  missingFieldsOf,
  normalizeAssistantInstant,
  normalizeAssistantType,
  normalizePaymentMethod,
  normalizeRentalPeriod,
  parseNaturalRentalWindow,
  preserveProvidedFacts,
  previewAssistantPricing,
  rejectPendingOcr,
  sanitizeCustomerPhone,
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
  const type = normalizeAssistantType(next.type)
  next.type = type
  if (next.customerPhone) next.customerPhone = sanitizeCustomerPhone(next.customerPhone)
  if (next.driverPhone) next.driverPhone = sanitizeCustomerPhone(next.driverPhone) ?? next.driverPhone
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

function resolveAssistantTimezone(_value?: string): string {
  return FLEET_DEFAULT_TIMEZONE
}

function assistantInstantDisplay(value: string | undefined, timeZone: string): string | undefined {
  if (!value) return undefined
  const date = formatFleetDate(value, timeZone)
  const time = formatFleetTime(value, timeZone)
  if (!date || !time) return undefined
  return `${date} ${time} (${timeZone})`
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
    throw notFound('Customer was not found.')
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
    throw notFound('Customer was not found.')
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
  },
): Promise<ContractAssistantTurnResult['suggestions']> {
  const customers: ContractAssistantTurnResult['suggestions']['customers'] = []
  const vehicles: ContractAssistantTurnResult['suggestions']['vehicles'] = []
  const addons: ContractAssistantTurnResult['suggestions']['addons'] = []
  const seenVehicleIds = new Set<string>()
  const seenCustomerIds = new Set<string>()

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
    const search = customerSearchTerm(draft, options.latestUserText ?? '')
    if (search) {
      const page = await listCustomers({
        organizationId,
        skip: 0,
        take: 8,
        search,
        sort: 'displayName',
        order: 'asc',
      })
      for (const row of page.items) {
        if (!canAccessCustomer(ctx, row)) continue
        pushCustomer(
          row.id,
          [row.displayName, row.customerNumber, sanitizeCustomerPhone(row.phone)].filter(Boolean).join(' · '),
        )
      }
    }
  }

  const vehicleSearch =
    draft.vehiclePlate ||
    draft.vehicleName ||
    extractPlateCandidate(options?.latestUserText ?? '') ||
    undefined

  const currentWindow = currentAvailabilityWindow()
  const unavailableIds = new Set(
    await findUnavailableVehicleIds(organizationId, currentWindow.startsAt, currentWindow.endsAt),
  )

  async function considerVehicle(row: Awaited<ReturnType<typeof findVehicleById>>) {
    if (!row) return
    if (unavailableIds.has(row.id)) return
    if (!(await vehicleCurrentlyAvailable(organizationId, row, draft))) return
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
    const exact = draft.vehiclePlate
      ? await findVehicleByPlateInOrganization(organizationId, draft.vehiclePlate)
      : null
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

  return { customers, vehicles, addons }
}

async function hydrateDraftIds(
  organizationId: string,
  draft: ContractAssistantDraft,
): Promise<ContractAssistantDraft> {
  const next = { ...draft }

  if (!next.createNewVehicle && !next.vehicleId && next.vehiclePlate) {
    const vehicle = await findVehicleByPlateInOrganization(organizationId, next.vehiclePlate)
    if (vehicle && (await vehicleCurrentlyAvailable(organizationId, vehicle, next))) {
      next.vehicleId = vehicle.id
      next.vehiclePlate = vehicle.plateNumber
      next.vehicleName = `${vehicle.make} ${vehicle.model}`.trim()
      next.vehicleCategory = vehicle.category
    }
  }

  if (next.vehicleId && !next.createNewVehicle) {
    const vehicle = await findVehicleById(next.vehicleId)
    if (vehicle && vehicle.organizationId === organizationId) {
      next.vehicleCategory = vehicle.category
      next.vehiclePlate = vehicle.plateNumber
      next.vehicleName = `${vehicle.make} ${vehicle.model}`.trim()
    }
  }

  return next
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
  if (!isOpenAiConfigured()) {
    throw conflict('OpenAI is not configured. Set OPENAI_API_KEY on the API server.')
  }
  if (!input.messages.length) {
    throw invalidField('messages', 'Send at least one user message.')
  }

  const organizationId = resolveContractOrganization(ctx, input.organizationId)
  const prior = sanitizeDraftIds(input.draft ?? {})
  const latestUserText = lastUserText(input.messages)
  const inferredPlate = extractPlateCandidate(latestUserText)
  const timeZone = resolveAssistantTimezone(input.timezone)
  const seededPrior = {
    ...(!prior.vehiclePlate && inferredPlate ? { ...prior, vehiclePlate: inferredPlate } : prior),
    startsAt: normalizeDraftInstant(prior.startsAt, timeZone),
    endsAt: normalizeDraftInstant(prior.endsAt, timeZone),
    customerPhone: sanitizeCustomerPhone(prior.customerPhone),
  }
  const priorMissing = missingFieldsOf(seededPrior)
  const customerIsNext = priorMissing[0] === 'customer' && !seededPrior.createNewCustomer
  const vehicleIsNext =
    priorMissing[0] === 'vehicle' && !seededPrior.createNewVehicle && !seededPrior.vehicleId
  const addonsIsNext = priorMissing[0] === 'addons'
  const earlySuggestions = await resolveSuggestions(ctx, organizationId, seededPrior, {
    latestUserText,
    includeCustomers: customerIsNext,
    includeAvailableFleet: vehicleIsNext,
    includeAddons: addonsIsNext,
  })
  const locale = input.locale === 'ar' ? 'ar' : 'en'

  const content = await createChatCompletion({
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

  const model = parseModelPayload(content)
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
  const inferredPeriod = normalizeRentalPeriod(model.draft?.rentalPeriod ?? latestUserText)
  if (!draft.rentalPeriod && inferredPeriod) draft.rentalPeriod = inferredPeriod
  draft.startsAt = normalizeDraftInstant(draft.startsAt, timeZone, {
    reinterpretUtcClockAsLocal: true,
    priorValue: seededPrior.startsAt,
  })
  draft.endsAt = normalizeDraftInstant(draft.endsAt, timeZone, {
    reinterpretUtcClockAsLocal: true,
    priorValue: seededPrior.endsAt,
  })
  const naturalWindow = parseNaturalRentalWindow(latestUserText, new Date(), timeZone)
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
  if (draft.createNewCustomer) draft.customerId = undefined
  if (draft.createNewVehicle) draft.vehicleId = undefined
  const alignedTurn = await alignSelectedAddons(organizationId, draft)
  draft = alignedTurn.draft
  const addonCatalog = catalogOf(alignedTurn.catalog)

  draft = preserveProvidedFacts(seededPrior, draft, latestUserText, priorMissing)
  draft = applyDriverConversation(draft, latestUserText)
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
  if (draft.vehicleId && !draft.createNewVehicle) {
    const available = await vehicleAvailableForDraft(organizationId, draft.vehicleId, draft)
    if (!available) {
      draft.vehicleVerified = false
      selectedVehicleUnavailable = true
    } else if (seededPrior.vehicleId === draft.vehicleId && seededPrior.vehicleVerified) {
      draft.vehicleVerified = true
    }
  }

  const missingFields = missingFieldsOf(draft)
  const suggestions = await resolveSuggestions(ctx, organizationId, draft, {
    latestUserText,
    includeCustomers: missingFields[0] === 'customer' && !draft.createNewCustomer,
    includeAvailableFleet: missingFields[0] === 'vehicle' && !draft.createNewVehicle,
    includeAddons: missingFields[0] === 'addons',
  })
  const organization = await findOrganizationById(organizationId)
  const pricing = previewAssistantPricing(draft, organization?.applyProratedRental === true, addonCatalog)
  const customerVerification = draft.customerId
    ? await loadVerifiedCustomer(ctx, organizationId, draft)
    : null
  const readyToCreate = missingFields.length === 0 && Boolean(draft.vehicleId || draft.createNewVehicle)

  let reply = model.reply.trim()
  reply = reply
    .replace(/I'?m unable to provide a list of all existing vehicles[^.]*\./gi, '')
    .replace(/Please provide the vehicle ID or plate number you wish to use\./gi, '')
    .replace(/in ISO-?8601 format\.?/gi, '')
    .replace(/ISO-?8601[^.]*\.?/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

  if (readyToCreate) {
    const createCue =
      locale === 'ar'
        ? 'المسودة مكتملة. راجع الملخص ثم احفظ المسودة أو أرسلها للمراجعة.'
        : 'The draft is complete. Review the summary, then Save draft or Review/Activate.'
    if (!/Save draft|Review\/Activate|احفظ المسودة/i.test(reply)) {
      reply = `${reply}\n\n${createCue}`
    }
  } else {
    reply = reply
      .replace(/The draft is complete[^.]*\./gi, '')
      .replace(/All required details are ready[^.]*\./gi, '')
      .replace(/المسودة مكتملة[^.]*\./g, '')
      .replace(/اكتملت البيانات المطلوبة[^.]*\./g, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
  }

  if (draft.ocrPending) {
    const pending = draft.ocrPending
    const lines = [
      locale === 'ar'
        ? 'استخرجت البيانات التالية من المستند. لا تُعتمد حتى تؤكدها:'
        : 'I extracted the following from the document. These values are not trusted until you confirm them:',
    ]
    if (pending.fullName) lines.push(`• ${pending.fullName}`)
    if (pending.identityNumber) lines.push(`• ${pending.identityNumber}`)
    if (pending.licenseNumber) lines.push(`• ${pending.licenseNumber}`)
    reply = `${reply}\n\n${lines.join('\n')}`
  } else if (
    !readyToCreate &&
    missingFields[0] === 'customer' &&
    !draft.createNewCustomer &&
    suggestions.customers.length
  ) {
    const header =
      locale === 'ar'
        ? 'نتائج البحث عن العملاء (اختر عميلاً ثم أكّده):'
        : 'Customer search results (pick a customer, then confirm):'
    const alreadyLists = suggestions.customers.some((item) => reply.includes(item.label.split(' · ')[0]!))
    if (!alreadyLists) {
      const lines = suggestions.customers.map((item) => `• ${item.label}`).join('\n')
      reply = `${reply ? `${reply}\n\n` : ''}${header}\n${lines}`
    }
  } else if (
    !readyToCreate &&
    missingFields[0] === 'vehicle' &&
    !draft.createNewVehicle &&
    suggestions.vehicles.length
  ) {
    const header =
      locale === 'ar'
        ? 'المركبات المتاحة (اختر من خيارات المحادثة أو أضف مركبة جديدة):'
        : 'Available vehicles (pick from the chat options, or add a new vehicle):'
    const alreadyLists = suggestions.vehicles.some((item) =>
      reply.includes(item.label.split(' · ')[0]!),
    )
    if (!alreadyLists) {
      const lines = suggestions.vehicles.map((item) => `• ${item.label}`).join('\n')
      reply = `${reply ? `${reply}\n\n` : ''}${header}\n${lines}`
    }
  } else if (
    !readyToCreate &&
    missingFields[0] === 'vehicle' &&
    !draft.createNewVehicle &&
    suggestions.vehicles.length === 0
  ) {
    const none =
      locale === 'ar'
        ? 'لا توجد مركبات متاحة حاليًا. اختر لوحة أخرى أو أضف مركبة جديدة.'
        : 'No vehicles are available right now. Try another plate, or add a new vehicle.'
    if (!/No vehicles are available|لا توجد مركبات متاحة/i.test(reply)) {
      reply = `${reply ? `${reply}\n\n` : ''}${none}`
    }
  } else if (!readyToCreate && missingFields[0] === 'addons' && suggestions.addons.length) {
    const header =
      locale === 'ar'
        ? 'الإضافات المتاحة (اختر من خيارات المحادثة، ثم أكّد):'
        : 'Available add-ons (choose from the chat options, then confirm):'
    const alreadyLists = suggestions.addons.some((item) => reply.includes(item.id))
    if (!alreadyLists) {
      const lines = suggestions.addons.map((item) => `• ${item.label}`).join('\n')
      reply = `${reply ? `${reply}\n\n` : ''}${header}\n${lines}`
    }
  } else if (!readyToCreate && missingFields.length && !/\?/.test(reply)) {
    const hints: Record<string, { en: string; ar: string }> = {
      type: {
        en: 'Which contract type do you want — B2C, B2B, Draft B2C, Draft B2B, LPO, Borrow, Old contract, or Non-revenue?',
        ar: 'ما نوع العقد المطلوب — أفراد (B2C)، شركات (B2B)، مسودة عقد أفراد، مسودة عقد شركات، LPO، إعارة، عقد قديم، أو غير إيرادي؟',
      },
      emirate: {
        en: 'Which emirate should appear on the tax report?',
        ar: 'أي إمارة يجب أن تظهر في التقرير الضريبي؟',
      },
      ocr: {
        en: 'Please confirm the extracted document values, or correct anything that is wrong. I will not use unconfirmed OCR results.',
        ar: 'يرجى تأكيد القيم المستخرجة من المستند أو تصحيح أي خطأ. لن أستخدم نتائج المسح قبل التأكيد.',
      },
      customer: {
        en: draft.createNewCustomer
          ? 'Please provide the new customer’s full name and mobile number, then confirm.'
          : 'Search for an existing customer by name, phone, or customer number, or add a new customer.',
        ar: draft.createNewCustomer
          ? 'يرجى تزويدي بالاسم الكامل ورقم جوال العميل الجديد ثم التأكيد.'
          : 'ابحث عن عميل حالي بالاسم أو الهاتف أو رقم العميل، أو أضف عميلاً جديدًا.',
      },
      vehicle: {
        en: draft.createNewVehicle
          ? 'Please provide the new vehicle plate, make, model, year, category, transmission, and fuel type.'
          : 'Choose an available vehicle, or add a new vehicle with plate, make, model, and year.',
        ar: draft.createNewVehicle
          ? 'يرجى تزويدي بلوحة المركبة الجديدة والماركة والموديل والسنة والفئة وناقل الحركة ونوع الوقود.'
          : 'اختر مركبة متاحة، أو أضف مركبة جديدة مع اللوحة والماركة والموديل والسنة.',
      },
      driver: {
        en:
          draft.hirerActingAsDriver === false
            ? 'Please provide the driver’s full name and phone number.'
            : 'Is the hirer also the driver? If not, provide the driver name and phone.',
        ar:
          draft.hirerActingAsDriver === false
            ? 'يرجى تزويدي بالاسم الكامل للسائق ورقم هاتفه.'
            : 'هل المستأجر هو السائق أيضًا؟ إن لم يكن كذلك، زوّدني باسم السائق وهاتفه.',
      },
      startsAt: {
        en: 'Please provide the contract start and end date and time. For example: 17 Dec 2026, 10PM to 20 Dec 2026, 10PM.',
        ar: 'يرجى تزويدي بتاريخ ووقت بداية ونهاية العقد. مثال: 17 Dec 2026, 10PM إلى 20 Dec 2026, 10PM.',
      },
      endsAt: {
        en: 'Please provide the contract start and end date and time. For example: 17 Dec 2026, 10PM to 20 Dec 2026, 10PM.',
        ar: 'يرجى تزويدي بتاريخ ووقت بداية ونهاية العقد. مثال: 17 Dec 2026, 10PM إلى 20 Dec 2026, 10PM.',
      },
      rentalPeriod: {
        en: 'Is the rental charged daily, weekly, monthly, or yearly?',
        ar: 'هل التسعير يومي أم أسبوعي أم شهري أم سنوي؟',
      },
      rate: {
        en: `What is the ${draft.rentalPeriod ?? 'rental'} rate in AED?`,
        ar: `ما قيمة الأجرة ${draft.rentalPeriod === 'weekly' ? 'الأسبوعية' : draft.rentalPeriod === 'monthly' ? 'الشهرية' : draft.rentalPeriod === 'yearly' ? 'السنوية' : 'اليومية'} بالدرهم؟`,
      },
      discount: {
        en: 'Is there a discount amount in AED, or none?',
        ar: 'هل يوجد خصم بالدرهم، أم لا يوجد خصم؟',
      },
      vat: {
        en: 'How should VAT apply to this rate — no VAT, add VAT on top, or amount already includes VAT?',
        ar: 'كيف تُعامل ضريبة القيمة المضافة لهذه الأجرة — بدون ضريبة، إضافة الضريبة فوق المبلغ، أم المبلغ شامل الضريبة؟',
      },
      addons: {
        en: 'Select any add-ons from the chat options, then confirm — or choose no add-ons.',
        ar: 'اختر الإضافات من خيارات المحادثة ثم أكّد — أو اختر بدون إضافات.',
      },
      payment: {
        en: 'Please provide the advance payment method, whether the advance is full, custom, or none, and any deposit.',
        ar: 'يرجى تحديد طريقة الدفعة المقدمة، وهل هي كاملة أم مخصصة أم لا توجد، وأي تأمين.',
      },
    }
    const key = missingFields[0] ?? ''
    const hint = hints[key]
    if (hint) reply = `${reply}\n\n${locale === 'ar' ? hint.ar : hint.en}`
  }

  if (!readyToCreate && missingFields[0]) {
    const nextKey = missingFields[0]
    const reaskedCustomer =
      nextKey !== 'customer' &&
      Boolean(draft.customerId || draft.customerName) &&
      /\b(customer|phone|mobile|email|عميل|هاتف|جوال)\b/i.test(reply) &&
      /\?/.test(reply)
    const reaskedVehicle =
      nextKey !== 'vehicle' &&
      Boolean(draft.vehicleId || draft.vehiclePlate) &&
      /\b(plate|vehicle|لوحة|مركبة)\b/i.test(reply) &&
      /\?/.test(reply)
    const reaskedDates =
      nextKey !== 'startsAt' &&
      nextKey !== 'endsAt' &&
      Boolean(draft.startsAt && draft.endsAt) &&
      /\b(pickup|return|start date|end date|موعد|الاستلام)\b/i.test(reply) &&
      /\?/.test(reply)
    if (reaskedCustomer || reaskedVehicle || reaskedDates) {
      const followUps: Record<string, { en: string; ar: string }> = {
        type: { en: 'Which contract type should I use?', ar: 'ما نوع العقد المطلوب؟' },
        emirate: { en: 'Which emirate should appear on the tax report?', ar: 'أي إمارة يجب أن تظهر في التقرير الضريبي؟' },
        ocr: { en: 'Please confirm the extracted document values.', ar: 'يرجى تأكيد القيم المستخرجة من المستند.' },
        customer: { en: 'Please confirm the selected customer.', ar: 'يرجى تأكيد العميل المحدد.' },
        vehicle: { en: 'Please choose an available vehicle.', ar: 'يرجى اختيار مركبة متاحة.' },
        driver: {
          en:
            draft.hirerActingAsDriver === false
              ? 'Please provide the driver’s full name and phone number.'
              : 'Is the hirer also the driver?',
          ar:
            draft.hirerActingAsDriver === false
              ? 'يرجى تزويدي بالاسم الكامل للسائق ورقم هاتفه.'
              : 'هل المستأجر هو السائق أيضًا؟',
        },
        startsAt: {
          en: 'Please provide the contract start and end date and time. For example: 17 Dec 2026, 10PM to 20 Dec 2026, 10PM.',
          ar: 'يرجى تزويدي بتاريخ ووقت بداية ونهاية العقد. مثال: 17 Dec 2026, 10PM إلى 20 Dec 2026, 10PM.',
        },
        endsAt: {
          en: 'Please provide the contract start and end date and time. For example: 17 Dec 2026, 10PM to 20 Dec 2026, 10PM.',
          ar: 'يرجى تزويدي بتاريخ ووقت بداية ونهاية العقد. مثال: 17 Dec 2026, 10PM إلى 20 Dec 2026, 10PM.',
        },
        rentalPeriod: { en: 'Is the rental charged daily, weekly, monthly, or yearly?', ar: 'هل التسعير يومي أم أسبوعي أم شهري أم سنوي؟' },
        rate: { en: 'What is the rental rate in AED?', ar: 'ما قيمة الأجرة بالدرهم؟' },
        discount: { en: 'Is there a discount amount, or none?', ar: 'هل يوجد خصم أم لا يوجد خصم؟' },
        vat: { en: 'How should VAT apply to this rate?', ar: 'كيف تُعامل ضريبة القيمة المضافة لهذه الأجرة؟' },
        addons: { en: 'Select add-ons, then confirm — or choose no add-ons.', ar: 'اختر الإضافات ثم أكّد — أو اختر بدون إضافات.' },
        payment: { en: 'Please confirm the payment method and any deposit.', ar: 'يرجى تأكيد طريقة الدفع وأي تأمين.' },
      }
      const follow = followUps[nextKey]
      if (follow) {
        reply = locale === 'ar' ? follow.ar : follow.en
      }
    }
  }

  if (
    !readyToCreate &&
    (missingFields[0] === 'startsAt' || missingFields[0] === 'endsAt') &&
    (/when does the rental start|when does the rental end|متى يبدأ الإيجار|متى ينتهي الإيجار/i.test(reply) ||
      !/start and end|بداية ونهاية|10PM/i.test(reply))
  ) {
    reply =
      locale === 'ar'
        ? 'يرجى تزويدي بتاريخ ووقت بداية ونهاية العقد. مثال: 17 Dec 2026, 10PM إلى 20 Dec 2026, 10PM.'
        : 'Please provide the contract start and end date and time. For example: 17 Dec 2026, 10PM to 20 Dec 2026, 10PM.'
  }

  if (selectedVehicleUnavailable) {
    const plate = draft.vehiclePlate || draft.vehicleName || 'The selected vehicle'
    reply =
      locale === 'ar'
        ? `${plate} غير متاحة حاليًا أو مستأجرة الآن. اختر مركبة أخرى.`
        : `${plate} is not currently available or is currently rented. Choose another vehicle.`
  } else if (
    !readyToCreate &&
    missingFields[0] !== 'vehicle' &&
    Boolean(draft.vehicleId && draft.vehicleVerified) &&
    /\b(choose an available vehicle|add a new vehicle|vehicle plate|لوحة المركبة|اختر مركبة)\b/i.test(reply)
  ) {
    const nextKey = missingFields[0]
    const followUps: Record<string, { en: string; ar: string }> = {
      rentalPeriod: {
        en: 'Is the rental charged daily, weekly, monthly, or yearly?',
        ar: 'هل التسعير يومي أم أسبوعي أم شهري أم سنوي؟',
      },
      rate: { en: 'What is the rental rate in AED?', ar: 'ما قيمة الأجرة بالدرهم؟' },
      discount: { en: 'Is there a discount amount, or none?', ar: 'هل يوجد خصم أم لا يوجد خصم؟' },
      vat: { en: 'How should VAT apply to this rate?', ar: 'كيف تُعامل ضريبة القيمة المضافة لهذه الأجرة؟' },
      addons: { en: 'Select add-ons, then confirm — or choose no add-ons.', ar: 'اختر الإضافات ثم أكّد — أو اختر بدون إضافات.' },
      payment: { en: 'Please confirm the payment method and any deposit.', ar: 'يرجى تأكيد طريقة الدفع وأي تأمين.' },
      startsAt: {
        en: 'Please provide the contract start and end date and time. For example: 17 Dec 2026, 10PM to 20 Dec 2026, 10PM.',
        ar: 'يرجى تزويدي بتاريخ ووقت بداية ونهاية العقد. مثال: 17 Dec 2026, 10PM إلى 20 Dec 2026, 10PM.',
      },
      endsAt: {
        en: 'Please provide the contract start and end date and time. For example: 17 Dec 2026, 10PM to 20 Dec 2026, 10PM.',
        ar: 'يرجى تزويدي بتاريخ ووقت بداية ونهاية العقد. مثال: 17 Dec 2026, 10PM إلى 20 Dec 2026, 10PM.',
      },
      driver: { en: 'Is the hirer also the driver?', ar: 'هل المستأجر هو السائق أيضًا؟' },
    }
    const follow = nextKey ? followUps[nextKey] : undefined
    if (follow) reply = locale === 'ar' ? follow.ar : follow.en
  }

  if (!readyToCreate && missingFields[0] === 'driver' && draft.hirerActingAsDriver === false) {
    const askName =
      locale === 'ar'
        ? 'يرجى تزويدي بالاسم الكامل للسائق ورقم هاتفه.'
        : 'Please provide the driver’s full name and phone number.'
    if (/hirer also the driver|المستأجر هو السائق|هل المستأجر/i.test(reply) || !/driver|سائق/i.test(reply)) {
      reply = askName
    }
  }

  if (customerVerification && !draft.customerVerified) {
    const phone = customerVerification.phone ?? (locale === 'ar' ? 'لا يوجد هاتف' : 'no phone on file')
    const line =
      locale === 'ar'
        ? `تحقق من العميل قبل المتابعة: ${customerVerification.displayName} · ${customerVerification.customerNumber ?? ''} · ${phone} · ${customerVerification.email ?? ''} · ${customerVerification.status}`
        : `Verify this customer before continuing: ${customerVerification.displayName} · ${customerVerification.customerNumber ?? ''} · ${phone} · ${customerVerification.email ?? ''} · ${customerVerification.status}`
    reply = `${reply}\n\n${line}`
  }

  return {
    reply: reply.trim(),
    draft,
    missingFields,
    readyToCreate,
    pricing,
    customerVerification,
    suggestions,
  }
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
  const branchId = ctx.branchIds[0]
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
  let draft = sanitizeDraftIds({ ...input.draft })
  draft.startsAt = normalizeDraftInstant(draft.startsAt, FLEET_DEFAULT_TIMEZONE)
  draft.endsAt = normalizeDraftInstant(draft.endsAt, FLEET_DEFAULT_TIMEZONE)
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

  await assertCustomerReady(ctx, organizationId, draft)
  draft = await ensureVehicleForDraft(ctx, meta, organizationId, draft)
  if (!draft.vehicleId) {
    throw invalidField('draft.vehicleId', 'A vehicle is required to create the contract.')
  }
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
  const branchId = vehicle?.branchId || ctx.branchIds[0]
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
      createKey: input.createKey,
    },
    meta,
    options,
  )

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
      { organizationId, createKey: input.createKey, contractId: created.id },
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
