import assert from 'node:assert/strict'
import { describe, it } from 'vitest'
import {
  assertConfigValuesAllowed,
  assertStatutoryFieldsRetained,
  evaluateSafeFormula,
  hasFieldDependencyCycle,
  isSelfApproval,
  mergeConfigLayers,
  previewConfigImpact,
  requiresReapproval,
} from '../../src/services/configuration/configuration-rules.js'

describe('D071 configuration rules', () => {
  it('rejects disabling protected keys', () => {
    assert.match(
      assertConfigValuesAllowed({ 'security.rls_required': false }) ?? '',
      /cannot be disabled/,
    )
    assert.equal(assertConfigValuesAllowed({ 'security.rls_required': true }), null)
  })

  it('merges inheritance with branch winning', () => {
    const merged = mergeConfigLayers([
      { scope: 'COUNTRY', values: { a: 1, b: 1 } },
      { scope: 'ORGANIZATION', values: { b: 2 } },
      { scope: 'BRANCH', values: { c: 3 } },
    ])
    assert.deepEqual(merged, { a: 1, b: 2, c: 3 })
  })

  it('previews impact including protected flags', () => {
    const changes = previewConfigImpact({ a: 1 }, { a: 2, 'security.audit_required': true })
    assert.equal(changes.length, 2)
    assert.equal(changes.find((row) => row.key === 'security.audit_required')?.protected, true)
  })
})

describe('D073 dynamic form rules', () => {
  it('detects dependency cycles and protects statutory fields', () => {
    assert.equal(hasFieldDependencyCycle([{ key: 'a', dependsOn: ['b'] }, { key: 'b', dependsOn: ['a'] }]), true)
    assert.equal(hasFieldDependencyCycle([{ key: 'a', dependsOn: ['b'] }, { key: 'b' }]), false)
    assert.match(
      assertStatutoryFieldsRetained([{ key: 'tax_id', statutory: true }], [{ key: 'name' }]) ?? '',
      /cannot be removed/,
    )
  })

  it('evaluates only safe formulas', () => {
    assert.equal(evaluateSafeFormula('a + b * 2', { a: 1, b: 3 }), 7)
    assert.equal(evaluateSafeFormula('a; process.exit(1)', { a: 1 }), null)
  })
})

describe('D072/D074 access and reapproval rules', () => {
  it('blocks self approval and detects material payload changes', () => {
    assert.equal(isSelfApproval('u1', 'u1'), true)
    assert.equal(isSelfApproval('u1', 'u2'), false)
    assert.equal(requiresReapproval({ amount: '10' }, { amount: '11' }), true)
    assert.equal(requiresReapproval({ amount: '10' }, { amount: '10' }), false)
  })
})
