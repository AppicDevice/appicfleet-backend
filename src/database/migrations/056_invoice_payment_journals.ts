import { ensureIndex } from './helpers.js'
import type { MigrationDefinition } from './types.js'

function normalizeKey(key: Record<string, number>): string {
  return Object.entries(key)
    .map(([field, direction]) => `${field}_${direction}`)
    .join('_')
}

/**
 * Indexes for automatic invoice/payment journals.
 * Source uniqueness prevents a second posted journal for the same invoice or payment.
 */
export const migration056InvoicePaymentJournals: MigrationDefinition = {
  id: '056_invoice_payment_journals',
  name: 'Invoice and payment journal source indexes',
  async up({ db }) {
    const journals = db.collection('journal_entries')
    const lines = db.collection('journal_lines')
    try {
      const existing = await journals.indexes()
      const sourceKey = normalizeKey({ organizationId: 1, sourceType: 1, sourceId: 1 })
      const match = existing.find(
        (index) => index.key && normalizeKey(index.key as Record<string, number>) === sourceKey,
      )
      if (match?.name && !match.unique) {
        await journals.dropIndex(match.name)
      }
    } catch (error) {
      const err = error as { code?: number; codeName?: string }
      if (err.code !== 26 && err.codeName !== 'NamespaceNotFound') throw error
    }

    await ensureIndex(
      journals,
      { organizationId: 1, sourceType: 1, sourceId: 1 },
      {
        unique: true,
        name: 'journal_source_type_id_unique',
        partialFilterExpression: {
          sourceId: { $type: 'objectId' },
          sourceType: { $in: ['INVOICE', 'PAYMENT', 'REVERSAL'] },
        },
      },
    )
    await ensureIndex(journals, { organizationId: 1, customerId: 1, accountingDate: -1 })
    await ensureIndex(lines, { organizationId: 1, invoiceId: 1 })
    await ensureIndex(lines, { organizationId: 1, paymentId: 1 })
  },
}
