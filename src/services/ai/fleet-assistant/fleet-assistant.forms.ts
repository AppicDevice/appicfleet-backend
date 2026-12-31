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
import { listBookingDirectory } from '../../bookings/booking.service.js'
import { listAddonDirectory } from '../../addons/addon.service.js'
import {
  FLEET_ASSISTANT_MODULE_SCHEMAS,
  type FleetAssistantField,
} from './fleet-assistant.catalog.js'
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
  chargeType: 'Charge type',
  dailyRate: 'Daily rate',
  rentalPeriod: 'Rental period',
  vatMode: 'VAT',
  addonCodes: 'Add-ons',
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
    { name: 'startsAt', required: false, type: 'datetime' },
    { name: 'endsAt', required: false, type: 'datetime' },
    { name: 'vehicleId', required: false, type: 'id' },
    { name: 'emirate', required: false, type: 'text' },
    { name: 'notes', required: false, type: 'text' },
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
  { name: 'create_vehicle', pattern: /\b((add|create|register)\b.{0,40}\b(vehicle|car)s?|new (vehicle|car)|add new vehicle)\b|أضف.{0,20}(مركبة|سيارة)|مركبة جديدة/i },
  { name: 'create_customer', pattern: /\b((add|create|register)\b.{0,40}\bcustomers?|new customer)\b|عميل جديد/i },
  { name: 'create_booking', pattern: /\b((add|create)\b.{0,40}\bbookings?|new booking)\b|حجز جديد/i },
  { name: 'create_contract', pattern: /\b((add|create)\b.{0,40}\bcontracts?|new contract)\b|عقد جديد/i },
  { name: 'create_employee', pattern: /\b((add|create|register)\b.{0,40}\b(employees?|drivers?|staff)|new (employee|driver))\b|موظف جديد|سائق جديد/i },
  { name: 'create_invoice', pattern: /\b((add|create)\b.{0,40}\binvoices?|new invoice)\b|فاتورة جديدة/i },
  { name: 'create_payment', pattern: /\b((add|create|record)\b.{0,40}\bpayments?|new payment)\b|دفعة جديدة/i },
  { name: 'create_vendor', pattern: /\b((add|create|register)\b.{0,40}\b(vendors?|suppliers?)|new (vendor|supplier))\b|مورد جديد/i },
  { name: 'create_expense', pattern: /\b((add|create)\b.{0,40}\bexpenses?|new expense)\b|مصروف جديد/i },
  { name: 'create_work_order', pattern: /\b((add|create)\b.{0,40}\b(work orders?|maintenance)|new work order)\b/i },
  { name: 'create_addon', pattern: /\b((add|create)\b.{0,40}\badd-?ons?|new add-?on)\b|إضافة جديدة/i },
]

const UPDATE_INTENTS: Array<{ name: FleetAssistantWriteTool; pattern: RegExp }> = [
  { name: 'update_customer', pattern: /\b(update|change|edit)\b.{0,40}\bcustomer\b/i },
  { name: 'update_vehicle', pattern: /\b(update|change|edit)\b.{0,40}\b(vehicle|car|mileage|plate)\b/i },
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
  if (field.name === 'notes' || field.name === 'description') return 'textarea'
  return 'text'
}

function schemaFields(write: FleetAssistantWriteTool): FleetAssistantField[] {
  if (UPDATE_FIELDS[write]) return UPDATE_FIELDS[write] ?? []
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
    return safeOptions(async () =>
      itemsOf(await listCustomerDirectory(ctx, { organizationId, page: 1, limit: 50 })).map((row) => ({
        value: String(row.id),
        label: `${String(row.displayName ?? 'Customer')}${row.customerNumber ? ` · ${String(row.customerNumber)}` : ''}`,
      })),
    )
  }
  if (fieldName === 'vehicleId' || (fieldName === 'id' && write === 'update_vehicle')) {
    return safeOptions(async () =>
      itemsOf(await listVehicleDirectory(ctx, { organizationId, page: 1, limit: 50 })).map((row) => ({
        value: String(row.id),
        label: `${String(row.plateNumber ?? 'Vehicle')} · ${String(row.make ?? '')} ${String(row.model ?? '')}`.trim(),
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
  if (fieldName === 'id' && write === 'update_booking') {
    return safeOptions(async () =>
      itemsOf(await listBookingDirectory(ctx, { organizationId, page: 1, limit: 50 })).map((row) => ({
        value: String(row.id),
        label: `${String(row.bookingNumber ?? row.id)} · ${String(row.customerDisplayName ?? '')}`.trim(),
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
  for (const intent of CREATE_INTENTS) {
    if (intent.pattern.test(value)) return intent.name
  }
  for (const intent of UPDATE_INTENTS) {
    if (intent.pattern.test(value)) return intent.name
  }
  return null
}

export async function buildFleetAssistantForm(
  ctx: AccessContext,
  organizationId: string,
  name: FleetAssistantWriteTool,
  values: Record<string, unknown> = {},
  error?: string,
): Promise<FleetAssistantPendingForm> {
  const fields = schemaFields(name)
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
          : await liveOptions(ctx, organizationId, name, field.name)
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

  const nextValues: Record<string, string> = {}
  for (const field of built) {
    const raw = values[field.name]
    if (raw === undefined || raw === null) continue
    nextValues[field.name] = Array.isArray(raw) ? raw.map(String).join(', ') : String(raw)
  }

  const creating = name.startsWith('create_')
  return {
    name,
    title: creating ? `Add ${fieldLabel(name.replace('create_', ''))}` : `Update ${fieldLabel(name.replace('update_', ''))}`,
    submitLabel: 'Continue',
    fields: built,
    values: nextValues,
    error,
  }
}

function toIso(value: string): string {
  if (!value) return value
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return new Date(value).toISOString()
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

  for (const key of ['startsAt', 'endsAt', 'documentDate', 'dueDate', 'paymentDate', 'expenseDate']) {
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
  const lines = Object.entries(values)
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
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
  return `${name.startsWith('create_') ? 'Create' : 'Update'} ${name.replace(/^(create|update)_/, '').replace(/_/g, ' ')}\n${lines.join('\n')}`
}

export function isAssistantFormWrite(name: string): name is FleetAssistantWriteTool {
  return isWriteTool(name)
}

export function isObjectId(value: string) {
  return objectIdSchema.safeParse(value).success
}
