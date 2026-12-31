import { createElement } from 'react'
import { DOC_STATUSES } from '../../constants/finance.js'
import { PERMISSIONS } from '../../constants/permissions.js'
import {
  findCreditNoteById,
  findInvoiceById,
  listCreditNoteLines,
  type CreditNoteRecord,
  type InvoiceRecord,
} from '../../repositories/finance/finance.repository.js'
import { findOrganizationById } from '../../repositories/organizations/organization.repository.js'
import type { AccessContext } from '../../types/access.js'
import { notFound } from '../../utils/httpErrors.js'
import { normalizeMoney } from '../../utils/money.js'
import { assertAnyPermission } from '../authorization/authorization.service.js'
import { canAccessFinanceRecord } from '../finance/finance-access.js'
import { resolveBranchTimezone } from '../contracts/contract-timezone.js'
import { formatFleetDate } from '../vehicles/fleet-timezone.js'
import { InvoicePdfDocument, type InvoicePdfData } from './invoice-pdf.js'
import { resolvePdfBranding } from './pdf-branding.js'
import { renderPdfToBuffer } from './render-pdf.js'

export function buildCreditNotePdfData(
  note: CreditNoteRecord,
  lines: Array<Record<string, unknown>>,
  invoice?: InvoiceRecord | null,
  timeZone = 'UTC',
): InvoicePdfData {
  const rates = [
    ...new Set(lines.map((line) => normalizeMoney(String(line.taxRatePercent ?? '0.00')))),
  ]
  return {
    documentNumber: note.documentNumber,
    status: note.status.toLowerCase(),
    paymentStatus: 'credited',
    currency: note.currency,
    documentDate: formatFleetDate(note.documentDate, timeZone) ?? '',
    contractNumber: invoice?.contractNumber,
    vehicleLabel: invoice?.vehicleName,
    plate: invoice?.vehiclePlate,
    customerName: note.customerDisplayName,
    customerPhone: invoice?.customerPhone,
    customerTrn: invoice?.customerTrn,
    remarks: `${note.reason}${invoice?.documentNumber ? ` · Original invoice ${invoice.documentNumber}` : ''}`,
    lines: lines.map((line) => ({
      description: String(line.description ?? ''),
      amount: normalizeMoney(String(line.lineSubtotal ?? line.unitPrice ?? '0.00')),
      discount: normalizeMoney(String(line.discountAmount ?? '0.00')),
      totalBeforeTax: normalizeMoney(String(line.taxableAmount ?? '0.00')),
      taxAmount: normalizeMoney(String(line.taxAmount ?? '0.00')),
      balanceAfterTax: normalizeMoney(String(line.lineTotal ?? '0.00')),
      taxRatePercent: normalizeMoney(String(line.taxRatePercent ?? '0.00')),
      taxCode: line.taxCode ? String(line.taxCode).toUpperCase() : undefined,
    })),
    discountTotal: normalizeMoney(note.discountTotal),
    taxableAmount: normalizeMoney(note.taxableAmount),
    taxAmount: normalizeMoney(note.taxAmount),
    vatRatePercent: rates.length === 1 ? rates[0] : rates.join(' / ') || '0.00',
    vatTaxCode: [...new Set(lines.map((line) => (line.taxCode ? String(line.taxCode).toUpperCase() : '')).filter(Boolean))].join(' / ') || undefined,
    securityDeposit: '0.00',
    invoiceAmount: normalizeMoney(note.totalAmount),
    paidAmount: '0.00',
    balanceAmount: normalizeMoney(note.totalAmount),
  }
}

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
  const timeZone = await resolveBranchTimezone(note.branchId)
  const bytes = await renderPdfToBuffer(
    createElement(InvoicePdfDocument, {
      branding,
      titleEn: 'Tax Credit Note',
      titleAr: 'إشعار دائن ضريبي',
      data: buildCreditNotePdfData(note, lines as Array<Record<string, unknown>>, invoice, timeZone),
    }),
  )
  return {
    bytes,
    mimeType: 'application/pdf',
    filename: `${note.documentNumber ?? note.id}-credit-note.pdf`,
  }
}
