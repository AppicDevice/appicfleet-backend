import assert from 'node:assert/strict'
import { describe, it } from 'vitest'
import type { InvoiceLineRecord, InvoiceRecord } from '../../src/repositories/finance/finance.repository.js'
import { buildInvoicePdfData, invoicePdfSnapshot } from '../../src/services/pdf/build-invoice-pdf-data.js'
import { buildCreditNotePdfData } from '../../src/services/pdf/credit-note-pdf.service.js'
import type { CreditNoteRecord } from '../../src/repositories/finance/finance.repository.js'

function invoice(overrides: Partial<InvoiceRecord> = {}): InvoiceRecord {
  return {
    id: 'inv-1',
    organizationId: 'org-1',
    legalEntityId: 'le-1',
    branchId: 'br-1',
    documentNumber: 'INV-1001',
    customerId: 'cus-1',
    customerDisplayName: 'Saved Customer',
    customerPhone: '0500000000',
    customerTrn: '100000000000003',
    contractId: 'con-1',
    currency: 'AED',
    documentDate: new Date('2026-04-01T00:00:00.000Z'),
    dueDate: new Date('2026-04-08T00:00:00.000Z'),
    status: 'POSTED',
    subtotal: '1000.00',
    discountTotal: '0.00',
    taxableAmount: '1000.00',
    taxAmount: '50.00',
    totalAmount: '1050.00',
    paidAmount: '0.00',
    creditedAmount: '0.00',
    outstandingAmount: '1050.00',
    contractNumber: 'CTR-9',
    vehiclePlate: 'A 12345',
    vehicleName: 'Toyota Corolla 2024',
    rentalStartsAt: new Date('2026-04-01T00:00:00.000Z'),
    rentalEndsAt: new Date('2026-04-04T00:00:00.000Z'),
    rentalDays: 3,
    createdBy: 'user-1',
    createdAt: new Date('2026-04-01T00:00:00.000Z'),
    updatedAt: new Date('2026-04-01T00:00:00.000Z'),
    ...overrides,
  }
}

function line(overrides: Partial<InvoiceLineRecord> = {}): InvoiceLineRecord {
  return {
    id: 'line-1',
    invoiceId: 'inv-1',
    organizationId: 'org-1',
    description: 'Rental Fee',
    quantity: 1,
    unitPrice: '1000.00',
    discountAmount: '0.00',
    taxRatePercent: '5.00',
    pricingMode: 'EXCLUSIVE',
    lineSubtotal: '1000.00',
    taxableAmount: '1000.00',
    taxAmount: '50.00',
    lineTotal: '1050.00',
    sourceType: 'CONTRACT_CHARGE',
    sortOrder: 0,
    ...overrides,
  }
}

function assertMatchesInvoice(record: InvoiceRecord, lines: InvoiceLineRecord[]) {
  const pdf = buildInvoicePdfData({ invoice: record, invoiceLines: lines, trn: 'ORG-TRN' })
  const snapshot = invoicePdfSnapshot(pdf)
  assert.equal(snapshot.documentNumber, record.documentNumber)
  assert.equal(snapshot.documentDate, record.documentDate.toISOString().slice(0, 10))
  assert.equal(snapshot.customerName, record.customerDisplayName)
  assert.equal(snapshot.customerTrn, record.customerTrn)
  assert.equal(snapshot.contractNumber, record.contractNumber)
  assert.equal(snapshot.vehicleLabel, record.vehicleName)
  assert.equal(snapshot.discountTotal, record.discountTotal)
  assert.equal(snapshot.taxableAmount, record.taxableAmount)
  assert.equal(snapshot.taxAmount, record.taxAmount)
  assert.equal(snapshot.invoiceAmount, record.totalAmount)
  assert.equal(snapshot.paidAmount, record.paidAmount)
  assert.equal(snapshot.balanceAmount, record.outstandingAmount)
  assert.equal(pdf.lines.length, lines.length)
  for (const [index, row] of lines.entries()) {
    assert.equal(pdf.lines[index]?.description, row.description)
    assert.equal(pdf.lines[index]?.amount, row.lineSubtotal)
    assert.equal(pdf.lines[index]?.discount, row.discountAmount)
    assert.equal(pdf.lines[index]?.totalBeforeTax, row.taxableAmount)
    assert.equal(pdf.lines[index]?.taxAmount, row.taxAmount)
    assert.equal(pdf.lines[index]?.balanceAfterTax, row.lineTotal)
  }
  return pdf
}

