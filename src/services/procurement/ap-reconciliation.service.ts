import { ACCOUNT_ROLES } from '../../constants/accounting.js'
import { EXPENSE_STATUSES, VENDOR_BILL_STATUSES } from '../../constants/procurement.js'
import { PERMISSIONS } from '../../constants/permissions.js'
import {
  findMappedAccountId,
  listJournalLinesByJournalIds,
  listPostedJournals,
} from '../../repositories/accounting/accounting.repository.js'
import { listExpenses, listVendorBills } from '../../repositories/procurement/procurement.repository.js'
import type { AccessContext } from '../../types/access.js'
import { addMoney, compareMoney, normalizeMoney, subtractMoney } from '../../utils/money.js'
import { assertPermission } from '../authorization/authorization.service.js'
import { resolveProcurementOrganization } from './procurement-access.js'

export async function reconcileAccountsPayable(
  ctx: AccessContext,
  query: { organizationId?: string; legalEntityId: string },
) {
  assertPermission(ctx, PERMISSIONS.VENDOR_BILL_VIEW)
  const organizationId = resolveProcurementOrganization(ctx, query.organizationId)
  const legalEntityId = query.legalEntityId

  const bills = await listVendorBills({
    organizationId,
    skip: 0,
    take: 10000,
    status: VENDOR_BILL_STATUSES.POSTED,
    sort: 'createdAt',
  })
  const expenses = await listExpenses({
    organizationId,
    skip: 0,
    take: 10000,
    status: EXPENSE_STATUSES.POSTED,
    sort: 'createdAt',
  })
  const billOutstanding = bills.items
    .filter((row) => row.legalEntityId === legalEntityId)
    .reduce((sum, row) => addMoney(sum, normalizeMoney(row.outstandingAmount)), '0.00')
  const expenseOutstanding = expenses.items
    .filter(
      (row) =>
        row.legalEntityId === legalEntityId && String(row.paymentStatus ?? '').toUpperCase() !== 'PAID',
    )
    .reduce(
      (sum, row) => addMoney(sum, normalizeMoney(row.outstandingAmount || row.totalAmount)),
      '0.00',
    )
  const registerBalance = addMoney(billOutstanding, expenseOutstanding)

  let ledgerBalance = '0.00'
  const accountId = await findMappedAccountId(organizationId, legalEntityId, ACCOUNT_ROLES.ACCOUNTS_PAYABLE)
  if (accountId) {
    const posted = await listPostedJournals(organizationId, legalEntityId)
    const lines = await listJournalLinesByJournalIds(posted.map((journal) => journal.id))
    let debit = '0.00'
    let credit = '0.00'
    for (const line of lines.filter((row) => row.accountId === accountId)) {
      debit = addMoney(debit, normalizeMoney(line.debit))
      credit = addMoney(credit, normalizeMoney(line.credit))
    }
    ledgerBalance = subtractMoney(credit, debit, true)
  }

  const difference = subtractMoney(registerBalance, ledgerBalance, true)
  return {
    organizationId,
    legalEntityId,
    billOutstanding,
    expenseOutstanding,
    registerBalance,
    ledgerBalance,
    difference,
    status: compareMoney(difference, '0.00') === 0 ? 'matched' : 'variance',
  }
}
