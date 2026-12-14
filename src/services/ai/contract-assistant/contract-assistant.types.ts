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

export type ContractAssistantRentalPeriod = 'daily' | 'weekly' | 'monthly'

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

export type ContractAssistantDraft = {
  type?: ContractAssistantType
  emirate?: ContractAssistantEmirate
  customerId?: string
  customerName?: string
  customerPhone?: string
  customerEmail?: string
  vehicleId?: string
  vehiclePlate?: string
  vehicleName?: string
  vehicleMake?: string
  vehicleModel?: string
  vehicleYear?: string
  vehicleCategory?: string
  vehicleColor?: string
  startsAt?: string
  endsAt?: string
  /** Rate amount for the chosen rental period (stored as details.dailyRate). */
  dailyRate?: string
  rentalPeriod?: ContractAssistantRentalPeriod
  vatMode?: ContractAssistantVatMode
  driverName?: string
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
  /** undefined = not asked yet; true/false after user answers. */
  wantAddons?: boolean
  /** true once the user confirmed addon choices (including “none”). */
  addonsConfirmed?: boolean
  selectedAddons?: ContractAssistantAddonSelection[]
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

export type ContractAssistantTurnResult = {
  reply: string
  draft: ContractAssistantDraft
  missingFields: string[]
  readyToCreate: boolean
  suggestions: {
    customers: ContractAssistantSuggestion[]
    vehicles: ContractAssistantSuggestion[]
    addons: ContractAssistantAddonSuggestion[]
  }
}

export type ModelTurnPayload = {
  reply: string
  draft: ContractAssistantDraft
  askNext?: string
}
