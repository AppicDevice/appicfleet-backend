import assert from 'node:assert/strict'
import { describe, it } from 'vitest'
import {
  isReadTool,
  isWriteTool,
  parseFleetAssistantModel,
} from '../../src/services/ai/fleet-assistant/fleet-assistant.model.js'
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
