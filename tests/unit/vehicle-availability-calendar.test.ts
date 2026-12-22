import assert from 'node:assert/strict'
import { describe, it } from 'vitest'
import {
  ASSIGNMENT_STATUSES,
  COMPLIANCE_STATES,
  PHYSICAL_STATUSES,
  TURNAROUND_BUFFER_MINUTES,
  VEHICLE_STATUSES,
} from '../../src/constants/vehicles.js'
import {
  AVAILABILITY_REASONS,
  assignmentWindowBlocks,
  decideAssignment,
  decideAvailability,
  vehicleRentabilityReasons,
} from '../../src/services/vehicles/availability-rules.js'
import { intervalsOverlap } from '../../src/services/vehicles/intervals.js'
import {
  getZonedYmd,
  resolveFleetTimezone,
  startOfZonedDay,
  zonedLocalToUtc,
} from '../../src/services/vehicles/fleet-timezone.js'

const at = (iso: string) => new Date(iso)

describe('datetime overlap and turnaround buffer', () => {
  const now = at('2026-04-01T08:00:00.000Z')
  const morning = {
    startsAt: at('2026-04-01T06:00:00.000Z'), // 10:00 Asia/Dubai
    endsAt: at('2026-04-01T13:00:00.000Z'), // 17:00 Asia/Dubai
    status: ASSIGNMENT_STATUSES.ACTIVE,
  }

  it('detects overlapping actual times even when the civil dates match', () => {
    assert.equal(
      intervalsOverlap(
        { starts: morning.startsAt, ends: morning.endsAt },
        { starts: at('2026-04-01T12:00:00.000Z'), ends: at('2026-04-01T16:00:00.000Z') },
      ),
      true,
    )
    assert.equal(
      assignmentWindowBlocks(
        morning,
        { startsAt: at('2026-04-01T12:00:00.000Z'), endsAt: at('2026-04-01T16:00:00.000Z') },
        now,
      ),
      true,
    )
  })

  it('rejects a pickup at the previous return until the turnaround buffer has passed', () => {
    assert.equal(TURNAROUND_BUFFER_MINUTES, 60)
    assert.equal(
      assignmentWindowBlocks(
        morning,
        { startsAt: morning.endsAt, endsAt: at('2026-04-01T16:00:00.000Z') },
        now,
      ),
      true,
    )
    assert.equal(
      assignmentWindowBlocks(
        morning,
        {
          startsAt: at('2026-04-01T13:30:00.000Z'),
          endsAt: at('2026-04-01T16:00:00.000Z'),
        },
        now,
      ),
      true,
    )
  })

  it('allows the next booking at return plus the turnaround buffer', () => {
    assert.equal(
      assignmentWindowBlocks(
        morning,
        {
          startsAt: at('2026-04-01T14:00:00.000Z'),
          endsAt: at('2026-04-01T18:00:00.000Z'),
        },
        now,
      ),
      false,
    )
  })

  it('keeps an overdue open rental blocking a later window', () => {
    const overdueNow = at('2026-04-03T10:00:00.000Z')
    assert.equal(
      assignmentWindowBlocks(
        {
          startsAt: at('2026-04-01T10:00:00.000Z'),
          endsAt: at('2026-04-02T10:00:00.000Z'),
          status: ASSIGNMENT_STATUSES.ACTIVE,
        },
        {
          startsAt: at('2026-04-10T10:00:00.000Z'),
          endsAt: at('2026-04-12T10:00:00.000Z'),
        },
        overdueNow,
      ),
      true,
    )
  })

  it('does not let a released assignment block the next window', () => {
    const decision = decideAssignment(
      [{ ...morning, status: ASSIGNMENT_STATUSES.RELEASED }],
      { startsAt: morning.startsAt, endsAt: morning.endsAt },
      now,
    )
    assert.equal(decision.accepted, true)
  })
})

describe('rentability restrictions', () => {
  it('blocks damage, preparation, and expired compliance', () => {
    assert.deepEqual(
      vehicleRentabilityReasons({
        status: VEHICLE_STATUSES.AVAILABLE,
        physicalStatus: PHYSICAL_STATUSES.DAMAGED,
      }),
      [AVAILABILITY_REASONS.DAMAGE],
    )
    assert.equal(
      decideAvailability(VEHICLE_STATUSES.AVAILABLE, [], {
        startsAt: at('2026-04-01T06:00:00.000Z'),
        endsAt: at('2026-04-01T13:00:00.000Z'),
      }, {
        status: VEHICLE_STATUSES.AVAILABLE,
        preparationRequired: true,
      }).available,
      false,
    )
    assert.equal(
      vehicleRentabilityReasons({
        status: VEHICLE_STATUSES.AVAILABLE,
        complianceState: COMPLIANCE_STATES.EXPIRED,
      }).includes(AVAILABILITY_REASONS.COMPLIANCE),
      true,
    )
  })
})

describe('UAE fleet timezone', () => {
  it('defaults invalid zones to Asia/Dubai', () => {
    assert.equal(resolveFleetTimezone(''), 'Asia/Dubai')
    assert.equal(resolveFleetTimezone('Not/AZone'), 'Asia/Dubai')
    assert.equal(resolveFleetTimezone('Asia/Dubai'), 'Asia/Dubai')
  })

  it('keeps a late-evening UTC instant on the Dubai civil day', () => {
    const instant = at('2026-03-31T20:30:00.000Z')
    assert.equal(getZonedYmd(instant, 'Asia/Dubai'), '2026-04-01')
    assert.equal(startOfZonedDay(instant, 'Asia/Dubai').toISOString(), '2026-03-31T20:00:00.000Z')
    assert.equal(
      zonedLocalToUtc('2026-04-01', '10:00', 'Asia/Dubai').toISOString(),
      '2026-04-01T06:00:00.000Z',
    )
  })

  it('moves the civil day when the branch timezone changes', () => {
    const instant = at('2026-03-31T20:30:00.000Z')
    assert.equal(getZonedYmd(instant, 'Asia/Karachi'), '2026-04-01')
    assert.equal(getZonedYmd(instant, 'UTC'), '2026-03-31')
  })
})
