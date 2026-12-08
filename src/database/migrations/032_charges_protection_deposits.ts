import { dropIndexIfExists, ensureIndex } from './helpers.js'
import type { MigrationDefinition } from './types.js'

/**
 * D035/D038 — liability kinds on addons/deposits; ensure unique contract charge sources.
 */
export const migration032ChargesProtectionDeposits: MigrationDefinition = {
  id: '032_charges_protection_deposits',
  name: 'Backfill addon/deposit liability kinds and contract charge tax defaults',
  async up({ db }) {
    const addons = db.collection('contract_addons')
    await addons.updateMany(
      { liabilityKind: { $exists: false }, category: 'PROTECTION' },
      { $set: { liabilityKind: 'WAIVER' } },
    )
    await addons.updateMany(
      { liabilityKind: { $exists: false } },
      { $set: { liabilityKind: 'NONE' } },
    )
    // Ensure CDW system row exists where catalog already seeded without it.
    const orgs = await addons.distinct('organizationId')
    for (const organizationId of orgs) {
      const hasCdw = await addons.findOne({ organizationId, code: 'CDW' })
      if (hasCdw) continue
      await addons.insertOne({
        organizationId,
        code: 'CDW',
        name: 'CDW',
        nameAr: 'CDW',
        category: 'PROTECTION',
        chargeType: 'FIXED',
        liabilityKind: 'WAIVER',
        includesProtection: false,
        showOnContract: true,
        sortOrder: 135,
        isSystem: true,
        status: 'ACTIVE',
        createdAt: new Date(),
        updatedAt: new Date(),
      })
    }

    const deposits = db.collection('deposits')
    await deposits.updateMany(
      { liabilityKind: { $exists: false } },
      { $set: { liabilityKind: 'SECURITY' } },
    )

    const charges = db.collection('contract_charges')
    await charges.updateMany(
      { taxRatePercent: { $exists: false } },
      { $set: { taxRatePercent: '0.00', taxAmount: '0.00', liabilityKind: 'NONE' } },
    )
    await ensureIndex(charges, { contractId: 1, kind: 1, sourceId: 1 }, { unique: true })
  },
  async down({ db }) {
    await dropIndexIfExists(db.collection('contract_charges'), 'contractId_1_kind_1_sourceId_1')
  },
}
