import { z } from 'zod'
import { CUSTOMER_STATUSES } from '../../../constants/customers.js'
import { EMPLOYEE_CATEGORIES, WORKING_EMPLOYMENT_STATUSES } from '../../../constants/hr.js'
import { PERMISSIONS } from '../../../constants/permissions.js'
import { listCustomers, type CustomerRecord } from '../../../repositories/customers/customer.repository.js'
import { listEmployees } from '../../../repositories/hr/hr.repository.js'
import type { AccessContext } from '../../../types/access.js'
import { hasPermission } from '../../authorization/authorization.service.js'
import { requiredCustomerType } from '../../contracts/contract-rules.js'
import { canAccessCustomer, isOrganizationWide } from '../../customers/customer-access.js'
import { previewAssistantPricing, sanitizeCustomerPhone, sanitizeVehiclePlate, text, toContractType } from './contract-assistant.mapping.js'
import type {
  ContractAssistantDraft,
  ContractAssistantPricingPreview,
  ContractAssistantSuggestion,
} from './contract-assistant.types.js'

export const customerSearchRequestSchema = z.object({
  organizationId: z.string().trim().min(1),
  query: z.string().trim().max(200).optional().default(''),
  contractType: z.string().trim().max(40).optional(),
})

export const customerSearchMatchSchema = z.object({
  id: z.string(),
  label: z.string(),
  customerNumber: z.string().optional(),
  displayName: z.string(),
})

export const customerSearchResponseSchema = z.object({
  status: z.enum(['ok', 'empty', 'multiple', 'invalid', 'forbidden', 'error']),
  query: z.string(),
  matches: z.array(customerSearchMatchSchema),
  message: z.string().optional(),
})

export const vehicleAvailabilityRequestSchema = z.object({
  organizationId: z.string().trim().min(1),
  vehicleId: z.string().trim().optional(),
  plate: z.string().trim().max(40).optional(),
})

export const pricingToolRequestSchema = z.object({
  startsAt: z.string().trim().min(1),
  endsAt: z.string().trim().min(1),
  dailyRate: z.string().trim().min(1),
})

export const contractValidationResponseSchema = z.object({
  missingFields: z.array(z.string()),
  readyToCreate: z.boolean(),
  checklist: z.array(
    z.object({
      key: z.string(),
      complete: z.boolean(),
    }),
  ),
})

export const assistantTurnResultSchema = z.object({
  reply: z.string(),
  draft: z.record(z.string(), z.unknown()),
  missingFields: z.array(z.string()),
  readyToCreate: z.boolean(),
  pricing: z
    .object({
      rentalDays: z.number(),
      rentalUnits: z.number(),
      rentalAmount: z.string(),
      extrasTotal: z.string(),
      discount: z.string(),
      netAmount: z.string(),
      vatAmount: z.string(),
      grandTotal: z.string(),
      billingFrequency: z.string(),
    })
    .nullable(),
  customerVerification: z.unknown().nullable(),
  suggestions: z.object({
    customers: z.array(z.object({ id: z.string(), label: z.string() })),
    vehicles: z.array(z.object({ id: z.string(), label: z.string() })),
    addons: z.array(z.object({ id: z.string(), label: z.string() })).optional(),
    drivers: z.array(z.object({ id: z.string(), label: z.string() })).optional(),
  }),
  lookup: z
    .object({
      status: z.enum(['ok', 'empty', 'multiple', 'invalid', 'forbidden', 'error', 'timeout']),
      message: z.string().optional(),
      retryable: z.boolean(),
    })
    .optional(),
  checklist: z
    .array(
      z.object({
        key: z.string(),
        complete: z.boolean(),
      }),
    )
    .optional(),
})

export type CustomerSearchResponse = z.infer<typeof customerSearchResponseSchema>

export function extractCustomerReference(value: string | undefined): string | undefined {
  const match = String(value ?? '')
    .toUpperCase()
    .match(/\bCUS-\d+\b/)
  return match?.[0]
}

export function redactAssistantLogValue(value: unknown): unknown {
  if (typeof value === 'string') {
    if (/@/.test(value)) return '[redacted-email]'
    if (/\d{6,}/.test(value) && !/^CUS-\d+$/i.test(value)) return '[redacted-number]'
    return value.length > 80 ? `${value.slice(0, 24)}…` : value
  }
  if (Array.isArray(value)) return value.slice(0, 8).map(redactAssistantLogValue)
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (/phone|email|identity|license|passport|token|password|authorization/i.test(key)) {
        out[key] = entry ? '[redacted]' : entry
        continue
      }
      out[key] = redactAssistantLogValue(entry)
    }
    return out
  }
  return value
}

