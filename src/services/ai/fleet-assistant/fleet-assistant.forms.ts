import type { AccessContext } from '../../../types/access.js'
import { objectIdSchema } from '../../../validations/common.validation.js'
import { listCustomerDirectory } from '../../customers/customer.service.js'
import { listEmployeeDirectory } from '../../hr/employee.service.js'
import { listDepartmentDirectory } from '../../hr/department.service.js'
import { listInvoiceDirectory } from '../../finance/invoice.service.js'
import { listVendorDirectory } from '../../procurement/vendor.service.js'
import { listExpenseCategoryDirectory } from '../../procurement/expense.service.js'
import { listVehicleDirectory } from '../../vehicles/vehicle.service.js'
import { listBranchDirectory } from '../../branches/branch.service.js'
import { listContractDirectory } from '../../contracts/contract.service.js'
import { getBooking, listBookingDirectory } from '../../bookings/booking.service.js'
import { listAddonDirectory } from '../../addons/addon.service.js'
import { assistantTimeZoneForVehicle, assistantWallClock } from './fleet-assistant.time.js'
import {
  FLEET_ASSISTANT_MODULE_SCHEMAS,
  type FleetAssistantField,
} from './fleet-assistant.catalog.js'
import {
  FLEET_ASSISTANT_CONTRACT_TYPES,
  fleetAssistantContractCustomerType,
  fleetAssistantContractFields,
} from './fleet-assistant.contract-form.js'
import { isWriteTool, type FleetAssistantWriteTool } from './fleet-assistant.model.js'

export type FleetAssistantFormOption = { value: string; label: string }

export type FleetAssistantFormField = {
  name: string
  label: string
  required: boolean
  type: 'text' | 'number' | 'email' | 'phone' | 'money' | 'datetime' | 'textarea' | 'select' | 'multiselect'
  options?: FleetAssistantFormOption[]
  hint?: string
}

export type FleetAssistantPendingForm = {
  name: FleetAssistantWriteTool
  title: string
  submitLabel: string
  fields: FleetAssistantFormField[]
  values: Record<string, string>
  error?: string
  fieldSets?: Record<string, FleetAssistantFormField[]>
}

const LABELS: Record<string, string> = {
  id: 'Record',
  branchId: 'Branch',
  type: 'Type',
  firstName: 'First name',
  lastName: 'Last name',
  legalName: 'Legal name',
  displayName: 'Display name',
  email: 'Email',
  phone: 'Phone',
  tradeName: 'Trade name',
  notes: 'Notes',
  reason: 'Reason',
  plateNumber: 'Plate number',
  make: 'Make',
  model: 'Model',
  year: 'Year',
  category: 'Category',
  transmission: 'Transmission',
  fuelType: 'Fuel type',
  seatingCapacity: 'Seating capacity',
  ownershipType: 'Ownership type',
  vin: 'VIN',
  color: 'Color',
  mileageKm: 'Mileage (km)',
  customerId: 'Customer',
  vehicleId: 'Vehicle',
  startsAt: 'Pickup',
  endsAt: 'Return',
  emirate: 'Emirate',
  returnBranchId: 'Return branch',
  unitAmount: 'Unit amount',
  jobTitle: 'Job title',
  departmentId: 'Department',
  employeeCategory: 'Employee category',
  employmentType: 'Employment type',
  workEmail: 'Work email',
  workPhone: 'Work phone',
  documentDate: 'Invoice date',
  dueDate: 'Due date',
  contractId: 'Contract',
  lineDescription: 'Line description',
  lineQuantity: 'Quantity',
  lineUnitPrice: 'Unit price',
  amount: 'Amount',
  method: 'Payment method',
  paymentDate: 'Payment date',
  invoiceId: 'Invoice',
  name: 'Name',
  vendorType: 'Supplier type',
  categoryCode: 'Expense type',
  expenseDate: 'Expense date',
  description: 'Description',
  vendorId: 'Supplier',
  serviceType: 'Service type',
  priority: 'Priority',
  estimatedCost: 'Estimated cost',
  scheduledAt: 'Scheduled date and time',
  downtimeEndsAt: 'Downtime end',
  chargeType: 'Charge type',
  dailyRate: 'Daily rate',
  rentalPeriod: 'Rental period',
  vatMode: 'VAT',
  addonCodes: 'Add-ons',
  driverName: 'Driver name',
  authorizedContactName: 'Authorized contact',
  businessName: 'Business name',
  billingArrangement: 'Billing arrangement',
  lpoNumber: 'Purchase order reference',
  billingBasis: 'Billing basis',
  paymentTerms: 'Payment terms',
  historicalContractNumber: 'Historical contract reference',
  lenderName: 'Lender or supplier',
  borrowCost: 'Borrow cost',
  terms: 'Borrowing terms',
  nrcReason: 'Reason for non-revenue usage',
  staffDriverEmployeeId: 'Staff driver',
  staffDriverName: 'Staff driver name',
  due_on_receipt: 'Due on receipt',
  net_15: 'Net 15',
  net_30: 'Net 30',
  net_45: 'Net 45',
  net_60: 'Net 60',
  ac_not_working: 'AC not working',
  accident: 'Accident',
  break_down: 'Break down',
  customer_not_satisfied: 'Customer not satisfied',
  impounding: 'Impounding',
  mechanical: 'Mechanical',
  oil_change: 'Oil change',
  passing: 'Passing',
  replacement: 'Replacement',
  self_drive: 'Self drive',
  starting_problem: 'Starting problem',
  transfer_to_sharjah: 'Transfer to Sharjah',
  dailyFee: 'Daily fee',
  weeklyFee: 'Weekly fee',
  monthlyFee: 'Monthly fee',
  vehicleTypes: 'Vehicle types',
  showOnContract: 'Show on contracts',
}

