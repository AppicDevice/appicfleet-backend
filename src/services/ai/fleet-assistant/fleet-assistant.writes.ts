import { ZodError } from 'zod'
import { PERMISSIONS } from '../../../constants/permissions.js'
import { AppError } from '../../../exceptions/AppError.js'
import type { AccessContext, RequestMeta } from '../../../types/access.js'
import { invalidField } from '../../../utils/httpErrors.js'
import { createAddonBodySchema } from '../../../validations/addon.validation.js'
import {
  cancelBookingBodySchema,
  createBookingBodySchema,
  updateBookingBodySchema,
} from '../../../validations/booking.validation.js'
import { objectIdSchema } from '../../../validations/common.validation.js'
import { type ContractType } from '../../../constants/contracts.js'
import { createContractBodySchema } from '../../../validations/contract.validation.js'
import {
  createCustomerBodySchema,
  updateCustomerBodySchema,
} from '../../../validations/customer.validation.js'
import {
  createInvoiceBodySchema,
  createPaymentBodySchema,
} from '../../../validations/finance.validation.js'
import {
  createEmployeeBodySchema,
  updateEmployeeBodySchema,
} from '../../../validations/hr.validation.js'
import {
  createExpenseBodySchema,
  createVendorBodySchema,
  createWorkOrderBodySchema,
  scheduleWorkOrderBodySchema,
} from '../../../validations/procurement.validation.js'
import {
  createVehicleBodySchema,
  updateVehicleBodySchema,
} from '../../../validations/vehicle.validation.js'
import { addAddon, listAddonDirectory } from '../../addons/addon.service.js'
import { assertPermission } from '../../authorization/authorization.service.js'
import { cancelBooking, confirmBooking, createDraft as createBookingDraft, getBooking, listBookingDirectory, placeHold, updateDraft as updateBookingDraft } from '../../bookings/booking.service.js'
import { bookingIntervalsOverlap } from '../../bookings/booking-rules.js'
import { listBranchDirectory } from '../../branches/branch.service.js'
import { requiredCustomerType } from '../../contracts/contract-rules.js'
import { createDraft as createContractDraft, getContract } from '../../contracts/contract.service.js'
import { addCustomer, changeCustomer, getCustomer, listCustomerDirectory } from '../../customers/customer.service.js'
import { createInvoiceDraft, getInvoice } from '../../finance/invoice.service.js'
import { createPayment, getPayment } from '../../finance/payment.service.js'
import { createEmployee, getEmployee, listEmployeeDirectory, updateEmployeeProfile } from '../../hr/employee.service.js'
import { createExpenseDraft } from '../../procurement/expense.service.js'
import { createVendor, listVendorDirectory } from '../../procurement/vendor.service.js'
import { createWorkOrderDraft, scheduleWorkOrder } from '../../procurement/work-order.service.js'
import { evaluateVehicleAvailability } from '../../vehicles/vehicle-availability.service.js'
import { addVehicle, changeVehicle, getVehicle, listVehicleDirectory } from '../../vehicles/vehicle.service.js'
import { assistantInstant, assistantTimeZoneForVehicle, formatAssistantInstant } from './fleet-assistant.time.js'
import {
  isFleetAssistantContractType,
  LPO_BILLING_BASES,
  NRC_REASONS,
} from './fleet-assistant.contract-form.js'
import type { FleetAssistantWriteTool } from './fleet-assistant.model.js'

export type FleetAssistantWriteResult = { ok: true; data: unknown } | { ok: false; error: string }

const BLOCKED_KEYS = new Set([
  'password',
  'createLoginAccount',
  'moduleAccess',
  'iban',
  'identityNumber',
  'licenseNumber',
  'emiratesId',
  'passportNumber',
  'visaNumber',
  'drivingLicenseNumber',
])

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function textArg(args: Record<string, unknown>, key: string): string | undefined {
  const value = args[key]
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function numberArg(args: Record<string, unknown>, key: string): number | undefined {
  const value = args[key]
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return Number(value)
  return undefined
}

function boolArg(args: Record<string, unknown>, key: string): boolean | undefined {
  const value = args[key]
  if (typeof value === 'boolean') return value
  if (value === 'true') return true
  if (value === 'false') return false
  return undefined
}

function lowerEnum(value: string | undefined): string | undefined {
  return value ? value.toLowerCase().replace(/[\s-]+/g, '_') : undefined
}

function stripBlocked(args: Record<string, unknown>): Record<string, unknown> {
  const next: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(args)) {
    if (BLOCKED_KEYS.has(key)) continue
    next[key] = value
  }
  return next
}

function zodMessage(error: unknown): string {
  if (error instanceof ZodError) {
    return error.issues.map((issue) => `${issue.path.join('.') || 'value'}: ${issue.message}`).join('; ')
  }
  if (error instanceof AppError) return error.message
  return 'The write payload was invalid.'
}

function idArg(args: Record<string, unknown>, key = 'id'): string {
  const parsed = objectIdSchema.safeParse(textArg(args, key))
  if (!parsed.success) throw invalidField(key, 'A valid record id is required.')
  return parsed.data
}

function compactPlate(value: string) {
  return value.replace(/\s+/g, '').toLowerCase()
}

async function resolveCustomerId(
  ctx: AccessContext,
  organizationId: string,
  args: Record<string, unknown>,
): Promise<string | undefined> {
  const given = textArg(args, 'customerId')
  if (given && objectIdSchema.safeParse(given).success) return given
  const search = given ?? textArg(args, 'customerName') ?? textArg(args, 'customer')
  if (!search) return undefined
  const page = await listCustomerDirectory(ctx, { organizationId, page: 1, limit: 50, search })
  const rows = Array.isArray(asRecord(page).items) ? (asRecord(page).items as unknown[]).map(asRecord) : []
  const needle = search.toLowerCase()
  const matches = rows.filter((row) => {
    const name = String(row.displayName ?? '').toLowerCase()
    const number = String(row.customerNumber ?? '').toLowerCase()
    return name === needle || number === needle || name.includes(needle)
  })
  if (matches.length === 1 && typeof matches[0]?.id === 'string') return matches[0].id
  if (matches.length > 1) throw invalidField('customerId', `More than one customer matched "${search}". Choose the customer from the list.`)
  throw invalidField('customerId', `No customer matched "${search}".`)
}

