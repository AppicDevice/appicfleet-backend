import { ADDON_CATEGORIES, ADDON_CHARGE_TYPES } from '../../../constants/addons.js'
import { BOOKING_STATUSES } from '../../../constants/bookings.js'
import { CONTRACT_STATUSES, CONTRACT_TYPES } from '../../../constants/contracts.js'
import { CUSTOMER_TYPES } from '../../../constants/customers.js'
import { PAYMENT_METHODS, PAYMENT_STATUSES } from '../../../constants/finance.js'
import { EMPLOYEE_CATEGORIES, EMPLOYMENT_TYPES } from '../../../constants/hr.js'
import {
  DEFAULT_EXPENSE_CATEGORIES,
  SERVICE_PRIORITIES,
  SERVICE_TYPES,
  VENDOR_TYPES,
} from '../../../constants/procurement.js'
import {
  OWNERSHIP_TYPES,
  VEHICLE_CATEGORIES,
  VEHICLE_FUEL_TYPES,
  VEHICLE_STATUSES,
  VEHICLE_TRANSMISSIONS,
} from '../../../constants/vehicles.js'

export type FleetAssistantField = {
  name: string
  required: boolean
  type: string
  options?: readonly string[]
  note?: string
}

export type FleetAssistantModuleSchema = {
  module: string
  record: string
  createTool?: string
  updateTool?: string
  fields: FleetAssistantField[]
  notes: string[]
}

const lower = (values: Record<string, string> | readonly string[]) =>
  (Array.isArray(values) ? values : Object.values(values)).map((value) => value.toLowerCase())

