import { CONTRACT_TYPES, type ContractType } from '../../../constants/contracts.js'
import { CUSTOMER_DOCUMENT_TYPES, CUSTOMER_TYPES } from '../../../constants/customers.js'
import { PERMISSIONS } from '../../../constants/permissions.js'
import { ENTITY_STATUSES } from '../../../constants/roles.js'
import {
  OWNERSHIP_TYPES,
  VEHICLE_FUEL_TYPES,
  VEHICLE_STATUSES,
  VEHICLE_TRANSMISSIONS,
} from '../../../constants/vehicles.js'
import { listAddons } from '../../../repositories/addons/addon.repository.js'
import { listCustomers } from '../../../repositories/customers/customer.repository.js'
import {
  findVehicleById,
  findVehicleByPlateInOrganization,
  listVehicles,
} from '../../../repositories/vehicles/vehicle.repository.js'
import { env } from '../../../config/env.js'
import type { AccessContext, RequestMeta } from '../../../types/access.js'
import { conflict, invalidField } from '../../../utils/httpErrors.js'
import { assertPermission } from '../../authorization/authorization.service.js'
import { resolveContractOrganization } from '../../contracts/contract-access.js'
import {
  computeContractTotals,
  money as formatMoney,
  periodUnits,
  type RentalPeriod,
} from '../../contracts/contract-pricing.js'
import { createDraft } from '../../contracts/contract.service.js'
import { addVehicle } from '../../vehicles/vehicle.service.js'
import { createChatCompletion, isOpenAiConfigured } from '../openai.client.js'
import {
  buildUserContextBlock,
  CONTRACT_ASSISTANT_SYSTEM_PROMPT,
} from './contract-assistant.prompt.js'
import type {
  AssistantChatMessage,
  ContractAssistantDraft,
  ContractAssistantRentalPeriod,
  ContractAssistantTurnResult,
  ContractAssistantType,
  ModelTurnPayload,
} from './contract-assistant.types.js'

const DEFAULT_TERMS =
  'Rental terms confirmed via the AI contract assistant. Standard company terms and conditions apply upon activation and handover.'

function text(value: unknown): string | undefined {
  if (value == null) return undefined
  const trimmed = String(value).trim()
  return trimmed || undefined
}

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

function missingFieldsOf(draft: ContractAssistantDraft): string[] {
  const missing: string[] = []
  if (!draft.type) missing.push('type')
  if (!draft.emirate?.trim()) missing.push('emirate')
  const hasCustomer =
    Boolean(draft.customerId) || (Boolean(draft.customerName) && Boolean(draft.customerPhone))
  if (!hasCustomer) missing.push('customer')
  if (draft.createNewVehicle) {
    if (!draft.vehiclePlate?.trim()) missing.push('vehicle')
    else if (!draft.vehicleMake?.trim()) missing.push('vehicle')
    else if (!draft.vehicleModel?.trim()) missing.push('vehicle')
  } else if (!draft.vehicleId) {
    missing.push('vehicle')
  }
  if (!draft.startsAt) missing.push('startsAt')
  if (!draft.endsAt) missing.push('endsAt')
  if (!draft.rentalPeriod) missing.push('rentalPeriod')
  if (!draft.dailyRate?.trim()) missing.push('rate')
  if (!draft.vatMode) missing.push('vat')
  if (draft.wantAddons === undefined || !draft.addonsConfirmed) missing.push('addons')
  return missing
}

function toContractType(value: ContractAssistantType | undefined): ContractType {
  switch (value) {
    case 'b2b':
      return CONTRACT_TYPES.B2B
    case 'lpo':
      return CONTRACT_TYPES.LPO
    case 'borrow':
      return CONTRACT_TYPES.BORROW
    case 'old_contract':
      return CONTRACT_TYPES.OLD_CONTRACT
    case 'draft_b2c':
      return CONTRACT_TYPES.DRAFT_B2C
    case 'draft_b2b':
      return CONTRACT_TYPES.DRAFT_B2B
    case 'non_revenue':
      return CONTRACT_TYPES.NON_REVENUE
    case 'b2c':
    default:
      return CONTRACT_TYPES.B2C
  }
}

