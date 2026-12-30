export type AssistantChatRole = 'user' | 'assistant'

export type AssistantChatMessage = {
  role: AssistantChatRole
  content: string
}

export type ContractAssistantType =
  | 'b2c'
  | 'b2b'
  | 'lpo'
  | 'borrow'
  | 'old_contract'
  | 'draft_b2c'
  | 'draft_b2b'
  | 'non_revenue'

export type ContractAssistantRentalPeriod = 'daily' | 'weekly' | 'monthly' | 'yearly'

/** Emirate value stored on contract details (tax report), matching the manual form. */
export type ContractAssistantEmirate =
  | 'Abu Dhabi'
  | 'Ajman'
  | 'Dubai'
  | 'Fujairah'
  | 'Ras Al Khaimah'
  | 'Sharjah'
  | 'Umm Al Quwain'

/**
 * none = no VAT
 * add = add VAT on top of the entered rate
 * included = entered rate already includes VAT
 */
export type ContractAssistantVatMode = 'none' | 'add' | 'included'

export type ContractAssistantAddonSelection = {
  code: string
  name: string
  fee?: string
  qty?: string
}

export type ContractAssistantOcrPending = {
  kind: 'identity' | 'license'
  detectedType?: string
  fullName?: string
  identityDocumentType?: 'emirates_id' | 'passport'
  identityNumber?: string
  nationality?: string
  dateOfBirth?: string
  identityIssuedOn?: string
  identityExpiresOn?: string
  identityIssuePlace?: string
  licenseNumber?: string
  licenseIssuedOn?: string
  licenseExpiresOn?: string
}

export type ContractAssistantDraft = {
  type?: ContractAssistantType
  emirate?: ContractAssistantEmirate
  customerId?: string
  customerNumber?: string
  customerName?: string
  customerPhone?: string
  customerEmail?: string
  customerVerified?: boolean
  companyName?: string
  billingAddress?: string
  vatNumber?: string
  creditLimitAmount?: string
  vehicleId?: string
  vehiclePlate?: string
  vehicleName?: string
  vehicleMake?: string
  vehicleModel?: string
  vehicleYear?: string
  vehicleCategory?: string
  vehicleColor?: string
  vehicleTransmission?: 'automatic' | 'manual'
  vehicleFuelType?: 'petrol' | 'diesel' | 'hybrid' | 'electric'
  vehicleSeatingCapacity?: string
  vehicleVerified?: boolean
  startsAt?: string
  endsAt?: string
  /** IANA timezone confirmed for this rental. Set from the rental branch, never the browser. */
  timezone?: string
  /** Rate amount for the chosen rental period (stored as details.dailyRate). */
  dailyRate?: string
  rentalPeriod?: ContractAssistantRentalPeriod
  vatMode?: ContractAssistantVatMode
  discount?: string
  discountConfirmed?: boolean
  driverName?: string
  driverPhone?: string
  hirerActingAsDriver?: boolean
  driverConfirmed?: boolean
  licenseNumber?: string
  licenseIssuedOn?: string
  licenseExpiresOn?: string
  notes?: string
  createNewCustomer?: boolean
  createNewVehicle?: boolean
  identityDocumentType?: 'emirates_id' | 'passport'
  identityNumber?: string
  nationality?: string
  dateOfBirth?: string
  identityIssuedOn?: string
  identityExpiresOn?: string
  identityIssuePlace?: string
  ocrPending?: ContractAssistantOcrPending
  ocrConfirmed?: boolean
  /** undefined = not asked yet; true/false after user answers. */
  wantAddons?: boolean
  /** true once the user confirmed addon choices (including “none”). */
  addonsConfirmed?: boolean
  selectedAddons?: ContractAssistantAddonSelection[]
  staffDriverEmployeeId?: string
  staffDriverName?: string
  advanceMethod?: string
  advanceType?: 'full' | 'custom' | 'none'
  advanceAmount?: string
  depositMethod?: string
  depositAmount?: string
  paymentConfirmed?: boolean
}

export type ContractAssistantSuggestion = {
  id: string
  label: string
}

export type ContractAssistantAddonSuggestion = {
  id: string
  label: string
  fee?: string
  category?: string
}

export type ContractAssistantPricingPreview = {
  rentalDays: number
  rentalUnits: number
  rentalAmount: string
  extrasTotal: string
  discount: string
  netAmount: string
  vatAmount: string
  grandTotal: string
  billingFrequency: string
}

export type ContractAssistantCustomerVerification = {
  id: string
  customerNumber?: string
  displayName: string
  phone?: string
  email?: string
  billingAddress?: string
  vatNumber?: string
  creditLimitAmount?: string
  companyName?: string
  type: string
  status: string
  blacklisted: boolean
}

export type ContractAssistantTurnResult = {
  reply: string
  draft: ContractAssistantDraft
  missingFields: string[]
  readyToCreate: boolean
  pricing: ContractAssistantPricingPreview | null
  customerVerification: ContractAssistantCustomerVerification | null
  suggestions: {
    customers: ContractAssistantSuggestion[]
    vehicles: ContractAssistantSuggestion[]
    addons: ContractAssistantAddonSuggestion[]
    drivers?: ContractAssistantSuggestion[]
  }
  lookup?: {
    status: 'ok' | 'empty' | 'multiple' | 'invalid' | 'forbidden' | 'error' | 'timeout'
    message?: string
    retryable: boolean
  }
  checklist?: Array<{ key: string; complete: boolean }>
}

export type ModelTurnPayload = {
  reply: string
  draft: ContractAssistantDraft
  askNext?: string
}