async function resolveBookingId(
  ctx: AccessContext,
  organizationId: string,
  args: Record<string, unknown>,
): Promise<string> {
  const given = textArg(args, 'id') ?? textArg(args, 'bookingId')
  if (given && objectIdSchema.safeParse(given).success) return given
  const search = given ?? textArg(args, 'bookingNumber') ?? textArg(args, 'booking')
  if (!search) throw invalidField('id', 'Choose the booking.')
  const page = await listBookingDirectory(ctx, { organizationId, page: 1, limit: 50, search })
  const rows = Array.isArray(asRecord(page).items) ? (asRecord(page).items as unknown[]).map(asRecord) : []
  const needle = search.toLowerCase()
  const matches = rows.filter((row) => String(row.bookingNumber ?? '').toLowerCase() === needle || String(row.id ?? '') === search)
  if (matches.length === 1 && typeof matches[0]?.id === 'string') return matches[0].id
  if (matches.length > 1) throw invalidField('id', `More than one booking matched "${search}". Choose the booking from the list.`)
  throw invalidField('id', `No booking matched "${search}".`)
}

async function resolveVehicleId(
  ctx: AccessContext,
  organizationId: string,
  args: Record<string, unknown>,
): Promise<string | undefined> {
  const given = textArg(args, 'vehicleId')
  if (given && objectIdSchema.safeParse(given).success) return given
  const search = given ?? textArg(args, 'vehiclePlate') ?? textArg(args, 'plate') ?? textArg(args, 'plateNumber')
  if (!search) return undefined
  const page = await listVehicleDirectory(ctx, { organizationId, page: 1, limit: 50, search })
  const rows = Array.isArray(asRecord(page).items) ? (asRecord(page).items as unknown[]).map(asRecord) : []
  const needle = compactPlate(search)
  const matches = rows.filter((row) => compactPlate(String(row.plateNumber ?? '')) === needle)
  if (matches.length === 1 && typeof matches[0]?.id === 'string') return matches[0].id
  if (matches.length > 1) throw invalidField('vehicleId', `More than one vehicle matched "${search}". Choose the vehicle from the list.`)
  throw invalidField('vehicleId', `No vehicle matched "${search}".`)
}

async function listBranches(ctx: AccessContext, organizationId: string) {
  const page = await listBranchDirectory(ctx, { organizationId, page: 1, limit: 50 })
  const record = asRecord(page)
  return Array.isArray(record.items) ? record.items.map(asRecord) : []
}

const SYSTEM_PROTECTION_CODES = new Set(['TC', 'WC', 'RSN', 'PAI', 'CDW', 'SCDW', 'COMPLETE'])

function addonCodesArg(args: Record<string, unknown>): string[] {
  const raw = args.addonCodes
  if (Array.isArray(raw)) return raw.map((item) => String(item).trim()).filter(Boolean)
  if (typeof raw === 'string' && raw.trim()) {
    return raw
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean)
  }
  return []
}

function vatFlagsFromMode(mode: string | undefined) {
  if (mode === 'included') return { addVat: true, amountContainsVat: true }
  if (mode === 'add') return { addVat: true, amountContainsVat: false }
  return { addVat: false, amountContainsVat: false }
}

async function contractDetailsFromArgs(
  ctx: AccessContext,
  organizationId: string,
  args: Record<string, unknown>,
  options?: { vatRequired?: boolean },
): Promise<Record<string, unknown>> {
  const vatMode = lowerEnum(textArg(args, 'vatMode')) ?? (options?.vatRequired === false ? 'none' : undefined)
  if (!vatMode || !['none', 'add', 'included'].includes(vatMode)) {
    throw invalidField('vatMode', 'Choose how VAT should apply: none, add, or included.')
  }
  const vat = vatFlagsFromMode(vatMode)
  const details: Record<string, unknown> = {
    rentalPeriod: lowerEnum(textArg(args, 'rentalPeriod')) ?? 'daily',
    addVat: vat.addVat,
    amountContainsVat: vat.amountContainsVat,
  }
  const dailyRate = textArg(args, 'dailyRate')
  if (dailyRate) details.dailyRate = dailyRate

  const codes = addonCodesArg(args).map((code) => code.toUpperCase())
  const catalogPage = await listAddonDirectory(ctx, {
    organizationId,
    page: 1,
    limit: 100,
    status: 'active',
    showOnContract: true,
  })
  const catalog = Array.isArray(asRecord(catalogPage).items)
    ? (asRecord(catalogPage).items as unknown[]).map(asRecord)
    : []
  const customAddons: Record<string, { enabled: boolean; fee: string; qty: string; address: string; oneTime?: boolean }> =
    {}
  const protection: string[] = []
  const protectionFees: Record<string, string> = {}

  for (const code of codes) {
    const item = catalog.find((row) => String(row.code ?? '').toUpperCase() === code)
    const fee = item?.dailyFee ?? item?.defaultFee
    const feeText = fee === undefined || fee === null ? '' : String(fee)
    const category = String(item?.category ?? '').toUpperCase()
    const chargeType = String(item?.chargeType ?? '').toUpperCase()
    if (code === 'DELIVER') {
      details.deliver = true
      details.deliveryFee = feeText
      continue
    }
    if (code === 'BABY_SEATS') {
      details.babySeats = true
      details.babySeatFee = feeText
      details.babySeatCount = '1'
      continue
    }
    if (code === 'INSURANCE') {
      details.insurance = true
      details.insuranceFee = feeText
      continue
    }
    if (category === 'PROTECTION' || SYSTEM_PROTECTION_CODES.has(code)) {
      protection.push(code)
      if (feeText) protectionFees[code] = feeText
      continue
    }
    customAddons[code] = {
      enabled: true,
      fee: feeText,
      qty: '1',
      address: '',
      ...(chargeType === 'ADDRESS_FEE' ? { oneTime: true } : {}),
    }
  }

  details.protection = protection
  details.protectionFees = protectionFees
  details.customAddons = customAddons
  return details
}

async function resolveBranch(
  ctx: AccessContext,
  organizationId: string,
  args: Record<string, unknown>,
): Promise<{ branchId: string; legalEntityId?: string }> {
  const givenId = textArg(args, 'branchId')
  const givenName = textArg(args, 'branch') ?? textArg(args, 'branchName')
  const branches = await listBranches(ctx, organizationId)
  if (givenId && objectIdSchema.safeParse(givenId).success) {
    const match = branches.find((row) => row.id === givenId)
    return { branchId: givenId, legalEntityId: typeof match?.legalEntityId === 'string' ? match.legalEntityId : undefined }
  }
  const needle = (givenName ?? givenId)?.toLowerCase()
  if (needle) {
    const match = branches.find((row) => {
      const name = String(row.name ?? '').toLowerCase()
      const code = String(row.code ?? '').toLowerCase()
      return name === needle || code === needle || name.includes(needle)
    })
    if (!match?.id) throw invalidField('branchId', `No branch matched "${givenName ?? givenId}".`)
    return {
      branchId: String(match.id),
      legalEntityId: typeof match.legalEntityId === 'string' ? match.legalEntityId : undefined,
    }
  }
  if (branches.length === 1 && typeof branches[0]?.id === 'string') {
    return {
      branchId: branches[0].id,
      legalEntityId: typeof branches[0].legalEntityId === 'string' ? branches[0].legalEntityId : undefined,
    }
  }
  const names = branches.map((row) => `${String(row.name ?? 'Branch')} (${String(row.id)})`).join(', ')
  throw invalidField('branchId', names ? `Choose a branch: ${names}` : 'A branch is required.')
}