function normalizeRentalPeriod(value: unknown): ContractAssistantRentalPeriod | undefined {
  const raw = String(value ?? '')
    .trim()
    .toLowerCase()
  if (raw === 'daily' || raw === 'day' || raw === 'يوم' || raw === 'يومي') return 'daily'
  if (raw === 'weekly' || raw === 'week' || raw === 'أسبوع' || raw === 'اسبوعي' || raw === 'أسبوعي') {
    return 'weekly'
  }
  if (raw === 'monthly' || raw === 'month' || raw === 'شهر' || raw === 'شهري') return 'monthly'
  return undefined
}

const MONTHS: Record<string, number> = {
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

function isObjectId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f\d]{24}$/i.test(value.trim())
}

function sanitizeDraftIds(draft: ContractAssistantDraft): ContractAssistantDraft {
  const next = { ...draft }
  if (next.customerId != null && !isObjectId(next.customerId)) next.customerId = undefined
  if (next.vehicleId != null && !isObjectId(next.vehicleId)) next.vehicleId = undefined
  return next
}

function parseClock(text: string): { hours: number; minutes: number } {
  const match = text.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i)
  if (!match) return { hours: 10, minutes: 0 }
  let hours = Number.parseInt(match[1]!, 10)
  const minutes = Number.parseInt(match[2] || '0', 10)
  const meridiem = match[3]!.toLowerCase()
  if (meridiem === 'pm' && hours < 12) hours += 12
  if (meridiem === 'am' && hours === 12) hours = 0
  return { hours, minutes }
}

function dubaiIso(year: number, monthIndex: number, day: number, hours: number, minutes: number): string {
  const hh = String(hours).padStart(2, '0')
  const mm = String(minutes).padStart(2, '0')
  const dd = String(day).padStart(2, '0')
  const mo = String(monthIndex + 1).padStart(2, '0')
  return `${year}-${mo}-${dd}T${hh}:${mm}:00+04:00`
}

/**
 * Accept natural phrases such as "December 17 to December 20 at 10 AM".
 * Uses Asia/Dubai (+04:00) for UAE desk operations.
 */
function parseNaturalRentalWindow(
  text: string,
  now: Date,
): { startsAt?: string; endsAt?: string } {
  const lower = text.toLowerCase()
  const month = 'january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec'
  const range = lower.match(
    new RegExp(
      `\\b(${month})\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:\\s*,?\\s*(\\d{4}))?\\s*(?:to|-|until|through)\\s*(?:(${month})\\s+)?(\\d{1,2})(?:st|nd|rd|th)?(?:\\s*,?\\s*(\\d{4}))?`,
      'i',
    ),
  )
  if (!range) return {}
  const startMonth = MONTHS[range[1]!.toLowerCase()]
  const endMonth = MONTHS[(range[4] || range[1]!).toLowerCase()]
  if (startMonth == null || endMonth == null) return {}
  const startDay = Number.parseInt(range[2]!, 10)
  const endDay = Number.parseInt(range[5]!, 10)
  const startYear = range[3] ? Number.parseInt(range[3], 10) : now.getFullYear()
  const endYear = range[6] ? Number.parseInt(range[6], 10) : startYear
  const { hours, minutes } = parseClock(lower)
  return {
    startsAt: dubaiIso(startYear, startMonth, startDay, hours, minutes),
    endsAt: dubaiIso(endYear, endMonth, endDay, hours, minutes),
  }
}

function vatFlagsFromMode(mode: ContractAssistantDraft['vatMode']): {
  addVat: boolean
  amountContainsVat: boolean
} {
  if (mode === 'included') return { addVat: true, amountContainsVat: true }
  if (mode === 'add') return { addVat: true, amountContainsVat: false }
  return { addVat: false, amountContainsVat: false }
}

