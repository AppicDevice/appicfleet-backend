import type { MigrationDefinition } from './types.js'

/**
 * Separate commercial type from lifecycle status.
 * Draft B2C / Draft B2B become B2C / B2B. Status is left unchanged.
 * Draft rows that still hold a vehicle window are released; posted history is not rewritten.
 */
export const migration041ContractDraftLifecycle: MigrationDefinition = {
  id: '041_contract_draft_lifecycle',
  name: 'Normalize draft contract types and release draft vehicle holds',
  async up({ db }) {
    const contracts = db.collection('contracts')
    const assignments = db.collection('vehicle_assignments')
    const vehicles = db.collection('vehicles')
    const invoices = db.collection('invoices')

    await contracts.updateMany({ type: 'DRAFT_B2C' }, { $set: { type: 'B2C' } })
    await contracts.updateMany({ type: 'DRAFT_B2B' }, { $set: { type: 'B2B' } })

    const drafts = await contracts
      .find({ status: 'DRAFT', deletedAt: null })
      .project({ _id: 1, organizationId: 1, currentVehicleId: 1 })
      .toArray()

    for (const draft of drafts) {
      const posted = await invoices.findOne({
        contractId: draft._id,
        status: { $in: ['POSTED', 'PAID'] },
      })
      if (posted) continue

      const open = await assignments
        .find({ contractId: draft._id, status: 'ACTIVE' })
        .project({ _id: 1, vehicleId: 1 })
        .toArray()
      if (open.length === 0) continue

      await assignments.updateMany(
        { contractId: draft._id, status: 'ACTIVE' },
        { $set: { status: 'RELEASED', closedAt: new Date() } },
      )

      for (const row of open) {
        const stillHeld = await assignments.findOne({
          vehicleId: row.vehicleId,
          status: 'ACTIVE',
        })
        if (stillHeld) continue
        await vehicles.updateOne(
          { _id: row.vehicleId, status: { $in: ['RESERVED', 'RENTED'] } },
          { $set: { status: 'AVAILABLE' } },
        )
      }
    }
  },
}
