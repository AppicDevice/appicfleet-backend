import { dropIndexIfExists, ensureIndex } from './helpers.js'
import type { MigrationDefinition } from './types.js'

/**
 * Extension records keep an independent finance snapshot: reference, prior/new
 * end dates, VAT, invoice, and financial event. Original issued invoices stay unchanged.
 */
export const migration051ContractExtensionFinanceSnapshot: MigrationDefinition = {
  id: '051_contract_extension_finance_snapshot',
  name: 'Index contract extension finance snapshot fields',
  async up({ db }) {
    const extensions = db.collection('contract_extensions')
    await ensureIndex(
      extensions,
      { contractId: 1, extensionReference: 1 },
      {
        unique: true,
        partialFilterExpression: { extensionReference: { $type: 'string' } },
      },
    )
    await ensureIndex(extensions, { organizationId: 1, createdAt: 1 })
    await ensureIndex(extensions, { invoiceId: 1 })
  },
  async down({ db }) {
    const extensions = db.collection('contract_extensions')
    await dropIndexIfExists(extensions, [
      'contractId_1_extensionReference_1',
      'organizationId_1_createdAt_1',
      'invoiceId_1',
    ])
  },
}