function buildContractDetails(
  draft: ContractAssistantDraft,
  options?: { startsAt?: Date; endsAt?: Date },
): Record<string, unknown> {
  const vat = vatFlagsFromMode(draft.vatMode)
  const details: Record<string, unknown> = {
    rentalPeriod: draft.rentalPeriod ?? 'daily',
    addVat: vat.addVat,
    amountContainsVat: vat.amountContainsVat,
  }
  if (draft.emirate) details.emirate = draft.emirate
  if (draft.dailyRate) details.dailyRate = draft.dailyRate
  if (draft.customerName) details.custName = draft.customerName
  if (draft.customerPhone) details.custMobile = draft.customerPhone
  if (draft.customerEmail) details.custEmail = draft.customerEmail
  if (draft.nationality) details.custNationality = draft.nationality
  if (draft.dateOfBirth) details.custDob = draft.dateOfBirth
  if (draft.identityNumber) details.custIdNumber = draft.identityNumber
  if (draft.identityIssuedOn) details.custIdIssueDate = draft.identityIssuedOn
  if (draft.identityExpiresOn) details.custIdExpiry = draft.identityExpiresOn
  if (draft.identityIssuePlace) details.custIdIssuePlace = draft.identityIssuePlace

  const customAddons: Record<string, { enabled: boolean; fee: string; qty: string; address: string }> =
    {}
  let extrasTotal = 0
  if (draft.wantAddons && draft.selectedAddons?.length) {
    for (const addon of draft.selectedAddons) {
      const code = addon.code.trim().toUpperCase()
      if (!code) continue
      const fee = addon.fee?.trim() ?? ''
      const qty = addon.qty?.trim() || '1'
      const lineTotal = Number.parseFloat(fee || '0') * Math.max(1, Number.parseFloat(qty) || 1)
      if (Number.isFinite(lineTotal)) extrasTotal += lineTotal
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
      customAddons[code] = { enabled: true, fee, qty, address: '' }
    }
  }
  details.customAddons = customAddons

  const start = options?.startsAt
  const end = options?.endsAt
  if (start && end && !Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime()) && end > start) {
    const MS_PER_DAY = 86_400_000
    const days = Math.max(1, Math.ceil((end.getTime() - start.getTime()) / MS_PER_DAY))
    const period = (draft.rentalPeriod ?? 'daily') as RentalPeriod
    const units = periodUnits(days, period)
    const totals = computeContractTotals({
      rate: Number.parseFloat(draft.dailyRate ?? '0') || 0,
      units,
      amountOverride: '',
      extrasTotal,
      addVat: vat.addVat,
      amountContainsVat: vat.amountContainsVat,
    })
    details.rentalDays = days
    details.rentalUnits = units
    details.currency = 'AED'
    details.netAmount = formatMoney(totals.net)
    details.vatAmount = formatMoney(totals.vat)
    details.grandTotal = formatMoney(totals.total)
  }

  return details
}

function vehicleLabel(row: { plateNumber: string; make: string; model: string }): string {
  return `${row.plateNumber} · ${row.make} ${row.model}`.trim()
}

/** Pull a likely plate token from free text (e.g. "D 12345", "ABC-7788"). */
function extractPlateCandidate(text: string): string | undefined {
  const match = text.match(/\b([A-Za-z]{1,4})\s*[-]?\s*(\d{2,6})\b/)
  if (!match) return undefined
  return `${match[1]!.toUpperCase()} ${match[2]}`
}

function lastUserText(messages: AssistantChatMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const row = messages[i]
    if (row?.role === 'user' && row.content.trim()) return row.content.trim()
  }
  return ''
}

