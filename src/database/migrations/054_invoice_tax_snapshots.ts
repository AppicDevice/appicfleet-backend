import { ensureIndex } from './helpers.js'
import type { MigrationDefinition } from './types.js'

/**
 * AFV2-005 — indexes for issued tax snapshots and mismatch reporting.
 * Issued invoices and historical tax submissions are not rewritten.
 */
export const migration054InvoiceTaxSnapshots: MigrationDefinition = {
  id: '054_invoice_tax_snapshots',
  name: 'Index issued tax snapshot fields without rewriting history',
  async up({ db }) {
    await ensureIndex(db.collection('invoice_lines'), { organizationId: 1, taxCode: 1 })
    await ensureIndex(db.collection('credit_note_lines'), { organizationId: 1, taxCode: 1 })
    await ensureIndex(db.collection('debit_note_lines'), { organizationId: 1, taxCode: 1 })
    await ensureIndex(db.collection('tax_transactions'), { organizationId: 1, documentNumber: 1, taxCode: 1 })
  },
}
