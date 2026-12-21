import { createElement } from 'react'
import { DOC_STATUSES } from '../../constants/finance.js'
import { PERMISSIONS } from '../../constants/permissions.js'
import { findCreditNoteById, findInvoiceById, listCreditNoteLines } from '../../repositories/finance/finance.repository.js'
import { findOrganizationById } from '../../repositories/organizations/organization.repository.js'
import type { AccessContext } from '../../types/access.js'
import { notFound } from '../../utils/httpErrors.js'
import { assertAnyPermission } from '../authorization/authorization.service.js'
import { canAccessFinanceRecord } from '../finance/finance-access.js'
import { InvoicePdfDocument } from './invoice-pdf.js'
import { resolvePdfBranding } from './pdf-branding.js'
import { renderPdfToBuffer } from './render-pdf.js'

export async function downloadCreditNotePdf(ctx: AccessContext, creditNoteId: string) {
  assertAnyPermission(ctx, [PERMISSIONS.CREDIT_NOTE_VIEW, PERMISSIONS.FINANCIAL_ADJUSTMENT_VIEW])
  const note = await findCreditNoteById(creditNoteId)
  if (!note || !canAccessFinanceRecord(ctx, note)) throw notFound('Credit note was not found.')
  if (note.status !== DOC_STATUSES.POSTED) throw notFound('Credit note PDF is available after posting.')
  const [lines, invoice, organization] = await Promise.all([
    listCreditNoteLines(note.id),
    findInvoiceById(note.invoiceId),
    findOrganizationById(note.organizationId),
  ])
  const { branding } = await resolvePdfBranding(organization?.name ?? 'Fleet', organization?.pdfBranding)
  const bytes = await renderPdfToBuffer(
    createElement(InvoicePdfDocument, {
      branding,
      titleEn: 'Tax Credit Note',
      titleAr: 'إشعار دائن ضريبي',
      data: {
        documentNumber: note.documentNumber,
        status: note.status.toLowerCase(),
        currency: note.currency,
        documentDate: note.documentDate.toISOString().slice(0, 10),
        customerName: note.customerDisplayName,
        remarks: `${note.reason}${invoice?.documentNumber ? ` · Original invoice ${invoice.documentNumber}` : ''}`,
        lines: lines.map((line) => ({
          description: String(line.description),
          amount: String(line.lineSubtotal ?? line.unitPrice),
          discount: String(line.discountAmount ?? '0.00'),
          totalBeforeTax: String(line.taxableAmount ?? '0.00'),
          taxAmount: String(line.taxAmount ?? '0.00'),
          balanceAfterTax: String(line.lineTotal ?? '0.00'),
        })),
        discountTotal: note.discountTotal,
        securityDeposit: '0.00',
        invoiceAmount: note.totalAmount,
        paidAmount: '0.00',
        balanceAmount: note.totalAmount,
      },
    }),
  )
  return {
    bytes,
    mimeType: 'application/pdf',
    filename: `${note.documentNumber ?? note.id}-credit-note.pdf`,
  }
}
