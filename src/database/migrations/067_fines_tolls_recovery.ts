import { ensureIndex } from './helpers.js'
import type { MigrationDefinition } from './types.js'

/** Fine/toll recovery stays charged or invoiced until customer collection. */
export const migration067FinesTollsRecovery: MigrationDefinition = {
  id: '067_fines_tolls_recovery',
  name: 'Fine and toll invoice and collection fields',
  async up({ db }) {
    await ensureIndex(db.collection('fines'), { organizationId: 1, invoiceId: 1 }, { sparse: true })
    await ensureIndex(db.collection('tolls'), { organizationId: 1, invoiceId: 1 }, { sparse: true })
    await ensureIndex(db.collection('charge_recoveries'), { contractChargeId: 1 }, { sparse: true })
  },
}
