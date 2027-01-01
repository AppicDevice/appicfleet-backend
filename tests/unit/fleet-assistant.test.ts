import assert from 'node:assert/strict'
import { describe, it } from 'vitest'
import {
  isReadTool,
  isWriteTool,
  parseFleetAssistantModel,
} from '../../src/services/ai/fleet-assistant/fleet-assistant.model.js'
import {
  detectFleetAssistantFormIntent,
  extractFleetAssistantFormHints,
} from '../../src/services/ai/fleet-assistant/fleet-assistant.forms.js'
import { fleetAssistantContractFields } from '../../src/services/ai/fleet-assistant/fleet-assistant.contract-form.js'
import { bookingIntervalsOverlap } from '../../src/services/bookings/booking-rules.js'
import { assistantInstant, assistantWallClock, formatAssistantInstant } from '../../src/services/ai/fleet-assistant/fleet-assistant.time.js'
import { isFleetAssistantOffTopic } from '../../src/services/ai/fleet-assistant/fleet-assistant.scope.js'

describe('fleet assistant model payload', () => {
  it('accepts a read-tool turn and a confirmed write proposal', () => {
    const tools = parseFleetAssistantModel(
      JSON.stringify({
        action: 'tools',
        tools: [{ name: 'fleet_snapshot', args: {} }],
      }),
    )
    assert.equal(tools.action, 'tools')
    assert.equal(tools.tools?.[0]?.name, 'fleet_snapshot')

    const write = parseFleetAssistantModel(
      JSON.stringify({
        action: 'propose_write',
        reply: 'Confirm this phone change?',
        write: {
          name: 'update_customer',
          args: { id: 'aaaaaaaaaaaaaaaaaaaaaaaa', phone: '0500000000' },
          summary: 'Update customer phone',
        },
      }),
    )
    assert.equal(write.action, 'propose_write')
    assert.equal(write.write?.name, 'update_customer')
  })

  it('refuses questions that are not about the fleet system', () => {
    assert.equal(
      isFleetAssistantOffTopic([
        { role: 'user', content: 'what is the name of prime minister of pakistan?' },
      ]),
      true,
    )
    assert.equal(
      isFleetAssistantOffTopic([{ role: 'user', content: 'how many contracts are in the system?' }]),
      false,
    )
    assert.equal(
      isFleetAssistantOffTopic([{ role: 'user', content: 'show the accounting trial balance' }]),
      false,
    )
    assert.equal(
      isFleetAssistantOffTopic([{ role: 'user', content: 'what is the current payroll status?' }]),
      false,
    )
    assert.equal(isFleetAssistantOffTopic([{ role: 'user', content: 'hello' }]), false)
    assert.equal(
      isFleetAssistantOffTopic([{ role: 'user', content: 'okay how i can add add-ons?' }]),
      false,
    )
    assert.equal(
      isFleetAssistantOffTopic([{ role: 'user', content: 'how do I add a purchase order?' }]),
      false,
    )
    assert.equal(
      isFleetAssistantOffTopic([{ role: 'user', content: 'how to add a shift?' }]),
      false,
    )
    assert.equal(
      isFleetAssistantOffTopic([{ role: 'user', content: 'where is the audit log?' }]),
      false,
    )
    assert.equal(isReadTool('search_addons'), true)
  })

  it('uses type-specific contract fields instead of one generic list', () => {
    const names = (type?: string) => fleetAssistantContractFields(type).map((field) => field.name)
    assert.deepEqual(names(), ['type'])
    assert.equal(names('b2c').includes('driverName'), true)
    assert.equal(names('b2c').includes('lpoNumber'), false)
    assert.equal(names('b2b').includes('authorizedContactName'), true)
    assert.equal(names('b2b').includes('billingArrangement'), true)
    assert.equal(names('lpo').includes('lpoNumber'), true)
    assert.equal(names('borrow').includes('terms'), true)
    assert.equal(names('borrow').includes('lenderName'), true)
    assert.equal(names('old_contract').includes('historicalContractNumber'), true)
    assert.equal(names('non_revenue').includes('nrcReason'), true)
    assert.equal(names('non_revenue').includes('dailyRate'), false)
    assert.equal(names('draft_b2c').includes('vatMode'), true)
    assert.equal(names('draft_b2b').includes('customerId'), true)
  })

  it('treats the QA January booking windows as overlapping', () => {
    assert.equal(
      bookingIntervalsOverlap(
        { starts: new Date('2027-01-15T10:00:00.000Z'), ends: new Date('2027-01-17T10:00:00.000Z') },
        { starts: new Date('2027-01-16T10:00:00.000Z'), ends: new Date('2027-01-18T10:00:00.000Z') },
      ),
      true,
    )
  })

  it('opens the contract form for an LPO request that also names a vehicle', () => {
    const prompt =
      'Create an LPO contract for QA AI R2 Ltd and vehicle QAI 63126, June 1 to June 3 2027, AED 100 daily, LPO number QA-LPO-R2.'
    assert.equal(detectFleetAssistantFormIntent(prompt), 'create_contract')
    assert.equal(detectFleetAssistantFormIntent('Create LPO contract.'), 'create_contract')
    assert.equal(detectFleetAssistantFormIntent('Create a vehicle'), 'create_vehicle')
    const hints = extractFleetAssistantFormHints(prompt, 'create_contract')
    assert.equal(hints.type, 'lpo')
    assert.equal(hints.lpoNumber, 'QA-LPO-R2')
    assert.equal(hints.customerName, 'QA AI R2 Ltd')
    assert.equal(hints.vehiclePlate, 'QAI 63126')
    assert.equal(hints.dailyRate, '100')
    assert.equal(hints.startsAt, '2027-06-01T10:00')
    assert.equal(hints.endsAt, '2027-06-03T18:00')
  })

  it('opens booking confirmation for an existing booking', () => {
    assert.equal(isWriteTool('confirm_booking'), true)
    assert.equal(detectFleetAssistantFormIntent('Confirm booking BK-000007.'), 'confirm_booking')
    assert.equal(
      detectFleetAssistantFormIntent(
        'Create a draft test booking for QA AI R2 Individual, vehicle QAI 63126, pickup Jan 15 2027 10 AM, return Jan 17 2027 10 AM, branch APPIC, AED 100 per day, unpaid.',
      ),
      'create_booking',
    )
  })

  it('opens booking cancellation for BK-000007', () => {
    assert.equal(isWriteTool('cancel_booking'), true)
    assert.equal(
      detectFleetAssistantFormIntent(
        'Cancel booking BK-000007. Show me a confirmation preview only; do not cancel until approved.',
      ),
      'cancel_booking',
    )
    const hints = extractFleetAssistantFormHints(
      'Cancel booking BK-000007. Show me a confirmation preview only; do not cancel until approved.',
      'cancel_booking',
    )
    assert.equal(hints.bookingNumber, 'BK-000007')
    assert.equal(hints.reason, 'Cancelled from the fleet assistant')
  })

  it('keeps 10:00 as 10:00 in the branch timezone', () => {
    assert.equal(assistantInstant('2027-01-15T10:00', 'Asia/Dubai'), '2027-01-15T06:00:00.000Z')
    assert.equal(assistantInstant('2027-01-15T10:00:00Z', 'Asia/Dubai'), '2027-01-15T06:00:00.000Z')
    assert.equal(formatAssistantInstant('2027-01-15T06:00:00.000Z', 'Asia/Dubai'), '2027-01-15 10:00 (Asia/Dubai)')
    assert.equal(assistantWallClock('2027-01-15T10:00', 'Asia/Dubai'), '2027-01-15T10:00')
    assert.equal(assistantWallClock('2027-01-15T10:00:00Z', 'Asia/Dubai'), '2027-01-15T10:00')
    assert.equal(assistantWallClock('2027-01-15 10:00 (Asia/Dubai)', 'Asia/Dubai'), '2027-01-15T10:00')
  })

  it('opens the work order form for a maintenance scheduling request', () => {
    assert.equal(
      detectFleetAssistantFormIntent(
        'Schedule a maintenance service job for test vehicle QAI 63126, January 20 2027 at 10 AM, oil change, estimated AED 50.',
      ),
      'create_work_order',
    )
  })

  it('rejects unknown tools and falls back to a plain reply', () => {
    assert.equal(isReadTool('drop_database'), false)
    assert.equal(isWriteTool('delete_vehicle'), false)
    const fallback = parseFleetAssistantModel('not-json')
    assert.equal(fallback.action, 'reply')
    assert.equal(fallback.reply, 'not-json')
  })

  it('treats a shorthand latest_rta payload as a tool call', () => {
    const turn = parseFleetAssistantModel('{"action":"latest_rta","args":{}}')
    assert.equal(turn.action, 'tools')
    assert.equal(turn.tools?.[0]?.name, 'latest_rta')
  })

  it('accepts accounting and payroll read tools', () => {
    assert.equal(isReadTool('accounting_overview'), true)
    assert.equal(isReadTool('trial_balance'), true)
    assert.equal(isReadTool('payroll_overview'), true)
    assert.equal(isReadTool('hr_overview'), true)
  })
})
