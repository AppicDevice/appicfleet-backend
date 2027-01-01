import { ACCOUNT_STATUSES } from '../../constants/accounting.js'
import {
  countChildAccounts,
  type GlAccountRecord,
} from '../../repositories/accounting/accounting.repository.js'
import { invalidField } from '../../utils/httpErrors.js'

/**
 * D002 acceptance: reject posting to parent or archived accounts.
 */
export async function assertAccountAcceptsPosting(account: GlAccountRecord, fieldPath: string) {
  if (
    account.status === ACCOUNT_STATUSES.ARCHIVED ||
    account.status === ACCOUNT_STATUSES.INACTIVE ||
    !account.isActive
  ) {
    throw invalidField(fieldPath, 'Posting to an inactive or archived account is rejected.')
  }
  const childCount = await countChildAccounts(account.id)
  if (!account.isPostable || childCount > 0) {
    throw invalidField(fieldPath, 'Posting to a parent account is rejected.')
  }
}