async function resolveSuggestions(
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

  const customerSearch = draft.customerPhone || draft.customerName
  if (customerSearch) {
    const page = await listCustomers({
      organizationId,
      skip: 0,
      take: 8,
      search: customerSearch,
      sort: 'displayName',
      order: 'asc',
    })
    for (const row of page.items) {
      pushCustomer(
        row.id,
        [row.displayName, row.phone, row.customerNumber].filter(Boolean).join(' · '),
      )
    }
  }

  if (options?.includeCustomers && customers.length < 8) {
    const page = await listCustomers({
      organizationId,
      skip: 0,
      take: 8,
      sort: 'displayName',
      order: 'asc',
    })
    for (const row of page.items) {
      pushCustomer(
        row.id,
        [row.displayName, row.phone, row.customerNumber].filter(Boolean).join(' · '),
      )
      if (customers.length >= 8) break
    }
  }

  const vehicleSearch =
    draft.vehiclePlate ||
    draft.vehicleName ||
    extractPlateCandidate(options?.latestUserText ?? '') ||
    undefined

  if (vehicleSearch) {
    const exact = draft.vehiclePlate
      ? await findVehicleByPlateInOrganization(organizationId, draft.vehiclePlate)
      : null
    if (exact) {
      pushVehicle(exact.id, vehicleLabel(exact))
    }
    const page = await listVehicles({
      organizationId,
      skip: 0,
      take: 8,
      search: vehicleSearch,
      status: VEHICLE_STATUSES.AVAILABLE,
      sort: 'plateNumber',
      order: 'asc',
    })
    for (const row of page.items) {
      pushVehicle(row.id, vehicleLabel(row))
    }
  }

  const needsFleet =
    options?.includeAvailableFleet ||
    (!draft.vehicleId && vehicles.length === 0) ||
    /\b(vehicle|vehicles|car|cars|fleet|available|plate|plates|مركبة|مركبات|سيارة|سيارات|لوحة)\b/i.test(
      options?.latestUserText ?? '',
    )

  if (needsFleet && vehicles.length < 8) {
    const page = await listVehicles({
      organizationId,
      skip: 0,
      take: 8,
      status: VEHICLE_STATUSES.AVAILABLE,
      sort: 'plateNumber',
      order: 'asc',
    })
    for (const row of page.items) {
      pushVehicle(row.id, vehicleLabel(row))
      if (vehicles.length >= 8) break
    }
  }

  if (options?.includeAddons) {
    const page = await listAddons({
      organizationId,
      skip: 0,
      take: 40,
      status: ENTITY_STATUSES.ACTIVE,
      showOnContract: true,
    })
    for (const row of page.items) {
      const fee = row.defaultFee != null && row.defaultFee > 0 ? String(row.defaultFee) : undefined
      addons.push({
        id: row.code,
        label: fee ? `${row.name} · ${fee} AED` : row.name,
        fee,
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

  if (!next.createNewCustomer && !next.customerId && next.customerPhone) {
    const page = await listCustomers({
      organizationId,
      skip: 0,
      take: 2,
      search: next.customerPhone,
      sort: 'displayName',
      order: 'asc',
    })
    if (page.items.length === 1) {
      next.customerId = page.items[0]!.id
      next.customerName = page.items[0]!.displayName
      next.createNewCustomer = false
    }
  }

  if (!next.createNewVehicle && !next.vehicleId && next.vehiclePlate) {
    const vehicle = await findVehicleByPlateInOrganization(organizationId, next.vehiclePlate)
    if (vehicle) {
      next.vehicleId = vehicle.id
      next.vehiclePlate = vehicle.plateNumber
      next.vehicleName = `${vehicle.make} ${vehicle.model}`.trim()
    }
  }

  return next
}

function splitPersonName(fullName: string): { firstName: string; lastName: string } {
  const parts = fullName.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return { firstName: 'Customer', lastName: 'Guest' }
  if (parts.length === 1) return { firstName: parts[0]!, lastName: 'Guest' }
  return { firstName: parts[0]!, lastName: parts.slice(1).join(' ') }
}

/** Map public (`emirates_id`) or storage (`EMIRATES_ID`) values to the customer model enum. */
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

function dateOnlyOrUndefined(value: string | undefined): string | undefined {
  const trimmed = text(value)
  if (!trimmed) return undefined
  return /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? trimmed : undefined
}

/**
 * Conversational turn: extract draft fields via GPT and resolve fleet matches.
 */
export async function runContractAssistantTurn(
  ctx: AccessContext,
  input: {
    organizationId?: string
    locale?: string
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
  const prior = input.draft ?? {}
  const latestUserText = lastUserText(input.messages)
  const inferredPlate = extractPlateCandidate(latestUserText)
  const seededPrior =
    !prior.vehiclePlate && inferredPlate ? { ...prior, vehiclePlate: inferredPlate } : prior
  const priorMissing = missingFieldsOf(seededPrior)
  const customerIsNext = priorMissing[0] === 'customer' && !seededPrior.createNewCustomer
  const vehicleIsNext =
    priorMissing[0] === 'vehicle' && !seededPrior.createNewVehicle && !seededPrior.vehicleId
  const addonsIsNext = priorMissing[0] === 'addons'
  const earlySuggestions = await resolveSuggestions(organizationId, seededPrior, {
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
          priorDraft: seededPrior,
          customerSuggestions: earlySuggestions.customers,
          vehicleSuggestions: earlySuggestions.vehicles,
          addonSuggestions: earlySuggestions.addons,
          missingFields: priorMissing,
        }),
      },
      ...input.messages.map((row) => ({
        role: row.role,
        content: row.content,
      })),
    ],
  })

  const model = parseModelPayload(content)
  let draft = sanitizeDraftIds(mergeDraft(seededPrior, sanitizeDraftIds(model.draft ?? {})))
  if (!draft.vehiclePlate && inferredPlate) draft.vehiclePlate = inferredPlate
  const inferredPeriod = normalizeRentalPeriod(model.draft?.rentalPeriod ?? latestUserText)
  if (!draft.rentalPeriod && inferredPeriod) draft.rentalPeriod = inferredPeriod
  const naturalWindow = parseNaturalRentalWindow(latestUserText, new Date())
  if (!draft.startsAt && naturalWindow.startsAt) draft.startsAt = naturalWindow.startsAt
  if (!draft.endsAt && naturalWindow.endsAt) draft.endsAt = naturalWindow.endsAt
  // Prefer natural range from the latest user message when both ends are present.
  if (naturalWindow.startsAt && naturalWindow.endsAt) {
    draft.startsAt = naturalWindow.startsAt
    draft.endsAt = naturalWindow.endsAt
  }
  if (draft.wantAddons === false) {
    draft.addonsConfirmed = true
    draft.selectedAddons = []
  }
  draft = await hydrateDraftIds(organizationId, draft)
  draft = sanitizeDraftIds(draft)
  if (draft.createNewCustomer) {
    draft.customerId = undefined
  }
  if (draft.createNewVehicle) {
    draft.vehicleId = undefined
  }
  // New customers must never send a fake customerId.
  if (!draft.customerId && draft.customerName && draft.customerPhone) {
    draft.createNewCustomer = true
  }
  const missingFields = missingFieldsOf(draft)
  const suggestions = await resolveSuggestions(organizationId, draft, {
    latestUserText,
    includeCustomers: missingFields[0] === 'customer' && !draft.createNewCustomer,
    includeAvailableFleet: missingFields[0] === 'vehicle' && !draft.createNewVehicle && !draft.vehicleId,
    includeAddons: missingFields[0] === 'addons',
  })
  const readyToCreate =
    missingFields.length === 0 && (Boolean(draft.vehicleId) || Boolean(draft.createNewVehicle))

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
        ? 'المسودة مكتملة. يرجى مراجعة الملخص ثم الضغط على زر «إنشاء العقد».'
        : 'The draft is complete. Please review the summary, then press Create contract.'
    if (!/إنشاء العقد|Create contract/i.test(reply)) {
      reply = `${reply}\n\n${createCue}`
    }
  } else {
    // Never show a “ready / create” cue while required fields are still missing.
    reply = reply
      .replace(/The draft is complete[^.]*\./gi, '')
      .replace(/All required details are ready[^.]*\./gi, '')
      .replace(/المسودة مكتملة[^.]*\./g, '')
      .replace(/اكتملت البيانات المطلوبة[^.]*\./g, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
  }

  // Only list vehicles / add-ons in the reply when that field is still the next required step.
  if (
    !readyToCreate &&
    missingFields[0] === 'customer' &&
    !draft.createNewCustomer &&
    suggestions.customers.length
  ) {
    const header =
      locale === 'ar'
        ? 'العملاء الحاليون (اختر من خيارات المحادثة أو أضف عميلاً جديدًا):'
        : 'Existing customers (pick from the chat options, or add a new customer):'
    const alreadyLists = suggestions.customers.some((item) => reply.includes(item.label.split(' · ')[0]!))
    if (!alreadyLists) {
      const lines = suggestions.customers.map((item) => `• ${item.label}`).join('\n')
      reply = `${reply ? `${reply}\n\n` : ''}${header}\n${lines}`
    }
  } else if (
    !readyToCreate &&
    missingFields[0] === 'vehicle' &&
    !draft.vehicleId &&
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
        en: 'Which contract type do you want — B2C, B2B, LPO, Borrow, Old contract, Draft B2C, Draft B2B, or Non-revenue?',
        ar: 'ما نوع العقد المطلوب — أفراد (B2C)، شركات (B2B)، LPO، إعارة، عقد قديم، مسودة أفراد، مسودة شركات، أو غير إيرادي؟',
      },
      emirate: {
        en: 'Which emirate should appear on the tax report?',
        ar: 'أي إمارة يجب أن تظهر في التقرير الضريبي؟',
      },
      customer: {
        en: draft.createNewCustomer
          ? 'Please provide the new customer’s full name and mobile number.'
          : 'Choose an existing customer from the chat options, or tap Add new customer.',
        ar: draft.createNewCustomer
          ? 'يرجى تزويدي بالاسم الكامل ورقم جوال العميل الجديد.'
          : 'اختر عميلاً موجودًا من خيارات المحادثة، أو اضغط إضافة عميل جديد.',
      },
      vehicle: {
        en: draft.createNewVehicle
          ? !draft.vehiclePlate
            ? 'What is the new vehicle plate number?'
            : !draft.vehicleMake
              ? 'What is the vehicle make (e.g. Toyota)?'
              : 'What is the vehicle model (e.g. Camry), and optionally the year?'
          : 'Choose a vehicle from the chat options, or tap Add new vehicle.',
        ar: draft.createNewVehicle
          ? !draft.vehiclePlate
            ? 'ما رقم لوحة المركبة الجديدة؟'
            : !draft.vehicleMake
              ? 'ما ماركة المركبة (مثل تويوتا)؟'
              : 'ما موديل المركبة (مثل كامري)، ويمكن إضافة سنة الصنع؟'
          : 'اختر مركبة من خيارات المحادثة، أو اضغط إضافة مركبة جديدة.',
      },
      startsAt: {
        en: 'When does the rental start? For example: December 17 at 10 AM.',
        ar: 'متى يبدأ الإيجار؟ مثال: 17 ديسمبر الساعة 10 صباحًا.',
      },
      endsAt: {
        en: 'When does the rental end? For example: December 20 at 10 AM.',
        ar: 'متى ينتهي الإيجار؟ مثال: 20 ديسمبر الساعة 10 صباحًا.',
      },
      rentalPeriod: {
        en: 'Is the rental charged daily, weekly, or monthly?',
        ar: 'هل التسعير يومي أم أسبوعي أم شهري؟',
      },
      rate: {
        en: `What is the ${draft.rentalPeriod ?? 'rental'} rate in AED?`,
        ar: `ما قيمة الأجرة ${draft.rentalPeriod === 'weekly' ? 'الأسبوعية' : draft.rentalPeriod === 'monthly' ? 'الشهرية' : 'اليومية'} بالدرهم؟`,
      },
      vat: {
        en: 'How should VAT apply to this rate — no VAT, add VAT on top, or amount already includes VAT?',
        ar: 'كيف تُعامل ضريبة القيمة المضافة لهذه الأجرة — بدون ضريبة، إضافة الضريبة فوق المبلغ، أم المبلغ شامل الضريبة؟',
      },
      addons: {
        en: 'Select any add-ons from the chat options, then confirm — or choose no add-ons.',
        ar: 'اختر الإضافات من خيارات المحادثة ثم أكّد — أو اختر بدون إضافات.',
      },
    }
    const key = missingFields[0] ?? ''
    const hint = hints[key]
    if (hint) reply = `${reply}\n\n${locale === 'ar' ? hint.ar : hint.en}`
  }

  return {
    reply: reply.trim(),
    draft,
    missingFields,
    readyToCreate,
    suggestions,
  }
}