const OPEN_BOOKING_STATUSES = new Set(['draft', 'hold', 'confirmed'])

async function assertAssistantBookingWindowAvailable(
  ctx: AccessContext,
  organizationId: string,
  input: {
    vehicleId: string
    startsAt: Date
    endsAt: Date
    excludeBookingId?: string
  },
) {
  const vehicle = await getVehicle(ctx, input.vehicleId)
  const availability = await evaluateVehicleAvailability(
    {
      id: vehicle.id,
      organizationId: vehicle.organizationId,
      branchId: vehicle.branchId,
      status: String(vehicle.status).toUpperCase() as never,
      physicalStatus: String(vehicle.physicalStatus ?? 'ready').toUpperCase() as never,
      preparationRequired: Boolean(vehicle.preparationRequired),
      complianceState: String(
        (vehicle as { complianceState?: string }).complianceState ?? 'valid',
      ).toUpperCase() as never,
    },
    { startsAt: input.startsAt, endsAt: input.endsAt },
    { assignmentOnly: true },
  )

  const page = await listBookingDirectory(ctx, {
    organizationId,
    page: 1,
    limit: 100,
    vehicleId: input.vehicleId,
  })
  const overlapping = (Array.isArray(asRecord(page).items) ? (asRecord(page).items as unknown[]) : [])
    .map(asRecord)
    .filter((row) => {
      if (input.excludeBookingId && row.id === input.excludeBookingId) return false
      if (!OPEN_BOOKING_STATUSES.has(String(row.status ?? '').toLowerCase())) return false
      const startsAt = typeof row.startsAt === 'string' ? new Date(row.startsAt) : undefined
      const endsAt = typeof row.endsAt === 'string' ? new Date(row.endsAt) : undefined
      if (!startsAt || !endsAt || Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime())) return false
      return bookingIntervalsOverlap(
        { starts: startsAt, ends: endsAt },
        { starts: input.startsAt, ends: input.endsAt },
      )
    })

  if (overlapping.length > 0) {
    const first = overlapping[0]
    const number = typeof first?.bookingNumber === 'string' ? first.bookingNumber : 'an existing booking'
    throw invalidField(
      'startsAt',
      `The requested reservation overlaps ${number} for this vehicle. Choose different dates or another vehicle.`,
    )
  }
  if (!availability.available) {
    throw invalidField(
      'startsAt',
      'That vehicle is no longer available for this period. Choose another vehicle or time.',
    )
  }
}

function isoNow() {
  return new Date().toISOString()
}

function instantArg(args: Record<string, unknown>, key: string, timeZone: string): string | undefined {
  return assistantInstant(textArg(args, key), timeZone)
}

function defaultDowntimeEnd(startsAt: string): string {
  return new Date(new Date(startsAt).getTime() + 2 * 60 * 60 * 1000).toISOString()
}

function defaultDue(documentDate: string) {
  const date = new Date(documentDate)
  date.setUTCDate(date.getUTCDate() + 7)
  return date.toISOString()
}

export async function validateFleetAssistantWrite(
  ctx: AccessContext,
  organizationId: string,
  name: FleetAssistantWriteTool,
  rawArgs: unknown,
): Promise<FleetAssistantWriteResult> {
  try {
    const prepared = await prepareWrite(ctx, organizationId, name, rawArgs)
    return { ok: true, data: { name, ready: true, payload: prepared.preview } }
  } catch (error) {
    return { ok: false, error: zodMessage(error) }
  }
}

export async function executeFleetAssistantWriteOp(
  ctx: AccessContext,
  meta: RequestMeta,
  organizationId: string,
  name: FleetAssistantWriteTool,
  rawArgs: unknown,
): Promise<FleetAssistantWriteResult> {
  try {
    const prepared = await prepareWrite(ctx, organizationId, name, rawArgs)
    const data = await prepared.execute(meta)
    return { ok: true, data }
  } catch (error) {
    return { ok: false, error: zodMessage(error) }
  }
}

