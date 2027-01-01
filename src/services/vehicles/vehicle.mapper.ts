import {
  VEHICLE_CATEGORIES,
  toPublicEnum,
  type ComplianceState,
} from '../../constants/vehicles.js'
import type { IVehicleOwnership } from '../../interfaces/vehicle.interface.js'
import type { VehicleRecord } from '../../repositories/vehicles/vehicle.repository.js'
import type { VehicleStatusEventRecord } from '../../repositories/vehicles/vehicle-status-event.repository.js'
import { evaluateCompliance } from './compliance.js'

/** Legacy enum values stored UPPERCASE; free-text types are returned as entered. */
const LEGACY_CATEGORY_DISPLAY: Record<string, string> = {
  [VEHICLE_CATEGORIES.SEDAN]: 'Sedan',
  [VEHICLE_CATEGORIES.SUV]: 'SUV',
  [VEHICLE_CATEGORIES.VAN]: 'Van',
  [VEHICLE_CATEGORIES.TRUCK]: 'Truck',
  [VEHICLE_CATEGORIES.OTHER]: 'Other',
}

function toPublicCategory(value: string): string {
  return LEGACY_CATEGORY_DISPLAY[value.toUpperCase()] ?? value
}

export function toDateOnly(date: Date): string {
  return date.toISOString().slice(0, 10)
}

function optionalDateOnly(date: Date | undefined): string | undefined {
  return date ? toDateOnly(date) : undefined
}

export type VehicleListResource = {
  id: string
  plateNumber: string
  make: string
  model: string
  year: number
  color?: string
  category: string
  status: string
  ownershipType: string
  /** Investor / lender / lessor display name when applicable. */
  ownershipParty?: string
  mileageKm: number
  branchId: string
  legalEntityId: string
  complianceState: ComplianceState
  /** True when a primary photo is stored (fetch via GET /vehicles/:id/photo). */
  hasPhoto: boolean
  createdAt: string
}

function ownershipPartyName(vehicle: VehicleRecord): string | undefined {
  const ownership = vehicle.ownership
  if (!ownership) return undefined
  switch (vehicle.ownershipType) {
    case 'INVESTOR':
      return ownership.investorName
    case 'BORROWED':
      return ownership.lenderName
    case 'LEASED':
      return ownership.lessorName
    case 'FINANCED':
      return ownership.financerName ?? ownership.lessorName
    case 'COMPANY':
      return ownership.supplierName
    default:
      return undefined
  }
}

export type OwnershipResource = {
  purchasePrice?: string
  purchaseDate?: string
  supplierName?: string
  acquisitionExpenses?: string
  depreciationMethod?: string
  usefulLifeMonths?: number
  residualValue?: string
  decliningRatePercent?: string
  downPayment?: string
  financedAmount?: string
  financerName?: string
  interestRate?: string
  financingStartsOn?: string
  financingEndsOn?: string
  installmentAmount?: string
  numberOfInstallments?: number
  repaymentSchedule?: string
  outstandingBalance?: string
  installmentPrincipal?: string
  installmentInterest?: string
  financingCurrency?: string
  investorName?: string
  investorReference?: string
  investmentAgreement?: string
  ownershipPercentage?: string
  revenueSharePercent?: string
  profitDistribution?: string
  settlementNotes?: string
  lenderName?: string
  borrowingAgreement?: string
  borrowStartsOn?: string
  expectedReturnOn?: string
  agreedCharges?: string
  chargesCurrency?: string
  returnConditions?: string
  lessorName?: string
  leaseAgreement?: string
  leaseStartsOn?: string
  leaseEndsOn?: string
  leaseAmount?: string
  leaseCurrency?: string
  securityDeposit?: string
  paymentFrequency?: string
}

export type OwnershipLinksResource = {
  financeAgreementType: string
  financingId?: string
  investorInterestId?: string
  fixedAssetId?: string
  depreciable: boolean
  purchasable: boolean
  accountingTreatment?: string
}

export type ComplianceItemResource = { expiresOn: string | null; state: ComplianceState }

