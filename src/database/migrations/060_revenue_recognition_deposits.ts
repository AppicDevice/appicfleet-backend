import type { MigrationDefinition } from './types.js'

/**
 * Backfill straight-line recognition policy on existing revenue schedules.
 * Historical invoice, payment, recognition and deposit journals are left unchanged.
 */
export const migration060RevenueRecognitionDeposits: MigrationDefinition = {
  id: '060_revenue_recognition_deposits',
  name: 'Revenue recognition policy and deposit register fields',
  async up({ db }) {
    await db.collection('revenue_schedules').updateMany(
      { recognitionPolicy: { $exists: false } },
      { $set: { recognitionPolicy: 'STRAIGHT_LINE' } },
    )
  },
}
