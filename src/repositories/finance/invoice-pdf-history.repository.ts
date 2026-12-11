import { rethrowDatabaseError } from '../../exceptions/mongooseError.js'
import { InvoicePdfHistory } from '../../models/invoice-pdf-history.model.js'
import { toObjectId } from '../object-id.js'

export type InvoicePdfHistoryRecord = {
  id: string
  invoiceId: string
  organizationId: string
  branchId: string
  storageKey: string
  originalFilename: string
  byteSize: number
  mimeType: string
  reason: string
  createdBy: string
  createdAt: Date
}

type Persistable = {
  _id: { toString(): string }
  invoiceId: { toString(): string }
  organizationId: { toString(): string }
  branchId: { toString(): string }
  storageKey: string
  originalFilename: string
  byteSize: number
  mimeType: string
  reason: string
  createdBy: { toString(): string }
  createdAt: Date
}

function toRecord(doc: Persistable): InvoicePdfHistoryRecord {
  return {
    id: doc._id.toString(),
    invoiceId: doc.invoiceId.toString(),
    organizationId: doc.organizationId.toString(),
    branchId: doc.branchId.toString(),
    storageKey: doc.storageKey,
    originalFilename: doc.originalFilename,
    byteSize: doc.byteSize,
    mimeType: doc.mimeType,
    reason: doc.reason,
    createdBy: doc.createdBy.toString(),
    createdAt: doc.createdAt,
  }
}

export async function insertInvoicePdfHistory(input: {
  invoiceId: string
  organizationId: string
  branchId: string
  storageKey: string
  originalFilename: string
  byteSize: number
  mimeType?: string
  reason: string
  createdBy: string
}): Promise<InvoicePdfHistoryRecord> {
  try {
    const doc = await InvoicePdfHistory.create({
      ...input,
      mimeType: input.mimeType ?? 'application/pdf',
      invoiceId: toObjectId(input.invoiceId),
      organizationId: toObjectId(input.organizationId),
      branchId: toObjectId(input.branchId),
      createdBy: toObjectId(input.createdBy),
    })
    return toRecord(doc)
  } catch (error) {
    rethrowDatabaseError(error, 'The invoice PDF history could not be saved.')
  }
}

export async function listInvoicePdfHistory(
  invoiceId: string,
  organizationId: string,
): Promise<InvoicePdfHistoryRecord[]> {
  const invoiceObjectId = toObjectId(invoiceId)
  const organizationObjectId = toObjectId(organizationId)
  if (!invoiceObjectId || !organizationObjectId) return []
  const docs = await InvoicePdfHistory.find({
    invoiceId: invoiceObjectId,
    organizationId: organizationObjectId,
  })
    .sort({ createdAt: 1, _id: 1 })
    .lean()
  return docs.map((doc) => toRecord(doc as Persistable))
}

export async function findInvoicePdfHistory(
  invoiceId: string,
  organizationId: string,
  historyId: string,
): Promise<InvoicePdfHistoryRecord | null> {
  const invoiceObjectId = toObjectId(invoiceId)
  const organizationObjectId = toObjectId(organizationId)
  const historyObjectId = toObjectId(historyId)
  if (!invoiceObjectId || !organizationObjectId || !historyObjectId) return null
  const doc = await InvoicePdfHistory.findOne({
    _id: historyObjectId,
    invoiceId: invoiceObjectId,
    organizationId: organizationObjectId,
  }).lean()
  return doc ? toRecord(doc as Persistable) : null
}
