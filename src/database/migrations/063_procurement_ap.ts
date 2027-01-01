import { ensureIndex } from './helpers.js'
import type { MigrationDefinition } from './types.js'

/** Goods receipts, supplier credit notes, and vendor currency/bank fields. */
export const migration063ProcurementAp: MigrationDefinition = {
  id: '063_procurement_ap',
  name: 'Procurement receiving, supplier bank fields, and credit notes',
  async up({ db }) {
    await db.collection('vendors').updateMany({ currency: { $exists: false } }, { $set: { currency: 'AED' } })
    await db.collection('lpo_lines').updateMany(
      { receivedQuantity: { $exists: false } },
      { $set: { receivedQuantity: 0 } },
    )
    await ensureIndex(db.collection('goods_receipts'), { organizationId: 1, documentNumber: 1 }, { unique: true })
    await ensureIndex(db.collection('goods_receipts'), { organizationId: 1, lpoId: 1, receivedAt: 1 })
    await ensureIndex(db.collection('goods_receipt_lines'), { goodsReceiptId: 1 })
    await ensureIndex(db.collection('goods_receipt_lines'), { lpoId: 1, lpoLineId: 1 })
    await ensureIndex(
      db.collection('supplier_credit_notes'),
      { organizationId: 1, documentNumber: 1 },
      { unique: true },
    )
    await ensureIndex(db.collection('supplier_credit_notes'), { organizationId: 1, vendorId: 1, createdAt: 1 })
    await ensureIndex(db.collection('supplier_credit_notes'), { vendorBillId: 1, createdAt: 1 })
  },
}
