import { dropIndexIfExists, ensureIndex } from './helpers.js'
import type { MigrationDefinition } from './types.js'

/** D091 / D012 / D092 / D079 / D080 platform foundation indexes. */
export const migration029PlatformFoundation: MigrationDefinition = {
  id: '029_platform_foundation',
  name: 'Create indexes for outbox, modules, security, theme, audit integrity',
  async up({ db }) {
    await ensureIndex(
      db.collection('outbox_events'),
      { organizationId: 1, idempotencyKey: 1 },
      { unique: true },
    )
    await ensureIndex(db.collection('outbox_events'), { status: 1, availableAt: 1 })
    await ensureIndex(db.collection('module_registry'), { code: 1 }, { unique: true })
    await ensureIndex(db.collection('security_incidents'), { organizationId: 1, createdAt: -1 })
    await ensureIndex(db.collection('security_incidents'), { status: 1 })
    await ensureIndex(db.collection('auth_factors'), { userId: 1, kind: 1, status: 1 })
    await ensureIndex(db.collection('theme_preferences'), { userId: 1 }, { unique: true })
    await ensureIndex(db.collection('audit_events'), { integrityHash: 1 }, { sparse: true })
  },
  async down({ db }) {
    await dropIndexIfExists(db.collection('outbox_events'), 'organizationId_1_idempotencyKey_1')
    await dropIndexIfExists(db.collection('outbox_events'), 'status_1_availableAt_1')
    await dropIndexIfExists(db.collection('module_registry'), 'code_1')
    await dropIndexIfExists(db.collection('security_incidents'), 'organizationId_1_createdAt_-1')
    await dropIndexIfExists(db.collection('security_incidents'), 'status_1')
    await dropIndexIfExists(db.collection('auth_factors'), 'userId_1_kind_1_status_1')
    await dropIndexIfExists(db.collection('theme_preferences'), 'userId_1')
    await dropIndexIfExists(db.collection('audit_events'), 'integrityHash_1')
  },
}
