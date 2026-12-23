import type { MigrationDefinition } from './types.js'

/**
 * Freeze assignment rental snapshots so later contract edits do not rewrite
 * historical calendar rates. Reconstruct replacement windows from billing snapshots.
 */
export const migration046AssignmentPricingSnapshots: MigrationDefinition = {
  id: '046_assignment_pricing_snapshots',
  name: 'Backfill assignment rental snapshots',
  async up({ db }) {
    const assignments = db.collection('vehicle_assignments')
    const contracts = db.collection('contracts')
    const replacements = db.collection('contract_replacements')

    const replacementRows = await replacements.find({}).toArray()
    for (const row of replacementRows) {
      const snapshot =
        row.billingSnapshot && typeof row.billingSnapshot === 'object'
          ? (row.billingSnapshot as Record<string, unknown>)
          : {}
      const originalRate = typeof snapshot.originalUnitRate === 'string' ? snapshot.originalUnitRate : undefined
      const replacementRate =
        typeof snapshot.replacementUnitRate === 'string' ? snapshot.replacementUnitRate : originalRate
      const previousAmount =
        typeof snapshot.previousVehicleAllocation === 'string' ? snapshot.previousVehicleAllocation : undefined
      const replacementAmount =
        typeof snapshot.replacementVehicleAllocation === 'string'
          ? snapshot.replacementVehicleAllocation
          : undefined
      if (row.previousAssignmentId) {
        await assignments.updateOne(
          { _id: row.previousAssignmentId, dailyRate: { $in: [null, ''] } },
          {
            $set: {
              ...(originalRate ? { dailyRate: originalRate, rateAmount: originalRate } : {}),
              ...(previousAmount ? { rentalAmount: previousAmount } : {}),
              replacementId: row._id,
            },
          },
        )
        await assignments.updateOne(
          { _id: row.previousAssignmentId, rentalAmount: { $exists: false } },
          {
            $set: {
              ...(previousAmount ? { rentalAmount: previousAmount } : {}),
              replacementId: row._id,
            },
          },
        )
      }
      if (row.replacementAssignmentId) {
        await assignments.updateOne(
          { _id: row.replacementAssignmentId },
          {
            $set: {
              ...(replacementRate ? { dailyRate: replacementRate, rateAmount: replacementRate } : {}),
              ...(replacementAmount ? { rentalAmount: replacementAmount } : {}),
              replacementId: row._id,
            },
          },
        )
      }
    }

    const openAssignments = await assignments
      .find({
        contractId: { $exists: true },
        status: { $in: ['ACTIVE', 'SUSPENDED'] },
        $or: [{ dailyRate: { $exists: false } }, { dailyRate: null }, { dailyRate: '' }],
      })
      .toArray()
    for (const assignment of openAssignments) {
      const contract = await contracts.findOne({ _id: assignment.contractId })
      const details = (contract?.details ?? {}) as Record<string, unknown>
      const rate =
        typeof details.dailyRate === 'string'
          ? details.dailyRate
          : typeof details.rate === 'string'
            ? details.rate
            : undefined
      const rentalAmount =
        typeof details.amountOverride === 'string'
          ? details.amountOverride
          : typeof details.netAmount === 'string'
            ? details.netAmount
            : undefined
      if (!rate && !rentalAmount) continue
      const period = String(details.rentalPeriod ?? 'daily').toLowerCase()
      await assignments.updateOne(
        { _id: assignment._id },
        {
          $set: {
            ...(rate ? { dailyRate: rate, rateAmount: rate } : {}),
            ...(rentalAmount ? { rentalAmount } : {}),
            ratePeriod: period.includes('month')
              ? 'monthly'
              : period.includes('week')
                ? 'weekly'
                : period.includes('year')
                  ? 'yearly'
                  : 'daily',
            rentalPeriod: period.includes('month')
              ? 'monthly'
              : period.includes('week')
                ? 'weekly'
                : period.includes('year')
                  ? 'yearly'
                  : 'daily',
            currency: typeof details.currency === 'string' ? details.currency : 'AED',
          },
        },
      )
    }
  },
}
