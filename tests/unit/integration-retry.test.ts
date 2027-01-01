import assert from 'node:assert/strict'
import { describe, it } from 'vitest'
import {
  integrationRetryDelayMs,
  integrationShouldDeadLetter,
} from '../../src/services/integration/integration-retry.js'

describe('integration retry', () => {
  it('backs off and dead-letters after five attempts', () => {
    assert.equal(integrationRetryDelayMs(1), 120_000)
    assert.equal(integrationShouldDeadLetter(4), false)
    assert.equal(integrationShouldDeadLetter(5), true)
  })
})
