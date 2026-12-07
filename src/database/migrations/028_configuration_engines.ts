import { dropIndexIfExists, ensureIndex } from './helpers.js'
import type { MigrationDefinition } from './types.js'

/** D071–D074 configuration engines indexes. */
export const migration028ConfigurationEngines: MigrationDefinition = {
  id: '028_configuration_engines',
  name: 'Create indexes for business config, access grants, forms, workflows',
  async up({ db }) {
    await ensureIndex(db.collection('config_versions'), { organizationId: 1, key: 1, scope: 1, version: 1 }, { unique: true })
    await ensureIndex(db.collection('config_versions'), { organizationId: 1, status: 1, effectiveFrom: 1 })
    await ensureIndex(db.collection('config_overrides'), { organizationId: 1, configVersionId: 1, scope: 1 })
    await ensureIndex(db.collection('access_grants'), { organizationId: 1, granteeUserId: 1, status: 1 })
    await ensureIndex(db.collection('form_schemas'), { organizationId: 1, code: 1, version: 1 }, { unique: true })
    await ensureIndex(db.collection('workflow_versions'), { organizationId: 1, moduleKey: 1, version: 1 }, { unique: true })
    await ensureIndex(db.collection('approval_instances'), { organizationId: 1, idempotencyKey: 1 }, { unique: true })
    await ensureIndex(db.collection('approval_instances'), { organizationId: 1, moduleKey: 1, status: 1 })
  },
  async down({ db }) {
    await dropIndexIfExists(db.collection('config_versions'), 'organizationId_1_key_1_scope_1_version_1')
    await dropIndexIfExists(db.collection('config_versions'), 'organizationId_1_status_1_effectiveFrom_1')
    await dropIndexIfExists(db.collection('config_overrides'), 'organizationId_1_configVersionId_1_scope_1')
    await dropIndexIfExists(db.collection('access_grants'), 'organizationId_1_granteeUserId_1_status_1')
    await dropIndexIfExists(db.collection('form_schemas'), 'organizationId_1_code_1_version_1')
    await dropIndexIfExists(db.collection('workflow_versions'), 'organizationId_1_moduleKey_1_version_1')
    await dropIndexIfExists(db.collection('approval_instances'), 'organizationId_1_idempotencyKey_1')
    await dropIndexIfExists(db.collection('approval_instances'), 'organizationId_1_moduleKey_1_status_1')
  },
}
