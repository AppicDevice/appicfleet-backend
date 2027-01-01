import { DEPRECIATION_METHODS } from '../../constants/accounting.js'
import {
  OWNERSHIP_TYPES,
  PAYMENT_FREQUENCIES,
  type OwnershipType,
} from '../../constants/vehicles.js'
import { AppError } from '../../exceptions/AppError.js'
import { ERROR_CODES } from '../../exceptions/errorCodes.js'
import type { IVehicleOwnership } from '../../interfaces/vehicle.interface.js'
import { addMoney, compareMoney, normalizeMoney } from '../../utils/money.js'

type OwnershipField = keyof IVehicleOwnership

/** Which ownership fields belong to which ownership type. */
export const OWNERSHIP_FIELDS: Readonly<Record<OwnershipType, readonly OwnershipField[]>> = {
  [OWNERSHIP_TYPES.COMPANY]: [
    'purchasePrice',
    'purchaseDate',
    'supplierName',
    'acquisitionExpenses',
    'depreciationMethod',
    'usefulLifeMonths',
    'residualValue',
    'decliningRatePercent',
  ],
  [OWNERSHIP_TYPES.FINANCED]: [
    'purchasePrice',
    'downPayment',
    'financedAmount',
    'financerName',
    'interestRate',
    'financingStartsOn',
    'financingEndsOn',
    'installmentAmount',
    'numberOfInstallments',
    'repaymentSchedule',
    'outstandingBalance',
    'installmentPrincipal',
    'installmentInterest',
    'financingCurrency',
  ],
  [OWNERSHIP_TYPES.LEASED]: [
    'lessorName',
    'leaseAgreement',
    'leaseStartsOn',
    'leaseEndsOn',
    'leaseAmount',
    'leaseCurrency',
    'securityDeposit',
    'paymentFrequency',
  ],
  [OWNERSHIP_TYPES.BORROWED]: [
    'lenderName',
    'borrowingAgreement',
    'borrowStartsOn',
    'expectedReturnOn',
    'agreedCharges',
    'chargesCurrency',
    'returnConditions',
  ],
  [OWNERSHIP_TYPES.INVESTOR]: [
    'investorName',
    'investorReference',
    'investmentAgreement',
    'ownershipPercentage',
    'revenueSharePercent',
    'profitDistribution',
    'settlementNotes',
  ],
}

const REQUIRED_FIELDS: Readonly<Record<OwnershipType, readonly OwnershipField[]>> = {
  [OWNERSHIP_TYPES.COMPANY]: [],
  [OWNERSHIP_TYPES.FINANCED]: ['financerName'],
  [OWNERSHIP_TYPES.LEASED]: ['lessorName'],
  [OWNERSHIP_TYPES.BORROWED]: ['lenderName'],
  [OWNERSHIP_TYPES.INVESTOR]: ['investorName'],
}

const ALL_FIELDS: readonly OwnershipField[] = [
  ...new Set(Object.values(OWNERSHIP_FIELDS).flat()),
]

const FINANCING_SIGNATURE_FIELDS: readonly OwnershipField[] = [
  'downPayment',
  'financedAmount',
  'interestRate',
  'numberOfInstallments',
  'financerName',
  'financingStartsOn',
  'financingEndsOn',
  'installmentAmount',
  'outstandingBalance',
  'installmentPrincipal',
  'installmentInterest',
  'repaymentSchedule',
]

function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

/** True when a leased payload carries loan fields that used to be stored on LEASED. */
export function hasFinancingSignature(ownership: IVehicleOwnership | undefined): boolean {
  if (!ownership) return false
  return FINANCING_SIGNATURE_FIELDS.some((field) => hasValue(ownership[field]))
}

/**
 * Older clients stored financed vehicles as LEASED. Reclassify those writes to FINANCED
 * and copy overlapping schedule fields. True leases (lessor + lease amount only) stay LEASED.
 */
export function coerceLegacyLeasedFinancing(
  type: OwnershipType,
  ownership: IVehicleOwnership | undefined,
): { type: OwnershipType; ownership: IVehicleOwnership | undefined } {
  if (type !== OWNERSHIP_TYPES.LEASED || !hasFinancingSignature(ownership) || !ownership) {
    return { type, ownership }
  }
  const next: IVehicleOwnership = { ...ownership }
  if (!next.financerName && next.lessorName) next.financerName = next.lessorName
  if (!next.financingStartsOn && next.leaseStartsOn) next.financingStartsOn = next.leaseStartsOn
  if (!next.financingEndsOn && next.leaseEndsOn) next.financingEndsOn = next.leaseEndsOn
  if (!next.installmentAmount && next.leaseAmount) next.installmentAmount = next.leaseAmount
  if (!next.financingCurrency && next.leaseCurrency) next.financingCurrency = next.leaseCurrency
  return { type: OWNERSHIP_TYPES.FINANCED, ownership: next }
}