export type VehicleResource = Omit<VehicleListResource, 'complianceState'> & {
  organizationId: string
  vin?: string
  color?: string
  transmission: string
  fuelType: string
  seatingCapacity: number
  engineNumber?: string
  mileageKm: number
  fuelPercent?: number
  purchasedOn?: string
  salikTagNumber?: string
  mulkiyaNumber?: string
  latitude?: string
  longitude?: string
  featureOnWebsite: boolean
  notes?: string
  physicalStatus: string
  financialStatus: string
  preparationRequired: boolean
  ownership?: OwnershipResource
  ownershipLinks?: OwnershipLinksResource
  acquisition: {
    purchaseOrderId?: string
    goodsReceiptId?: string
    vendorInvoiceId?: string
    landedCost?: string
    landedCostCurrency?: string
    financingId?: string
    investorId?: string
    assetRecognized?: boolean
  } | null
  gps: {
    latitude: string | null
    longitude: string | null
    gpsUpdatedAt: string | null
    stale: boolean
    immobilizationSupported: boolean
  }
  compliance: {
    registration: ComplianceItemResource
    insurance: ComplianceItemResource
    inspection: ComplianceItemResource
    overall: ComplianceState
  }
  createdBy: string
  updatedAt: string
}

function toOwnershipResource(ownership: IVehicleOwnership | undefined): OwnershipResource | undefined {
  if (!ownership) return undefined
  return {
    purchasePrice: ownership.purchasePrice,
    purchaseDate: optionalDateOnly(ownership.purchaseDate),
    supplierName: ownership.supplierName,
    acquisitionExpenses: ownership.acquisitionExpenses,
    depreciationMethod: ownership.depreciationMethod
      ? toPublicEnum(ownership.depreciationMethod)
      : undefined,
    usefulLifeMonths: ownership.usefulLifeMonths,
    residualValue: ownership.residualValue,
    decliningRatePercent: ownership.decliningRatePercent,
    downPayment: ownership.downPayment,
    financedAmount: ownership.financedAmount,
    financerName: ownership.financerName,
    interestRate: ownership.interestRate,
    financingStartsOn: optionalDateOnly(ownership.financingStartsOn),
    financingEndsOn: optionalDateOnly(ownership.financingEndsOn),
    installmentAmount: ownership.installmentAmount,
    numberOfInstallments: ownership.numberOfInstallments,
    repaymentSchedule: ownership.repaymentSchedule,
    outstandingBalance: ownership.outstandingBalance,
    installmentPrincipal: ownership.installmentPrincipal,
    installmentInterest: ownership.installmentInterest,
    financingCurrency: ownership.financingCurrency,
    investorName: ownership.investorName,
    investorReference: ownership.investorReference,
    investmentAgreement: ownership.investmentAgreement,
    ownershipPercentage: ownership.ownershipPercentage,
    revenueSharePercent: ownership.revenueSharePercent,
    profitDistribution: ownership.profitDistribution,
    settlementNotes: ownership.settlementNotes,
    lenderName: ownership.lenderName,
    borrowingAgreement: ownership.borrowingAgreement,
    borrowStartsOn: optionalDateOnly(ownership.borrowStartsOn),
    expectedReturnOn: optionalDateOnly(ownership.expectedReturnOn),
    agreedCharges: ownership.agreedCharges,
    chargesCurrency: ownership.chargesCurrency,
    returnConditions: ownership.returnConditions,
    lessorName: ownership.lessorName,
    leaseAgreement: ownership.leaseAgreement,
    leaseStartsOn: optionalDateOnly(ownership.leaseStartsOn),
    leaseEndsOn: optionalDateOnly(ownership.leaseEndsOn),
    leaseAmount: ownership.leaseAmount,
    leaseCurrency: ownership.leaseCurrency,
    securityDeposit: ownership.securityDeposit,
    paymentFrequency: ownership.paymentFrequency
      ? toPublicEnum(ownership.paymentFrequency)
      : undefined,
  }
}

/**
 * Slim list row. The compliance state is evaluated at read time from the stored dates, so it is
 * never stale in the response (the stored `complianceState` only powers the list filter).
 */
export function toVehicleListResource(vehicle: VehicleRecord, now: Date): VehicleListResource {
  const party = ownershipPartyName(vehicle)
  return {
    id: vehicle.id,
    plateNumber: vehicle.plateNumber,
    make: vehicle.make,
    model: vehicle.model,
    year: vehicle.year,
    color: vehicle.color,
    category: toPublicCategory(vehicle.category),
    status: toPublicEnum(vehicle.status),
    ownershipType: toPublicEnum(vehicle.ownershipType),
    ownershipParty: party,
    mileageKm: vehicle.mileageKm,
    branchId: vehicle.branchId,
    legalEntityId: vehicle.legalEntityId,
    complianceState: evaluateCompliance(vehicle.compliance, now).overall,
    hasPhoto: Boolean(vehicle.photoStorageKey),
    createdAt: vehicle.createdAt.toISOString(),
  }
}

