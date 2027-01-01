import type { Types } from 'mongoose'
import type {
  AssignmentStatus,
  ComplianceState,
  DocumentStatus,
  DocumentType,
  FinancialStatus,
  OwnershipType,
  PhysicalStatus,
  RateStatus,
  RateType,
  VehicleFuelType,
  VehicleStatus,
  VehicleTransmission,
} from '../constants/vehicles.js'

export interface IVehicleOwnership {
  /** COMPANY / FINANCED */
  purchasePrice?: string
  purchaseDate?: Date
  supplierName?: string
  acquisitionExpenses?: string
  depreciationMethod?: string
  usefulLifeMonths?: number
  residualValue?: string
  decliningRatePercent?: string
  /** FINANCED */
  downPayment?: string
  /** Financed principal. Never inferred from installment count. */
  financedAmount?: string
  financerName?: string
  /** Percent as decimal string, e.g. "5.5". */
  interestRate?: string
  financingStartsOn?: Date
  financingEndsOn?: Date
  installmentAmount?: string
  numberOfInstallments?: number
  repaymentSchedule?: string
  outstandingBalance?: string
  /** Optional split of one installment. Stored only when the user enters them. */
  installmentPrincipal?: string
  installmentInterest?: string
  financingCurrency?: string
  /** INVESTOR */
  investorName?: string
  investorReference?: string
  investmentAgreement?: string
  ownershipPercentage?: string
  revenueSharePercent?: string
  profitDistribution?: string
  settlementNotes?: string
  /** BORROWED */
  lenderName?: string
  borrowingAgreement?: string
  borrowStartsOn?: Date
  expectedReturnOn?: Date
  agreedCharges?: string
  chargesCurrency?: string
  returnConditions?: string
  /** LEASED */
  lessorName?: string
  leaseAgreement?: string
  leaseStartsOn?: Date
  leaseEndsOn?: Date
  /** Decimal string, e.g. "1500.00". Monthly lease amount when frequency is monthly. */
  leaseAmount?: string
  /** ISO 4217 */
  leaseCurrency?: string
  securityDeposit?: string
  paymentFrequency?: string
}

export interface IVehicleCompliance {
  registrationExpiresOn?: Date
  insuranceExpiresOn?: Date
  inspectionExpiresOn?: Date
}

/** D023 — acquisition linkage (PO alone does not recognize asset). */
export interface IVehicleAcquisition {
  purchaseOrderId?: string
  goodsReceiptId?: string
  vendorInvoiceId?: string
  landedCost?: string
  landedCostCurrency?: string
  financingId?: string
  investorId?: string
  assetRecognized?: boolean
}

export interface IVehicle {
  organizationId: Types.ObjectId
  legalEntityId: Types.ObjectId
  branchId: Types.ObjectId
  /** Uppercase plate / licence number. */
  plateNumber: string
  /** Omitted (never null/empty) when unknown. */
  vin?: string
  make: string
  model: string
  year: number
  color?: string
  /** Free-text vehicle type label (e.g. Sedan, SUV, Hatchback). */
  category: string
  transmission: VehicleTransmission
  fuelType: VehicleFuelType
  seatingCapacity: number
  engineNumber?: string
  mileageKm: number
  /** Last recorded fuel tank level, 0–100. */
  fuelPercent?: number
  /** Purchase / acquisition calendar date when known. */
  purchasedOn?: Date
  salikTagNumber?: string
  mulkiyaNumber?: string
  latitude?: string
  longitude?: string
  /** When true, the vehicle may be featured on the public website. */
  featureOnWebsite?: boolean
  notes?: string
  ownershipType: OwnershipType
  ownership?: IVehicleOwnership
  status: VehicleStatus
  /** D022 — physical readiness independent of rental status. */
  physicalStatus?: PhysicalStatus
  /** D022 — financial readiness independent of rental status. */
  financialStatus?: FinancialStatus
  /** D022 — return sets this; clearing prep is required before AVAILABLE. */
  preparationRequired?: boolean
  compliance?: IVehicleCompliance
  /** Denormalized overall compliance state, recomputed on every write of the compliance dates. */
  complianceState: ComplianceState
  acquisition?: IVehicleAcquisition
  /** D029 — last GPS fix time for freshness labeling. */
  gpsUpdatedAt?: Date
  /** Opaque object-store key for the primary vehicle photo. Never a URL. */
  photoStorageKey?: string
  /** MIME type of the primary photo (`image/jpeg`, `image/png`, or `image/webp`). */
  photoMimeType?: string
  /** Soft-delete timestamp. When set, the vehicle is hidden from registers and lookups. */
  deletedAt?: Date
  deletedBy?: Types.ObjectId
  createdBy: Types.ObjectId
  createdAt: Date
  updatedAt: Date
}

export interface IVehicleStatusEvent {
  vehicleId: Types.ObjectId
  organizationId: Types.ObjectId
  branchId: Types.ObjectId
  fromStatus: VehicleStatus
  toStatus: VehicleStatus
  reason: string
  actorUserId: Types.ObjectId
  createdAt: Date
}

export interface IVehicleDocument {
  vehicleId: Types.ObjectId
  organizationId: Types.ObjectId
  documentType: DocumentType
  documentNumber?: string
  issuedOn?: Date
  expiresOn?: Date
  /** Opaque object-store key. Never a URL and never a credential. */
  storageKey: string
  status: DocumentStatus
  uploadedBy: Types.ObjectId
  createdAt: Date
  updatedAt: Date
}

export interface IVehicleRateCard {
  vehicleId: Types.ObjectId
  organizationId: Types.ObjectId
  rateType: RateType
  /** Decimal string, e.g. "150.00". */
  amount: string
  currency: string
  effectiveFrom: Date
  /** null = open-ended. */
  effectiveTo: Date | null
  status: RateStatus
  createdBy: Types.ObjectId
  createdAt: Date
  updatedAt: Date
}

export interface IVehicleAssignment {
  vehicleId: Types.ObjectId
  organizationId: Types.ObjectId
  branchId: Types.ObjectId
  startsAt: Date
  endsAt: Date
  /** End stored at creation. Extensions move `endsAt`; this value stays. */
  plannedEndsAt?: Date
  /** Set when a replacement closes the window early. The vehicle id is never rewritten. */
  closedAt?: Date
  reason: string
  status: AssignmentStatus
  createdBy: Types.ObjectId
  createdAt: Date
  updatedAt: Date
  /** Set when a contract adopts or creates the window. Bookings leave this empty. */
  contractId?: Types.ObjectId
  assignmentType?: string
  sourceAssignmentId?: Types.ObjectId
  /** Plate at the time the window was written. Later vehicle edits do not change it. */
  vehiclePlate?: string
  kmOut?: number
  kmIn?: number
  fuelOut?: number
  fuelIn?: number
  inspectionNotes?: string
  condition?: string
  damageNotes?: string
  handoverAt?: Date
  returnAt?: Date
  approvedBy?: Types.ObjectId
  /** Period rate frozen when this assignment started. Later contract edits do not change it. */
  dailyRate?: string
  rateAmount?: string
  ratePeriod?: string
  rentalPeriod?: string
  /** Rental allocated to this assignment window, not the latest contract grand total. */
  rentalAmount?: string
  currency?: string
  replacementId?: Types.ObjectId
}

export interface IVehicleLock {
  vehicleId: Types.ObjectId
  token: string
  lockedUntil: Date
}
