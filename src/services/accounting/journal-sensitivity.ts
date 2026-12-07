import {
  JOURNAL_APPROVAL_THRESHOLD,
  SENSITIVE_JOURNAL_TYPES,
} from '../../constants/accounting.js'
import type { JournalRecord } from '../../repositories/accounting/accounting.repository.js'
import { compareMoney } from '../../utils/money.js'

export function isSensitiveJournal(
  journal: Pick<JournalRecord, 'journalType' | 'totalDebit' | 'requiresApproval'>,
) {
  if (journal.requiresApproval) return true
  if ((SENSITIVE_JOURNAL_TYPES as readonly string[]).includes(journal.journalType)) return true
  return compareMoney(journal.totalDebit, JOURNAL_APPROVAL_THRESHOLD) >= 0
}
