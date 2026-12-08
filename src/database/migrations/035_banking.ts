import { dropIndexIfExists, ensureIndex } from './helpers.js'
import type { MigrationDefinition } from './types.js'

/** D046 — Banking accounts, statements, matches, transfers and cheques. */
export const migration035Banking: MigrationDefinition = {
  id: '035_banking',
  name: 'Create banking indexes for accounts, statements, transfers and cheques',
  async up({ db }) {
    await ensureIndex(db.collection('bank_accounts'), { organizationId: 1, accountNumber: 1 }, { unique: true })
    await ensureIndex(db.collection('bank_accounts'), { organizationId: 1, legalEntityId: 1, status: 1 })
    await ensureIndex(db.collection('bank_accounts'), { organizationId: 1, glAccountId: 1 }, { unique: true })

    await ensureIndex(db.collection('bank_statements'), { organizationId: 1, bankAccountId: 1, statementDate: -1 })
    await ensureIndex(
      db.collection('bank_statements'),
      { organizationId: 1, bankAccountId: 1, externalReference: 1 },
      { unique: true, partialFilterExpression: { externalReference: { $type: 'string' } } },
    )

    await ensureIndex(db.collection('bank_statement_lines'), { statementId: 1, sortOrder: 1 })
    await ensureIndex(db.collection('bank_statement_lines'), {
      organizationId: 1,
      bankAccountId: 1,
      matchStatus: 1,
      lineDate: -1,
    })

    await ensureIndex(db.collection('bank_transfers'), { organizationId: 1, transferNumber: 1 }, { unique: true })
    await ensureIndex(db.collection('bank_transfers'), { organizationId: 1, status: 1, transferDate: -1 })
    await ensureIndex(
      db.collection('bank_transfers'),
      { organizationId: 1, sourceIdempotencyKey: 1 },
      { unique: true, partialFilterExpression: { sourceIdempotencyKey: { $type: 'string' } } },
    )

    await ensureIndex(db.collection('bank_cheques'), { organizationId: 1, bankAccountId: 1, chequeNumber: 1 }, { unique: true })
    await ensureIndex(db.collection('bank_cheques'), { organizationId: 1, status: 1, issueDate: -1 })

    await ensureIndex(db.collection('bank_matches'), { statementLineId: 1 }, { unique: true })
    await ensureIndex(db.collection('bank_matches'), { organizationId: 1, bankAccountId: 1, matchedAt: -1 })
  },
  async down({ db }) {
    await dropIndexIfExists(db.collection('bank_accounts'), 'organizationId_1_accountNumber_1')
    await dropIndexIfExists(db.collection('bank_accounts'), 'organizationId_1_legalEntityId_1_status_1')
    await dropIndexIfExists(db.collection('bank_accounts'), 'organizationId_1_glAccountId_1')
    await dropIndexIfExists(db.collection('bank_statements'), 'organizationId_1_bankAccountId_1_statementDate_-1')
    await dropIndexIfExists(db.collection('bank_statements'), 'organizationId_1_bankAccountId_1_externalReference_1')
    await dropIndexIfExists(db.collection('bank_statement_lines'), 'statementId_1_sortOrder_1')
    await dropIndexIfExists(db.collection('bank_statement_lines'), 'organizationId_1_bankAccountId_1_matchStatus_1_lineDate_-1')
    await dropIndexIfExists(db.collection('bank_transfers'), 'organizationId_1_transferNumber_1')
    await dropIndexIfExists(db.collection('bank_transfers'), 'organizationId_1_status_1_transferDate_-1')
    await dropIndexIfExists(db.collection('bank_transfers'), 'organizationId_1_sourceIdempotencyKey_1')
    await dropIndexIfExists(db.collection('bank_cheques'), 'organizationId_1_bankAccountId_1_chequeNumber_1')
    await dropIndexIfExists(db.collection('bank_cheques'), 'organizationId_1_status_1_issueDate_-1')
    await dropIndexIfExists(db.collection('bank_matches'), 'statementLineId_1')
    await dropIndexIfExists(db.collection('bank_matches'), 'organizationId_1_bankAccountId_1_matchedAt_-1')
  },
}
