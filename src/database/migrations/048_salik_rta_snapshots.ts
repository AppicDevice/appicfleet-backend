import { dropIndexIfExists, ensureIndex } from './helpers.js'
import type { MigrationDefinition } from './types.js'

/** Historical Salik / RTA ingest snapshots and per-tenant API credentials. */
export const migration048SalikRtaSnapshots: MigrationDefinition = {
  id: '048_salik_rta_snapshots',
  name: 'Create Salik, RTA snapshot and integration credential indexes',
  async up({ db }) {
    await ensureIndex(db.collection('salik_snapshots'), { organizationId: 1, createdAt: -1 })
    await ensureIndex(db.collection('salik_snapshots'), { organizationId: 1, client_id: 1, createdAt: -1 })
    await ensureIndex(db.collection('rta_snapshots'), { organizationId: 1, createdAt: -1 })
    await ensureIndex(db.collection('rta_snapshots'), { organizationId: 1, client_id: 1, createdAt: -1 })
    await ensureIndex(db.collection('rta_snapshots'), { organizationId: 1, traffic_file_no: 1, createdAt: -1 })
    await ensureIndex(db.collection('integration_credentials'), { organizationId: 1 }, { unique: true })
    await ensureIndex(
      db.collection('integration_credentials'),
      { keyHash: 1 },
      { unique: true, partialFilterExpression: { keyHash: { $type: 'string' } } },
    )
    await ensureIndex(
      db.collection('integration_credentials'),
      { salikClientId: 1 },
      { unique: true, partialFilterExpression: { salikClientId: { $type: 'string' } } },
    )
    await ensureIndex(
      db.collection('integration_credentials'),
      { rtaClientId: 1 },
      { unique: true, partialFilterExpression: { rtaClientId: { $type: 'string' } } },
    )
  },
  async down({ db }) {
    const drop = (collection: string, names: string[]) =>
      Promise.all(names.map((name) => dropIndexIfExists(db.collection(collection), name)))
    await drop('salik_snapshots', ['organizationId_1_createdAt_-1', 'organizationId_1_client_id_1_createdAt_-1'])
    await drop('rta_snapshots', [
      'organizationId_1_createdAt_-1',
      'organizationId_1_client_id_1_createdAt_-1',
      'organizationId_1_traffic_file_no_1_createdAt_-1',
    ])
    await drop('integration_credentials', [
      'organizationId_1',
      'keyHash_1',
      'salikClientId_1',
      'rtaClientId_1',
    ])
  },
}
