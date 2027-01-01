import { ensureIndex } from './helpers.js'
import type { MigrationDefinition } from './types.js'

/** Module 17: investor agreements, settlements, and settlement payments. */
export const migration069InvestorSettlements: MigrationDefinition = {
  id: '069_investor_settlements',
  name: 'Investor agreement and settlement indexes',
  async up({ db }) {
    await ensureIndex(db.collection('investor_agreements'), { organizationId: 1, agreementNumber: 1 }, { unique: true })
    await ensureIndex(db.collection('investor_agreements'), { organizationId: 1, investorId: 1, status: 1 })
    await ensureIndex(db.collection('investor_agreements'), { organizationId: 1, 'vehicles.vehicleId': 1, status: 1 })
    await ensureIndex(db.collection('investor_settlements'), { organizationId: 1, settlementNumber: 1 }, { unique: true })
    await ensureIndex(db.collection('investor_settlements'), { organizationId: 1, investorId: 1, periodStart: -1 })
    await ensureIndex(db.collection('investor_settlements'), { agreementId: 1, periodStart: 1, periodEnd: 1 })
    await ensureIndex(db.collection('investor_settlement_payments'), { settlementId: 1, createdAt: -1 })
    await ensureIndex(db.collection('investor_settlement_payments'), { investorId: 1, createdAt: -1 })
  },
}
