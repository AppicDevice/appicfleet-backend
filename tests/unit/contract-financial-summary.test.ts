import assert from 'node:assert/strict'
import { describe, it } from 'vitest'
import { CHARGE_KINDS } from '../../src/constants/contracts.js'
import { JOURNAL_STATUSES } from '../../src/constants/accounting.js'
import {
  buildContractFinancialSummary,
  chargeAmountsFromStoredCharge,
  originalRentalWasRewritten,
  reconcileContractFinancials,
} from '../../src/services/contracts/contract-financial-summary.js'

const exclusiveVat = { addVat: true, amountContainsVat: false }

describe('chargeAmountsFromStoredCharge', () => {
  it('keeps a VAT-exclusive replacement amount and adds VAT once', () => {
    assert.deepEqual(
      chargeAmountsFromStoredCharge(
        {
          kind: CHARGE_KINDS.VEHICLE_ADJUSTMENT,
          unitAmount: '100.00',
          quantityDays: 1,
          totalAmount: '100.00',
          taxAmount: '5.00',
        },
        exclusiveVat,
      ),
      { net: '100.00', vat: '5.00', gross: '105.00' },
    )
  })

  it('recovers net from a VAT-inclusive protection total', () => {
    assert.deepEqual(
      chargeAmountsFromStoredCharge({
        kind: CHARGE_KINDS.PROTECTION,
        unitAmount: '100.00',
        quantityDays: 1,
        totalAmount: '105.00',
        taxAmount: '5.00',
      }),
      { net: '100.00', vat: '5.00', gross: '105.00' },
    )
  })

  it('adds contract VAT to an exclusive rental that was stored without tax', () => {
    assert.deepEqual(
      chargeAmountsFromStoredCharge(
        {
          kind: CHARGE_KINDS.RENTAL,
          unitAmount: '120.00',
          quantityDays: 3,
          totalAmount: '360.00',
          taxAmount: '0.00',
        },
        exclusiveVat,
      ),
      { net: '360.00', vat: '18.00', gross: '378.00' },
    )
  })

  it('keeps a VAT-inclusive rental gross when tax was extracted from the stored total', () => {
    assert.deepEqual(
      chargeAmountsFromStoredCharge(
        {
          kind: CHARGE_KINDS.RENTAL,
          unitAmount: '120.00',
          quantityDays: 3,
          totalAmount: '360.00',
          taxAmount: '17.14',
        },
        { addVat: true, amountContainsVat: true },
      ),
      { net: '342.86', vat: '17.14', gross: '360.00' },
    )
  })

  it('adds VAT to an exclusive replacement credit that was stored without tax', () => {
    assert.deepEqual(
      chargeAmountsFromStoredCharge(
        {
          kind: CHARGE_KINDS.VEHICLE_ADJUSTMENT,
          unitAmount: '-100.00',
          quantityDays: 1,
          totalAmount: '-100.00',
          taxAmount: '0.00',
        },
        exclusiveVat,
      ),
      { net: '-100.00', vat: '-5.00', gross: '-105.00' },
    )
  })
})

