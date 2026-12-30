import assert from 'node:assert/strict'
import { describe, it } from 'vitest'
import {
  decideFinancialOperationClaim,
  defaultFinancialIdempotencyKey,
  financialOperationSourceEvent,
  hashFinancialOperationPayload,
  isConfirmedFinancialFailure,
} from '../../src/services/finance/financial-operation-rules.js'

describe('financial operation identity', () => {
  it('scopes the logical event by type and source document', () => {
    assert.equal(financialOperationSourceEvent('credit_note.post', 'abc'), 'credit_note.post:abc')
    assert.equal(
      defaultFinancialIdempotencyKey('org', 'le', 'credit_note.post', 'credit_note.post:abc'),
      'org:le:credit_note.post:credit_note.post:abc',
    )
  })

  it('hashes payloads independently of key order', () => {
    assert.equal(
      hashFinancialOperationPayload({ id: '1', action: 'post' }),
      hashFinancialOperationPayload({ action: 'post', id: '1' }),
    )
    assert.notEqual(
      hashFinancialOperationPayload({ id: '1', action: 'post' }),
      hashFinancialOperationPayload({ id: '2', action: 'post' }),
    )
  })
})

describe('financial operation claim decisions', () => {
  it('replays a completed operation with the same payload', () => {
    assert.equal(
      decideFinancialOperationClaim({
        existingHash: 'aaa',
        requestHash: 'aaa',
        status: 'COMPLETED',
      }),
      'replay',
    )
  })

  it('rejects a reused identifier with a different payload', () => {
    assert.equal(
      decideFinancialOperationClaim({
        existingHash: 'aaa',
        requestHash: 'bbb',
        status: 'COMPLETED',
      }),
      'mismatch',
    )
  })

  it('treats an unexpired processing lock as busy', () => {
    assert.equal(
      decideFinancialOperationClaim({
        existingHash: 'aaa',
        requestHash: 'aaa',
        status: 'PROCESSING',
        lockExpiresAt: new Date(Date.now() + 60_000),
      }),
      'busy',
    )
  })

  it('allows retry after a confirmed failure or an expired lock', () => {
    assert.equal(
      decideFinancialOperationClaim({
        existingHash: 'aaa',
        requestHash: 'aaa',
        status: 'FAILED',
      }),
      'retry',
    )
    assert.equal(
      decideFinancialOperationClaim({
        existingHash: 'aaa',
        requestHash: 'aaa',
        status: 'PROCESSING',
        lockExpiresAt: new Date(Date.now() - 1_000),
      }),
      'retry',
    )
  })
})

describe('financial failure classification', () => {
  it('treats 4xx application errors as confirmed failures', () => {
    assert.equal(isConfirmedFinancialFailure({ statusCode: 409 }), true)
    assert.equal(isConfirmedFinancialFailure({ statusCode: 422 }), true)
    assert.equal(isConfirmedFinancialFailure({ statusCode: 500 }), false)
    assert.equal(isConfirmedFinancialFailure(new Error('socket hang up')), false)
  })
})

describe('lost-response retry contract', () => {
  it('keeps one logical ledger effect when a completed post is retried', () => {
    const first = decideFinancialOperationClaim({
      existingHash: 'post-cn',
      requestHash: 'post-cn',
      status: 'COMPLETED',
    })
    const concurrent = decideFinancialOperationClaim({
      existingHash: 'post-cn',
      requestHash: 'post-cn',
      status: 'PROCESSING',
      lockExpiresAt: new Date(Date.now() + 30_000),
    })
    assert.equal(first, 'replay')
    assert.equal(concurrent, 'busy')
  })
})
