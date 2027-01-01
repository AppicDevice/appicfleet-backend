import type { MigrationDefinition } from './types.js'

/**
 * Backfill vehicle-financing agreement fields.
 * Historical finance_payments rows are left unchanged.
 */
export const migration059VehicleFinancing: MigrationDefinition = {
  id: '059_vehicle_financing',
  name: 'Vehicle financing schedule and agreement fields',
  async up({ db }) {
    const agreements = db.collection('finance_agreements')
    const rows = await agreements.find({}).toArray()
    for (const row of rows) {
      await agreements.updateOne(
        { _id: row._id },
        {
          $set: {
            firstInstallmentDate: row.firstInstallmentDate ?? row.startsOn,
            durationMonths: row.durationMonths ?? row.installmentCount,
            paymentFrequency: row.paymentFrequency ?? 'MONTHLY',
            downPayment: row.downPayment ?? '0.00',
            fees: row.fees ?? '0.00',
            balloonPayment: row.balloonPayment ?? '0.00',
            interestMethod: row.interestMethod ?? 'REDUCING_BALANCE',
            schedule: Array.isArray(row.schedule) ? row.schedule : [],
          },
        },
      )
    }
  },
}
