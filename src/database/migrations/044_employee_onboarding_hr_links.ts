import type { MigrationDefinition } from './types.js'

/**
 * Default existing commission plans to whole-amount tiers.
 * Employee onboarding fields are additive and do not require a backfill.
 */
export const migration044EmployeeOnboardingHrLinks: MigrationDefinition = {
  id: '044_employee_onboarding_hr_links',
  name: 'Default commission tier mode and employee HR indexes',
  async up({ db }) {
    await db.collection('commission_plans').updateMany(
      { tierMode: { $exists: false } },
      { $set: { tierMode: 'WHOLE_AMOUNT' } },
    )
    await db.collection('employees').createIndex({ organizationId: 1, commissionPlanId: 1 })
    await db.collection('employees').createIndex({ organizationId: 1, leavePolicyId: 1 })
  },
}
