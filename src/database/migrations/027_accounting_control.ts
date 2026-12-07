import { dropIndexIfExists, ensureIndex } from './helpers.js'
import type { MigrationDefinition } from './types.js'

/** D041 — recurring journal templates + control indexes. */
export const migration027AccountingControl: MigrationDefinition = {
  id: '027_accounting_control',
  name: 'Create accounting control indexes for recurring journals',
  async up({ db }) {
    await ensureIndex(
      db.collection('recurring_journal_templates'),
      { organizationId: 1, legalEntityId: 1, status: 1, nextRunDate: 1 },
    )
    await ensureIndex(db.collection('recurring_journal_templates'), { organizationId: 1, name: 1 })
  },
  async down({ db }) {
    await dropIndexIfExists(
      db.collection('recurring_journal_templates'),
      'organizationId_1_legalEntityId_1_status_1_nextRunDate_1',
    )
    await dropIndexIfExists(db.collection('recurring_journal_templates'), 'organizationId_1_name_1')
  },
}