export const FLEET_ASSISTANT_MODULE_SCHEMAS: FleetAssistantModuleSchema[] = [
  {
    module: 'customers',
    record: 'Customer',
    createTool: 'create_customer',
    updateTool: 'update_customer',
    fields: [
      { name: 'branchId', required: true, type: 'id', note: 'Use search_branches when the user names a branch.' },
      { name: 'type', required: true, type: 'enum', options: lower(CUSTOMER_TYPES) },
      { name: 'firstName', required: true, type: 'text', note: 'Required for an individual customer.' },
      { name: 'lastName', required: true, type: 'text', note: 'Required for an individual customer.' },
      { name: 'legalName', required: true, type: 'text', note: 'Required for a corporate customer.' },
      { name: 'displayName', required: false, type: 'text' },
      { name: 'email', required: false, type: 'email' },
      { name: 'phone', required: false, type: 'phone' },
      { name: 'tradeName', required: false, type: 'text' },
      { name: 'notes', required: false, type: 'text' },
    ],
    notes: [
      'Identity documents are added later on the customer documents tab. Do not ask for passport or Emirates ID numbers in chat.',
      'Search existing customers by name, phone, or email before creating a duplicate.',
    ],
  },
  {
    module: 'vehicles',
    record: 'Vehicle',
    createTool: 'create_vehicle',
    updateTool: 'update_vehicle',
    fields: [
      { name: 'branchId', required: true, type: 'id' },
      { name: 'plateNumber', required: true, type: 'text' },
      { name: 'make', required: true, type: 'text' },
      { name: 'model', required: true, type: 'text' },
      { name: 'year', required: true, type: 'number' },
      { name: 'category', required: true, type: 'text', options: lower(VEHICLE_CATEGORIES) },
      { name: 'transmission', required: true, type: 'enum', options: lower(VEHICLE_TRANSMISSIONS) },
      { name: 'fuelType', required: true, type: 'enum', options: lower(VEHICLE_FUEL_TYPES) },
      { name: 'seatingCapacity', required: true, type: 'number' },
      { name: 'ownershipType', required: true, type: 'enum', options: lower(OWNERSHIP_TYPES) },
      { name: 'vin', required: false, type: 'text' },
      { name: 'color', required: false, type: 'text' },
      { name: 'mileageKm', required: false, type: 'number' },
      { name: 'notes', required: false, type: 'text' },
    ],
    notes: [
      `Vehicle statuses: ${lower(VEHICLE_STATUSES).join(', ')}.`,
      'A newly registered vehicle starts as available unless the vehicle service sets another status.',
    ],
  },
  {
    module: 'bookings',
    record: 'Booking',
    createTool: 'create_booking',
    updateTool: 'update_booking',
    fields: [
      { name: 'customerId', required: true, type: 'id' },
      { name: 'vehicleId', required: true, type: 'id' },
      { name: 'startsAt', required: true, type: 'datetime', note: 'Local pickup date and time in the vehicle branch timezone.' },
      { name: 'endsAt', required: true, type: 'datetime', note: 'Local return date and time in the vehicle branch timezone.' },
      { name: 'emirate', required: true, type: 'text' },
      { name: 'returnBranchId', required: false, type: 'id' },
      { name: 'unitAmount', required: false, type: 'money' },
      { name: 'notes', required: false, type: 'text' },
    ],
    notes: [
      `Booking statuses: ${lower(BOOKING_STATUSES).join(', ')}.`,
      'Assistant create_booking saves a draft booking. It does not hold or confirm the booking, and it does not reserve the vehicle.',
      'Confirm a draft or hold booking with confirm_booking {id or bookingNumber}. Confirmation places a hold when needed, then confirms and reserves the vehicle. create_booking cannot confirm a booking.',
      'Check vehicle availability for the requested window before confirmation. Overlapping bookings must be rejected and must not reach Confirm and Create.',
      'Cancel a draft, hold, or confirmed booking with cancel_booking {id or bookingNumber, reason}. Confirmation calls the booking cancel service and releases the reservation window. update_booking cannot cancel a booking.',
      'Pickup and return times are local wall-clock times in the vehicle branch timezone. Confirmation and the saved booking must show that same local time.',
    ],
  },
  {
    module: 'contracts',
    record: 'Contract',
    createTool: 'create_contract',
    fields: [
      { name: 'type', required: true, type: 'enum', options: lower(CONTRACT_TYPES) },
      { name: 'customerId', required: false, type: 'id', note: 'Required except for non-revenue. B2C uses an individual; B2B and LPO use a company.' },
      { name: 'vehicleId', required: false, type: 'id' },
      { name: 'startsAt', required: false, type: 'datetime', note: 'Local pickup date and time in the vehicle branch timezone.' },
      { name: 'endsAt', required: false, type: 'datetime', note: 'Local return date and time in the vehicle branch timezone.' },
      { name: 'dailyRate', required: false, type: 'money' },
      { name: 'rentalPeriod', required: false, type: 'enum', options: ['daily', 'weekly', 'monthly', 'yearly'] },
      { name: 'vatMode', required: false, type: 'enum', options: ['none', 'add', 'included'] },
      { name: 'addonCodes', required: false, type: 'array', note: 'Select any add-ons that belong on this contract.' },
      { name: 'lpoNumber', required: false, type: 'text', note: 'Required for LPO. Purchase order reference.' },
      { name: 'billingBasis', required: false, type: 'enum', options: ['daily', 'weekly', 'monthly'] },
      { name: 'historicalContractNumber', required: false, type: 'text', note: 'Required for old contracts.' },
      { name: 'lenderName', required: false, type: 'text', note: 'Required for borrow contracts.' },
      { name: 'borrowCost', required: false, type: 'money' },
      { name: 'terms', required: false, type: 'text', note: 'Required borrowing terms for borrow contracts.' },
      { name: 'nrcReason', required: false, type: 'text', note: 'Required for non-revenue. Rental value must stay zero.' },
      { name: 'authorizedContactName', required: false, type: 'text' },
      { name: 'notes', required: false, type: 'text' },
    ],
    notes: [
      `Contract statuses: ${lower(CONTRACT_STATUSES).join(', ')}.`,
      'The create form changes with the contract type. Do not reuse one generic field list for every type.',
      'B2C and Draft B2C: individual customer and rental information.',
      'B2B and Draft B2B: corporate customer, contact, and billing arrangement.',
      'LPO: purchase order reference, corporate customer, supplier, billing basis, and dates.',
      'Borrow: borrowed vehicle, lender or supplier, borrowing terms, and dates.',
      'Old contract: historical contract reference and historical dates.',
      'Non-revenue: reason for usage, staff driver, vehicle, and dates. Rental amount must be zero.',
      'Assistant create saves a draft contract. Handover, activation, return, and close stay on the Contracts screen.',
      'Pickup and return times are local wall-clock times in the vehicle branch timezone. Confirmation and the saved contract must show that same local time.',
    ],
  },
  {
    module: 'employees',
    record: 'Employee',
    createTool: 'create_employee',
    updateTool: 'update_employee',
    fields: [
      { name: 'branchId', required: true, type: 'id' },
      { name: 'firstName', required: true, type: 'text' },
      { name: 'lastName', required: false, type: 'text' },
      { name: 'jobTitle', required: false, type: 'text' },
      { name: 'departmentId', required: false, type: 'id' },
      { name: 'employeeCategory', required: false, type: 'enum', options: lower(EMPLOYEE_CATEGORIES) },
      { name: 'employmentType', required: false, type: 'enum', options: lower(EMPLOYMENT_TYPES) },
      { name: 'workEmail', required: false, type: 'email' },
      { name: 'workPhone', required: false, type: 'phone' },
    ],
    notes: [
      'There is no separate Drivers module. A driver is an employee with category driver.',
      'Do not collect or send a login password. Create the employee record, then add login on the Employee form if needed.',
    ],
  },
  {
    module: 'invoices',
    record: 'Invoice',
    createTool: 'create_invoice',
    fields: [
      { name: 'customerId', required: true, type: 'id' },
      { name: 'documentDate', required: true, type: 'datetime' },
      { name: 'dueDate', required: true, type: 'datetime' },
      { name: 'lines', required: true, type: 'array', note: 'Each line needs description, quantity, and unitPrice.' },
      { name: 'contractId', required: false, type: 'id' },
      { name: 'notes', required: false, type: 'text' },
    ],
    notes: ['Assistant create saves a draft invoice. Posting stays on the Invoices screen.'],
  },
  {
    module: 'payments',
    record: 'Payment',
    createTool: 'create_payment',
    fields: [
      { name: 'customerId', required: true, type: 'id' },
      { name: 'amount', required: true, type: 'money' },
      { name: 'method', required: true, type: 'enum', options: lower(PAYMENT_METHODS) },
      { name: 'paymentDate', required: true, type: 'datetime' },
      { name: 'invoiceId', required: false, type: 'id', note: 'Allocates the payment to one posted invoice.' },
      { name: 'notes', required: false, type: 'text' },
    ],
    notes: [
      `Payment statuses: ${lower(PAYMENT_STATUSES).join(', ')}.`,
      'Assistant create saves a pending payment. Complete it from the Payments screen so the receipt and journal post.',
    ],
  },
  {
    module: 'vendors',
    record: 'Supplier',
    createTool: 'create_vendor',
    fields: [
      { name: 'branchId', required: true, type: 'id' },
      { name: 'name', required: true, type: 'text' },
      { name: 'vendorType', required: false, type: 'enum', options: lower(VENDOR_TYPES) },
      { name: 'phone', required: false, type: 'phone' },
      { name: 'email', required: false, type: 'email' },
      { name: 'notes', required: false, type: 'text' },
    ],
    notes: ['Suppliers are vendors in this system.'],
  },
  {
    module: 'expenses',
    record: 'Expense',
    createTool: 'create_expense',
    fields: [
      { name: 'branchId', required: true, type: 'id' },
      { name: 'categoryCode', required: true, type: 'text', options: lower(DEFAULT_EXPENSE_CATEGORIES) },
      { name: 'expenseDate', required: true, type: 'datetime' },
      { name: 'description', required: true, type: 'text' },
      { name: 'amount', required: true, type: 'money' },
      { name: 'vehicleId', required: false, type: 'id' },
      { name: 'vendorId', required: false, type: 'id' },
    ],
    notes: ['Assistant create saves a draft expense.'],
  },
  {
    module: 'work_orders',
    record: 'Work order',
    createTool: 'create_work_order',
    fields: [
      { name: 'vehicleId', required: true, type: 'id' },
      { name: 'serviceType', required: true, type: 'enum', options: lower(SERVICE_TYPES) },
      { name: 'description', required: true, type: 'text' },
      { name: 'scheduledAt', required: true, type: 'datetime', note: 'Local scheduled date and time in the vehicle branch timezone.' },
      { name: 'downtimeEndsAt', required: false, type: 'datetime', note: 'Optional local downtime end in the vehicle branch timezone. Defaults to two hours after the scheduled start.' },
      { name: 'priority', required: false, type: 'enum', options: lower(SERVICE_PRIORITIES) },
      { name: 'vendorId', required: false, type: 'id' },
      { name: 'estimatedCost', required: false, type: 'money' },
    ],
    notes: [
      'Maintenance is recorded as a service work order.',
      'A scheduled date and time is required. After create, the assistant schedules the work order with that downtime window.',
      'Do not report a work order as scheduled unless its status is scheduled and scheduledAt is set.',
    ],
  },
  {
    module: 'addons',
    record: 'Add-on',
    createTool: 'create_addon',
    fields: [
      { name: 'name', required: true, type: 'text' },
      { name: 'category', required: true, type: 'enum', options: lower(ADDON_CATEGORIES) },
      { name: 'chargeType', required: false, type: 'enum', options: lower(ADDON_CHARGE_TYPES) },
      { name: 'dailyFee', required: false, type: 'number' },
      { name: 'weeklyFee', required: false, type: 'number' },
      { name: 'monthlyFee', required: false, type: 'number' },
      { name: 'vehicleTypes', required: false, type: 'array' },
      { name: 'showOnContract', required: false, type: 'boolean' },
    ],
    notes: ['The add-on code is generated automatically. Do not ask the user to type a code.'],
  },
]