async function prepareWrite(
  ctx: AccessContext,
  organizationId: string,
  name: FleetAssistantWriteTool,
  rawArgs: unknown,
): Promise<{ preview: Record<string, unknown>; execute: (meta: RequestMeta) => Promise<unknown> }> {
  const args = stripBlocked(asRecord(rawArgs))

  switch (name) {
    case 'create_customer': {
      assertPermission(ctx, PERMISSIONS.CUSTOMER_CREATE)
      const branch = await resolveBranch(ctx, organizationId, args)
      const type = lowerEnum(textArg(args, 'type')) ?? 'individual'
      const body = createCustomerBodySchema.parse({
        organizationId,
        branchId: branch.branchId,
        type,
        displayName: textArg(args, 'displayName'),
        email: textArg(args, 'email'),
        phone: textArg(args, 'phone'),
        notes: textArg(args, 'notes'),
        ...(type === 'corporate'
          ? {
              corporate: {
                legalName: textArg(args, 'legalName') ?? textArg(args, 'displayName'),
                tradeName: textArg(args, 'tradeName'),
              },
            }
          : {
              individual: {
                firstName: textArg(args, 'firstName'),
                lastName: textArg(args, 'lastName'),
              },
            }),
      })
      const duplicates = await listCustomerDirectory(ctx, {
        organizationId,
        page: 1,
        limit: 5,
        search: body.displayName || body.phone || body.email || textArg(args, 'legalName') || `${textArg(args, 'firstName') ?? ''} ${textArg(args, 'lastName') ?? ''}`.trim(),
      })
      return {
        preview: { ...body, possibleDuplicates: asRecord(duplicates).total ?? 0 },
        execute: async (meta) => {
          const created = await addCustomer(ctx, body, meta)
          return { id: created.id, customerNumber: created.customerNumber, displayName: created.displayName, status: created.status }
        },
      }
    }
    case 'update_customer': {
      assertPermission(ctx, PERMISSIONS.CUSTOMER_UPDATE)
      const id = idArg(args)
      const current = await getCustomer(ctx, id)
      const body = updateCustomerBodySchema.parse({
        ...(textArg(args, 'displayName') ? { displayName: textArg(args, 'displayName') } : {}),
        ...(textArg(args, 'phone') ? { phone: textArg(args, 'phone') } : {}),
        ...(textArg(args, 'email') ? { email: textArg(args, 'email') } : {}),
        ...(textArg(args, 'notes') ? { notes: textArg(args, 'notes') } : {}),
      })
      return {
        preview: {
          id,
          before: { displayName: current.displayName, phone: current.phone, email: current.email, notes: current.notes },
          after: body,
        },
        execute: async (meta) => {
          const updated = await changeCustomer(ctx, id, body, meta)
          return { id: updated.id, customerNumber: updated.customerNumber, displayName: updated.displayName, phone: updated.phone, email: updated.email }
        },
      }
    }
    case 'create_vehicle': {
      assertPermission(ctx, PERMISSIONS.VEHICLE_CREATE)
      const branch = await resolveBranch(ctx, organizationId, args)
      const body = createVehicleBodySchema.parse({
        organizationId,
        branchId: branch.branchId,
        legalEntityId: branch.legalEntityId,
        plateNumber: textArg(args, 'plateNumber'),
        vin: textArg(args, 'vin'),
        make: textArg(args, 'make'),
        model: textArg(args, 'model'),
        year: numberArg(args, 'year'),
        color: textArg(args, 'color'),
        category: textArg(args, 'category'),
        transmission: lowerEnum(textArg(args, 'transmission')),
        fuelType: lowerEnum(textArg(args, 'fuelType')),
        seatingCapacity: numberArg(args, 'seatingCapacity'),
        mileageKm: numberArg(args, 'mileageKm') ?? 0,
        ownershipType: lowerEnum(textArg(args, 'ownershipType')) ?? 'company',
        notes: textArg(args, 'notes'),
      })
      const existing = await listVehicleDirectory(ctx, {
        organizationId,
        page: 1,
        limit: 5,
        search: body.plateNumber,
      })
      return {
        preview: { ...body, possibleDuplicates: asRecord(existing).total ?? 0 },
        execute: async (meta) => {
          const created = await addVehicle(ctx, body, meta)
          return { id: created.id, plateNumber: created.plateNumber, make: created.make, model: created.model, status: created.status }
        },
      }
    }
    case 'update_vehicle': {
      assertPermission(ctx, PERMISSIONS.VEHICLE_UPDATE)
      const id = idArg(args)
      const current = await getVehicle(ctx, id)
      const body = updateVehicleBodySchema.parse({
        ...(textArg(args, 'notes') ? { notes: textArg(args, 'notes') } : {}),
        ...(numberArg(args, 'mileageKm') !== undefined ? { mileageKm: numberArg(args, 'mileageKm') } : {}),
        ...(textArg(args, 'color') ? { color: textArg(args, 'color') } : {}),
        ...(textArg(args, 'plateNumber') ? { plateNumber: textArg(args, 'plateNumber') } : {}),
      })
      return {
        preview: {
          id,
          before: { plateNumber: current.plateNumber, mileageKm: current.mileageKm, notes: current.notes, color: current.color },
          after: body,
        },
        execute: async (meta) => {
          const updated = await changeVehicle(ctx, id, body, meta)
          return { id: updated.id, plateNumber: updated.plateNumber, mileageKm: updated.mileageKm, notes: updated.notes }
        },
      }
    }
    case 'create_booking': {
      assertPermission(ctx, PERMISSIONS.BOOKING_CREATE)
      const vehicleId = (await resolveVehicleId(ctx, organizationId, args)) ?? textArg(args, 'vehicleId')
      const timeZone = await assistantTimeZoneForVehicle(ctx, vehicleId)
      const body = createBookingBodySchema.parse({
        organizationId,
        customerId: (await resolveCustomerId(ctx, organizationId, args)) ?? textArg(args, 'customerId'),
        vehicleId,
        startsAt: instantArg(args, 'startsAt', timeZone),
        endsAt: instantArg(args, 'endsAt', timeZone),
        emirate: textArg(args, 'emirate'),
        returnBranchId: textArg(args, 'returnBranchId'),
        unitAmount: textArg(args, 'unitAmount'),
        notes: textArg(args, 'notes'),
        paid: boolArg(args, 'paid') === true,
      })
      await assertAssistantBookingWindowAvailable(ctx, organizationId, {
        vehicleId: body.vehicleId,
        startsAt: body.startsAt,
        endsAt: body.endsAt,
      })
      return {
        preview: {
          ...body,
          status: 'draft',
          startsAt: formatAssistantInstant(body.startsAt, timeZone),
          endsAt: formatAssistantInstant(body.endsAt, timeZone),
          timezone: timeZone,
          note: 'This saves a draft booking. Confirming the booking is a separate action and is not part of this create.',
        },
        execute: async (meta) => {
          await assertAssistantBookingWindowAvailable(ctx, organizationId, {
            vehicleId: body.vehicleId,
            startsAt: body.startsAt,
            endsAt: body.endsAt,
          })
          const created = await createBookingDraft(ctx, body, meta, { keepDraft: true })
          if (String(created.status).toLowerCase() !== 'draft') {
            throw invalidField('status', `Booking ${created.bookingNumber} was saved as ${created.status}, not draft.`)
          }
          const zone = created.timezone || timeZone
          return {
            id: created.id,
            bookingNumber: created.bookingNumber,
            status: created.status,
            customerDisplayName: created.customerDisplayName,
            vehiclePlate: created.vehiclePlate,
            startsAt: created.startsAt,
            endsAt: created.endsAt,
            timezone: zone,
            startsAtLocal: formatAssistantInstant(created.startsAt, zone),
            endsAtLocal: formatAssistantInstant(created.endsAt, zone),
          }
        },
      }
    }
    case 'update_booking': {
      assertPermission(ctx, PERMISSIONS.BOOKING_UPDATE)
      const id = idArg(args)
      const current = await getBooking(ctx, id)
      const timeZone = await assistantTimeZoneForVehicle(ctx, current.vehicleId, current.timezone)
      const body = updateBookingBodySchema.parse({
        ...(textArg(args, 'startsAt') ? { startsAt: instantArg(args, 'startsAt', timeZone) } : {}),
        ...(textArg(args, 'endsAt') ? { endsAt: instantArg(args, 'endsAt', timeZone) } : {}),
        ...(textArg(args, 'vehicleId') ? { vehicleId: textArg(args, 'vehicleId') } : {}),
        ...(textArg(args, 'notes') ? { notes: textArg(args, 'notes') } : {}),
        ...(textArg(args, 'emirate') ? { emirate: textArg(args, 'emirate') } : {}),
      })
      const nextVehicleId = body.vehicleId ?? current.vehicleId
      const nextStartsAt = body.startsAt ?? new Date(current.startsAt)
      const nextEndsAt = body.endsAt ?? new Date(current.endsAt)
      if (nextVehicleId) {
        await assertAssistantBookingWindowAvailable(ctx, organizationId, {
          vehicleId: nextVehicleId,
          startsAt: nextStartsAt,
          endsAt: nextEndsAt,
          excludeBookingId: id,
        })
      }
      return {
        preview: {
          id,
          startsAt: formatAssistantInstant(nextStartsAt, timeZone),
          endsAt: formatAssistantInstant(nextEndsAt, timeZone),
          timezone: timeZone,
          before: {
            startsAt: formatAssistantInstant(current.startsAt, timeZone),
            endsAt: formatAssistantInstant(current.endsAt, timeZone),
            vehiclePlate: current.vehiclePlate,
          },
          after: {
            ...body,
            ...(body.startsAt ? { startsAt: formatAssistantInstant(body.startsAt, timeZone) } : {}),
            ...(body.endsAt ? { endsAt: formatAssistantInstant(body.endsAt, timeZone) } : {}),
          },
        },
        execute: async (meta) => {
          if (nextVehicleId) {
            await assertAssistantBookingWindowAvailable(ctx, organizationId, {
              vehicleId: nextVehicleId,
              startsAt: nextStartsAt,
              endsAt: nextEndsAt,
              excludeBookingId: id,
            })
          }
          const updated = await updateBookingDraft(ctx, id, body, meta)
          const zone = updated.timezone || timeZone
          return {
            id: updated.id,
            bookingNumber: updated.bookingNumber,
            status: updated.status,
            startsAt: updated.startsAt,
            endsAt: updated.endsAt,
            timezone: zone,
            startsAtLocal: formatAssistantInstant(updated.startsAt, zone),
            endsAtLocal: formatAssistantInstant(updated.endsAt, zone),
          }
        },
      }
    }
    case 'confirm_booking': {
      assertPermission(ctx, PERMISSIONS.BOOKING_MANAGE_HOLDS)
      assertPermission(ctx, PERMISSIONS.BOOKING_CONFIRM)
      const id = await resolveBookingId(ctx, organizationId, args)
      const current = await getBooking(ctx, id)
      const timeZone = await assistantTimeZoneForVehicle(ctx, current.vehicleId, current.timezone)
      const status = String(current.status ?? '').toLowerCase()
      if (status === 'confirmed') {
        return {
          preview: {
            id,
            bookingNumber: current.bookingNumber,
            status,
            startsAt: formatAssistantInstant(current.startsAt, timeZone),
            endsAt: formatAssistantInstant(current.endsAt, timeZone),
            timezone: timeZone,
            note: 'This booking is already confirmed.',
          },
          execute: async () => ({
            id: current.id,
            bookingNumber: current.bookingNumber,
            status: current.status,
            startsAt: current.startsAt,
            endsAt: current.endsAt,
            timezone: timeZone,
          }),
        }
      }
      if (!['draft', 'hold'].includes(status)) {
        throw invalidField('id', `Booking ${current.bookingNumber} cannot be confirmed from status ${current.status}.`)
      }
      return {
        preview: {
          id,
          bookingNumber: current.bookingNumber,
          status: current.status,
          vehiclePlate: current.vehiclePlate,
          startsAt: formatAssistantInstant(current.startsAt, timeZone),
          endsAt: formatAssistantInstant(current.endsAt, timeZone),
          timezone: timeZone,
          note:
            status === 'draft'
              ? 'Confirming places a hold, then confirms the booking and reserves the vehicle.'
              : 'Confirming reserves the vehicle for this pickup and return window.',
        },
        execute: async (meta) => {
          if (status === 'draft') {
            await placeHold(ctx, id, {}, meta)
          }
          const saved = await confirmBooking(ctx, id, meta)
          if (String(saved.status).toLowerCase() !== 'confirmed') {
            throw invalidField('id', `Booking ${saved.bookingNumber} was not confirmed.`)
          }
          return {
            id: saved.id,
            bookingNumber: saved.bookingNumber,
            status: saved.status,
            vehiclePlate: saved.vehiclePlate,
            startsAt: saved.startsAt,
            endsAt: saved.endsAt,
            timezone: saved.timezone || timeZone,
          }
        },
      }
    }
    case 'cancel_booking': {
      assertPermission(ctx, PERMISSIONS.BOOKING_CANCEL)
      const id = await resolveBookingId(ctx, organizationId, args)
      const current = await getBooking(ctx, id)
      const body = cancelBookingBodySchema.parse({
        reason: textArg(args, 'reason') ?? 'Cancelled from the fleet assistant',
      })
      const timeZone = await assistantTimeZoneForVehicle(ctx, current.vehicleId, current.timezone)
      const status = String(current.status ?? '').toLowerCase()
      if (status === 'cancelled') {
        return {
          preview: {
            id,
            bookingNumber: current.bookingNumber,
            status,
            reason: body.reason,
            startsAt: formatAssistantInstant(current.startsAt, timeZone),
            endsAt: formatAssistantInstant(current.endsAt, timeZone),
            timezone: timeZone,
          },
          execute: async () => ({
            id: current.id,
            bookingNumber: current.bookingNumber,
            status: current.status,
            startsAt: current.startsAt,
            endsAt: current.endsAt,
            timezone: timeZone,
          }),
        }
      }
      if (!['draft', 'hold', 'confirmed'].includes(status)) {
        throw invalidField('id', `Booking ${current.bookingNumber} cannot be cancelled from status ${current.status}.`)
      }
      return {
        preview: {
          id,
          bookingNumber: current.bookingNumber,
          status: current.status,
          vehiclePlate: current.vehiclePlate,
          startsAt: formatAssistantInstant(current.startsAt, timeZone),
          endsAt: formatAssistantInstant(current.endsAt, timeZone),
          timezone: timeZone,
          reason: body.reason,
        },
        execute: async (meta) => {
          const saved = await cancelBooking(ctx, id, body, meta)
          if (String(saved.status).toLowerCase() !== 'cancelled') {
            throw invalidField('id', `Booking ${saved.bookingNumber} was not cancelled.`)
          }
          return {
            id: saved.id,
            bookingNumber: saved.bookingNumber,
            status: saved.status,
            vehiclePlate: saved.vehiclePlate,
            startsAt: saved.startsAt,
            endsAt: saved.endsAt,
            timezone: saved.timezone || timeZone,
            reason: body.reason,
          }
        },
      }
    }
    case 'create_contract': {
      assertPermission(ctx, PERMISSIONS.CONTRACT_CREATE)
      const type = lowerEnum(textArg(args, 'type'))
      if (!isFleetAssistantContractType(type)) {
        throw invalidField('type', 'Choose a contract type before filling the remaining fields.')
      }
      const customerId = await resolveCustomerId(ctx, organizationId, args)
      const vehicleId = await resolveVehicleId(ctx, organizationId, args)
      const timeZone = await assistantTimeZoneForVehicle(ctx, vehicleId)
      const startsAt = instantArg(args, 'startsAt', timeZone)
      const endsAt = instantArg(args, 'endsAt', timeZone)
      const storedType = type.toUpperCase() as ContractType
      const requiredCustomer = requiredCustomerType(storedType)

      if (type !== 'non_revenue' && type !== 'borrow' && !customerId) {
        throw invalidField('customerId', 'Choose a customer for this contract type.')
      }
      if (customerId) {
        const customer = asRecord(await getCustomer(ctx, customerId))
        const customerType = String(customer.type ?? '').toLowerCase()
        if (requiredCustomer === 'INDIVIDUAL' && customerType !== 'individual') {
          throw invalidField('customerId', 'This contract type requires an individual customer.')
        }
        if (requiredCustomer === 'CORPORATE' && customerType !== 'corporate') {
          throw invalidField('customerId', 'This contract type requires a corporate customer.')
        }
      }
      if (vehicleId) {
        const vehicle = asRecord(await getVehicle(ctx, vehicleId))
        if (type === 'borrow' && String(vehicle.ownershipType ?? '').toLowerCase() !== 'borrowed') {
          throw invalidField('vehicleId', 'A borrow contract requires a borrowed vehicle.')
        }
      }

      let details: Record<string, unknown>
      if (type === 'non_revenue') {
        const reason = lowerEnum(textArg(args, 'nrcReason'))
        if (!reason || !(NRC_REASONS as readonly string[]).includes(reason)) {
          throw invalidField('nrcReason', 'Choose a reason for non-revenue usage.')
        }
        if (!vehicleId) throw invalidField('vehicleId', 'Choose a vehicle for this non-revenue contract.')
        if (!startsAt || !endsAt) throw invalidField('startsAt', 'Enter the non-revenue start and end.')
        const staffDriverEmployeeId = textArg(args, 'staffDriverEmployeeId')
        const staffDriverName = textArg(args, 'staffDriverName')
        if (!staffDriverEmployeeId && !staffDriverName) {
          throw invalidField('staffDriverEmployeeId', 'Choose a staff driver or enter the staff driver name.')
        }
        const rentalAmount = textArg(args, 'dailyRate')
        if (rentalAmount && Number(rentalAmount) !== 0) {
          throw invalidField('dailyRate', 'A non-revenue contract must stay at zero value.')
        }
        details = {
          dailyRate: '0',
          addVat: false,
          amountContainsVat: false,
          staffDriver: staffDriverEmployeeId,
          staffDriverEmployeeId,
          staffDriverName,
          remarks: textArg(args, 'notes'),
          nrc: {
            staffDriverEmployeeId,
            staffDriverName,
            vehicleId,
            reason,
            remarks: textArg(args, 'notes'),
          },
        }
      } else if (type === 'borrow') {
        if (!vehicleId) throw invalidField('vehicleId', 'Choose a borrowed vehicle.')
        if (!startsAt || !endsAt) throw invalidField('startsAt', 'Enter the borrow start and end.')
        const lenderName = textArg(args, 'lenderName')
        const terms = textArg(args, 'terms')
        if (!lenderName) throw invalidField('lenderName', 'Enter the lender or related supplier.')
        if (!terms || terms.length < 3) throw invalidField('terms', 'Enter the borrowing terms.')
        details = {
          addVat: false,
          amountContainsVat: false,
          lenderName,
          vendorId: textArg(args, 'vendorId'),
          borrowTerms: terms,
        }
      } else if (type === 'old_contract') {
        const historicalContractNumber = textArg(args, 'historicalContractNumber')
        if (!historicalContractNumber) {
          throw invalidField('historicalContractNumber', 'Enter the historical contract reference.')
        }
        if (!startsAt || !endsAt) throw invalidField('startsAt', 'Enter the historical pickup and return.')
        details = {
          ...(await contractDetailsFromArgs(ctx, organizationId, args)),
          historicalContractNumber,
        }
      } else if (type === 'lpo') {
        const lpoNumber = textArg(args, 'lpoNumber')
        const billingBasis = lowerEnum(textArg(args, 'billingBasis')) ?? 'daily'
        if (!lpoNumber) throw invalidField('lpoNumber', 'Enter the purchase order reference.')
        if (!(LPO_BILLING_BASES as readonly string[]).includes(billingBasis)) {
          throw invalidField('billingBasis', 'Choose a billing basis: daily, weekly, or monthly.')
        }
        if (!vehicleId) throw invalidField('vehicleId', 'Choose a vehicle for this LPO contract.')
        if (!startsAt || !endsAt) throw invalidField('startsAt', 'Enter the LPO start and end.')
        details = {
          ...(await contractDetailsFromArgs(ctx, organizationId, { ...args, vatMode: textArg(args, 'vatMode') ?? 'none' })),
          lpo: {
            lpoNumber,
            billingBasis,
            paymentTerms: lowerEnum(textArg(args, 'paymentTerms')),
            supplierId: textArg(args, 'vendorId'),
          },
        }
      } else {
        details = await contractDetailsFromArgs(ctx, organizationId, args)
        const billingArrangement = textArg(args, 'billingArrangement')
        const businessName = textArg(args, 'businessName')
        if (businessName) details.businessName = businessName
        if (billingArrangement) details.billingArrangement = billingArrangement
        const driverName = textArg(args, 'driverName')
        if (driverName) details.drvName = driverName
      }

      const body = createContractBodySchema.parse({
        organizationId,
        type,
        customerId,
        vehicleId,
        startsAt,
        endsAt,
        notes: textArg(args, 'notes'),
        driverName: textArg(args, 'driverName') ?? textArg(args, 'staffDriverName'),
        authorizedContactName: textArg(args, 'authorizedContactName'),
        lenderName: textArg(args, 'lenderName'),
        borrowCost: textArg(args, 'borrowCost'),
        terms: textArg(args, 'terms'),
        details,
        createKey: textArg(args, 'createKey') ?? `asst-${Date.now()}`,
      })
      return {
        preview: {
          ...body,
          type,
          lpoNumber: textArg(args, 'lpoNumber'),
          historicalContractNumber: textArg(args, 'historicalContractNumber'),
          nrcReason: textArg(args, 'nrcReason'),
          billingArrangement: textArg(args, 'billingArrangement'),
          startsAt: startsAt ? formatAssistantInstant(startsAt, timeZone) : undefined,
          endsAt: endsAt ? formatAssistantInstant(endsAt, timeZone) : undefined,
          timezone: timeZone,
        },
        execute: async (meta) => {
          const created = await createContractDraft(ctx, body, meta, { keepDraft: true })
          const detail = asRecord(created)
          const createdId = typeof detail.id === 'string' ? detail.id : ''
          if (!createdId) throw invalidField('id', 'The contract was not created.')
          const saved = asRecord(await getContract(ctx, createdId))
          if (!saved.id || typeof saved.contractNumber !== 'string' || !saved.contractNumber) {
            throw invalidField('id', 'The contract was not created.')
          }
          return {
            id: saved.id,
            contractNumber: saved.contractNumber,
            status: saved.status,
            type: saved.type,
            customerId: saved.customerId,
            vehiclePlate: saved.currentPlate,
            startsAt: saved.startsAt,
            endsAt: saved.endsAt,
            timezone: typeof saved.timezone === 'string' ? saved.timezone : timeZone,
            startsAtLocal: formatAssistantInstant(
              typeof saved.startsAt === 'string' ? saved.startsAt : startsAt,
              typeof saved.timezone === 'string' ? saved.timezone : timeZone,
            ),
            endsAtLocal: formatAssistantInstant(
              typeof saved.endsAt === 'string' ? saved.endsAt : endsAt,
              typeof saved.timezone === 'string' ? saved.timezone : timeZone,
            ),
          }
        },
      }
    }
    case 'create_employee': {
      assertPermission(ctx, PERMISSIONS.HR_EMPLOYEE_CREATE)
      const branch = await resolveBranch(ctx, organizationId, args)
      if (!branch.legalEntityId) throw invalidField('legalEntityId', 'The branch legal entity was not found.')
      const body = createEmployeeBodySchema.parse({
        organizationId,
        legalEntityId: branch.legalEntityId,
        branchId: branch.branchId,
        firstName: textArg(args, 'firstName'),
        lastName: textArg(args, 'lastName') ?? '',
        jobTitle: textArg(args, 'jobTitle'),
        departmentId: textArg(args, 'departmentId'),
        employeeCategory: lowerEnum(textArg(args, 'employeeCategory')),
        employmentType: lowerEnum(textArg(args, 'employmentType')),
        workEmail: textArg(args, 'workEmail'),
        workPhone: textArg(args, 'workPhone'),
        notes: textArg(args, 'notes'),
        createLoginAccount: false,
      })
      const search = `${body.firstName} ${body.lastName}`.trim()
      const existing = await listEmployeeDirectory(ctx, { organizationId, page: 1, pageSize: 5, search })
      return {
        preview: { ...body, possibleDuplicates: asRecord(existing).total ?? 0, login: 'Create login later on the Employee form.' },
        execute: async (meta) => {
          const created = asRecord(await createEmployee(ctx, body, meta))
          return {
            id: created.id,
            employeeNumber: created.employeeNumber,
            firstName: created.firstName,
            lastName: created.lastName,
            status: created.status,
          }
        },
      }
    }
    case 'update_employee': {
      assertPermission(ctx, PERMISSIONS.HR_EMPLOYEE_UPDATE)
      const id = idArg(args)
      const current = asRecord(await getEmployee(ctx, id, organizationId))
      const body = updateEmployeeBodySchema.parse({
        ...(textArg(args, 'firstName') ? { firstName: textArg(args, 'firstName') } : {}),
        ...(textArg(args, 'lastName') ? { lastName: textArg(args, 'lastName') } : {}),
        ...(textArg(args, 'jobTitle') ? { jobTitle: textArg(args, 'jobTitle') } : {}),
        ...(textArg(args, 'workPhone') ? { workPhone: textArg(args, 'workPhone') } : {}),
        ...(textArg(args, 'workEmail') ? { workEmail: textArg(args, 'workEmail') } : {}),
        ...(textArg(args, 'notes') ? { notes: textArg(args, 'notes') } : {}),
        ...(textArg(args, 'departmentId') ? { departmentId: textArg(args, 'departmentId') } : {}),
      })
      return {
        preview: {
          id,
          before: { firstName: current.firstName, lastName: current.lastName, jobTitle: current.jobTitle, workPhone: current.workPhone },
          after: body,
        },
        execute: async (meta) => {
          const updated = asRecord(await updateEmployeeProfile(ctx, id, body, meta))
          return { id: updated.id, employeeNumber: updated.employeeNumber, firstName: updated.firstName, lastName: updated.lastName, jobTitle: updated.jobTitle }
        },
      }
    }
    case 'create_invoice': {
      assertPermission(ctx, PERMISSIONS.INVOICE_CREATE)
      const documentDate = textArg(args, 'documentDate') ?? isoNow()
      const lines = Array.isArray(args.lines) ? args.lines : []
      const body = createInvoiceBodySchema.parse({
        organizationId,
        customerId: textArg(args, 'customerId'),
        contractId: textArg(args, 'contractId'),
        documentDate,
        dueDate: textArg(args, 'dueDate') ?? defaultDue(documentDate),
        notes: textArg(args, 'notes'),
        lines: lines.map((line) => {
          const row = asRecord(line)
          return {
            description: textArg(row, 'description'),
            quantity: numberArg(row, 'quantity') ?? 1,
            unitPrice: textArg(row, 'unitPrice') ?? textArg(row, 'amount'),
          }
        }),
      })
      return {
        preview: body,
        execute: async (meta) => {
          const created = asRecord(await createInvoiceDraft(ctx, body, meta))
          return { id: created.id, documentNumber: created.documentNumber, status: created.status, totalAmount: created.totalAmount }
        },
      }
    }
    case 'create_payment': {
      assertPermission(ctx, PERMISSIONS.PAYMENT_CREATE)
      const invoiceId = textArg(args, 'invoiceId')
      const amount = textArg(args, 'amount')
      const body = createPaymentBodySchema.parse({
        organizationId,
        customerId: textArg(args, 'customerId'),
        amount,
        method: lowerEnum(textArg(args, 'method')),
        paymentDate: textArg(args, 'paymentDate') ?? isoNow(),
        notes: textArg(args, 'notes'),
        idempotencyKey: textArg(args, 'idempotencyKey') ?? `asst-pay-${Date.now()}`,
        treatAsCredit: !(invoiceId && amount),
        allocations: invoiceId && amount ? [{ invoiceId, amount }] : undefined,
      })
      return {
        preview: body,
        execute: async (meta) => {
          const created = asRecord(await createPayment(ctx, body, meta))
          return {
            id: created.id,
            paymentNumber: created.paymentNumber ?? created.documentNumber,
            status: created.status,
            amount: created.amount,
            method: created.method,
          }
        },
      }
    }
    case 'create_vendor': {
      assertPermission(ctx, PERMISSIONS.VENDOR_CREATE)
      const branch = await resolveBranch(ctx, organizationId, args)
      if (!branch.legalEntityId) throw invalidField('legalEntityId', 'The branch legal entity was not found.')
      const body = createVendorBodySchema.parse({
        organizationId,
        legalEntityId: branch.legalEntityId,
        branchId: branch.branchId,
        name: textArg(args, 'name'),
        vendorType: lowerEnum(textArg(args, 'vendorType')),
        phone: textArg(args, 'phone'),
        email: textArg(args, 'email'),
        notes: textArg(args, 'notes'),
      })
      const existing = await listVendorDirectory(ctx, { organizationId, page: 1, limit: 5, search: body.name })
      return {
        preview: { ...body, possibleDuplicates: asRecord(existing).total ?? 0 },
        execute: async (meta) => {
          const created = asRecord(await createVendor(ctx, body, meta))
          return { id: created.id, vendorCode: created.vendorCode, name: created.name, status: created.status }
        },
      }
    }
    case 'create_expense': {
      assertPermission(ctx, PERMISSIONS.EXPENSE_CREATE)
      const branch = await resolveBranch(ctx, organizationId, args)
      if (!branch.legalEntityId) throw invalidField('legalEntityId', 'The branch legal entity was not found.')
      const body = createExpenseBodySchema.parse({
        organizationId,
        legalEntityId: branch.legalEntityId,
        branchId: branch.branchId,
        categoryCode: textArg(args, 'categoryCode') ?? textArg(args, 'category'),
        expenseDate: textArg(args, 'expenseDate') ?? isoNow(),
        description: textArg(args, 'description'),
        amount: textArg(args, 'amount'),
        vehicleId: textArg(args, 'vehicleId'),
        vendorId: textArg(args, 'vendorId'),
        notes: textArg(args, 'notes'),
      })
      return {
        preview: body,
        execute: async (meta) => {
          const created = asRecord(await createExpenseDraft(ctx, body, meta))
          return { id: created.id, documentNumber: created.documentNumber, status: created.status, amount: created.amount }
        },
      }
    }
    case 'create_work_order': {
      assertPermission(ctx, PERMISSIONS.SERVICE_CREATE)
      assertPermission(ctx, PERMISSIONS.SERVICE_SCHEDULE)
      const body = createWorkOrderBodySchema.parse({
        organizationId,
        vehicleId: textArg(args, 'vehicleId'),
        vendorId: textArg(args, 'vendorId'),
        serviceType: lowerEnum(textArg(args, 'serviceType')),
        priority: lowerEnum(textArg(args, 'priority')),
        description: textArg(args, 'description'),
        estimatedCost: textArg(args, 'estimatedCost'),
        notes: textArg(args, 'notes'),
      })
      const timeZone = await assistantTimeZoneForVehicle(ctx, body.vehicleId)
      const scheduledAt = instantArg(args, 'scheduledAt', timeZone)
      if (!scheduledAt) {
        throw invalidField('scheduledAt', 'A scheduled date and time is required to schedule this maintenance job.')
      }
      const downtimeStartsAt = instantArg(args, 'downtimeStartsAt', timeZone) ?? scheduledAt
      const downtimeEndsAt = instantArg(args, 'downtimeEndsAt', timeZone) ?? defaultDowntimeEnd(downtimeStartsAt)
      const scheduleBody = scheduleWorkOrderBodySchema.parse({
        scheduledAt,
        downtimeStartsAt,
        downtimeEndsAt,
      })
      return {
        preview: {
          ...body,
          scheduledAt: formatAssistantInstant(scheduleBody.scheduledAt, timeZone),
          downtimeStartsAt: formatAssistantInstant(scheduleBody.downtimeStartsAt, timeZone),
          downtimeEndsAt: formatAssistantInstant(scheduleBody.downtimeEndsAt, timeZone),
          timezone: timeZone,
        },
        execute: async (meta) => {
          const created = asRecord(await createWorkOrderDraft(ctx, body, meta))
          const createdId = typeof created.id === 'string' ? created.id : ''
          if (!createdId) throw invalidField('id', 'The work order was created without an id.')
          try {
            const scheduled = asRecord(await scheduleWorkOrder(ctx, createdId, scheduleBody, meta))
            return {
              id: scheduled.id,
              documentNumber: scheduled.documentNumber,
              status: scheduled.status,
              vehiclePlate: scheduled.vehiclePlate,
              serviceType: scheduled.serviceType,
              estimatedCost: scheduled.estimatedCost,
              scheduledAt: scheduled.scheduledAt,
              downtimeStartsAt: scheduled.downtimeStartsAt,
              downtimeEndsAt: scheduled.downtimeEndsAt,
              timezone: timeZone,
              scheduledAtLocal: formatAssistantInstant(
                typeof scheduled.scheduledAt === 'string' ? scheduled.scheduledAt : scheduledAt,
                timeZone,
              ),
            }
          } catch (error) {
            const reason = error instanceof Error ? error.message : 'Scheduling failed.'
            throw invalidField(
              'scheduledAt',
              `Work order ${String(created.documentNumber ?? createdId)} was created but not scheduled. ${reason}`,
            )
          }
        },
      }
    }
    case 'create_addon': {
      const body = createAddonBodySchema.parse({
        organizationId,
        name: textArg(args, 'name'),
        category: lowerEnum(textArg(args, 'category')),
        chargeType: lowerEnum(textArg(args, 'chargeType')),
        dailyFee: numberArg(args, 'dailyFee'),
        weeklyFee: numberArg(args, 'weeklyFee'),
        monthlyFee: numberArg(args, 'monthlyFee'),
        vehicleTypes: Array.isArray(args.vehicleTypes) ? args.vehicleTypes : undefined,
        showOnContract: boolArg(args, 'showOnContract') ?? true,
      })
      return {
        preview: body,
        execute: async () => {
          const created = await addAddon(ctx, body)
          return { id: created.id, code: created.code, name: created.name, category: created.category, status: created.status }
        },
      }
    }
    default:
      throw new Error(`Unknown write ${name}.`)
  }
}