const UPDATE_FIELDS: Partial<Record<FleetAssistantWriteTool, FleetAssistantField[]>> = {
  update_customer: [
    { name: 'id', required: true, type: 'id' },
    { name: 'displayName', required: false, type: 'text' },
    { name: 'phone', required: false, type: 'phone' },
    { name: 'email', required: false, type: 'email' },
    { name: 'notes', required: false, type: 'text' },
  ],
  update_vehicle: [
    { name: 'id', required: true, type: 'id' },
    { name: 'plateNumber', required: false, type: 'text' },
    { name: 'color', required: false, type: 'text' },
    { name: 'mileageKm', required: false, type: 'number' },
    { name: 'notes', required: false, type: 'text' },
  ],
  update_booking: [
    { name: 'id', required: true, type: 'id' },
    { name: 'startsAt', required: false, type: 'datetime', note: 'Local pickup date and time in the vehicle branch timezone.' },
    { name: 'endsAt', required: false, type: 'datetime', note: 'Local return date and time in the vehicle branch timezone.' },
    { name: 'vehicleId', required: false, type: 'id' },
    { name: 'emirate', required: false, type: 'text' },
    { name: 'notes', required: false, type: 'text' },
  ],
  confirm_booking: [
    { name: 'id', required: true, type: 'id', note: 'The draft or hold booking to confirm. Creating a booking saves a draft and does not confirm it.' },
  ],
  cancel_booking: [
    { name: 'id', required: true, type: 'id' },
    { name: 'reason', required: true, type: 'text', note: 'The booking service requires a cancellation reason.' },
  ],
  update_employee: [
    { name: 'id', required: true, type: 'id' },
    { name: 'firstName', required: false, type: 'text' },
    { name: 'lastName', required: false, type: 'text' },
    { name: 'jobTitle', required: false, type: 'text' },
    { name: 'workPhone', required: false, type: 'phone' },
    { name: 'workEmail', required: false, type: 'email' },
    { name: 'departmentId', required: false, type: 'id' },
    { name: 'notes', required: false, type: 'text' },
  ],
}

