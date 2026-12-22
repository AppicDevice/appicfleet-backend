import type { MigrationDefinition } from './types.js'

const FINANCING_FIELDS = [
  'downPayment',
  'financedAmount',
  'interestRate',
  'numberOfInstallments',
  'financerName',
  'financingStartsOn',
  'financingEndsOn',
  'installmentAmount',
  'outstandingBalance',
  'repaymentSchedule',
] as const

function present(value: unknown): boolean {
  return value !== undefined && value !== null && value !== ''
}

/**
 * Add FINANCED as a vehicle ownership type.
 * Existing COMPANY / INVESTOR / BORROWED rows keep their classification.
 * True leases (lessor + lease schedule, no loan fields) stay LEASED.
 * LEASED rows that stored loan fields are reclassified to FINANCED.
 */
export const migration042VehicleOwnershipFinanced: MigrationDefinition = {
  id: '042_vehicle_ownership_financed',
  name: 'Split financed vehicles from leased ownership',
  async up({ db }) {
    const vehicles = db.collection('vehicles')
    const agreements = db.collection('finance_agreements')
    const interests = db.collection('investor_interests')
    const assets = db.collection('fixed_assets')

    const leased = await vehicles.find({ ownershipType: 'LEASED' }).toArray()
    for (const vehicle of leased) {
      const ownership = (vehicle.ownership ?? {}) as Record<string, unknown>
      const financed = FINANCING_FIELDS.some((field) => present(ownership[field]))
      if (!financed) continue

      const next: Record<string, unknown> = { ...ownership }
      if (!present(next.financerName) && present(next.lessorName)) next.financerName = next.lessorName
      if (!present(next.financingStartsOn) && present(next.leaseStartsOn)) {
        next.financingStartsOn = next.leaseStartsOn
      }
      if (!present(next.financingEndsOn) && present(next.leaseEndsOn)) {
        next.financingEndsOn = next.leaseEndsOn
      }
      if (!present(next.installmentAmount) && present(next.leaseAmount)) {
        next.installmentAmount = next.leaseAmount
      }
      if (!present(next.financingCurrency) && present(next.leaseCurrency)) {
        next.financingCurrency = next.leaseCurrency
      }

      delete next.lessorName
      delete next.leaseAgreement
      delete next.leaseStartsOn
      delete next.leaseEndsOn
      delete next.leaseAmount
      delete next.leaseCurrency
      delete next.securityDeposit
      delete next.paymentFrequency

      await vehicles.updateOne(
        { _id: vehicle._id },
        { $set: { ownershipType: 'FINANCED', ownership: next } },
      )
    }

    const linked = await vehicles
      .find({})
      .project({ _id: 1, organizationId: 1, acquisition: 1 })
      .toArray()
    for (const vehicle of linked) {
      const acquisition = (vehicle.acquisition ?? {}) as Record<string, unknown>
      const patch: Record<string, unknown> = {}

      if (!present(acquisition.financingId)) {
        const agreement = await agreements.findOne({
          organizationId: vehicle.organizationId,
          vehicleId: vehicle._id,
        })
        if (agreement) patch['acquisition.financingId'] = String(agreement._id)
      }
      if (!present(acquisition.investorId)) {
        const interest = await interests.findOne({
          organizationId: vehicle.organizationId,
          vehicleId: vehicle._id,
        })
        if (interest) patch['acquisition.investorId'] = String(interest._id)
      }
      if (!acquisition.assetRecognized) {
        const asset = await assets.findOne({
          organizationId: vehicle.organizationId,
          vehicleId: vehicle._id,
        })
        if (asset) patch['acquisition.assetRecognized'] = true
      }
      if (Object.keys(patch).length > 0) {
        await vehicles.updateOne({ _id: vehicle._id }, { $set: patch })
      }
    }
  },
}
