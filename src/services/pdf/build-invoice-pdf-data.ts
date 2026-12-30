/**
 * Invoice PDF data is a projection of the saved invoice and its lines.
 * Rental, add-on, discount and VAT amounts are never recalculated here.
 */
import type { InvoiceLineRecord, InvoiceRecord } from '../../repositories/finance/finance.repository.js'
import { invoicePaymentStatus } from '../finance/finance-rules.js'
import { normalizeMoney } from '../../utils/money.js'
import type { InvoicePdfData, InvoicePdfLine } from './invoice-pdf.js'

function textOf(value: unknown): string | undefined {
  if (value == null) return undefined
  const text = String(value).trim()
  return text || undefined
}

function moneyDate(value: string | Date | null | undefined): string {
  if (!value) return ''
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return ''
    return value.toISOString().slice(0, 10)
  }
  const text = String(value).trim()
  if (!text) return ''
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10)
  const parsed = new Date(text)
  return Number.isNaN(parsed.getTime()) ? text : parsed.toISOString().slice(0, 10)
}

function moneyOf(value: unknown): string {
  return normalizeMoney(String(value ?? '0.00'))
}

function lineFromInvoice(line: InvoiceLineRecord): InvoicePdfLine {
  return {
    description: line.description,
    amount: moneyOf(line.lineSubtotal),
    discount: moneyOf(line.discountAmount),
    totalBeforeTax: moneyOf(line.taxableAmount),
    taxAmount: moneyOf(line.taxAmount),
    balanceAfterTax: moneyOf(line.lineTotal),
    taxRatePercent: moneyOf(line.taxRatePercent),
    taxCode: line.taxCode ? String(line.taxCode).toUpperCase() : undefined,
    pricingMode: line.pricingMode ? String(line.pricingMode).toLowerCase() : undefined,
  }
}

function vatRateLabel(lines: InvoiceLineRecord[]): string {
  const rates = [...new Set(lines.map((line) => moneyOf(line.taxRatePercent)))]
  if (rates.length === 0) return '0.00'
  if (rates.length === 1) return rates[0]!
  return rates.join(' / ')
}

function vatTaxCodeLabel(lines: InvoiceLineRecord[]): string | undefined {
  const codes = [...new Set(lines.map((line) => (line.taxCode ? String(line.taxCode).toUpperCase() : '')).filter(Boolean))]
  if (codes.length === 0) return undefined
  return codes.join(' / ')
}

export function buildInvoicePdfData(input: {
  invoice: InvoiceRecord
  invoiceLines: InvoiceLineRecord[]
  trn?: string
}): InvoicePdfData {
  const { invoice, invoiceLines, trn } = input
  const starts = moneyDate(invoice.rentalStartsAt)
  const ends = moneyDate(invoice.rentalEndsAt)
  const paymentStatus = invoicePaymentStatus(
    invoice.totalAmount,
    invoice.paidAmount,
    invoice.outstandingAmount,
  ).toLowerCase()

  return {
    trn,
    documentNumber: invoice.documentNumber,
    status: String(invoice.status || '').toLowerCase(),
    paymentStatus,
    currency: invoice.currency || 'AED',
    documentDate: moneyDate(invoice.documentDate),
    dueDate: moneyDate(invoice.dueDate),
    rentalDays: invoice.rentalDays,
    rentalPeriodLabel: starts && ends ? `${starts} to ${ends}` : undefined,
    orderNumber: invoice.documentNumber?.replace(/\D/g, '') || undefined,
    contractNumber: invoice.contractNumber,
    vehicleLabel: invoice.vehicleName,
    plate: invoice.vehiclePlate,
    customerName: invoice.customerDisplayName,
    customerPhone: invoice.customerPhone,
    customerTrn: invoice.customerTrn,
    remarks: textOf(invoice.notes),
    lines: invoiceLines.map(lineFromInvoice),
    discountTotal: moneyOf(invoice.discountTotal),
    taxableAmount: moneyOf(invoice.taxableAmount),
    taxAmount: moneyOf(invoice.taxAmount),
    vatRatePercent: vatRateLabel(invoiceLines),
    vatTaxCode: vatTaxCodeLabel(invoiceLines),
    securityDeposit: '0.00',
    invoiceAmount: moneyOf(invoice.totalAmount),
    paidAmount: moneyOf(invoice.paidAmount),
    balanceAmount: moneyOf(invoice.outstandingAmount),
  }
}

export function invoicePdfSnapshot(data: InvoicePdfData) {
  return {
    documentNumber: data.documentNumber,
    documentDate: data.documentDate,
    customerName: data.customerName,
    customerTrn: data.customerTrn,
    contractNumber: data.contractNumber,
    vehicleLabel: data.vehicleLabel,
    plate: data.plate,
    rentalPeriodLabel: data.rentalPeriodLabel,
    lines: data.lines.map((line) => ({
      description: line.description,
      amount: line.amount,
      discount: line.discount,
      totalBeforeTax: line.totalBeforeTax,
      taxAmount: line.taxAmount,
      balanceAfterTax: line.balanceAfterTax,
      taxRatePercent: line.taxRatePercent,
      taxCode: line.taxCode,
    })),
    discountTotal: data.discountTotal,
    taxableAmount: data.taxableAmount,
    vatRatePercent: data.vatRatePercent,
    taxAmount: data.taxAmount,
    invoiceAmount: data.invoiceAmount,
    paymentStatus: data.paymentStatus,
    paidAmount: data.paidAmount,
    balanceAmount: data.balanceAmount,
  }
}