export function toVehicleResource(vehicle: VehicleRecord, now: Date): VehicleResource {
  const states = evaluateCompliance(vehicle.compliance, now)
  const { registrationExpiresOn, insuranceExpiresOn, inspectionExpiresOn } = vehicle.compliance
  return {
    id: vehicle.id,
    organizationId: vehicle.organizationId,
    plateNumber: vehicle.plateNumber,
    vin: vehicle.vin,
    make: vehicle.make,
    model: vehicle.model,
    year: vehicle.year,
    color: vehicle.color,
    category: toPublicCategory(vehicle.category),
    transmission: toPublicEnum(vehicle.transmission),
    fuelType: toPublicEnum(vehicle.fuelType),
    seatingCapacity: vehicle.seatingCapacity,
    engineNumber: vehicle.engineNumber,
    mileageKm: vehicle.mileageKm,
    fuelPercent: vehicle.fuelPercent,
    purchasedOn: optionalDateOnly(vehicle.purchasedOn),
    salikTagNumber: vehicle.salikTagNumber,
    mulkiyaNumber: vehicle.mulkiyaNumber,
    latitude: vehicle.latitude,
    longitude: vehicle.longitude,
    featureOnWebsite: Boolean(vehicle.featureOnWebsite),
    notes: vehicle.notes,
    status: toPublicEnum(vehicle.status),
    physicalStatus: toPublicEnum(vehicle.physicalStatus),
    financialStatus: toPublicEnum(vehicle.financialStatus),
    preparationRequired: Boolean(vehicle.preparationRequired),
    ownershipType: toPublicEnum(vehicle.ownershipType),
    ownership: toOwnershipResource(vehicle.ownership),
    branchId: vehicle.branchId,
    legalEntityId: vehicle.legalEntityId,
    acquisition: vehicle.acquisition
      ? {
          purchaseOrderId: vehicle.acquisition.purchaseOrderId,
          goodsReceiptId: vehicle.acquisition.goodsReceiptId,
          vendorInvoiceId: vehicle.acquisition.vendorInvoiceId,
          landedCost: vehicle.acquisition.landedCost,
          landedCostCurrency: vehicle.acquisition.landedCostCurrency,
          financingId: vehicle.acquisition.financingId,
          investorId: vehicle.acquisition.investorId,
          assetRecognized: Boolean(vehicle.acquisition.assetRecognized),
        }
      : null,
    gps: {
      latitude: vehicle.latitude ?? null,
      longitude: vehicle.longitude ?? null,
      gpsUpdatedAt: vehicle.gpsUpdatedAt ? vehicle.gpsUpdatedAt.toISOString() : null,
      stale: !vehicle.gpsUpdatedAt || Date.now() - vehicle.gpsUpdatedAt.getTime() > 15 * 60 * 1000,
      immobilizationSupported: false,
    },
    compliance: {
      registration: {
        expiresOn: registrationExpiresOn ? toDateOnly(registrationExpiresOn) : null,
        state: states.registration,
      },
      insurance: {
        expiresOn: insuranceExpiresOn ? toDateOnly(insuranceExpiresOn) : null,
        state: states.insurance,
      },
      inspection: {
        expiresOn: inspectionExpiresOn ? toDateOnly(inspectionExpiresOn) : null,
        state: states.inspection,
      },
      overall: states.overall,
    },
    hasPhoto: Boolean(vehicle.photoStorageKey),
    createdBy: vehicle.createdBy,
    createdAt: vehicle.createdAt.toISOString(),
    updatedAt: vehicle.updatedAt.toISOString(),
  }
}

export type VehicleStatusEventResource = {
  id: string
  vehicleId: string
  branchId: string
  fromStatus: string
  toStatus: string
  reason: string
  actorUserId: string
  createdAt: string
}

export function toStatusEventResource(event: VehicleStatusEventRecord): VehicleStatusEventResource {
  return {
    id: event.id,
    vehicleId: event.vehicleId,
    branchId: event.branchId,
    fromStatus: toPublicEnum(event.fromStatus),
    toStatus: toPublicEnum(event.toStatus),
    reason: event.reason,
    actorUserId: event.actorUserId,
    createdAt: event.createdAt.toISOString(),
  }
}
