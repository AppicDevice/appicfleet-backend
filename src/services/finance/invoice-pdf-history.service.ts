import {
  findInvoicePdfHistory,
  listInvoicePdfHistory,
  type InvoicePdfHistoryRecord,
} from '../../repositories/finance/invoice-pdf-history.repository.js'
import type { AccessContext } from '../../types/access.js'
import { notFound } from '../../utils/httpErrors.js'
import { getStorage } from '../storage/index.js'
import { loadAccessibleInvoice } from './finance-access.js'

export type InvoicePdfHistoryResource = {
  id: string
  reason: string
  originalFilename: string
  byteSize: number
  mimeType: string
  createdAt: string
}

export function toInvoicePdfHistoryResource(row: InvoicePdfHistoryRecord): InvoicePdfHistoryResource {
  return {
    id: row.id,
    reason: row.reason,
    originalFilename: row.originalFilename,
    byteSize: row.byteSize,
    mimeType: row.mimeType,
    createdAt: row.createdAt.toISOString(),
  }
}

export async function listInvoicePdfHistoryForInvoice(
  ctx: AccessContext,
  invoiceId: string,
): Promise<InvoicePdfHistoryResource[]> {
  const invoice = await loadAccessibleInvoice(ctx, invoiceId)
  const rows = await listInvoicePdfHistory(invoice.id, invoice.organizationId)
  return rows.map(toInvoicePdfHistoryResource)
}

export async function downloadInvoicePdfHistoryPdf(
  ctx: AccessContext,
  invoiceId: string,
  historyId: string,
): Promise<{ bytes: Buffer; filename: string; mimeType: string }> {
  const invoice = await loadAccessibleInvoice(ctx, invoiceId)
  const row = await findInvoicePdfHistory(invoice.id, invoice.organizationId, historyId)
  if (!row) throw notFound('Invoice PDF history entry was not found.')
  const bytes = await getStorage().read(row.storageKey)
  return {
    bytes,
    filename: row.originalFilename,
    mimeType: row.mimeType || 'application/pdf',
  }
}

/** Current invoice PDF, rendered from the saved invoice snapshot. */
export async function downloadCurrentInvoicePdf(
  ctx: AccessContext,
  invoiceId: string,
): Promise<{ bytes: Buffer; filename: string; mimeType: string }> {
  const invoice = await loadAccessibleInvoice(ctx, invoiceId)
  const { renderInvoicePdfFromSnapshot } = await import('../pdf/operational-documents.service.js')
  const rendered = await renderInvoicePdfFromSnapshot(invoice)
  return {
    bytes: rendered.bytes,
    filename: rendered.filename,
    mimeType: 'application/pdf',
  }
}
