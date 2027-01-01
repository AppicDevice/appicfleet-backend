import { ensureIndex } from './helpers.js'
import type { MigrationDefinition } from './types.js'

/** Attendance overtime uniqueness and leave HR-approval default. */
export const migration066AttendanceLeave: MigrationDefinition = {
  id: '066_attendance_leave',
  name: 'Attendance overtime uniqueness and leave HR approval flag',
  async up({ db }) {
    await ensureIndex(
      db.collection('attendance_overtime'),
      { organizationId: 1, attendanceRecordId: 1 },
      { unique: true, sparse: true },
    )
    await db.collection('leave_types').updateMany(
      { requiresHrApproval: { $exists: false } },
      { $set: { requiresHrApproval: true } },
    )
  },
}