describe('buildContractFinancialSummary', () => {
  it('rolls an original exclusive rental into contract totals', () => {
    const summary = buildContractFinancialSummary({
      flags: exclusiveVat,
      charges: [
        {
          kind: CHARGE_KINDS.RENTAL,
          unitAmount: '1000.00',
          quantityDays: 1,
          totalAmount: '1000.00',
          taxAmount: '50.00',
          billingStatus: 'INVOICED',
        },
      ],
      invoices: [
        {
          id: 'inv-1',
          status: 'POSTED',
          totalAmount: '1050.00',
          taxAmount: '50.00',
          paidAmount: '0.00',
          creditedAmount: '0.00',
          outstandingAmount: '1050.00',
        },
      ],
      creditNotes: [],
      debitNotes: [],
    })
    assert.equal(summary.originalContractAmount, '1000.00')
    assert.equal(summary.originalVatAmount, '50.00')
    assert.equal(summary.contractGrandTotal, '1050.00')
    assert.equal(summary.postedInvoiceTotals, '1050.00')
    assert.equal(summary.outstandingBalance, '1050.00')
  })

  it('keeps the original rental and adds a 100 exclusive replacement as 105', () => {
    const summary = buildContractFinancialSummary({
      flags: exclusiveVat,
      charges: [
        {
          kind: CHARGE_KINDS.RENTAL,
          unitAmount: '1000.00',
          quantityDays: 1,
          totalAmount: '1000.00',
          taxAmount: '50.00',
          billingStatus: 'INVOICED',
        },
        {
          kind: CHARGE_KINDS.VEHICLE_ADJUSTMENT,
          sourceId: 'replacement:r1:rental',
          unitAmount: '100.00',
          quantityDays: 1,
          totalAmount: '100.00',
          taxAmount: '5.00',
          billingStatus: 'PENDING',
        },
      ],
      invoices: [
        {
          id: 'inv-1',
          status: 'POSTED',
          totalAmount: '1050.00',
          paidAmount: '200.00',
          creditedAmount: '0.00',
          outstandingAmount: '850.00',
        },
      ],
      creditNotes: [],
      debitNotes: [],
    })
    assert.equal(summary.originalContractAmount, '1000.00')
    assert.equal(summary.replacementRentalAdjustments, '105.00')
    assert.equal(summary.contractGrandTotal, '1155.00')
    assert.equal(summary.postedInvoiceTotals, '1050.00')
    assert.equal(summary.pendingChargeTotals, '105.00')
    assert.equal(summary.outstandingBalance, '850.00')
  })

  it('does not create a customer charge for an adjust-amount replacement', () => {
    const summary = buildContractFinancialSummary({
      flags: exclusiveVat,
      charges: [
        {
          kind: CHARGE_KINDS.RENTAL,
          unitAmount: '1000.00',
          quantityDays: 1,
          totalAmount: '1000.00',
          taxAmount: '50.00',
          billingStatus: 'INVOICED',
        },
      ],
      invoices: [
        {
          id: 'inv-1',
          status: 'POSTED',
          totalAmount: '1050.00',
          paidAmount: '1050.00',
          creditedAmount: '0.00',
          outstandingAmount: '0.00',
        },
      ],
      creditNotes: [],
      debitNotes: [],
    })
    assert.equal(summary.replacementRentalAdjustments, '0.00')
    assert.equal(summary.contractGrandTotal, '1050.00')
    assert.equal(summary.outstandingBalance, '0.00')
  })

  it('adds extension charges without rewriting the original rental', () => {
    const summary = buildContractFinancialSummary({
      flags: exclusiveVat,
      charges: [
        {
          kind: CHARGE_KINDS.RENTAL,
          unitAmount: '1000.00',
          quantityDays: 1,
          totalAmount: '1000.00',
          taxAmount: '50.00',
          billingStatus: 'INVOICED',
        },
        {
          kind: CHARGE_KINDS.EXTENSION,
          unitAmount: '200.00',
          quantityDays: 1,
          totalAmount: '200.00',
          taxAmount: '10.00',
          billingStatus: 'INVOICED',
        },
      ],
      invoices: [
        {
          id: 'inv-1',
          status: 'POSTED',
          totalAmount: '1050.00',
          paidAmount: '1050.00',
          creditedAmount: '0.00',
          outstandingAmount: '0.00',
        },
        {
          id: 'inv-2',
          status: 'POSTED',
          totalAmount: '210.00',
          paidAmount: '0.00',
          creditedAmount: '0.00',
          outstandingAmount: '210.00',
        },
      ],
      creditNotes: [],
      debitNotes: [],
    })
    assert.equal(summary.originalContractAmount, '1000.00')
    assert.equal(summary.extensionRentalCharges, '210.00')
    assert.equal(summary.contractGrandTotal, '1260.00')
    assert.equal(summary.postedInvoiceTotals, '1260.00')
    assert.equal(summary.outstandingBalance, '210.00')
  })

  it('AFV2-001: AED 210 original + AED 210 extension = AED 420', () => {
    const summary = buildContractFinancialSummary({
      flags: exclusiveVat,
      charges: [
        {
          id: 'rental-1',
          kind: CHARGE_KINDS.RENTAL,
          unitAmount: '100.00',
          quantityDays: 2,
          totalAmount: '200.00',
          taxAmount: '10.00',
          billingStatus: 'INVOICED',
        },
        {
          id: 'ext-1',
          kind: CHARGE_KINDS.EXTENSION,
          unitAmount: '100.00',
          quantityDays: 2,
          totalAmount: '200.00',
          taxAmount: '10.00',
          billingStatus: 'INVOICED',
        },
      ],
      invoices: [
        {
          id: 'inv-26',
          documentNumber: 'INV-000026',
          status: 'POSTED',
          totalAmount: '210.00',
          taxAmount: '10.00',
          paidAmount: '0.00',
          creditedAmount: '0.00',
          outstandingAmount: '210.00',
        },
        {
          id: 'inv-27',
          documentNumber: 'INV-000027',
          status: 'POSTED',
          totalAmount: '210.00',
          taxAmount: '10.00',
          paidAmount: '0.00',
          creditedAmount: '0.00',
          outstandingAmount: '210.00',
        },
      ],
      creditNotes: [],
      debitNotes: [],
      issuedOriginalRental: {
        chargeId: 'rental-1',
        taxableAmount: '200.00',
        taxAmount: '10.00',
        lineTotal: '210.00',
      },
    })
    assert.equal(summary.originalContractAmount, '200.00')
    assert.equal(summary.originalVatAmount, '10.00')
    assert.equal(summary.extensionRentalCharges, '210.00')
    assert.equal(summary.contractNet, '400.00')
    assert.equal(summary.contractVat, '20.00')
    assert.equal(summary.contractGrandTotal, '420.00')
    assert.equal(summary.postedInvoiceTotals, '420.00')
    assert.equal(summary.outstandingBalance, '420.00')
  })

  it('AFV2-001: a second AED 210 extension makes the contract AED 630 without rewriting the original', () => {
    const summary = buildContractFinancialSummary({
      flags: exclusiveVat,
      charges: [
        {
          id: 'rental-1',
          kind: CHARGE_KINDS.RENTAL,
          unitAmount: '100.00',
          quantityDays: 2,
          totalAmount: '200.00',
          taxAmount: '10.00',
          billingStatus: 'INVOICED',
        },
        {
          id: 'ext-1',
          kind: CHARGE_KINDS.EXTENSION,
          unitAmount: '100.00',
          quantityDays: 2,
          totalAmount: '200.00',
          taxAmount: '10.00',
          billingStatus: 'INVOICED',
        },
        {
          id: 'ext-2',
          kind: CHARGE_KINDS.EXTENSION,
          unitAmount: '100.00',
          quantityDays: 2,
          totalAmount: '200.00',
          taxAmount: '10.00',
          billingStatus: 'INVOICED',
        },
      ],
      invoices: [
        { id: 'inv-26', status: 'POSTED', totalAmount: '210.00', paidAmount: '0.00', creditedAmount: '0.00', outstandingAmount: '210.00' },
        { id: 'inv-27', status: 'POSTED', totalAmount: '210.00', paidAmount: '0.00', creditedAmount: '0.00', outstandingAmount: '210.00' },
        { id: 'inv-28', status: 'POSTED', totalAmount: '210.00', paidAmount: '0.00', creditedAmount: '0.00', outstandingAmount: '210.00' },
      ],
      creditNotes: [],
      debitNotes: [],
    })
    assert.equal(summary.originalContractAmount, '200.00')
    assert.equal(summary.extensionRentalCharges, '420.00')
    assert.equal(summary.contractGrandTotal, '630.00')
    assert.equal(summary.postedInvoiceTotals, '630.00')
  })

  it('does not double-count a rewritten original rental when the issued invoice line is intact', () => {
    const summary = buildContractFinancialSummary({
      flags: exclusiveVat,
      charges: [
        {
          id: 'rental-1',
          kind: CHARGE_KINDS.RENTAL,
          unitAmount: '100.00',
          quantityDays: 4,
          totalAmount: '400.00',
          taxAmount: '20.00',
          billingStatus: 'INVOICED',
        },
        {
          id: 'ext-1',
          kind: CHARGE_KINDS.EXTENSION,
          unitAmount: '100.00',
          quantityDays: 2,
          totalAmount: '200.00',
          taxAmount: '10.00',
          billingStatus: 'INVOICED',
        },
      ],
      invoices: [
        { id: 'inv-26', status: 'POSTED', totalAmount: '210.00', paidAmount: '0.00', creditedAmount: '0.00', outstandingAmount: '210.00' },
        { id: 'inv-27', status: 'POSTED', totalAmount: '210.00', paidAmount: '0.00', creditedAmount: '0.00', outstandingAmount: '210.00' },
      ],
      creditNotes: [],
      debitNotes: [],
      issuedOriginalRental: {
        chargeId: 'rental-1',
        taxableAmount: '200.00',
        taxAmount: '10.00',
        lineTotal: '210.00',
      },
    })
    assert.equal(summary.originalContractAmount, '200.00')
    assert.equal(summary.extensionRentalCharges, '210.00')
    assert.equal(summary.contractGrandTotal, '420.00')
  })

  it('keeps VAT-inclusive original and extension charges additive', () => {
    const inclusive = { addVat: true, amountContainsVat: true }
    const summary = buildContractFinancialSummary({
      flags: inclusive,
      charges: [
        {
          kind: CHARGE_KINDS.RENTAL,
          unitAmount: '210.00',
          quantityDays: 1,
          totalAmount: '210.00',
          taxAmount: '10.00',
          billingStatus: 'INVOICED',
        },
        {
          kind: CHARGE_KINDS.EXTENSION,
          unitAmount: '210.00',
          quantityDays: 1,
          totalAmount: '210.00',
          taxAmount: '10.00',
          billingStatus: 'INVOICED',
        },
      ],
      invoices: [
        { id: 'inv-1', status: 'POSTED', totalAmount: '210.00', paidAmount: '210.00', creditedAmount: '0.00', outstandingAmount: '0.00' },
        { id: 'inv-2', status: 'POSTED', totalAmount: '210.00', paidAmount: '0.00', creditedAmount: '0.00', outstandingAmount: '210.00' },
      ],
      creditNotes: [],
      debitNotes: [],
    })
    assert.equal(summary.originalContractAmount, '200.00')
    assert.equal(summary.extensionRentalCharges, '210.00')
    assert.equal(summary.contractGrandTotal, '420.00')
    assert.equal(summary.outstandingBalance, '210.00')
  })

  it('does not treat draft or unbilled amounts as posted receivables', () => {
    const summary = buildContractFinancialSummary({
      flags: exclusiveVat,
      charges: [
        {
          kind: CHARGE_KINDS.RENTAL,
          unitAmount: '200.00',
          quantityDays: 1,
          totalAmount: '200.00',
          taxAmount: '10.00',
          billingStatus: 'PENDING',
        },
      ],
      invoices: [
        {
          id: 'inv-draft',
          status: 'DRAFT',
          totalAmount: '210.00',
          paidAmount: '0.00',
          creditedAmount: '0.00',
          outstandingAmount: '210.00',
        },
      ],
      creditNotes: [],
      debitNotes: [],
    })
    assert.equal(summary.contractGrandTotal, '210.00')
    assert.equal(summary.draftInvoiceTotals, '210.00')
    assert.equal(summary.outstandingBalance, '0.00')
  })

  it('counts posted notes and ignores drafts in posted totals', () => {
    const summary = buildContractFinancialSummary({
      flags: exclusiveVat,
      charges: [
        {
          kind: CHARGE_KINDS.RENTAL,
          unitAmount: '1000.00',
          quantityDays: 1,
          totalAmount: '1000.00',
          taxAmount: '50.00',
          billingStatus: 'INVOICED',
        },
      ],
      invoices: [
        {
          id: 'inv-1',
          status: 'POSTED',
          totalAmount: '1050.00',
          paidAmount: '1050.00',
          creditedAmount: '105.00',
          outstandingAmount: '0.00',
        },
        {
          id: 'inv-draft',
          status: 'DRAFT',
          totalAmount: '105.00',
          paidAmount: '0.00',
          creditedAmount: '0.00',
          outstandingAmount: '105.00',
        },
      ],
      creditNotes: [
        { id: 'cn-1', status: 'POSTED', totalAmount: '105.00' },
        { id: 'cn-draft', status: 'DRAFT', totalAmount: '50.00' },
      ],
      debitNotes: [
        { id: 'dn-1', status: 'POSTED', totalAmount: '52.50' },
        { id: 'dn-draft', status: 'DRAFT', totalAmount: '20.00' },
      ],
    })
    assert.equal(summary.creditNotes, '105.00')
    assert.equal(summary.debitNotes, '52.50')
    assert.equal(summary.postedInvoiceTotals, '1050.00')
    assert.equal(summary.draftInvoiceTotals, '105.00')
    assert.equal(summary.draftCreditNotes, '50.00')
    assert.equal(summary.outstandingBalance, '0.00')
  })
})

