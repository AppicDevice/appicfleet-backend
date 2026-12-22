import assert from 'node:assert/strict'
import { describe, it } from 'vitest'
import { JOURNAL_STATUSES } from '../../src/constants/accounting.js'
import { invoiceLedgerCorrection } from '../../src/services/finance/invoice-ledger-reconciliation.service.js'

describe('invoice ledger reconciliation', () => {
  it('treats a posted invoice with a posted journal as matched', () => {
    assert.equal(
      invoiceLedgerCorrection({
        linkedJournalId: 'j1',
        linkedJournalStatus: JOURNAL_STATUSES.POSTED,
        sourceJournalId: 'j1',
        sourceJournalStatus: JOURNAL_STATUSES.POSTED,
      }),
      'none',
    )
  })

  it('asks to link an existing journal instead of creating a duplicate', () => {
    assert.equal(
      invoiceLedgerCorrection({
        sourceJournalId: 'j1',
        sourceJournalStatus: JOURNAL_STATUSES.POSTED,
      }),
      'link_existing_journal',
    )
  })

  it('flags a posted invoice with no journal for manual posting', () => {
    assert.equal(invoiceLedgerCorrection({}), 'post_journal_manually')
  })
})