describe('invoice PDF snapshot', () => {
  it('matches a normal exclusive rental invoice', () => {
    const record = invoice()
    const pdf = assertMatchesInvoice(record, [line()])
    assert.equal(pdf.vatRatePercent, '5.00')
    assert.equal(pdf.paymentStatus, 'unpaid')
  })

  it('matches an invoice with add-on lines', () => {
    const record = invoice({
      subtotal: '1200.00',
      taxableAmount: '1200.00',
      taxAmount: '60.00',
      totalAmount: '1260.00',
      outstandingAmount: '1260.00',
    })
    assertMatchesInvoice(record, [
      line(),
      line({
        id: 'line-2',
        description: 'Baby Seat Charges',
        unitPrice: '200.00',
        lineSubtotal: '200.00',
        taxableAmount: '200.00',
        taxAmount: '10.00',
        lineTotal: '210.00',
        sortOrder: 1,
      }),
    ])
  })

  it('matches an invoice with a saved discount', () => {
    const record = invoice({
      discountTotal: '100.00',
      taxableAmount: '900.00',
      taxAmount: '45.00',
      totalAmount: '945.00',
      outstandingAmount: '945.00',
    })
    assertMatchesInvoice(record, [
      line({
        discountAmount: '100.00',
        taxableAmount: '900.00',
        taxAmount: '45.00',
        lineTotal: '945.00',
      }),
    ])
  })

  it('matches a VAT-inclusive invoice without extracting tax again', () => {
    const record = invoice({
      subtotal: '1050.00',
      taxableAmount: '1000.00',
      taxAmount: '50.00',
      totalAmount: '1050.00',
    })
    const pdf = assertMatchesInvoice(record, [
      line({
        unitPrice: '1050.00',
        pricingMode: 'INCLUSIVE',
        lineSubtotal: '1050.00',
        taxableAmount: '1000.00',
        taxAmount: '50.00',
        lineTotal: '1050.00',
      }),
    ])
    assert.equal(pdf.lines[0]?.totalBeforeTax, '1000.00')
    assert.equal(pdf.lines[0]?.balanceAfterTax, '1050.00')
  })

  it('matches a VAT-exclusive invoice', () => {
    assertMatchesInvoice(invoice(), [line({ pricingMode: 'EXCLUSIVE' })])
  })

  it('matches an extension invoice from its own saved lines', () => {
    const record = invoice({
      documentNumber: 'INV-1002',
      source: 'CONTRACT_SUPPLEMENT',
      rentalStartsAt: new Date('2026-04-04T00:00:00.000Z'),
      rentalEndsAt: new Date('2026-04-06T00:00:00.000Z'),
      rentalDays: 2,
      subtotal: '400.00',
      taxableAmount: '400.00',
      taxAmount: '20.00',
      totalAmount: '420.00',
      outstandingAmount: '420.00',
    })
    const pdf = assertMatchesInvoice(record, [
      line({
        description: 'Extension Fee',
        unitPrice: '400.00',
        lineSubtotal: '400.00',
        taxableAmount: '400.00',
        taxAmount: '20.00',
        lineTotal: '420.00',
      }),
    ])
    assert.equal(pdf.rentalPeriodLabel, '2026-04-04 to 2026-04-06')
    assert.equal(pdf.invoiceAmount, '420.00')
  })

  it('matches a credit note to its saved totals', () => {
    const note: CreditNoteRecord = {
      id: 'cn-1',
      organizationId: 'org-1',
      legalEntityId: 'le-1',
      branchId: 'br-1',
      documentNumber: 'CN-1',
      customerId: 'cus-1',
      customerDisplayName: 'Saved Customer',
      invoiceId: 'inv-1',
      currency: 'AED',
      documentDate: new Date('2026-04-10T00:00:00.000Z'),
      reason: 'Rate correction',
      status: 'POSTED',
      subtotal: '1000.00',
      discountTotal: '0.00',
      taxableAmount: '1000.00',
      taxAmount: '50.00',
      totalAmount: '1050.00',
      createdBy: 'user-1',
      createdAt: new Date('2026-04-10T00:00:00.000Z'),
      updatedAt: new Date('2026-04-10T00:00:00.000Z'),
    }
    const pdf = buildCreditNotePdfData(
      note,
      [
        {
          description: 'Rental Fee',
          lineSubtotal: '1000.00',
          discountAmount: '0.00',
          taxableAmount: '1000.00',
          taxAmount: '50.00',
          lineTotal: '1050.00',
          taxRatePercent: '5.00',
        },
      ],
      invoice(),
    )
    assert.equal(pdf.invoiceAmount, note.totalAmount)
    assert.equal(pdf.taxableAmount, note.taxableAmount)
    assert.equal(pdf.taxAmount, note.taxAmount)
    assert.equal(pdf.discountTotal, note.discountTotal)
    assert.equal(pdf.customerName, note.customerDisplayName)
    assert.equal(pdf.customerTrn, '100000000000003')
    assert.equal(pdf.lines[0]?.balanceAfterTax, '1050.00')
  })
})
