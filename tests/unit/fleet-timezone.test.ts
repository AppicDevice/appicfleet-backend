import assert from 'node:assert/strict'
import { describe, it } from 'vitest'
import {
  formatFleetDate,
  formatFleetTime,
  inspectZonedLocal,
  zonedLocalToUtc,
} from '../../src/services/vehicles/fleet-timezone.js'
import { normalizeAssistantInstant } from '../../src/services/ai/contract-assistant/contract-assistant.mapping.js'

describe('AFV2-006 fleet timezone', () => {
  it('stores 1 February 2027 10:00 Asia/Dubai as 06:00 UTC', () => {
    const instant = zonedLocalToUtc('2027-02-01', '10:00', 'Asia/Dubai')
    assert.equal(instant.toISOString(), '2027-02-01T06:00:00.000Z')
    assert.equal(formatFleetTime(instant, 'Asia/Dubai'), '10:00')
    assert.equal(formatFleetDate(instant, 'Asia/Dubai'), '2027-02-01')
  })

  it('keeps 3 February 2027 10:00 Asia/Dubai as 06:00 UTC', () => {
    const instant = zonedLocalToUtc('2027-02-03', '10:00', 'Asia/Dubai')
    assert.equal(instant.toISOString(), '2027-02-03T06:00:00.000Z')
    assert.equal(formatFleetTime(instant, 'Asia/Dubai'), '10:00')
  })

  it('displays the same Dubai instant as 10:00 regardless of Pakistan, UAE, UK or UTC clocks', () => {
    const instant = new Date('2027-02-01T06:00:00.000Z')
    assert.equal(formatFleetTime(instant, 'Asia/Dubai'), '10:00')
    assert.equal(formatFleetTime(instant, 'Asia/Karachi'), '11:00')
    assert.equal(formatFleetTime(instant, 'Europe/London'), '06:00')
    assert.equal(formatFleetTime(instant, 'UTC'), '06:00')
  })

  it('treats naive assistant local times as Asia/Dubai wall clocks', () => {
    assert.equal(
      normalizeAssistantInstant('2027-02-01T10:00', 'Asia/Dubai'),
      '2027-02-01T06:00:00.000Z',
    )
  })

  it('does not reinterpret an already persisted UTC instant', () => {
    assert.equal(
      normalizeAssistantInstant('2027-02-01T06:00:00.000Z', 'Asia/Dubai'),
      '2027-02-01T06:00:00.000Z',
    )
  })

  it('rejects a UK spring-forward local time that does not exist', () => {
    const inspected = inspectZonedLocal('2027-03-28', '01:30', 'Europe/London')
    assert.equal(inspected.status, 'invalid')
  })

  it('flags a UK autumn repeated local time as ambiguous', () => {
    const inspected = inspectZonedLocal('2027-10-31', '01:30', 'Europe/London')
    assert.equal(inspected.status, 'ambiguous')
  })
})