function moneyOrUndefined(value: string | undefined): string | undefined {
  if (!value) return undefined
  return normalizeMoney(value)
}

function checkPercent(
  errors: Record<string, string>,
  field: OwnershipField,
  value: string | undefined,
  label: string,
) {
  if (value === undefined) return
  const amount = Number(value)
  if (!Number.isFinite(amount) || amount < 0 || amount > 100) {
    errors[field] = `${label} must be between 0 and 100`
  }
}

function checkDateOrder(
  errors: Record<string, string>,
  start: Date | undefined,
  end: Date | undefined,
  endField: OwnershipField,
  message: string,
) {
  if (start && end && end.getTime() <= start.getTime()) errors[endField] = message
}

/**
 * Pure ownership check. Returns field -> message (empty when valid):
 * - fields that do not belong to the ownership type are rejected;
 * - the identifying party is required except for company-owned vehicles;
 * - purchase price equals down payment + financed principal only when all three are present;
 * - installment amounts are never inferred from principal, rate, or installment count.
 */
export function validateOwnership(
  type: OwnershipType,
  ownership: IVehicleOwnership | undefined,
): Record<string, string> {
  const errors: Record<string, string> = {}
  const allowed = OWNERSHIP_FIELDS[type]
  const value: IVehicleOwnership = ownership ?? {}

  for (const field of ALL_FIELDS) {
    if (value[field] !== undefined && !allowed.includes(field)) {
      errors[field] = `Not used for ${type.toLowerCase()} ownership`
    }
  }
  for (const field of REQUIRED_FIELDS[type]) {
    if (value[field] === undefined || value[field] === '') errors[field] = 'This field is required'
  }

  if (type === OWNERSHIP_TYPES.COMPANY) {
    if (
      value.depreciationMethod &&
      !Object.values(DEPRECIATION_METHODS).includes(
        value.depreciationMethod as (typeof DEPRECIATION_METHODS)[keyof typeof DEPRECIATION_METHODS],
      )
    ) {
      errors.depreciationMethod = 'Use straight_line or declining_balance'
    }
    if (
      value.depreciationMethod === DEPRECIATION_METHODS.DECLINING_BALANCE &&
      !value.decliningRatePercent
    ) {
      errors.decliningRatePercent = 'Provide the declining-balance rate'
    }
    if (value.residualValue && value.purchasePrice) {
      if (compareMoney(normalizeMoney(value.residualValue), normalizeMoney(value.purchasePrice)) > 0) {
        errors.residualValue = 'Residual value cannot exceed the purchase price'
      }
    }
  }

  if (type === OWNERSHIP_TYPES.FINANCED) {
    checkDateOrder(
      errors,
      value.financingStartsOn,
      value.financingEndsOn,
      'financingEndsOn',
      'Financing end must be after financing start',
    )
    const purchase = moneyOrUndefined(value.purchasePrice)
    const down = moneyOrUndefined(value.downPayment)
    const principal = moneyOrUndefined(value.financedAmount)
    // Reconcile only when the financing structure supplied all three amounts.
    if (purchase && down && principal && compareMoney(purchase, addMoney(down, principal)) !== 0) {
      errors.purchasePrice = 'Purchase price must equal down payment plus financed principal'
    }
    if (purchase && down && compareMoney(down, purchase) > 0) {
      errors.downPayment = 'Down payment cannot exceed the purchase price'
    }
    if (purchase && principal && compareMoney(principal, purchase) > 0) {
      errors.financedAmount = 'Financed principal cannot exceed the purchase price'
    }
    const outstanding = moneyOrUndefined(value.outstandingBalance)
    if (outstanding && principal && compareMoney(outstanding, principal) > 0) {
      errors.outstandingBalance = 'Outstanding balance cannot exceed the financed principal'
    }
    const installment = moneyOrUndefined(value.installmentAmount)
    const installmentPrincipal = moneyOrUndefined(value.installmentPrincipal)
    const installmentInterest = moneyOrUndefined(value.installmentInterest)
    if (
      installment &&
      installmentPrincipal &&
      installmentInterest &&
      compareMoney(installment, addMoney(installmentPrincipal, installmentInterest)) !== 0
    ) {
      errors.installmentAmount = 'Installment must equal the principal and interest components'
    }
    if (value.interestRate) checkPercent(errors, 'interestRate', value.interestRate, 'Interest rate')
  }

  if (type === OWNERSHIP_TYPES.LEASED) {
    checkDateOrder(
      errors,
      value.leaseStartsOn,
      value.leaseEndsOn,
      'leaseEndsOn',
      'Lease end must be after lease start',
    )
    if (value.leaseAmount !== undefined && value.leaseCurrency === undefined) {
      errors.leaseCurrency = 'Provide the currency for the lease amount'
    }
    if (value.leaseCurrency !== undefined && value.leaseAmount === undefined) {
      errors.leaseAmount = 'Provide the lease amount for the currency'
    }
    if (
      value.paymentFrequency &&
      !Object.values(PAYMENT_FREQUENCIES).includes(
        value.paymentFrequency as (typeof PAYMENT_FREQUENCIES)[keyof typeof PAYMENT_FREQUENCIES],
      )
    ) {
      errors.paymentFrequency = 'Use weekly, monthly, quarterly or yearly'
    }
  }

  if (type === OWNERSHIP_TYPES.BORROWED) {
    checkDateOrder(
      errors,
      value.borrowStartsOn,
      value.expectedReturnOn,
      'expectedReturnOn',
      'Return date must be after the borrowing start',
    )
    if (value.agreedCharges !== undefined && value.chargesCurrency === undefined) {
      errors.chargesCurrency = 'Provide the currency for the agreed charges'
    }
    if (value.chargesCurrency !== undefined && value.agreedCharges === undefined) {
      errors.agreedCharges = 'Provide the agreed charges for the currency'
    }
  }

  if (type === OWNERSHIP_TYPES.INVESTOR) {
    checkPercent(errors, 'ownershipPercentage', value.ownershipPercentage, 'Ownership percentage')
    checkPercent(errors, 'revenueSharePercent', value.revenueSharePercent, 'Revenue share')
  }

  return errors
}