const CREATE_INTENTS: Array<{ name: FleetAssistantWriteTool; pattern: RegExp }> = [
  { name: 'create_contract', pattern: /\b((add|create)\b.{0,60}\b((lpo|b2b|b2c|borrow|draft|non[- ]?revenue|old)\s+)?contracts?|new contract|lpo contract)\b|عقد جديد/i },
  { name: 'create_booking', pattern: /\b((add|create)\b.{0,40}\bbookings?|new booking)\b|حجز جديد/i },
  { name: 'create_work_order', pattern: /\b((add|create|schedule)\b.{0,60}\b(work orders?|maintenance|service jobs?)|new work order|schedule.{0,40}(maintenance|service))\b/i },
  { name: 'create_vehicle', pattern: /\b((add|create|register)\s+(a\s+|an\s+|new\s+)?(vehicle|car)s?|new (vehicle|car)|add new vehicle)\b|أضف.{0,20}(مركبة|سيارة)|مركبة جديدة/i },
  { name: 'create_customer', pattern: /\b((add|create|register)\s+(a\s+|an\s+|new\s+)?customers?|new customer)\b|عميل جديد/i },
  { name: 'create_employee', pattern: /\b((add|create|register)\s+(a\s+|an\s+|new\s+)?(employees?|drivers?|staff)|new (employee|driver))\b|موظف جديد|سائق جديد/i },
  { name: 'create_invoice', pattern: /\b((add|create)\b.{0,40}\binvoices?|new invoice)\b|فاتورة جديدة/i },
  { name: 'create_payment', pattern: /\b((add|create|record)\b.{0,40}\bpayments?|new payment)\b|دفعة جديدة/i },
  { name: 'create_vendor', pattern: /\b((add|create|register)\b.{0,40}\b(vendors?|suppliers?)|new (vendor|supplier))\b|مورد جديد/i },
  { name: 'create_expense', pattern: /\b((add|create)\b.{0,40}\bexpenses?|new expense)\b|مصروف جديد/i },
  { name: 'create_addon', pattern: /\b((add|create)\b.{0,40}\badd-?ons?|new add-?on)\b|إضافة جديدة/i },
]

const UPDATE_INTENTS: Array<{ name: FleetAssistantWriteTool; pattern: RegExp }> = [
  { name: 'update_customer', pattern: /\b(update|change|edit)\b.{0,40}\bcustomer\b/i },
  { name: 'update_vehicle', pattern: /\b(update|change|edit)\b.{0,40}\b(vehicle|car|mileage|plate)\b/i },
  { name: 'cancel_booking', pattern: /\b(cancel|void)\b.{0,40}\bbookings?\b|إلغاء.{0,20}حجز/i },
  { name: 'confirm_booking', pattern: /\bconfirm\b.{0,40}\bbookings?\b|تأكيد.{0,20}حجز/i },
  { name: 'update_booking', pattern: /\b(update|change|edit)\b.{0,40}\bbooking\b/i },
  { name: 'update_employee', pattern: /\b(update|change|edit)\b.{0,40}\b(employee|driver)\b/i },
]

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function itemsOf(page: unknown): Record<string, unknown>[] {
  const record = asRecord(page)
  return Array.isArray(record.items) ? record.items.map(asRecord) : []
}

function titleCase(value: string) {
  return value.replace(/[_-]+/g, ' ').replace(/\b\w/g, (char) => char.toUpperCase())
}

function fieldLabel(name: string) {
  return LABELS[name] ?? titleCase(name)
}

function inputType(field: FleetAssistantField): FleetAssistantFormField['type'] {
  if (field.options?.length || field.type === 'id' || field.type === 'enum' || field.type === 'boolean') return 'select'
  if (field.type === 'number') return 'number'
  if (field.type === 'email') return 'email'
  if (field.type === 'phone') return 'phone'
  if (field.type === 'money') return 'money'
  if (field.type === 'datetime') return 'datetime'
  if (field.name === 'notes' || field.name === 'description' || field.name === 'terms') return 'textarea'
  return 'text'
}

function lowerValue(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim().toLowerCase().replace(/[\s-]+/g, '_') : undefined
}

function schemaFields(write: FleetAssistantWriteTool, values: Record<string, unknown> = {}): FleetAssistantField[] {
  if (UPDATE_FIELDS[write]) return UPDATE_FIELDS[write] ?? []
  if (write === 'create_contract') return fleetAssistantContractFields(lowerValue(values.type))
  const module = FLEET_ASSISTANT_MODULE_SCHEMAS.find((row) => row.createTool === write)
  const fields = [...(module?.fields ?? [])]
  if (write === 'create_invoice') {
    return fields.flatMap((field) =>
      field.name === 'lines'
        ? [
            { name: 'lineDescription', required: true, type: 'text' },
            { name: 'lineQuantity', required: true, type: 'number' },
            { name: 'lineUnitPrice', required: true, type: 'money' },
          ]
        : [field],
    )
  }
  if (write === 'create_addon') {
    return fields.map((field) =>
      field.name === 'vehicleTypes' ? { ...field, type: 'text', note: 'Comma-separated vehicle types.' } : field,
    )
  }
  return fields
}