/**
 * Creates a contract from a completed assistant draft (existing createDraft path).
 */
export async function createContractFromAssistantDraft(
  ctx: AccessContext,
  meta: RequestMeta,
  input: {
    organizationId?: string
    draft: ContractAssistantDraft
    signerName?: string
  },
) {
  assertPermission(ctx, PERMISSIONS.CONTRACT_CREATE)
  const organizationId = resolveContractOrganization(ctx, input.organizationId)
  let draft = sanitizeDraftIds({ ...input.draft })
  if (!draft.customerId && draft.customerName && draft.customerPhone) {
    draft.createNewCustomer = true
  }
  draft = await hydrateDraftIds(organizationId, draft)
  draft = sanitizeDraftIds(draft)
  if (draft.createNewCustomer) draft.customerId = undefined
  const missing = missingFieldsOf(draft)
  if (
    missing.length ||
    (!draft.vehicleId && !draft.createNewVehicle) ||
    !draft.startsAt ||
    !draft.endsAt
  ) {
    throw invalidField(
      'draft',
      `Draft is incomplete (${(missing.length ? missing : ['vehicleId']).join(', ')}). Continue the chat first.`,
    )
  }

  if (draft.createNewVehicle && !draft.vehicleId) {
    assertPermission(ctx, PERMISSIONS.VEHICLE_CREATE)
    if (!draft.vehiclePlate || !draft.vehicleMake || !draft.vehicleModel) {
      throw invalidField('draft.vehiclePlate', 'New vehicles need plate, make, and model.')
    }
    const existing = await findVehicleByPlateInOrganization(organizationId, draft.vehiclePlate)
    if (existing) {
      draft.vehicleId = existing.id
      draft.vehiclePlate = existing.plateNumber
      draft.vehicleName = `${existing.make} ${existing.model}`.trim()
      draft.createNewVehicle = false
    } else {
      const yearRaw = Number.parseInt(String(draft.vehicleYear ?? ''), 10)
      const year = Number.isFinite(yearRaw) && yearRaw >= 1980 ? yearRaw : new Date().getFullYear()
      const branchId = ctx.branchIds[0]
      if (!branchId) {
        throw invalidField('branchId', 'Could not resolve a branch for the new vehicle.')
      }
      const created = await addVehicle(
        ctx,
        {
          organizationId,
          branchId,
          plateNumber: draft.vehiclePlate,
          make: draft.vehicleMake,
          model: draft.vehicleModel,
          year,
          category: draft.vehicleCategory?.trim() || 'Sedan',
          color: draft.vehicleColor,
          transmission: VEHICLE_TRANSMISSIONS.AUTOMATIC,
          fuelType: VEHICLE_FUEL_TYPES.PETROL,
          seatingCapacity: 5,
          mileageKm: 0,
          ownershipType: OWNERSHIP_TYPES.COMPANY,
        },
        meta,
      )
      draft.vehicleId = created.id
      draft.vehiclePlate = created.plateNumber
      draft.vehicleName = `${created.make} ${created.model}`.trim()
      draft.createNewVehicle = false
    }
  }

  if (!draft.vehicleId) {
    throw invalidField('draft.vehicleId', 'A vehicle is required to create the contract.')
  }

  const startsAt = new Date(draft.startsAt)
  const endsAt = new Date(draft.endsAt)
  if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime())) {
    throw invalidField('draft.startsAt', 'Use valid start and end date-times.')
  }
  if (!(endsAt > startsAt)) {
    throw invalidField('draft.endsAt', 'Return must be after pickup.')
  }

  const type = toContractType(draft.type)
  const details = buildContractDetails(draft, { startsAt, endsAt })

  if (draft.customerId && !draft.createNewCustomer) {
    return createDraft(
      ctx,
      {
        organizationId,
        type,
        customerId: draft.customerId,
        vehicleId: draft.vehicleId,
        startsAt,
        endsAt,
        terms: DEFAULT_TERMS,
        signerName: text(input.signerName) || draft.driverName || draft.customerName,
        driverName: draft.driverName || draft.customerName,
        notes: draft.notes,
        details,
      },
      meta,
    )
  }

  if (!draft.customerName || !draft.customerPhone) {
    throw invalidField('draft.customerName', 'New customers need a name and phone number.')
  }

  const { firstName, lastName } = splitPersonName(draft.customerName)
  const vehicle = draft.vehicleId ? await findVehicleById(draft.vehicleId) : null
  const branchId = vehicle?.branchId || ctx.branchIds[0]
  if (!branchId) {
    throw invalidField('branchId', 'Could not resolve a branch for the new customer.')
  }

  return createDraft(
    ctx,
    {
      organizationId,
      type,
      newCustomer: {
        organizationId,
        branchId,
        type: CUSTOMER_TYPES.INDIVIDUAL,
        displayName: draft.customerName,
        phone: draft.customerPhone,
        email: draft.customerEmail,
        identityDocumentType: toCustomerIdentityDocumentType(draft.identityDocumentType),
        identityNumber: draft.identityNumber,
        identityIssuedOn: dateOnlyOrUndefined(draft.identityIssuedOn),
        identityExpiresOn: dateOnlyOrUndefined(draft.identityExpiresOn),
        identityIssuePlace: draft.identityIssuePlace,
        individual: {
          firstName,
          lastName,
          nationality: draft.nationality,
          dateOfBirth: dateOnlyOrUndefined(draft.dateOfBirth),
        },
      },
      vehicleId: draft.vehicleId,
      startsAt,
      endsAt,
      terms: DEFAULT_TERMS,
      signerName: text(input.signerName) || draft.driverName || draft.customerName,
      driverName: draft.driverName || draft.customerName,
      notes: draft.notes,
      details,
    },
    meta,
  )
}

export function contractAssistantStatus() {
  const configured = isOpenAiConfigured()
  return {
    configured,
    model: configured ? env.openaiModel || process.env.OPENAI_MODEL || 'gpt-4o' : null,
  }
}
