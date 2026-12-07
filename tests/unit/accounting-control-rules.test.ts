import assert from 'node:assert/strict'
import { describe, it } from 'vitest'
import {
  buildManualJournalSourceKey,
  buildOpeningBalanceSourceKey,
  buildRecurringRunSourceKey,
  isAccountingDateOnFiscalYearStart,
  nextMonthlyRunDate,
  toOccurrenceDayKey,
} from '../../src/services/accounting/accounting-control-rules.js'

describe('D041 accounting control source keys', () => {
  it('builds stable unique keys for manual, opening balance, and recurring runs', () => {
    assert.equal(buildManualJournalSourceKey('abc123'), 'manual:abc123')
    assert.equal(
      buildOpeningBalanceSourceKey('le1', 'fy1'),
      'opening-balance:le1:fy1',
    )
    assert.equal(
      buildRecurringRunSourceKey('tpl1', '2026-01-31'),
      'recurring:tpl1:2026-01-31',
    )
  })

  it('formats occurrence day keys in UTC', () => {
    assert.equal(toOccurrenceDayKey(new Date(Date.UTC(2026, 0, 5, 15, 30))), '2026-01-05')
  })

  it('requires opening balance on fiscal year start', () => {
    const start = new Date(Date.UTC(2026, 0, 1))
    assert.equal(isAccountingDateOnFiscalYearStart(new Date(Date.UTC(2026, 0, 1)), start), true)
    assert.equal(isAccountingDateOnFiscalYearStart(new Date(Date.UTC(2026, 0, 2)), start), false)
  })

  it('advances monthly run dates without going past day 28', () => {
    const from = new Date(Date.UTC(2026, 0, 15))
    const next = nextMonthlyRunDate(from, 10)
    assert.equal(toOccurrenceDayKey(next), '2026-02-10')
    const sameDay = nextMonthlyRunDate(new Date(Date.UTC(2026, 0, 5)), 10)
    assert.equal(toOccurrenceDayKey(sameDay), '2026-01-10')
  })
})