function customerScope(ctx: AccessContext) {
  const orgWide = isOrganizationWide(ctx)
  return {
    branchIds: orgWide ? undefined : [...ctx.branchIds],
    legalEntityIds: !orgWide && ctx.legalEntityIds.length > 0 ? [...ctx.legalEntityIds] : undefined,
    sensitiveSearch: hasPermission(ctx, PERMISSIONS.CUSTOMER_VIEW_SENSITIVE),
  }
}

function customerLabel(row: CustomerRecord): string {
  return [row.displayName, row.customerNumber, sanitizeCustomerPhone(row.phone)].filter(Boolean).join(' · ')
}

export async function searchAssistantCustomers(
  ctx: AccessContext,
  input: z.infer<typeof customerSearchRequestSchema>,
): Promise<CustomerSearchResponse> {
  const parsed = customerSearchRequestSchema.safeParse(input)
  if (!parsed.success) {
    return { status: 'invalid', query: String(input.query ?? ''), matches: [], message: 'Enter a customer name, phone, or customer number.' }
  }
  if (parsed.data.query.length === 1) {
    return { status: 'invalid', query: parsed.data.query, matches: [], message: 'Enter at least two characters to search customers.' }
  }
  if (!hasPermission(ctx, PERMISSIONS.CONTRACT_CREATE) && !hasPermission(ctx, PERMISSIONS.CUSTOMER_VIEW)) {
    return { status: 'forbidden', query: parsed.data.query, matches: [], message: 'You do not have permission to search customers.' }
  }

  const query = parsed.data.query
  const requiredType = parsed.data.contractType
    ? requiredCustomerType(toContractType(parsed.data.contractType as ContractAssistantDraft['type']))
    : undefined
  const scope = customerScope(ctx)
  const reference = extractCustomerReference(query)

  try {
    const page = await listCustomers({
      organizationId: parsed.data.organizationId,
      skip: 0,
      take: 24,
      search: (reference ?? query) || undefined,
      status: CUSTOMER_STATUSES.ACTIVE,
      type: requiredType,
      sort: 'displayName',
      order: 'asc',
      ...scope,
    })
    const accessible = page.items.filter((row) => canAccessCustomer(ctx, row) && !row.blacklisted)
    const exact = reference
      ? accessible.filter((row) => row.customerNumber.toUpperCase() === reference)
      : accessible
    const rows = (exact.length ? exact : accessible).slice(0, 12)
    const matches = rows.map((row) => ({
      id: row.id,
      label: customerLabel(row),
      customerNumber: row.customerNumber,
      displayName: row.displayName,
    }))
    if (matches.length === 0) {
      return { status: 'empty', query, matches, message: 'No matching customers. Try another search, or add a new customer.' }
    }
    return {
      status: matches.length > 1 ? 'multiple' : 'ok',
      query,
      matches,
      message:
        matches.length > 1
          ? 'Several customers match. Select the correct customer from the list.'
          : undefined,
    }
  } catch {
    return {
      status: 'error',
      query,
      matches: [],
      message: 'Customer search failed. The contract draft was kept. Retry the search.',
    }
  }
}

export function customerSuggestionsOf(result: CustomerSearchResponse): ContractAssistantSuggestion[] {
  return result.matches.map((row) => ({ id: row.id, label: row.label }))
}

export async function searchAssistantDrivers(
  ctx: AccessContext,
  organizationId: string,
): Promise<ContractAssistantSuggestion[]> {
  if (!hasPermission(ctx, PERMISSIONS.HR_EMPLOYEE_VIEW) && !hasPermission(ctx, PERMISSIONS.CONTRACT_CREATE)) {
    return []
  }
  const orgWide = isOrganizationWide(ctx)
  try {
    const page = await listEmployees({
      organizationId,
      skip: 0,
      take: 48,
      employeeCategory: EMPLOYEE_CATEGORIES.DRIVER,
      statuses: [...WORKING_EMPLOYMENT_STATUSES],
      branchIds: orgWide ? undefined : [...ctx.branchIds],
      sort: 'firstName',
      order: 'asc',
    })
    return page.items
      .filter((row) => !ctx.legalEntityIds.length || orgWide || ctx.legalEntityIds.includes(row.legalEntityId))
      .slice(0, 24)
      .map((row) => ({
        id: row.id,
        label: [row.firstName, row.middleName, row.lastName].filter(Boolean).join(' ').trim() || row.id,
      }))
  } catch {
    return []
  }
}