async function safeOptions(load: () => Promise<FleetAssistantFormOption[]>): Promise<FleetAssistantFormOption[]> {
  try {
    return await load()
  } catch {
    return []
  }
}

async function liveOptions(
  ctx: AccessContext,
  organizationId: string,
  write: FleetAssistantWriteTool,
  fieldName: string,
  contractType?: string,
): Promise<FleetAssistantFormOption[]> {
  if (fieldName === 'branchId' || fieldName === 'returnBranchId') {
    return safeOptions(async () =>
      itemsOf(await listBranchDirectory(ctx, { organizationId, page: 1, limit: 50 })).map((row) => ({
        value: String(row.id),
        label: String(row.name ?? row.code ?? row.id),
      })),
    )
  }
  if (fieldName === 'customerId' || (fieldName === 'id' && write === 'update_customer')) {
    const customerType = write === 'create_contract' ? fleetAssistantContractCustomerType(contractType) : undefined
    return safeOptions(async () =>
      itemsOf(
        await listCustomerDirectory(ctx, {
          organizationId,
          page: 1,
          limit: 50,
          ...(customerType ? { type: customerType.toUpperCase() as 'INDIVIDUAL' | 'CORPORATE' } : {}),
        }),
      ).map((row) => ({
        value: String(row.id),
        label: `${String(row.displayName ?? 'Customer')}${row.customerNumber ? ` · ${String(row.customerNumber)}` : ''}`,
      })),
    )
  }
  if (fieldName === 'vehicleId' || (fieldName === 'id' && write === 'update_vehicle')) {
    return safeOptions(async () =>
      itemsOf(
        await listVehicleDirectory(ctx, {
          organizationId,
          page: 1,
          limit: 50,
          ...(contractType === 'borrow' ? { ownershipType: 'BORROWED' as const } : {}),
        }),
      ).map((row) => ({
        value: String(row.id),
        label: `${String(row.plateNumber ?? 'Vehicle')} · ${String(row.make ?? '')} ${String(row.model ?? '')}`.trim(),
      })),
    )
  }
  if (fieldName === 'staffDriverEmployeeId') {
    return safeOptions(async () =>
      itemsOf(
        await listEmployeeDirectory(ctx, {
          organizationId,
          page: 1,
          pageSize: 50,
          employeeCategory: 'driver',
          status: 'active',
        }),
      ).map((row) => ({
        value: String(row.id),
        label: `${String(row.firstName ?? '')} ${String(row.lastName ?? '')}`.trim() || String(row.employeeNumber ?? row.id),
      })),
    )
  }
  if (fieldName === 'departmentId') {
    return safeOptions(async () =>
      itemsOf(await listDepartmentDirectory(ctx, { organizationId, page: 1, limit: 50 })).map((row) => ({
        value: String(row.id),
        label: String(row.name ?? row.code ?? row.id),
      })),
    )
  }
  if (fieldName === 'id' && write === 'update_employee') {
    return safeOptions(async () =>
      itemsOf(await listEmployeeDirectory(ctx, { organizationId, page: 1, pageSize: 50 })).map((row) => ({
        value: String(row.id),
        label: `${String(row.firstName ?? '')} ${String(row.lastName ?? '')}`.trim() || String(row.employeeNumber ?? row.id),
      })),
    )
  }
  if (fieldName === 'id' && (write === 'update_booking' || write === 'cancel_booking' || write === 'confirm_booking')) {
    return safeOptions(async () =>
      itemsOf(await listBookingDirectory(ctx, { organizationId, page: 1, limit: 100 })).map((row) => ({
        value: String(row.id),
        label: `${String(row.bookingNumber ?? row.id)} · ${String(row.customerDisplayName ?? '')} · ${String(row.status ?? '')}`.trim(),
      })),
    )
  }
  if (fieldName === 'vendorId') {
    return safeOptions(async () =>
      itemsOf(await listVendorDirectory(ctx, { organizationId, page: 1, limit: 50 })).map((row) => ({
        value: String(row.id),
        label: String(row.name ?? row.vendorCode ?? row.id),
      })),
    )
  }
  if (fieldName === 'invoiceId') {
    return safeOptions(async () =>
      itemsOf(await listInvoiceDirectory(ctx, { organizationId, page: 1, limit: 50 })).map((row) => ({
        value: String(row.id),
        label: `${String(row.documentNumber ?? row.id)} · ${String(row.customerName ?? '')}`.trim(),
      })),
    )
  }
  if (fieldName === 'contractId') {
    return safeOptions(async () =>
      itemsOf(await listContractDirectory(ctx, { organizationId, page: 1, limit: 50 })).map((row) => ({
        value: String(row.id),
        label: String(row.contractNumber ?? row.id),
      })),
    )
  }
  if (fieldName === 'addonCodes') {
    return safeOptions(async () =>
      itemsOf(
        await listAddonDirectory(ctx, {
          organizationId,
          page: 1,
          limit: 100,
          status: 'active',
          showOnContract: true,
        }),
      ).map((row) => {
        const fee = row.dailyFee ?? row.defaultFee
        const name = String(row.name ?? row.code ?? row.id)
        return {
          value: String(row.code ?? row.id),
          label: fee !== undefined && fee !== null && String(fee) !== '' ? `${name} · ${String(fee)}` : name,
        }
      }),
    )
  }
  if (fieldName === 'categoryCode') {
    return safeOptions(async () =>
      (await listExpenseCategoryDirectory(ctx, organizationId)).map((row) => ({
        value: row.code,
        label: row.name,
      })),
    )
  }
  return []
}

