import { ZodError } from 'zod'
import { PERMISSIONS } from '../../../constants/permissions.js'
import { AppError } from '../../../exceptions/AppError.js'
import type { AccessContext, RequestMeta } from '../../../types/access.js'
import { invalidField } from '../../../utils/httpErrors.js'
import { createAddonBodySchema } from '../../../validations/addon.validation.js'
import {
  createBookingBodySchema,
  updateBookingBodySchema,
} from '../../../validations/booking.validation.js'
import { objectIdSchema } from '../../../validations/common.validation.js'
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
} from '../../../validations/procurement.validation.js'
import {
  createVehicleBodySchema,
  updateVehicleBodySchema,
} from '../../../validations/vehicle.validation.js'
import { addAddon, listAddonDirectory } from '../../addons/addon.service.js'
import { assertPermission } from '../../authorization/authorization.service.js'
import { createDraft as createBookingDraft, getBooking, updateDraft as updateBookingDraft } from '../../bookings/booking.service.js'
import { listBranchDirectory } from '../../branches/branch.service.js'
import { createDraft as createContractDraft, getContract } from '../../contracts/contract.service.js'
import { addCustomer, changeCustomer, getCustomer, listCustomerDirectory } from '../../customers/customer.service.js'
import { createInvoiceDraft, getInvoice } from '../../finance/invoice.service.js'
import { createPayment, getPayment } from '../../finance/payment.service.js'
import { createEmployee, getEmployee, listEmployeeDirectory, updateEmployeeProfile } from '../../hr/employee.service.js'
import { createExpenseDraft } from '../../procurement/expense.service.js'
import { createVendor, listVendorDirectory } from '../../procurement/vendor.service.js'
import { createWorkOrderDraft } from '../../procurement/work-order.service.js'
import { addVehicle, changeVehicle, getVehicle, listVehicleDirectory } from '../../vehicles/vehicle.service.js'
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
): Promise<Record<string, unknown>> {
  const vatMode = lowerEnum(textArg(args, 'vatMode'))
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

function isoNow() {
  return new Date().toISOString()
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
      const body = createBookingBodySchema.parse({
        organizationId,
        customerId: textArg(args, 'customerId'),
        vehicleId: textArg(args, 'vehicleId'),
        startsAt: textArg(args, 'startsAt'),
        endsAt: textArg(args, 'endsAt'),
        emirate: textArg(args, 'emirate'),
        returnBranchId: textArg(args, 'returnBranchId'),
        unitAmount: textArg(args, 'unitAmount'),
        notes: textArg(args, 'notes'),
      })
      return {
        preview: body,
        execute: async (meta) => {
          const created = await createBookingDraft(ctx, body, meta)
          return {
            id: created.id,
            bookingNumber: created.bookingNumber,
            status: created.status,
            customerDisplayName: created.customerDisplayName,
            vehiclePlate: created.vehiclePlate,
            startsAt: created.startsAt,
            endsAt: created.endsAt,
          }
        },
      }
    }
    case 'update_booking': {
      assertPermission(ctx, PERMISSIONS.BOOKING_UPDATE)
      const id = idArg(args)
      const current = await getBooking(ctx, id)
      const body = updateBookingBodySchema.parse({
        ...(textArg(args, 'startsAt') ? { startsAt: textArg(args, 'startsAt') } : {}),
        ...(textArg(args, 'endsAt') ? { endsAt: textArg(args, 'endsAt') } : {}),
        ...(textArg(args, 'vehicleId') ? { vehicleId: textArg(args, 'vehicleId') } : {}),
        ...(textArg(args, 'notes') ? { notes: textArg(args, 'notes') } : {}),
        ...(textArg(args, 'emirate') ? { emirate: textArg(args, 'emirate') } : {}),
      })
      return {
        preview: { id, before: { startsAt: current.startsAt, endsAt: current.endsAt, vehiclePlate: current.vehiclePlate }, after: body },
        execute: async (meta) => {
          const updated = await updateBookingDraft(ctx, id, body, meta)
          return { id: updated.id, bookingNumber: updated.bookingNumber, status: updated.status, startsAt: updated.startsAt, endsAt: updated.endsAt }
        },
      }
    }
    case 'create_contract': {
      assertPermission(ctx, PERMISSIONS.CONTRACT_CREATE)
      const details = await contractDetailsFromArgs(ctx, organizationId, args)
      const body = createContractBodySchema.parse({
        organizationId,
        type: lowerEnum(textArg(args, 'type')) ?? 'b2c',
        customerId: textArg(args, 'customerId'),
        vehicleId: textArg(args, 'vehicleId'),
        startsAt: textArg(args, 'startsAt'),
        endsAt: textArg(args, 'endsAt'),
        notes: textArg(args, 'notes'),
        details,
        createKey: textArg(args, 'createKey') ?? `asst-${Date.now()}`,
      })
      return {
        preview: body,
        execute: async (meta) => {
          const created = await createContractDraft(ctx, body, meta)
          const detail = asRecord(created)
          return {
            id: detail.id,
            contractNumber: detail.contractNumber,
            status: detail.status,
            type: detail.type,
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
      return {
        preview: body,
        execute: async (meta) => {
          const created = asRecord(await createWorkOrderDraft(ctx, body, meta))
          return { id: created.id, documentNumber: created.documentNumber, status: created.status, vehiclePlate: created.vehiclePlate }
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
