import type { MigrationDefinition } from './types.js'

/**
 * Backfill invoice contract numbers for search. Historical journals are not rewritten.
 */
export const migration062CustomerInvoicing: MigrationDefinition = {
  id: '062_customer_invoicing',
  name: 'Invoice contract number backfill for collections search',
  async up({ db }) {
    const invoices = await db
      .collection('invoices')
      .find({
        contractId: { $exists: true, $ne: null },
        $or: [{ contractNumber: { $exists: false } }, { contractNumber: null }, { contractNumber: '' }],
      })
      .project({ _id: 1, contractId: 1 })
      .toArray()
    for (const invoice of invoices) {
      const contract = await db.collection('contracts').findOne({ _id: invoice.contractId }, { projection: { contractNumber: 1 } })
      if (!contract?.contractNumber) continue
      await db.collection('invoices').updateOne({ _id: invoice._id }, { $set: { contractNumber: String(contract.contractNumber) } })
    }
  },
}
