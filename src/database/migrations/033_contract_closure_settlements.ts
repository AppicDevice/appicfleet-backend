import { ensureIndex } from './helpers.js'
import type { MigrationDefinition } from './types.js'

/**
 * D040 — independent contract closure dimensions + settlement collection indexes.
 * Final statements live in contract_settlements and are never tax invoices.
 */
export const migration033ContractClosureSettlements: MigrationDefinition = {
  id: '033_contract_closure_settlements',
  name: 'Backfill contract.closure and ensure settlement indexes',
  async up({ db }) {
    const contracts = db.collection('contracts')
    await contracts.updateMany(
      { closure: { $exists: false } },
      {
        $set: {
          closure: {
            operationalStatus: 'OPEN',
            financialStatus: 'OPEN',
            depositStatus: 'OPEN',
            readinessStatus: 'BLOCKED',
          },
        },
      },
    )
    await contracts.updateMany(
      { status: 'COMPLETED', 'closure.operationalStatus': { $ne: 'CLOSED' } },
      { $set: { 'closure.operationalStatus': 'CLOSED' } },
    )
    await contracts.updateMany(
      { status: 'TERMINATED', 'closure.operationalStatus': { $ne: 'CLOSED' } },
      { $set: { 'closure.operationalStatus': 'CLOSED' } },
    )
    await ensureIndex(contracts, { organizationId: 1, 'closure.operationalStatus': 1, status: 1 })
    await ensureIndex(contracts, { organizationId: 1, 'closure.financialStatus': 1 })

    const settlements = db.collection('contract_settlements')
    await ensureIndex(settlements, { organizationId: 1, statementNumber: 1 }, { unique: true })
    await ensureIndex(settlements, { contractId: 1, kind: 1, status: 1 })
    await settlements.updateMany(
      { isTaxInvoice: { $ne: false } },
      { $set: { isTaxInvoice: false } },
    )
  },
  async down() {
    // Keep closure snapshots and settlement rows; indexes remain for safety.
  },
}
