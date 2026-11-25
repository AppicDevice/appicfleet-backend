import { dropIndexIfExists, ensureIndex } from './helpers.js'
import type { MigrationDefinition } from './types.js'

export const migration022ContractDocuments: MigrationDefinition = {
  id: '022_contract_documents',
  name: 'Create contract document index',
  async up({ db }) {
    await ensureIndex(db.collection('contract_documents'), { contractId: 1, createdAt: -1 })
  },
  async down({ db }) {
    await dropIndexIfExists(db.collection('contract_documents'), 'contractId_1_createdAt_-1')
  },
}
