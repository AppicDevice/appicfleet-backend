import { ensureIndex } from './helpers.js'
import type { MigrationDefinition } from './types.js'

/**
 * D032 — Rental CRM collections and indexes.
 * CRM quote acceptance must never post journals (enforced in service + schema flags).
 */
export const migration034RentalCrm: MigrationDefinition = {
  id: '034_rental_crm',
  name: 'Create CRM lead, quote, followup, target and commission indexes',
  async up({ db }) {
    const leads = db.collection('crm_leads')
    await ensureIndex(leads, { organizationId: 1, leadNumber: 1 }, { unique: true })
    await ensureIndex(leads, { organizationId: 1, branchId: 1, stage: 1, createdAt: -1 })
    await ensureIndex(leads, { organizationId: 1, ownerUserId: 1, stage: 1 })
    await ensureIndex(leads, { organizationId: 1, customerId: 1 })
    await ensureIndex(
      leads,
      { organizationId: 1, source: 1, externalReference: 1 },
      { unique: true, partialFilterExpression: { externalReference: { $type: 'string' } } },
    )

    const quotes = db.collection('crm_quotes')
    await ensureIndex(quotes, { organizationId: 1, quoteNumber: 1 }, { unique: true })
    await ensureIndex(quotes, { leadId: 1, status: 1, createdAt: -1 })
    await ensureIndex(quotes, { organizationId: 1, branchId: 1, status: 1, createdAt: -1 })
    await quotes.updateMany(
      { postsJournalOnAccept: { $ne: false } },
      { $set: { postsJournalOnAccept: false } },
    )

    const followups = db.collection('crm_followups')
    await ensureIndex(followups, { leadId: 1, status: 1, dueAt: 1 })
    await ensureIndex(followups, { organizationId: 1, assignedUserId: 1, status: 1, dueAt: 1 })

    const targets = db.collection('crm_sales_targets')
    await ensureIndex(targets, { organizationId: 1, ownerUserId: 1, periodKey: 1 }, { unique: true })

    const commissions = db.collection('crm_commissions')
    await ensureIndex(commissions, { organizationId: 1, ownerUserId: 1, status: 1, createdAt: -1 })
    await ensureIndex(commissions, { leadId: 1, createdAt: -1 })
    await commissions.updateMany({ isJournalEntry: { $ne: false } }, { $set: { isJournalEntry: false } })

    await ensureIndex(db.collection('crm_counters'), { organizationId: 1, name: 1 }, { unique: true })
  },
  async down() {
    // Keep CRM data; indexes remain for safety.
  },
}
