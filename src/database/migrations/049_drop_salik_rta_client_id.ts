import { dropIndexIfExists } from './helpers.js'
import type { MigrationDefinition } from './types.js'

/** Salik / RTA ingest is keyed by organizationId only. */
export const migration049DropSalikRtaClientId: MigrationDefinition = {
  id: '049_drop_salik_rta_client_id',
  name: 'Drop Salik and RTA client_id fields and indexes',
  async up({ db }) {
    await dropIndexIfExists(db.collection('salik_snapshots'), 'organizationId_1_client_id_1_createdAt_-1')
    await dropIndexIfExists(db.collection('rta_snapshots'), 'organizationId_1_client_id_1_createdAt_-1')
    await dropIndexIfExists(db.collection('integration_credentials'), ['salikClientId_1', 'rtaClientId_1'])
    await db.collection('salik_snapshots').updateMany({}, { $unset: { client_id: '' } })
    await db.collection('rta_snapshots').updateMany({}, { $unset: { client_id: '' } })
    await db.collection('integration_credentials').updateMany({}, { $unset: { salikClientId: '', rtaClientId: '' } })
  },
  async down({ db }) {
    await db.collection('salik_snapshots').updateMany({ client_id: { $exists: false } }, { $set: { client_id: '' } })
    await db.collection('rta_snapshots').updateMany({ client_id: { $exists: false } }, { $set: { client_id: '' } })
  },
}
