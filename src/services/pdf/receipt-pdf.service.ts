import { createElement } from 'react'
import { PERMISSIONS } from '../../constants/permissions.js'
import { findContractById } from '../../repositories/contracts/contract.repository.js'
import { findCustomerById } from '../../repositories/customers/customer.repository.js'
import {
  findInvoiceById,
  findPaymentById,
  listAllocationsByPayment,
  type InvoiceRecord,
} from '../../repositories/finance/finance.repository.js'
import { findLegalEntityById } from '../../repositories/legal-entities/legal-entity.repository.js'
import { findOrganizationById } from '../../repositories/organizations/organization.repository.js'
import { findTaxConfiguration } from '../../repositories/tax/tax.repository.js'
import type { AccessContext } from '../../types/access.js'
import { assertPermission } from '../authorization/authorization.service.js'
import { resolveBranchTimezone, resolveContractTimezone } from '../contracts/contract-timezone.js'
import { loadAccessibleReceipt } from '../finance/finance-access.js'
import { loadProjectedInvoiceLines } from '../tax/tax-engine.service.js'
import { formatFleetDate } from '../vehicles/fleet-timezone.js'
import { applyLetterheadPdf } from './apply-letterhead.js'
import { buildInvoicePdfData } from './build-invoice-pdf-data.js'
import type { InvoicePdfData } from './invoice-pdf.js'
import { paidStampSrc } from './paid-stamp.js'
import { resolvePdfBranding } from './pdf-branding.js'
import { ReceiptPdfDocument } from './receipt-pdf.js'
import { renderPdfToBuffer } from './render-pdf.js'

function idOf(value: unknown): string {
  if (value && typeof value === 'object' && 'toString' in value) return String(value)
  return String(value ?? '')
}

async function invoicePdfDataForReceipt(invoice: InvoiceRecord): Promise<InvoicePdfData> {
  const [lines, taxConfig, legalEntity] = await Promise.all([
    loadProjectedInvoiceLines(invoice),
    findTaxConfiguration(invoice.organizationId, invoice.legalEntityId),
    findLegalEntityById(invoice.legalEntityId),
  ])
  const trn =
    (taxConfig?.vatRegistrationNumber ? String(taxConfig.vatRegistrationNumber).trim() : '') ||
    legalEntity?.taxIdentifier?.trim() ||
    undefined
  const contract = invoice.contractId ? await findContractById(invoice.contractId) : null
  const timeZone = contract
    ? await resolveContractTimezone(contract)
    : await resolveBranchTimezone(invoice.branchId)
  return buildInvoicePdfData({
    invoice,
    invoiceLines: lines,
    trn,
    timeZone,
  })
}

async function fallbackInvoicePdfData(input: {
  receiptNumber: string
  currency: string
  issuedAt: Date
  branchId: string
  organizationId: string
  legalEntityId: string
  customerId: string
  customerName: string
  amount: string
  notes?: string
}): Promise<InvoicePdfData> {
  const [customer, taxConfig, legalEntity, timeZone] = await Promise.all([
    findCustomerById(input.customerId),
    findTaxConfiguration(input.organizationId, input.legalEntityId),
    findLegalEntityById(input.legalEntityId),
    resolveBranchTimezone(input.branchId),
  ])
  const trn =
    (taxConfig?.vatRegistrationNumber ? String(taxConfig.vatRegistrationNumber).trim() : '') ||
    legalEntity?.taxIdentifier?.trim() ||
    undefined
  const amount = input.amount || '0.00'
  return {
    trn,
    documentNumber: input.receiptNumber,
    status: 'posted',
    paymentStatus: 'paid',
    currency: input.currency || 'AED',
    documentDate: formatFleetDate(input.issuedAt, timeZone) ?? '',
    customerName: input.customerName,
    customerPhone: customer?.phone,
    customerTrn: customer?.vatNumber,
    remarks: input.notes,
    lines: [
      {
        description: 'Payment received',
        amount,
        discount: '0.00',
        totalBeforeTax: amount,
        taxAmount: '0.00',
        balanceAfterTax: amount,
      },
    ],
    discountTotal: '0.00',
    taxableAmount: amount,
    taxAmount: '0.00',
    vatRatePercent: '0.00',
    securityDeposit: '0.00',
    invoiceAmount: amount,
    paidAmount: amount,
    balanceAmount: '0.00',
  }
}

export async function downloadReceiptPdf(ctx: AccessContext, receiptId: string) {
  assertPermission(ctx, PERMISSIONS.RECEIPT_VIEW)
  const receipt = await loadAccessibleReceipt(ctx, receiptId)
  const payment = await findPaymentById(receipt.paymentId)
  const allocations = payment ? await listAllocationsByPayment(payment.id) : []
  const invoiceIds = [...new Set(allocations.map((row) => idOf(row.invoiceId)).filter(Boolean))]
  const invoices = (
    await Promise.all(invoiceIds.map(async (invoiceId) => findInvoiceById(invoiceId)))
  ).filter((invoice): invoice is InvoiceRecord => Boolean(invoice))
  const invoicePages =
    invoices.length > 0
      ? await Promise.all(invoices.map((invoice) => invoicePdfDataForReceipt(invoice)))
      : [
          await fallbackInvoicePdfData({
            receiptNumber: receipt.receiptNumber,
            currency: receipt.currency,
            issuedAt: receipt.issuedAt,
            branchId: receipt.branchId,
            organizationId: receipt.organizationId,
            legalEntityId: receipt.legalEntityId,
            customerId: receipt.customerId,
            customerName: receipt.customerDisplayName,
            amount: receipt.amount,
            notes: receipt.notes ?? payment?.notes,
          }),
        ]
  const organization = await findOrganizationById(receipt.organizationId)
  const { branding, letterheadPdfBytes } = await resolvePdfBranding(
    organization?.name ?? 'Fleet',
    organization?.pdfBranding,
  )
  const renderedBytes = await renderPdfToBuffer(
    createElement(ReceiptPdfDocument, {
      branding,
      invoices: invoicePages,
      paidStampSrc,
    }),
  )
  const bytes = letterheadPdfBytes ? await applyLetterheadPdf(renderedBytes, letterheadPdfBytes) : renderedBytes
  return {
    bytes,
    mimeType: 'application/pdf',
    filename: `${receipt.receiptNumber}-receipt.pdf`,
  }
}
