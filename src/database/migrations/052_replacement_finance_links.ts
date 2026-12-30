import { ensureIndex } from './helpers.js'
import type { MigrationDefinition } from './types.js'

/**
 * Replacement rows can link the incremental invoice or credit created for that event.
 * Historical invoices stay unchanged.
 */
export const migration052ReplacementFinanceLinks: MigrationDefinition = {
  id: '052_replacement_finance_links',
  name: 'Index replacement finance document links',
  async up({ db }) {
    const replacements = db.collection('contract_replacements')
    await ensureIndex(replacements, { organizationId: 1, occurredAt: 1 })
    await ensureIndex(replacements, { invoiceId: 1 })
    await ensureIndex(replacements, { contractId: 1, occurredAt: 1 })
  },
}