export function detectFleetAssistantFormIntent(text: string): FleetAssistantWriteTool | null {
  const value = text.trim()
  if (!value) return null
  if (/\b(how|where|what is|explain)\b|كيف|أين/i.test(value)) return null
  if (/\b(cancel|void)\b.{0,40}\bbookings?\b|إلغاء.{0,20}حجز/i.test(value)) {
    return 'cancel_booking'
  }
  if (/\bconfirm\b.{0,40}\bbookings?\b|تأكيد.{0,20}حجز/i.test(value) && !/\b(create|add|new)\b.{0,40}\bbookings?\b/i.test(value)) {
    return 'confirm_booking'
  }
  if (/\b(add|create)\b.{0,60}\b((lpo|b2b|b2c|borrow|draft|non[- ]?revenue|old)\s+)?contracts?\b/i.test(value)) {
    return 'create_contract'
  }
  for (const intent of CREATE_INTENTS) {
    if (intent.pattern.test(value)) return intent.name
  }
  for (const intent of UPDATE_INTENTS) {
    if (intent.pattern.test(value)) return intent.name
  }
  return null
}

const MONTHS: Record<string, string> = {
  january: '01',
  february: '02',
  march: '03',
  april: '04',
  may: '05',
  june: '06',
  july: '07',
  august: '08',
  september: '09',
  october: '10',
  november: '11',
  december: '12',
}

function pad(value: string) {
  return value.padStart(2, '0')
}

function localDateTime(year: string, month: string, day: string, time: string) {
  return `${year}-${month}-${pad(day)}T${time}`
}

function parseNamedDate(text: string, fallbackYear?: string): string | undefined {
  const named = text.match(
    /\b(january|february|march|april|may|june|july|august|september|october|november|december)\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?\b/i,
  )
  if (!named) return undefined
  const year = named[3] ?? fallbackYear
  if (!year) return undefined
  return localDateTime(year, MONTHS[named[1].toLowerCase()] ?? '01', named[2], '10:00')
}