export function fleetAssistantModuleSchema(moduleId?: string) {
  const wanted = moduleId?.trim().toLowerCase().replace(/[\s-]+/g, '_')
  if (!wanted) {
    return {
      modules: FLEET_ASSISTANT_MODULE_SCHEMAS.map((row) => ({
        module: row.module,
        record: row.record,
        createTool: row.createTool,
        updateTool: row.updateTool,
      })),
    }
  }
  const aliases: Record<string, string> = {
    customer: 'customers',
    vehicle: 'vehicles',
    booking: 'bookings',
    contract: 'contracts',
    employee: 'employees',
    driver: 'employees',
    drivers: 'employees',
    invoice: 'invoices',
    payment: 'payments',
    supplier: 'vendors',
    suppliers: 'vendors',
    vendor: 'vendors',
    expense: 'expenses',
    maintenance: 'work_orders',
    work_order: 'work_orders',
    addon: 'addons',
    'add-on': 'addons',
  }
  const key = aliases[wanted] ?? wanted
  const found = FLEET_ASSISTANT_MODULE_SCHEMAS.find((row) => row.module === key)
  return found ?? { error: `Unknown module ${moduleId}.`, modules: FLEET_ASSISTANT_MODULE_SCHEMAS.map((row) => row.module) }
}