export async function checkAssistantVehicleAvailability(input: {
  organizationId: string
  vehicleId?: string
  plate?: string
}): Promise<{ status: 'ok' | 'empty' | 'invalid' | 'error'; available: boolean; vehicleId?: string; plate?: string; message?: string }> {
  const parsed = vehicleAvailabilityRequestSchema.safeParse(input)
  if (!parsed.success) {
    return { status: 'invalid', available: false, message: 'Provide a vehicle id or plate.' }
  }
  if (!parsed.data.vehicleId && !parsed.data.plate) {
    return { status: 'invalid', available: false, message: 'Provide a vehicle id or plate.' }
  }
  if (parsed.data.plate && !sanitizeVehiclePlate(parsed.data.plate)) {
    return { status: 'invalid', available: false, message: 'Provide a vehicle registration, not a customer reference.' }
  }
  try {
    const { findVehicleById, findVehicleByPlateInOrganization } = await import(
      '../../../repositories/vehicles/vehicle.repository.js'
    )
    const { evaluateVehicleAvailability } = await import('../../vehicles/vehicle-availability.service.js')
    const { VEHICLE_STATUSES } = await import('../../../constants/vehicles.js')
    const { vehicleRentabilityReasons } = await import('../../vehicles/availability-rules.js')
    const vehicle = parsed.data.vehicleId
      ? await findVehicleById(parsed.data.vehicleId)
      : await findVehicleByPlateInOrganization(parsed.data.organizationId, parsed.data.plate!)
    if (!vehicle || vehicle.organizationId !== parsed.data.organizationId) {
      return { status: 'empty', available: false, message: 'No matching vehicle. Choose another vehicle from the available list.' }
    }
    const now = new Date()
    const availability = await evaluateVehicleAvailability(vehicle, {
      startsAt: now,
      endsAt: new Date(now.getTime() + 60_000),
    })
    const available =
      vehicle.status === VEHICLE_STATUSES.AVAILABLE &&
      vehicleRentabilityReasons(vehicle).length === 0 &&
      availability.available === true
    return {
      status: available ? 'ok' : 'empty',
      available,
      vehicleId: vehicle.id,
      plate: vehicle.plateNumber,
      message: available ? undefined : 'That vehicle is not currently available or is currently rented.',
    }
  } catch {
    return { status: 'error', available: false, message: 'Vehicle availability could not be checked. The draft was kept. Retry.' }
  }
}

export function validateAssistantContract(
  draft: ContractAssistantDraft,
  missingFields: string[],
): z.infer<typeof contractValidationResponseSchema> {
  return {
    missingFields,
    readyToCreate: missingFields.length === 0 && Boolean(draft.vehicleId || draft.createNewVehicle),
    checklist: assistantChecklist(draft, missingFields),
  }
}

export function priceAssistantDraft(
  draft: ContractAssistantDraft,
  applyProratedRental: boolean,
  catalog?: Parameters<typeof previewAssistantPricing>[2],
): ContractAssistantPricingPreview | null {
  return previewAssistantPricing(draft, applyProratedRental, catalog)
}

export function deliveryRequired(draft: ContractAssistantDraft): boolean {
  return Boolean(draft.selectedAddons?.some((row) => row.code.trim().toUpperCase() === 'DELIVER'))
}

export function assistantChecklist(draft: ContractAssistantDraft, missingFields: string[]): Array<{ key: string; complete: boolean }> {
  const keys = [
    'type',
    'emirate',
    'customer',
    'identity',
    'driver',
    'license',
    'vehicle',
    'startsAt',
    'endsAt',
    'timezone',
    'rentalPeriod',
    'rate',
    'discount',
    'vat',
    'addons',
    'payment',
    'deliveryDriver',
    'terms',
  ]
  return keys.map((key) => ({ key, complete: !missingFields.includes(key) && checklistComplete(draft, key) }))
}

function checklistComplete(draft: ContractAssistantDraft, key: string): boolean {
  if (key === 'timezone') return Boolean(text(draft.timezone))
  if (key === 'terms') return draft.paymentConfirmed === true
  if (key === 'identity') return Boolean(text(draft.identityNumber) || text(draft.vatNumber))
  if (key === 'license') return Boolean(text(draft.licenseNumber))
  if (key === 'deliveryDriver') return !deliveryRequired(draft) || Boolean(draft.staffDriverEmployeeId)
  return true
}