export function extractFleetAssistantFormHints(
  text: string,
  intent: FleetAssistantWriteTool,
): Record<string, unknown> {
  if (intent === 'cancel_booking' || intent === 'confirm_booking') {
    const values: Record<string, unknown> = intent === 'cancel_booking' ? { reason: 'Cancelled from the fleet assistant' } : {}
    const bookingNumber = text.match(/\bBK-\d+\b/i)
    if (bookingNumber?.[0]) values.bookingNumber = bookingNumber[0].toUpperCase()
    return values
  }
  if (intent !== 'create_contract') return {}
  const values: Record<string, unknown> = {}
  const lower = text.toLowerCase()
  if (/\blpo\b/.test(lower)) values.type = 'lpo'
  else if (/\bdraft b2b\b/.test(lower)) values.type = 'draft_b2b'
  else if (/\bdraft b2c\b/.test(lower)) values.type = 'draft_b2c'
  else if (/\bb2b\b/.test(lower)) values.type = 'b2b'
  else if (/\bb2c\b/.test(lower)) values.type = 'b2c'
  else if (/\bborrow\b/.test(lower)) values.type = 'borrow'
  else if (/\bold contract\b/.test(lower)) values.type = 'old_contract'
  else if (/\bnon[- ]?revenue\b/.test(lower)) values.type = 'non_revenue'

  const lpoNumber = text.match(/\blpo\s+number\s*[:#-]?\s*([A-Z0-9][A-Z0-9-]{2,})/i)
  if (lpoNumber?.[1]) values.lpoNumber = lpoNumber[1]

  const daily = text.match(/\b(?:aed|usd|sar)?\s*(\d+(?:\.\d{1,2})?)\s*(?:aed)?\s*daily\b/i)
    ?? text.match(/\bdaily\s*(?:rate|rent)?\s*(?:of\s*)?(?:aed|usd|sar)?\s*(\d+(?:\.\d{1,2})?)/i)
  if (daily?.[1]) values.dailyRate = daily[1]
  if (/\bdaily\b/i.test(text)) {
    values.rentalPeriod = 'daily'
    values.billingBasis = 'daily'
  }

  const range = text.match(
    /\b(january|february|march|april|may|june|july|august|september|october|november|december)\s+(\d{1,2})(?:st|nd|rd|th)?\s+(?:to|-|until)\s+(?:(january|february|march|april|may|june|july|august|september|october|november|december)\s+)?(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?\b/i,
  )
  if (range) {
    const year = range[5] ?? String(new Date().getFullYear())
    const startMonth = MONTHS[range[1].toLowerCase()] ?? '01'
    const endMonth = MONTHS[(range[3] ?? range[1]).toLowerCase()] ?? startMonth
    values.startsAt = localDateTime(year, startMonth, range[2], '10:00')
    values.endsAt = localDateTime(year, endMonth, range[4], '18:00')
  } else {
    const single = parseNamedDate(text)
    if (single) values.startsAt = single
  }

  const customer = text.match(/\bfor\s+(.+?)\s+and\s+vehicle\b/i) ?? text.match(/\bfor\s+([^,]+?)(?:,|$)/i)
  if (customer?.[1]) values.customerName = customer[1].trim()

  const plate = text.match(/\bvehicle\s+([A-Z0-9][A-Z0-9 -]{2,20})\b/i)
  if (plate?.[1]) values.vehiclePlate = plate[1].replace(/,.*$/, '').trim()

  return values
}

async function uniqueDirectoryMatch(
  rows: Record<string, unknown>[],
  predicate: (row: Record<string, unknown>) => boolean,
) {
  const matches = rows.filter(predicate)
  return matches.length === 1 ? matches[0] : undefined
}

export async function resolveFleetAssistantFormHints(
  ctx: AccessContext,
  organizationId: string,
  intent: FleetAssistantWriteTool,
  hints: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  if (intent === 'cancel_booking' || intent === 'confirm_booking') {
    const next = { ...hints }
    const bookingNumber = typeof hints.bookingNumber === 'string' ? hints.bookingNumber.trim() : ''
    const givenId = typeof hints.id === 'string' ? hints.id.trim() : ''
    if (givenId && !bookingNumber) return next
    if (!bookingNumber) return next
    const page = await listBookingDirectory(ctx, { organizationId, page: 1, limit: 20, search: bookingNumber })
    const match = itemsOf(page).find((row) => String(row.bookingNumber ?? '').toLowerCase() === bookingNumber.toLowerCase())
    if (typeof match?.id === 'string') next.id = match.id
    return next
  }
  if (intent !== 'create_contract') return hints
  const next = { ...hints }
  const customerName = typeof hints.customerName === 'string' ? hints.customerName.trim() : ''
  const vehiclePlate = typeof hints.vehiclePlate === 'string' ? hints.vehiclePlate.trim() : ''
  if (customerName && !hints.customerId) {
    const page = await listCustomerDirectory(ctx, { organizationId, page: 1, limit: 50, search: customerName })
    const match = await uniqueDirectoryMatch(itemsOf(page), (row) => {
      const name = String(row.displayName ?? '').toLowerCase()
      return name === customerName.toLowerCase() || name.includes(customerName.toLowerCase())
    })
    if (typeof match?.id === 'string') next.customerId = match.id
  }
  if (vehiclePlate && !hints.vehicleId) {
    const page = await listVehicleDirectory(ctx, { organizationId, page: 1, limit: 50, search: vehiclePlate })
    const needle = vehiclePlate.replace(/\s+/g, '').toLowerCase()
    const match = await uniqueDirectoryMatch(itemsOf(page), (row) =>
      String(row.plateNumber ?? '')
        .replace(/\s+/g, '')
        .toLowerCase() === needle,
    )
    if (typeof match?.id === 'string') next.vehicleId = match.id
  }
  return next
}

async function buildFormFields(
  ctx: AccessContext,
  organizationId: string,
  name: FleetAssistantWriteTool,
  fields: FleetAssistantField[],
  contractType?: string,
): Promise<FleetAssistantFormField[]> {
  const built: FleetAssistantFormField[] = []
  for (const field of fields) {
    const optionsFromCatalog = field.options?.map((option) => ({
      value: option,
      label: titleCase(option),
    }))
    const options =
      field.name === 'showOnContract'
        ? [
            { value: 'true', label: 'Yes' },
            { value: 'false', label: 'No' },
          ]
        : optionsFromCatalog?.length
          ? optionsFromCatalog
          : await liveOptions(ctx, organizationId, name, field.name, contractType)
    const multi = field.name === 'addonCodes' || field.type === 'multiselect'
    built.push({
      name: field.name,
      label: fieldLabel(field.name),
      required: field.required,
      type: multi ? 'multiselect' : options.length ? 'select' : inputType(field),
      options: options.length
        ? multi
          ? options
          : [{ value: '', label: 'Choose…' }, ...options]
        : undefined,
      hint: field.note,
    })
  }
  return built
}

function collectFormValues(fields: FleetAssistantFormField[], values: Record<string, unknown>, timeZone: string) {
  const nextValues: Record<string, string> = {}
  for (const field of fields) {
    const raw = values[field.name]
    if (raw === undefined || raw === null) continue
    const text = Array.isArray(raw) ? raw.map(String).join(', ') : String(raw)
    nextValues[field.name] = field.type === 'datetime' ? (assistantWallClock(text, timeZone) ?? text) : text
  }
  return nextValues
}

async function formTimeZone(ctx: AccessContext, name: FleetAssistantWriteTool, values: Record<string, unknown>): Promise<string> {
  const bookingId = typeof values.id === 'string' ? values.id : ''
  if ((name === 'update_booking' || name === 'cancel_booking' || name === 'confirm_booking') && objectIdSchema.safeParse(bookingId).success) {
    try {
      const booking = await getBooking(ctx, bookingId)
      return assistantTimeZoneForVehicle(ctx, booking.vehicleId, booking.timezone)
    } catch {
      /* Fall through to the vehicle or fleet default. */
    }
  }
  const vehicleId = typeof values.vehicleId === 'string' ? values.vehicleId : undefined
  if (vehicleId && objectIdSchema.safeParse(vehicleId).success) {
    return assistantTimeZoneForVehicle(ctx, vehicleId)
  }
  return assistantTimeZoneForVehicle(ctx)
}

function withTimeZoneHints(fields: FleetAssistantFormField[], timeZone: string): FleetAssistantFormField[] {
  return fields.map((field) => {
    if (field.type !== 'datetime') return field
    const hint = field.hint?.includes(timeZone) ? field.hint : [field.hint, `Use the branch clock (${timeZone}).`].filter(Boolean).join(' ')
    return { ...field, hint }
  })
}

export async function buildFleetAssistantForm(
  ctx: AccessContext,
  organizationId: string,
  name: FleetAssistantWriteTool,
  values: Record<string, unknown> = {},
  error?: string,
): Promise<FleetAssistantPendingForm> {
  const contractType = name === 'create_contract' ? lowerValue(values.type) : undefined
  const timeZone = await formTimeZone(ctx, name, values)
  const built = withTimeZoneHints(
    await buildFormFields(ctx, organizationId, name, schemaFields(name, values), contractType),
    timeZone,
  )
  const fieldSets =
    name === 'create_contract'
      ? Object.fromEntries(
          await Promise.all(
            FLEET_ASSISTANT_CONTRACT_TYPES.map(async (type) => [
              type,
              withTimeZoneHints(
                await buildFormFields(ctx, organizationId, name, fleetAssistantContractFields(type), type),
                timeZone,
              ),
            ]),
          ),
        )
      : undefined
  const valueFields = fieldSets ? Object.values(fieldSets).flat() : built
  const nextValues = collectFormValues(valueFields, values, timeZone)
  if (typeof values.type === 'string' && values.type.trim()) nextValues.type = lowerValue(values.type) ?? values.type.trim()

  const creating = name.startsWith('create_')
  const cancelling = name.startsWith('cancel_')
  const confirming = name.startsWith('confirm_')
  return {
    name,
    title: creating
      ? `Add ${fieldLabel(name.replace('create_', ''))}`
      : cancelling
        ? `Cancel ${fieldLabel(name.replace('cancel_', ''))}`
        : confirming
          ? `Confirm ${fieldLabel(name.replace('confirm_', ''))}`
          : `Update ${fieldLabel(name.replace('update_', ''))}`,
    submitLabel: 'Continue',
    fields: built,
    values: nextValues,
    error,
    ...(fieldSets ? { fieldSets } : {}),
  }
}

function toIso(value: string): string {
  if (!value) return value
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(value)) return value.slice(0, 16)
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return new Date(`${value}T00:00:00.000Z`).toISOString()
  return value
}

export function normalizeFleetAssistantFormValues(
  name: FleetAssistantWriteTool,
  values: Record<string, unknown>,
): Record<string, unknown> {
  const next: Record<string, unknown> = {}
  for (const [key, raw] of Object.entries(values)) {
    if (raw === undefined || raw === null) continue
    const value = typeof raw === 'string' ? raw.trim() : raw
    if (value === '') continue
    next[key] = value
  }

  for (const key of [
    'startsAt',
    'endsAt',
    'documentDate',
    'dueDate',
    'paymentDate',
    'expenseDate',
    'scheduledAt',
    'downtimeStartsAt',
    'downtimeEndsAt',
  ]) {
    if (typeof next[key] === 'string') next[key] = toIso(next[key])
  }
  for (const key of [
    'year',
    'seatingCapacity',
    'mileageKm',
    'lineQuantity',
    'lineUnitPrice',
    'amount',
    'unitAmount',
    'estimatedCost',
    'dailyFee',
    'weeklyFee',
    'monthlyFee',
    'dailyRate',
    'borrowCost',
  ]) {
    if (typeof next[key] === 'string' && next[key] !== '') next[key] = Number(next[key])
  }
  if (typeof next.showOnContract === 'string') next.showOnContract = next.showOnContract === 'true'
  if (typeof next.vehicleTypes === 'string') {
    next.vehicleTypes = next.vehicleTypes
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean)
  }
  if (typeof next.addonCodes === 'string') {
    next.addonCodes = next.addonCodes
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean)
  }
  if (name === 'create_invoice') {
    next.lines = [
      {
        description: next.lineDescription,
        quantity: next.lineQuantity ?? 1,
        unitPrice: next.lineUnitPrice,
      },
    ]
  }
  return next
}

