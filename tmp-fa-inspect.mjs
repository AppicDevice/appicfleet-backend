import { MongoClient } from 'mongodb'

const c = await MongoClient.connect('mongodb://127.0.0.1:27017')
const db = c.db('appicfleet')
const invs = await db
  .collection('invoices')
  .find({ documentNumber: { $in: ['INV-000012', 'INV-000013', 'INV-000024'] } })
  .toArray()
console.log(
  invs.map((i) => ({
    n: i.documentNumber,
    id: String(i._id),
    out: i.outstandingAmount,
    total: i.totalAmount,
    credited: i.creditedAmount,
    paid: i.paidAmount,
    contract: i.contractNumber,
    contractId: i.contractId ? String(i.contractId) : null,
    source: i.source,
  })),
)
const fas = await db.collection('financial_adjustments').find({}).sort({ createdAt: -1 }).limit(5).toArray()
console.log(
  fas.map((f) => ({
    n: f.adjustmentNumber,
    type: f.adjustmentType,
    status: f.status,
    orig: f.originalDocumentNumber,
    issued: f.issuedDocumentNumber,
    total: f.totalAmount,
    id: String(f._id),
  })),
)
await c.close()