export function fleetAssistantDropdownOptions(kind?: string) {
  const catalogs = {
    customer_types: lower(CUSTOMER_TYPES),
    vehicle_categories: lower(VEHICLE_CATEGORIES),
    vehicle_statuses: lower(VEHICLE_STATUSES),
    transmissions: lower(VEHICLE_TRANSMISSIONS),
    fuel_types: lower(VEHICLE_FUEL_TYPES),
    ownership_types: lower(OWNERSHIP_TYPES),
    booking_statuses: lower(BOOKING_STATUSES),
    contract_types: lower(CONTRACT_TYPES),
    contract_statuses: lower(CONTRACT_STATUSES),
    payment_methods: lower(PAYMENT_METHODS),
    payment_statuses: lower(PAYMENT_STATUSES),
    employee_categories: lower(EMPLOYEE_CATEGORIES),
    employment_types: lower(EMPLOYMENT_TYPES),
    vendor_types: lower(VENDOR_TYPES),
    expense_categories: lower(DEFAULT_EXPENSE_CATEGORIES),
    service_types: lower(SERVICE_TYPES),
    service_priorities: lower(SERVICE_PRIORITIES),
    addon_categories: lower(ADDON_CATEGORIES),
    addon_charge_types: lower(ADDON_CHARGE_TYPES),
  }
  const wanted = kind?.trim().toLowerCase().replace(/[\s-]+/g, '_')
  if (!wanted) return { catalogs: Object.keys(catalogs) }
  const options = catalogs[wanted as keyof typeof catalogs]
  return options ? { kind: wanted, options } : { error: `Unknown option list ${kind}.`, catalogs: Object.keys(catalogs) }
}