/** Throws 422 with `ownership.<field>` field errors. */
export function assertOwnership(type: OwnershipType, ownership: IVehicleOwnership | undefined): void {
  const errors = validateOwnership(type, ownership)
  const entries = Object.entries(errors)
  if (entries.length === 0) return
  throw new AppError('Some fields need to be corrected.', 422, ERROR_CODES.VALIDATION_ERROR, {
    fieldErrors: Object.fromEntries(entries.map(([field, message]) => [`ownership.${field}`, [message]])),
  })
}

/** Keeps only the fields that belong to the type (defensive; validation already rejects extras). */
export function pickOwnership(
  type: OwnershipType,
  ownership: IVehicleOwnership | undefined,
): IVehicleOwnership | undefined {
  if (!ownership) return undefined
  const picked: IVehicleOwnership = {}
  for (const field of OWNERSHIP_FIELDS[type]) {
    const entry = ownership[field]
    if (entry !== undefined) Object.assign(picked, { [field]: entry })
  }
  return Object.keys(picked).length > 0 ? picked : undefined
}

/** Company-owned and financed vehicles can be capitalized and depreciated. */
export function isDepreciableOwnership(type: OwnershipType): boolean {
  return type === OWNERSHIP_TYPES.COMPANY || type === OWNERSHIP_TYPES.FINANCED
}

/** Vehicles the company can purchase through procurement. */
export function isPurchasableOwnership(type: OwnershipType): boolean {
  return type === OWNERSHIP_TYPES.COMPANY || type === OWNERSHIP_TYPES.FINANCED
}

/**
 * Accounting treatment driven by ownership. Investor distributions are a payable,
 * not an operating expense. Leased/borrowed vehicles stay off the fixed-asset register.
 */
export function ownershipAccountingTreatment(type: OwnershipType): string {
  switch (type) {
    case OWNERSHIP_TYPES.COMPANY:
      return 'capitalize_and_depreciate'
    case OWNERSHIP_TYPES.FINANCED:
      return 'capitalize_and_depreciate_with_finance_liability'
    case OWNERSHIP_TYPES.LEASED:
      return 'lease_expense_no_asset'
    case OWNERSHIP_TYPES.BORROWED:
      return 'borrow_charges_no_asset'
    case OWNERSHIP_TYPES.INVESTOR:
      return 'investor_payable_profit_share'
  }
}
