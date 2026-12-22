import assert from 'node:assert/strict'
import { describe, it } from 'vitest'
import { CONTRACT_STATUSES } from '../../src/constants/contracts.js'
import {
  assignmentBlocksAvailability,
  assignmentVisibleOnFleetCalendar,
  calendarEventEnd,
  contractVisibleOnFleetCalendar,
} from '../../src/services/contracts/contract-rules.js'
import { ASSIGNMENT_STATUSES } from '../../src/constants/vehicles.js'
import { assignmentWindowBlocks } from '../../src/services/vehicles/availability-rules.js'

describe('trashed and closed contract lifecycle', () => {
  it('hides trashed contracts from the fleet calendar', () => {
    assert.equal(
      contractVisibleOnFleetCalendar({ status: CONTRACT_STATUSES.ACTIVE, deletedAt: new Date() }),
      false,
    )
  })

  it('hides drafts from the fleet calendar and keeps reserved rows visible', () => {
    assert.equal(contractVisibleOnFleetCalendar({ status: CONTRACT_STATUSES.DRAFT }), false)
    assert.equal(contractVisibleOnFleetCalendar({ status: CONTRACT_STATUSES.PENDING_APPROVAL }), true)
    assert.equal(contractVisibleOnFleetCalendar({ status: CONTRACT_STATUSES.APPROVED }), true)
    assert.equal(contractVisibleOnFleetCalendar({ status: CONTRACT_STATUSES.RESERVED }), true)
  })

  it('keeps completed contracts visible for historical calendar views', () => {
    assert.equal(contractVisibleOnFleetCalendar({ status: CONTRACT_STATUSES.COMPLETED }), true)
    assert.equal(contractVisibleOnFleetCalendar({ status: CONTRACT_STATUSES.TERMINATED }), true)
  })

  it('treats trash as the archive and hides it from operational views', () => {
    assert.equal(
      contractVisibleOnFleetCalendar({ status: CONTRACT_STATUSES.COMPLETED, deletedAt: new Date() }),
      false,
    )
  })

  it('hides cancelled contracts from the fleet calendar', () => {
    assert.equal(contractVisibleOnFleetCalendar({ status: CONTRACT_STATUSES.CANCELLED }), false)
  })

  it('does not let a trashed contract block availability', () => {
    assert.equal(
      assignmentBlocksAvailability({ status: CONTRACT_STATUSES.ACTIVE, deletedAt: new Date() }),
      false,
    )
  })

  it('does not let a cancelled contract block availability', () => {
    assert.equal(assignmentBlocksAvailability({ status: CONTRACT_STATUSES.CANCELLED }), false)
  })

  it('keeps an active rental blocking availability', () => {
    assert.equal(assignmentBlocksAvailability({ status: CONTRACT_STATUSES.ACTIVE }), true)
    assert.equal(assignmentBlocksAvailability({ status: CONTRACT_STATUSES.APPROVED }), true)
    assert.equal(assignmentBlocksAvailability({ status: CONTRACT_STATUSES.RESERVED }), true)
    assert.equal(assignmentBlocksAvailability({ status: CONTRACT_STATUSES.DRAFT }), false)
  })

  it('does not let a completed or terminated contract block availability', () => {
    assert.equal(assignmentBlocksAvailability({ status: CONTRACT_STATUSES.COMPLETED }), false)
    assert.equal(assignmentBlocksAvailability({ status: CONTRACT_STATUSES.TERMINATED }), false)
  })

  it('keeps an overdue active assignment blocking a later window', () => {
    const now = new Date('2026-04-03T10:00:00.000Z')
    assert.equal(
      assignmentWindowBlocks(
        {
          startsAt: new Date('2026-04-01T10:00:00.000Z'),
          endsAt: new Date('2026-04-02T10:00:00.000Z'),
          status: ASSIGNMENT_STATUSES.ACTIVE,
        },
        {
          startsAt: new Date('2026-04-10T10:00:00.000Z'),
          endsAt: new Date('2026-04-12T10:00:00.000Z'),
        },
        now,
      ),
      true,
    )
  })

  it('shows completed released assignments in history', () => {
    assert.equal(
      assignmentVisibleOnFleetCalendar({
        assignmentStatus: 'RELEASED',
        contract: { status: CONTRACT_STATUSES.COMPLETED },
      }),
      true,
    )
  })

  it('keeps a released replacement segment visible while the contract is still active', () => {
    assert.equal(
      assignmentVisibleOnFleetCalendar({
        assignmentStatus: 'RELEASED',
        contract: { status: CONTRACT_STATUSES.ACTIVE },
      }),
      true,
    )
  })

  it('hides released assignments that belong to a trashed contract', () => {
    assert.equal(
      assignmentVisibleOnFleetCalendar({
        assignmentStatus: 'RELEASED',
        contract: { status: CONTRACT_STATUSES.ACTIVE, deletedAt: new Date() },
      }),
      false,
    )
  })

  it('extends an overdue active rental through now', () => {
    const endsAt = new Date('2026-04-01T10:00:00.000Z')
    const now = new Date('2026-04-03T10:00:00.000Z')
    const viewTo = new Date('2026-04-30T00:00:00.000Z')
    assert.equal(
      calendarEventEnd({ status: CONTRACT_STATUSES.ACTIVE, endsAt, now, viewTo }).toISOString(),
      now.toISOString(),
    )
  })
})
