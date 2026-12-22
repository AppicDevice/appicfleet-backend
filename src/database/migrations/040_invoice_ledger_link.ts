import { dropIndexIfExists, ensureIndex } from './helpers.js'
import type { MigrationDefinition } from './types.js'

/** Index posted invoices missing a ledger journal. Does not create historical journals. */
export const migration040InvoiceLedgerLink: MigrationDefinition = {
  id: '040_invoice_ledger_link',
  name: 'Index posted invoices by accounting journal link',
  async up({ db }) {
    await ensureIndex(db.collection('invoices'), { organizationId: 1, status: 1, accountingJournalId: 1 })
  },
  async down({ db }) {
    await dropIndexIfExists(db.collection('invoices'), 'organizationId_1_status_1_accountingJournalId_1')
  },
}
