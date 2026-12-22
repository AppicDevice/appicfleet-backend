import { JOURNAL_STATUSES } from '../../constants/accounting.js'
import {
  findJournalById,
  findJournalBySourceKey,
  listJournalsBySourceId,
  purgeOperationalJournal,
} from '../../repositories/accounting/accounting.repository.js'
import { listContracts } from '../../repositories/contracts/contract.repository.js'
import { findCustomerById, softDeleteCustomer } from '../../repositories/customers/customer.repository.js'
import { deleteInvoice, listInvoices } from '../../repositories/finance/finance.repository.js'
import { compareMoney } from '../../utils/money.js'

export function contractCreateIdempotencyKey(createKey: string) {
  return `create:${createKey.trim()}`
}

/** Remove invoices and journals written while a create attempt was still in flight. */
export async function purgeFailedContractFinance(organizationId: string, contractId: string) {
  const page = await listInvoices({
    organizationId,
    contractId,
    skip: 0,
    take: 50,
    sort: 'createdAt',
    order: 'asc',
  })
  const journalIds = new Set<string>()
  for (const invoice of page.items) {
    if (invoice.accountingJournalId) journalIds.add(invoice.accountingJournalId)
    const sourceJournal = await findJournalBySourceKey(organizationId, `invoice.posted:${invoice.id}`)
    if (sourceJournal) journalIds.add(sourceJournal.id)
    for (const journal of await listJournalsBySourceId(organizationId, invoice.id)) {
      journalIds.add(journal.id)
    }
  }
  for (const journal of await listJournalsBySourceId(organizationId, contractId)) {
    journalIds.add(journal.id)
  }

  for (const journalId of journalIds) {
    const journal = await findJournalById(journalId)
    if (!journal) continue
    if (journal.status === JOURNAL_STATUSES.REVERSED && journal.reversedJournalId) {
      await purgeOperationalJournal(journal.reversedJournalId, organizationId)
    }
    await purgeOperationalJournal(journal.id, organizationId)
  }

  for (const invoice of page.items) {
    await deleteInvoice(invoice.id, organizationId)
  }
}

export async function contractCreateHasPayments(organizationId: string, contractId: string) {
  const page = await listInvoices({
    organizationId,
    contractId,
    skip: 0,
    take: 50,
    sort: 'createdAt',
    order: 'asc',
  })
  return page.items.some((invoice) => compareMoney(invoice.paidAmount || '0.00', '0.00') > 0)
}

/** Soft-delete customers created only for a create attempt that did not stick. */
export async function rollbackCreatedCustomers(
  organizationId: string,
  customerIds: readonly string[],
  actorUserId: string,
) {
  const unique = [...new Set(customerIds.filter(Boolean))]
  for (const customerId of unique) {
    const customer = await findCustomerById(customerId)
    if (!customer || customer.organizationId !== organizationId) continue
    const remaining = await listContracts({
      organizationId,
      customerId,
      skip: 0,
      take: 1,
      sort: 'createdAt',
      deletedScope: 'active',
    })
    if (remaining.total > 0) continue
    await softDeleteCustomer(customer.id, organizationId, actorUserId).catch(() => undefined)
  }
}