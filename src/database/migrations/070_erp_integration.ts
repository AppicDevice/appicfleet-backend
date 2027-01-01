import { ensureIndex } from './helpers.js'
import type { MigrationDefinition } from './types.js'

/** Module 18: outbox correlation, failure listing, and retry indexes. */
export const migration070ErpIntegration: MigrationDefinition = {
  id: '070_erp_integration',
  name: 'ERP integration outbox correlation and failure indexes',
  async up({ db }) {
    await ensureIndex(db.collection('outbox_events'), { status: 1, availableAt: 1, attempts: 1 })
    await ensureIndex(db.collection('outbox_events'), { organizationId: 1, status: 1, updatedAt: -1 })
    await ensureIndex(db.collection('outbox_events'), { correlationId: 1 }, { sparse: true })
  },
}
