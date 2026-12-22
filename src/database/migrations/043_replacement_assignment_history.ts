import type { MigrationDefinition } from './types.js'

/**
 * Keep each contract vehicle window as its own historical assignment.
 * Backfill KM/fuel from replacement close-out rows. Do not rewrite vehicle ids.
 */
export const migration043ReplacementAssignmentHistory: MigrationDefinition = {
  id: '043_replacement_assignment_history',
  name: 'Backfill replacement assignment custody fields',
  async up({ db }) {
    const assignments = db.collection('vehicle_assignments')
    const replacements = db.collection('contract_replacements')
    const charges = db.collection('contract_charges')

    await charges.updateMany(
      { billingStatus: { $exists: false } },
      { $set: { billingStatus: 'PENDING' } },
    )

    const rows = await replacements.find({}).toArray()
    for (const row of rows) {
      if (row.previousAssignmentId) {
        await assignments.updateOne(
          { _id: row.previousAssignmentId },
          {
            $set: {
              ...(row.previousMileageKm != null ? { kmIn: row.previousMileageKm } : {}),
              ...(row.previousFuelPercent != null ? { fuelIn: row.previousFuelPercent } : {}),
              ...(row.previousDamageNotes ? { damageNotes: row.previousDamageNotes } : {}),
              ...(row.occurredAt ? { returnAt: row.occurredAt, closedAt: row.occurredAt } : {}),
              ...(row.approvedBy ? { approvedBy: row.approvedBy } : {}),
            },
          },
        )
      }
      if (row.replacementAssignmentId) {
        await assignments.updateOne(
          { _id: row.replacementAssignmentId },
          {
            $set: {
              ...(row.newMileageKm != null || row.mileageKm != null
                ? { kmOut: row.newMileageKm ?? row.mileageKm }
                : {}),
              ...(row.newFuelPercent != null ? { fuelOut: row.newFuelPercent } : {}),
              ...(row.occurredAt ? { handoverAt: row.occurredAt } : {}),
              ...(row.approvedBy ? { approvedBy: row.approvedBy } : {}),
            },
          },
        )
      }
    }
  },
}
