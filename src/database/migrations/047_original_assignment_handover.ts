import type { MigrationDefinition } from './types.js'

function parseNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim().replace(/,/g, '')
  if (!trimmed) return undefined
  const parsed = Number(trimmed)
  return Number.isFinite(parsed) ? parsed : undefined
}

/**
 * Copy original contract KM-out / fuel-out onto the first assignment.
 * Replacement assignment readings stay untouched.
 */
export const migration047OriginalAssignmentHandover: MigrationDefinition = {
  id: '047_original_assignment_handover',
  name: 'Backfill original assignment handover readings',
  async up({ db }) {
    const assignments = db.collection('vehicle_assignments')
    const contracts = db.collection('contracts')
    const handovers = db.collection('contract_handovers')

    const contractRows = await contracts.find({}).project({ _id: 1, details: 1, startsAt: 1, notes: 1 }).toArray()
    for (const contract of contractRows) {
      const original = await assignments
        .find({
          contractId: contract._id,
          assignmentType: { $ne: 'HOLD' },
        })
        .sort({ startsAt: 1, _id: 1 })
        .limit(1)
        .next()
      if (!original) continue

      const handover = await handovers.findOne({ contractId: contract._id })
      const details = (contract.details ?? {}) as Record<string, unknown>
      const kmOut =
        parseNumber(original.kmOut) ??
        parseNumber(handover?.mileageKm) ??
        parseNumber(details.mileage) ??
        parseNumber(details.kmOut)
      const fuelOut =
        parseNumber(original.fuelOut) ??
        parseNumber(handover?.fuelPercent) ??
        parseNumber(details.fuel) ??
        parseNumber(details.fuelPercent) ??
        parseNumber(details.fuelLevel)
      const condition =
        (typeof original.condition === 'string' && original.condition.trim()) ||
        (typeof handover?.condition === 'string' && handover.condition.trim()) ||
        (typeof details.vehicleCondition === 'string' && details.vehicleCondition.trim()) ||
        undefined
      const inspectionNotes =
        (typeof original.inspectionNotes === 'string' && original.inspectionNotes.trim()) ||
        (typeof handover?.notes === 'string' && handover.notes.trim()) ||
        (typeof details.handoverNotes === 'string' && details.handoverNotes.trim()) ||
        undefined
      const handoverAt = original.handoverAt ?? handover?.occurredAt ?? original.startsAt ?? contract.startsAt

      const patch: Record<string, unknown> = {}
      if (original.kmOut == null && kmOut != null) patch.kmOut = kmOut
      if (original.fuelOut == null && fuelOut != null) patch.fuelOut = fuelOut
      if (!original.condition && condition) patch.condition = condition
      if (!original.inspectionNotes && inspectionNotes) patch.inspectionNotes = inspectionNotes
      if (!original.handoverAt && handoverAt) patch.handoverAt = handoverAt
      if (Object.keys(patch).length === 0) continue
      await assignments.updateOne({ _id: original._id }, { $set: patch })
    }
  },
}
