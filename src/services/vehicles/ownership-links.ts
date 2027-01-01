import { FINANCE_AGREEMENT_TYPES, type FinanceAgreementType } from '../../constants/accounting.js'
import { OWNERSHIP_TYPES, toPublicEnum, type OwnershipType } from '../../constants/vehicles.js'
import {
  findFinanceAgreementById,
  findFinanceAgreementByVehicleId,
  findInvestorInterestById,
  findInvestorInterestByVehicleId,
} from '../../repositories/accounting/financing.repository.js'
import { findFixedAssetByVehicleId } from '../../repositories/accounting/depreciation.repository.js'
import {
  updateVehicle,
  type VehicleRecord,
} from '../../repositories/vehicles/vehicle.repository.js'
import { conflict, invalidField } from '../../utils/httpErrors.js'
import { compareMoney, normalizeMoney } from '../../utils/money.js'
import type { OwnershipLinksResource } from './vehicle.mapper.js'
import { isDepreciableOwnership, isPurchasableOwnership, ownershipAccountingTreatment } from './ownership-rules.js'

export function agreementTypeForOwnership(type: OwnershipType): FinanceAgreementType {
  switch (type) {
    case OWNERSHIP_TYPES.COMPANY:
      return FINANCE_AGREEMENT_TYPES.OWNED
    case OWNERSHIP_TYPES.FINANCED:
      return FINANCE_AGREEMENT_TYPES.FINANCED
    case OWNERSHIP_TYPES.LEASED:
      return FINANCE_AGREEMENT_TYPES.LEASED
    case OWNERSHIP_TYPES.BORROWED:
      return FINANCE_AGREEMENT_TYPES.BORROWED
    case OWNERSHIP_TYPES.INVESTOR:
      return FINANCE_AGREEMENT_TYPES.INVESTOR
  }
}

export async function loadOwnershipLinks(vehicle: VehicleRecord): Promise<OwnershipLinksResource> {
  const [agreement, interest, asset] = await Promise.all([
    vehicle.acquisition?.financingId
      ? findFinanceAgreementById(vehicle.acquisition.financingId)
      : findFinanceAgreementByVehicleId(vehicle.organizationId, vehicle.id),
    vehicle.acquisition?.investorId
      ? findInvestorInterestById(vehicle.acquisition.investorId)
      : findInvestorInterestByVehicleId(vehicle.organizationId, vehicle.id),
    findFixedAssetByVehicleId(vehicle.organizationId, vehicle.id),
  ])

  return {
    financeAgreementType: toPublicEnum(agreementTypeForOwnership(vehicle.ownershipType)),
    financingId: agreement?.id ?? vehicle.acquisition?.financingId,
    investorInterestId: interest?.id ?? vehicle.acquisition?.investorId,
    fixedAssetId: asset?.id,
    depreciable: isDepreciableOwnership(vehicle.ownershipType),
    purchasable: isPurchasableOwnership(vehicle.ownershipType),
    accountingTreatment: ownershipAccountingTreatment(vehicle.ownershipType),
  }
}

/** Attach existing finance, investor and asset records to the vehicle acquisition snapshot. */
export async function syncVehicleOwnershipLinks(vehicle: VehicleRecord): Promise<VehicleRecord> {
  const links = await loadOwnershipLinks(vehicle)
  const existing = vehicle.acquisition ?? {}
  const next = {
    ...existing,
    financingId: links.financingId ?? existing.financingId,
    investorId:
      vehicle.ownershipType === OWNERSHIP_TYPES.INVESTOR
        ? (links.investorInterestId ?? existing.investorId)
        : existing.investorId,
    assetRecognized: Boolean(existing.assetRecognized || links.fixedAssetId),
  }
  const changed =
    next.financingId !== existing.financingId ||
    next.investorId !== existing.investorId ||
    Boolean(next.assetRecognized) !== Boolean(existing.assetRecognized)
  if (!changed) return vehicle
  const updated = await updateVehicle(vehicle.id, vehicle.organizationId, { acquisition: next })
  return updated ?? vehicle
}

export async function assertAgreementMatchesVehicle(
  vehicle: VehicleRecord,
  agreementType: FinanceAgreementType,
) {
  const expected = agreementTypeForOwnership(vehicle.ownershipType)
  if (agreementType !== expected) {
    throw invalidField(
      'agreementType',
      `Agreement type must match the vehicle ownership (${expected.toLowerCase()}).`,
    )
  }
}

export async function assertVehicleCanBeDepreciated(vehicle: VehicleRecord) {
  if (!isDepreciableOwnership(vehicle.ownershipType)) {
    throw conflict('Only company-owned or financed vehicles can be capitalized and depreciated.')
  }
}

export async function assertAcquisitionMatchesOwnership(
  vehicle: VehicleRecord,
  body: {
    financingId?: string
    investorId?: string
    recognizeAsset?: boolean
    landedCost?: string
  },
) {
  if (body.recognizeAsset) await assertVehicleCanBeDepreciated(vehicle)
  if (!isPurchasableOwnership(vehicle.ownershipType) && (body.recognizeAsset || body.landedCost)) {
    throw conflict('Procurement cost and asset recognition apply to company-owned or financed vehicles.')
  }
  if (body.financingId) {
    const agreement = await findFinanceAgreementById(body.financingId)
    if (!agreement || agreement.organizationId !== vehicle.organizationId) {
      throw invalidField('financingId', 'Finance agreement was not found.')
    }
    if (agreement.vehicleId && agreement.vehicleId !== vehicle.id) {
      throw invalidField('financingId', 'Finance agreement belongs to another vehicle.')
    }
    await assertAgreementMatchesVehicle(vehicle, agreement.agreementType)
  }
  if (body.investorId) {
    if (vehicle.ownershipType !== OWNERSHIP_TYPES.INVESTOR) {
      throw invalidField('investorId', 'Investor links apply to investor-owned vehicles.')
    }
    const interest = await findInvestorInterestById(body.investorId)
    if (interest) {
      if (interest.organizationId !== vehicle.organizationId) {
        throw invalidField('investorId', 'Investor interest was not found.')
      }
      if (interest.vehicleId && interest.vehicleId !== vehicle.id) {
        throw invalidField('investorId', 'Investor interest belongs to another vehicle.')
      }
      const expectedShare = vehicle.ownership?.ownershipPercentage ?? vehicle.ownership?.revenueSharePercent
      if (expectedShare && compareMoney(normalizeMoney(interest.sharePercent), normalizeMoney(expectedShare)) !== 0) {
        throw invalidField(
          'investorId',
          'Investor share must match the vehicle ownership or revenue-share percentage.',
        )
      }
    }
  }
}
