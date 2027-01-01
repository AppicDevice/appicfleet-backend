import type { FleetAssistantField } from './fleet-assistant.catalog.js'

export const FLEET_ASSISTANT_CONTRACT_TYPES = [
  'b2c',
  'b2b',
  'lpo',
  'borrow',
  'old_contract',
  'draft_b2c',
  'draft_b2b',
  'non_revenue',
] as const

export type FleetAssistantContractType = (typeof FLEET_ASSISTANT_CONTRACT_TYPES)[number]

export const NRC_REASONS = [
  'ac_not_working',
  'accident',
  'break_down',
  'customer_not_satisfied',
  'impounding',
  'mechanical',
  'oil_change',
  'passing',
  'replacement',
  'self_drive',
  'starting_problem',
  'transfer_to_sharjah',
] as const

export const LPO_BILLING_BASES = ['daily', 'weekly', 'monthly'] as const
export const LPO_PAYMENT_TERMS = ['due_on_receipt', 'net_15', 'net_30', 'net_45', 'net_60'] as const

const TYPE_FIELD: FleetAssistantField = {
  name: 'type',
  required: true,
  type: 'enum',
  options: FLEET_ASSISTANT_CONTRACT_TYPES,
  note: 'Choose the contract type first. The remaining fields change to match that type.',
}

const RENTAL_FIELDS: FleetAssistantField[] = [
  { name: 'vehicleId', required: false, type: 'id' },
  { name: 'startsAt', required: false, type: 'datetime', note: 'Local pickup date and time in the vehicle branch timezone.' },
  { name: 'endsAt', required: false, type: 'datetime', note: 'Local return date and time in the vehicle branch timezone.' },
  { name: 'dailyRate', required: false, type: 'money' },
  { name: 'rentalPeriod', required: false, type: 'enum', options: ['daily', 'weekly', 'monthly', 'yearly'] },
  { name: 'vatMode', required: true, type: 'enum', options: ['none', 'add', 'included'] },
  { name: 'addonCodes', required: false, type: 'array', note: 'Select any add-ons that belong on this contract.' },
  { name: 'notes', required: false, type: 'text' },
]

export function isFleetAssistantContractType(value: string | undefined): value is FleetAssistantContractType {
  return Boolean(value && (FLEET_ASSISTANT_CONTRACT_TYPES as readonly string[]).includes(value))
}

export function fleetAssistantContractCustomerType(
  type: string | undefined,
): 'individual' | 'corporate' | undefined {
  if (type === 'b2c' || type === 'draft_b2c') return 'individual'
  if (type === 'b2b' || type === 'draft_b2b' || type === 'lpo') return 'corporate'
  return undefined
}

export function fleetAssistantContractFields(type?: string): FleetAssistantField[] {
  if (!isFleetAssistantContractType(type)) return [TYPE_FIELD]

  if (type === 'b2c' || type === 'draft_b2c') {
    return [
      TYPE_FIELD,
      {
        name: 'customerId',
        required: true,
        type: 'id',
        note: 'B2C contracts use an individual customer.',
      },
      { name: 'driverName', required: false, type: 'text' },
      ...RENTAL_FIELDS,
    ]
  }

  if (type === 'b2b' || type === 'draft_b2b') {
    return [
      TYPE_FIELD,
      {
        name: 'customerId',
        required: true,
        type: 'id',
        note: 'B2B contracts use a corporate customer.',
      },
      { name: 'authorizedContactName', required: false, type: 'text', note: 'Corporate contact for billing and notices.' },
      { name: 'businessName', required: false, type: 'text' },
      { name: 'billingArrangement', required: false, type: 'text', note: 'How the company will be billed, for example monthly invoice.' },
      ...RENTAL_FIELDS,
    ]
  }

  if (type === 'lpo') {
    return [
      TYPE_FIELD,
      { name: 'lpoNumber', required: true, type: 'text', note: 'Purchase order reference.' },
      {
        name: 'customerId',
        required: true,
        type: 'id',
        note: 'LPO contracts use a corporate customer.',
      },
      { name: 'vendorId', required: false, type: 'id', note: 'Related supplier on the purchase order.' },
      { name: 'vehicleId', required: true, type: 'id' },
      { name: 'startsAt', required: true, type: 'datetime', note: 'Local pickup date and time in the vehicle branch timezone.' },
      { name: 'endsAt', required: true, type: 'datetime', note: 'Local return date and time in the vehicle branch timezone.' },
      { name: 'billingBasis', required: true, type: 'enum', options: LPO_BILLING_BASES },
      { name: 'paymentTerms', required: false, type: 'enum', options: LPO_PAYMENT_TERMS },
      { name: 'dailyRate', required: false, type: 'money' },
      { name: 'vatMode', required: true, type: 'enum', options: ['none', 'add', 'included'] },
      { name: 'notes', required: false, type: 'text' },
    ]
  }

  if (type === 'borrow') {
    return [
      TYPE_FIELD,
      { name: 'customerId', required: false, type: 'id' },
      {
        name: 'vehicleId',
        required: true,
        type: 'id',
        note: 'A borrow contract requires a borrowed vehicle.',
      },
      { name: 'startsAt', required: true, type: 'datetime', note: 'Local pickup date and time in the vehicle branch timezone.' },
      { name: 'endsAt', required: true, type: 'datetime', note: 'Local return date and time in the vehicle branch timezone.' },
      { name: 'lenderName', required: true, type: 'text', note: 'Supplier or lender providing the vehicle.' },
      { name: 'vendorId', required: false, type: 'id', note: 'Related supplier record, if one exists.' },
      { name: 'borrowCost', required: false, type: 'money' },
      { name: 'terms', required: true, type: 'text', note: 'Borrowing terms for this vehicle.' },
      { name: 'notes', required: false, type: 'text' },
    ]
  }

  if (type === 'old_contract') {
    return [
      TYPE_FIELD,
      {
        name: 'historicalContractNumber',
        required: true,
        type: 'text',
        note: 'Original historical contract reference.',
      },
      { name: 'customerId', required: true, type: 'id' },
      { name: 'vehicleId', required: true, type: 'id' },
      { name: 'startsAt', required: true, type: 'datetime', note: 'Historical local pickup date and time in the vehicle branch timezone.' },
      { name: 'endsAt', required: true, type: 'datetime', note: 'Historical local return date and time in the vehicle branch timezone.' },
      { name: 'dailyRate', required: false, type: 'money' },
      { name: 'rentalPeriod', required: false, type: 'enum', options: ['daily', 'weekly', 'monthly', 'yearly'] },
      { name: 'vatMode', required: true, type: 'enum', options: ['none', 'add', 'included'] },
      { name: 'notes', required: false, type: 'text' },
    ]
  }

  return [
    TYPE_FIELD,
    { name: 'staffDriverEmployeeId', required: false, type: 'id', note: 'Staff driver for this non-revenue movement.' },
    { name: 'staffDriverName', required: false, type: 'text' },
    { name: 'vehicleId', required: true, type: 'id' },
    { name: 'startsAt', required: true, type: 'datetime', note: 'Local pickup date and time in the vehicle branch timezone.' },
    { name: 'endsAt', required: true, type: 'datetime', note: 'Local return date and time in the vehicle branch timezone.' },
    {
      name: 'nrcReason',
      required: true,
      type: 'enum',
      options: NRC_REASONS,
      note: 'Reason for non-revenue usage. Rental amount stays zero.',
    },
    { name: 'notes', required: false, type: 'text' },
  ]
}