export function summarizeFleetAssistantForm(
  name: FleetAssistantWriteTool,
  values: Record<string, unknown>,
  fields: FleetAssistantFormField[] = [],
) {
  const allowed = new Set(fields.map((row) => row.name))
  const lines = Object.entries(values)
    .filter(([key, value]) => value !== undefined && value !== null && value !== '' && (allowed.size === 0 || allowed.has(key)))
    .map(([key, value]) => {
      const field = fields.find((row) => row.name === key)
      const option = field?.options?.find((row) => row.value === String(value))
      const display = Array.isArray(value)
        ? value
            .map((item) => field?.options?.find((row) => row.value.toUpperCase() === String(item).toUpperCase())?.label ?? String(item))
            .join(', ')
        : option?.label || String(value)
      return `${fieldLabel(key)}: ${display}`
    })
  const verb = name.startsWith('create_') ? 'Create' : name.startsWith('cancel_') ? 'Cancel' : name.startsWith('confirm_') ? 'Confirm' : 'Update'
  return `${verb} ${name.replace(/^(create|update|cancel|confirm)_/, '').replace(/_/g, ' ')}\n${lines.join('\n')}`
}

export function isAssistantFormWrite(name: string): name is FleetAssistantWriteTool {
  return isWriteTool(name)
}

export function isObjectId(value: string) {
  return objectIdSchema.safeParse(value).success
}
