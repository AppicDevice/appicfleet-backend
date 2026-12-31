import { createElement } from 'react'
import { PERMISSIONS } from '../../constants/permissions.js'
import { findCustomerById } from '../../repositories/customers/customer.repository.js'
import {
  findInvoiceById,
  findPaymentById,
  listAllocationsByPayment,
} from '../../repositories/finance/finance.repository.js'
import { findLegalEntityById } from '../../repositories/legal-entities/legal-entity.repository.js'
import { findOrganizationById } from '../../repositories/organizations/organization.repository.js'
import { findTaxConfiguration } from '../../repositories/tax/tax.repository.js'
import type { AccessContext } from '../../types/access.js'
import { normalizeMoney } from '../../utils/money.js'
import { assertPermission } from '../authorization/authorization.service.js'
import { loadAccessibleReceipt } from '../finance/finance-access.js'
import { resolveBranchTimezone } from '../contracts/contract-timezone.js'
import { formatFleetDate, formatFleetDateOnly } from '../vehicles/fleet-timezone.js'
import { applyLetterheadPdf } from './apply-letterhead.js'
import { resolvePdfBranding } from './pdf-branding.js'
import { ReceiptPdfDocument, type ReceiptPdfData } from './receipt-pdf.js'
import { renderPdfToBuffer } from './render-pdf.js'

const METHOD_LABELS: Record<string, { en: string; ar: string }> = {
  CASH: { en: 'Cash', ar: 'نقداً' },
  CARD: { en: 'Card', ar: 'بطاقة' },
  BANK_TRANSFER: { en: 'Bank transfer', ar: 'تحويل بنكي' },
  ONLINE: { en: 'Online', ar: 'إلكتروني' },
  CHEQUE: { en: 'Cheque', ar: 'شيك' },
  OTHER: { en: 'Other', ar: 'أخرى' },
}

const ONES = [
  '',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
  'thirteen',
  'fourteen',
  'fifteen',
  'sixteen',
  'seventeen',
  'eighteen',
  'nineteen',
]
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']

function idOf(value: unknown): string {
  if (value && typeof value === 'object' && 'toString' in value) return String(value)
  return String(value ?? '')
}

function titleCaseStatus(value: string): string {
  return value
    .toLowerCase()
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ')
}

function underThousand(value: number): string {
  if (value < 20) return ONES[value] ?? ''
  if (value < 100) {
    const rest = value % 10
    return `${TENS[Math.floor(value / 10)]}${rest ? `-${ONES[rest]}` : ''}`
  }
  const rest = value % 100
  return `${ONES[Math.floor(value / 100)]} hundred${rest ? ` ${underThousand(rest)}` : ''}`
}

function integerToWords(value: number): string {
  if (value === 0) return 'zero'
  const parts: string[] = []
  const millions = Math.floor(value / 1_000_000)
  const thousands = Math.floor((value % 1_000_000) / 1000)
  const remainder = value % 1000
  if (millions) parts.push(`${underThousand(millions)} million`)
  if (thousands) parts.push(`${underThousand(thousands)} thousand`)
  if (remainder) parts.push(underThousand(remainder))
  return parts.join(' ')
}

function amountInWords(amount: string, currency: string): string {
  const normalized = normalizeMoney(amount)
  const [wholeRaw, fractionRaw] = normalized.split('.')
  const whole = Number(wholeRaw)
  const fraction = Number(fractionRaw)
  const major = currency === 'AED' ? 'UAE dirhams' : currency
  const minor = currency === 'AED' ? 'fils' : 'cents'
  const majorWords = integerToWords(Number.isFinite(whole) ? whole : 0)
  const minorWords = integerToWords(Number.isFinite(fraction) ? fraction : 0)
  const sentence = `${majorWords} ${major} and ${minorWords} ${minor}`
  return sentence.charAt(0).toUpperCase() + sentence.slice(1)
}

export async function downloadReceiptPdf(ctx: AccessContext, receiptId: string) {
  assertPermission(ctx, PERMISSIONS.RECEIPT_VIEW)
  const receipt = await loadAccessibleReceipt(ctx, receiptId)
  const payment = await findPaymentById(receipt.paymentId)
  const [customer, organization, legalEntity, taxConfig, allocations] = await Promise.all([
    findCustomerById(receipt.customerId),
    findOrganizationById(receipt.organizationId),
    findLegalEntityById(receipt.legalEntityId),
    findTaxConfiguration(receipt.organizationId, receipt.legalEntityId),
    payment ? listAllocationsByPayment(payment.id) : Promise.resolve([]),
  ])
  const allocationRows = await Promise.all(
    allocations.map(async (row) => {
      const invoice = await findInvoiceById(idOf(row.invoiceId))
      return {
        invoiceNumber: invoice?.documentNumber ?? idOf(row.invoiceId),
        amount: String(row.amount ?? '0.00'),
      }
    }),
  )
  const timeZone = await resolveBranchTimezone(receipt.branchId)
  const method = METHOD_LABELS[receipt.method] ?? { en: receipt.method, ar: receipt.method }
  const trn =
    (taxConfig?.vatRegistrationNumber ? String(taxConfig.vatRegistrationNumber).trim() : '') ||
    legalEntity?.taxIdentifier?.trim() ||
    undefined
  const data: ReceiptPdfData = {
    organizationTrn: trn,
    receiptNumber: receipt.receiptNumber,
    status: titleCaseStatus(receipt.status),
    currency: receipt.currency,
    issuedAt: formatFleetDate(receipt.issuedAt, timeZone) ?? '',
    customerName: receipt.customerDisplayName,
    customerPhone: customer?.phone,
    customerTrn: customer?.vatNumber,
    paymentNumber: payment?.paymentNumber,
    paymentDate: formatFleetDateOnly(payment?.paymentDate),
    methodEn: method.en,
    methodAr: method.ar,
    externalReference: payment?.externalReference,
    notes: receipt.notes ?? payment?.notes,
    amount: receipt.amount,
    amountInWords: amountInWords(receipt.amount, receipt.currency),
    allocatedAmount: payment?.allocatedAmount ?? '0.00',
    unallocatedAmount: payment?.unallocatedAmount ?? receipt.amount,
    allocations: allocationRows,
  }
  const { branding, letterheadPdfBytes } = await resolvePdfBranding(
    organization?.name ?? 'Fleet',
    organization?.pdfBranding,
  )
  const renderedBytes = await renderPdfToBuffer(createElement(ReceiptPdfDocument, { branding, data }))
  const bytes = letterheadPdfBytes ? await applyLetterheadPdf(renderedBytes, letterheadPdfBytes) : renderedBytes
  return {
    bytes,
    mimeType: 'application/pdf',
    filename: `${receipt.receiptNumber}-receipt.pdf`,
  }
}
