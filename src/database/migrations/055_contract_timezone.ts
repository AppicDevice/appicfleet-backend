import { ensureIndex } from './helpers.js'
import type { MigrationDefinition } from './types.js'

/**
 * AFV2-006 — persist IANA timezone on contracts and bookings.
 * UTC instants are not rewritten. Missing timezone is copied from the rental branch.
 */
export const migration055ContractTimezone: MigrationDefinition = {
  id: '055_contract_timezone',
  name: 'Store contract and booking IANA timezones without shifting timestamps',
  async up({ db }) {
    const branches = await db.collection('branches').find({}, { projection: { timezone: 1 } }).toArray()
    const timezoneByBranch = new Map(
      branches.map((row) => [String(row._id), typeof row.timezone === 'string' ? row.timezone : 'Asia/Dubai']),
    )

    const contracts = db.collection('contracts')
    const bookings = db.collection('bookings')
    const contractRows = await contracts.find({ $or: [{ timezone: { $exists: false } }, { timezone: null }, { timezone: '' }] }).toArray()
    for (const row of contractRows) {
      const timezone = timezoneByBranch.get(String(row.branchId)) || 'Asia/Dubai'
      await contracts.updateOne({ _id: row._id }, { $set: { timezone } })
    }
    const bookingRows = await bookings.find({ $or: [{ timezone: { $exists: false } }, { timezone: null }, { timezone: '' }] }).toArray()
    for (const row of bookingRows) {
      const timezone = timezoneByBranch.get(String(row.branchId)) || 'Asia/Dubai'
      await bookings.updateOne({ _id: row._id }, { $set: { timezone } })
    }

    await ensureIndex(contracts, { organizationId: 1, timezone: 1, startsAt: 1 })
    await ensureIndex(bookings, { organizationId: 1, timezone: 1, startsAt: 1 })
  },
}
