import assert from 'node:assert/strict'
import { describe, it } from 'vitest'
import {
  assistantTurnResultSchema,
  assistantChecklist,
  customerSearchRequestSchema,
  customerSearchResponseSchema,
  extractCustomerReference,
  redactAssistantLogValue,
  validateAssistantContract,
  vehicleAvailabilityRequestSchema,
} from '../../src/services/ai/contract-assistant/contract-assistant.tools.js'
import { missingFieldsOf } from '../../src/services/ai/contract-assistant/contract-assistant.mapping.js'
import type { ContractAssistantDraft } from '../../src/services/ai/contract-assistant/contract-assistant.types.js'

const complete: ContractAssistantDraft = {
  type: 'b2c',
  emirate: 'Dubai',
  customerId: '64b0f0f0f0f0f0f0f0f0f0f0',
  customerName: 'Ahmed Ali',
  customerVerified: true,
  identityNumber: '784-1990-1234567-1',
  vehicleId: '64b0f0f0f0f0f0f0f0f0f0f1',
  vehicleVerified: true,
  driverName: 'Ahmed Ali',
  driverConfirmed: true,
  licenseNumber: 'DXB-123456',
  startsAt: '2026-01-01T10:00:00.000Z',
  endsAt: '2026-01-04T10:00:00.000Z',
  timezone: 'Asia/Dubai',
  rentalPeriod: 'daily',
  dailyRate: '180.00',
  discountConfirmed: true,
  vatMode: 'add',
  wantAddons: false,
  addonsConfirmed: true,
  paymentConfirmed: true,
}

describe('AI contract assistant tools', () => {
  it('extracts a customer reference from mixed search text', () => {
    assert.equal(extractCustomerReference('Please find CUS-0011'), 'CUS-0011')
    assert.equal(extractCustomerReference('cus-0011'), 'CUS-0011')
    assert.equal(extractCustomerReference('Ahmed Ali'), undefined)
  })

  it('accepts empty or CUS- customer search requests and rejects malformed payloads', () => {
    assert.equal(customerSearchRequestSchema.safeParse({ organizationId: 'org-1', query: '' }).success, true)
    assert.equal(
      customerSearchRequestSchema.safeParse({ organizationId: 'org-1', query: 'CUS-0011' }).success,
      true,
    )
    assert.equal(customerSearchRequestSchema.safeParse({ query: 'CUS-0011' }).success, false)
  })

  it('validates structured customer search responses', () => {
    const parsed = customerSearchResponseSchema.safeParse({
      status: 'ok',
      query: 'CUS-0011',
      matches: [
        {
          id: '64b0f0f0f0f0f0f0f0f0f0f0',
          label: 'Ahmed Ali · CUS-0011',
          customerNumber: 'CUS-0011',
          displayName: 'Ahmed Ali',
        },
      ],
    })
    assert.equal(parsed.success, true)
    assert.equal(
      customerSearchResponseSchema.safeParse({ status: 'invented', query: 'CUS-0011', matches: [] }).success,
      false,
    )
  })

  it('requires a vehicle id or plate on the availability request schema', () => {
    assert.equal(vehicleAvailabilityRequestSchema.safeParse({ organizationId: 'org-1' }).success, true)
    assert.equal(vehicleAvailabilityRequestSchema.safeParse({ plate: 'D 12345' }).success, false)
  })

  it('redacts emails, phones, and identity fields from diagnostic logs', () => {
    assert.equal(redactAssistantLogValue('ahmed@example.com'), '[redacted-email]')
    assert.equal(redactAssistantLogValue('+971501234567'), '[redacted-number]')
    assert.equal(redactAssistantLogValue('CUS-0011'), 'CUS-0011')
    assert.deepEqual(redactAssistantLogValue({ phone: '+971501234567', customerNumber: 'CUS-0011' }), {
      phone: '[redacted]',
      customerNumber: 'CUS-0011',
    })
  })

  it('builds a complete checklist and rejects an invented turn payload', () => {
    const missing = missingFieldsOf(complete)
    const validation = validateAssistantContract(complete, missing)
    assert.equal(validation.readyToCreate, true)
    assert.equal(validation.checklist.every((row) => row.complete), true)
    assert.equal(assistantChecklist(complete, missing).some((row) => row.key === 'identity'), true)

    const ok = assistantTurnResultSchema.safeParse({
      reply: 'Review the summary, then save the draft.',
      draft: complete,
      missingFields: [],
      readyToCreate: true,
      pricing: null,
      customerVerification: null,
      suggestions: { customers: [], vehicles: [], addons: [], drivers: [] },
      lookup: { status: 'ok', retryable: false },
      checklist: validation.checklist,
    })
    assert.equal(ok.success, true)
    assert.equal(
      assistantTurnResultSchema.safeParse({
        reply: 'broken',
        draft: complete,
        missingFields: [],
        readyToCreate: true,
      }).success,
      false,
    )
  })
})