describe('reconcileContractFinancials', () => {
  it('matches posted invoice totals to balanced journals', () => {
    const summary = buildContractFinancialSummary({
      charges: [
        {
          kind: CHARGE_KINDS.RENTAL,
          unitAmount: '1000.00',
          quantityDays: 1,
          totalAmount: '1000.00',
          taxAmount: '50.00',
          billingStatus: 'INVOICED',
        },
      ],
      invoices: [
        {
          id: 'inv-1',
          documentNumber: 'INV-1',
          status: 'POSTED',
          totalAmount: '1050.00',
          paidAmount: '0.00',
          creditedAmount: '0.00',
          outstandingAmount: '1050.00',
          accountingJournalId: 'j-1',
        },
      ],
      creditNotes: [],
      debitNotes: [],
    })
    const report = reconcileContractFinancials({
      summary,
      invoices: [
        {
          id: 'inv-1',
          documentNumber: 'INV-1',
          status: 'POSTED',
          totalAmount: '1050.00',
          paidAmount: '0.00',
          creditedAmount: '0.00',
          outstandingAmount: '1050.00',
          accountingJournalId: 'j-1',
        },
      ],
      creditNotes: [],
      debitNotes: [],
      journals: [
        {
          id: 'j-1',
          sourceId: 'inv-1',
          status: JOURNAL_STATUSES.POSTED,
          totalDebit: '1050.00',
          totalCredit: '1050.00',
        },
      ],
    })
    assert.equal(report.totalInvoiced, '1050.00')
    assert.equal(report.outstandingBalance, '1050.00')
    assert.equal(report.journalsBalanced, true)
    assert.equal(report.invoicesMatchJournals, true)
    assert.equal(report.mismatches.length, 0)
    assert.equal(report.historicalInvoicesUnchanged, true)
  })

  it('flags a posted invoice whose journal amount differs', () => {
    const invoices = [
      {
        id: 'inv-1',
        documentNumber: 'INV-1',
        status: 'POSTED',
        totalAmount: '1050.00',
        paidAmount: '0.00',
        creditedAmount: '0.00',
        outstandingAmount: '1050.00',
        accountingJournalId: 'j-1',
      },
    ]
    const summary = buildContractFinancialSummary({
      charges: [],
      invoices,
      creditNotes: [],
      debitNotes: [],
    })
    const report = reconcileContractFinancials({
      summary,
      invoices,
      creditNotes: [],
      debitNotes: [],
      journals: [
        {
          id: 'j-1',
          sourceId: 'inv-1',
          status: JOURNAL_STATUSES.POSTED,
          totalDebit: '1045.00',
          totalCredit: '1045.00',
        },
      ],
    })
    assert.equal(report.invoicesMatchJournals, false)
    assert.equal(report.mismatches[0]?.code, 'invoice_journal_amount')
  })

  it('flags a rewritten original rental against the issued invoice line', () => {
    assert.equal(
      originalRentalWasRewritten(
        [
          {
            id: 'rental-1',
            kind: CHARGE_KINDS.RENTAL,
            unitAmount: '100.00',
            quantityDays: 4,
            totalAmount: '400.00',
            taxAmount: '20.00',
          },
        ],
        exclusiveVat,
        { chargeId: 'rental-1', taxableAmount: '200.00', taxAmount: '10.00', lineTotal: '210.00' },
      ),
      true,
    )
  })
})
