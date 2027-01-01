import { ensureIndex } from './helpers.js'
import type { MigrationDefinition } from './types.js'

/** Tax-code mapping fields, purchase tax snapshots, and e-invoice delivery fields. */
export const migration068VatTaxManagement: MigrationDefinition = {
  id: '068_vat_tax_management',
  name: 'VAT tax code mappings, purchase snapshots, e-invoice delivery fields',
  async up({ db }) {
    const codes = db.collection('tax_codes')
    const rows = await codes.find({ $or: [{ reportingCategory: { $exists: false } }, { reportingCategory: '' }] }).toArray()
    for (const row of rows) {
      await codes.updateOne({ _id: row._id }, { $set: { reportingCategory: String(row.treatment ?? 'OTHER') } })
    }

    await ensureIndex(db.collection('tax_transactions'), { organizationId: 1, sourceType: 1, legalEntityId: 1 })
    await ensureIndex(db.collection('einvoice_documents'), { organizationId: 1, deliveredAt: 1 }, { sparse: true })

    const transactions = db.collection('tax_transactions')
    const periods = db.collection('tax_periods')

    const periodIdFor = async (organizationId: unknown, legalEntityId: unknown, at: Date) => {
      const period = await periods.findOne({
        organizationId,
        legalEntityId,
        startDate: { $lte: at },
        endDate: { $gte: at },
      })
      return period?._id
    }

    const expenses = await db.collection('expenses').find({ status: 'POSTED', deletedAt: null }).toArray()
    for (const expense of expenses) {
      const taxCode = String(expense.taxCode ?? (expense.addVat ? 'STANDARD' : 'EXEMPT')).toUpperCase()
      const taxTreatment = String(expense.taxTreatment ?? (taxCode === 'STANDARD' ? 'STANDARD_RATED' : taxCode)).toUpperCase()
      const idempotencyKey = `tax.tx:EXPENSE:${String(expense._id)}:${taxCode}:${String(expense.taxRatePercent ?? '0.00')}`
      const at = expense.expenseDate instanceof Date ? expense.expenseDate : new Date()
      await transactions.updateOne(
        { organizationId: expense.organizationId, idempotencyKey },
        {
          $setOnInsert: {
            organizationId: expense.organizationId,
            legalEntityId: expense.legalEntityId,
            branchId: expense.branchId,
            sourceType: 'EXPENSE',
            sourceId: expense._id,
            documentNumber: expense.documentNumber,
            customerDisplayName: expense.vendorName,
            transactionDate: at,
            taxCode,
            taxRatePercent: String(expense.taxRatePercent ?? '0.00'),
            taxTreatment,
            taxableAmount: String(expense.taxableAmount ?? expense.amount ?? '0.00'),
            taxAmount: String(expense.taxAmount ?? '0.00'),
            grossAmount: String(expense.totalAmount ?? expense.amount ?? '0.00'),
            currency: String(expense.currency ?? 'AED'),
            taxPeriodId: await periodIdFor(expense.organizationId, expense.legalEntityId, at),
            pricingMode: expense.amountContainsVat ? 'INCLUSIVE' : 'EXCLUSIVE',
            idempotencyKey,
            createdBy: expense.postedBy ?? expense.createdBy,
            createdAt: new Date(),
          },
        },
        { upsert: true },
      )
    }

    const bills = await db.collection('vendor_bills').find({ status: 'POSTED' }).toArray()
    for (const bill of bills) {
      const lines = await db.collection('vendor_bill_lines').find({ vendorBillId: bill._id }).toArray()
      const grouped = new Map<string, { taxCode: string; taxRatePercent: string; taxTreatment: string; taxableAmount: number; taxAmount: number; grossAmount: number }>()
      // shortcut: historical line amounts are summed as JS numbers, switch to decimal-safe add if bills get large
      for (const line of lines) {
        const taxCode = String(line.taxCode ?? 'STANDARD').toUpperCase()
        const taxRatePercent = String(line.taxRatePercent ?? '0.00')
        const taxTreatment = String(line.taxTreatment ?? (taxCode === 'STANDARD' ? 'STANDARD_RATED' : taxCode)).toUpperCase()
        const key = `${taxCode}|${taxRatePercent}|${taxTreatment}`
        const current = grouped.get(key) ?? {
          taxCode,
          taxRatePercent,
          taxTreatment,
          taxableAmount: 0,
          taxAmount: 0,
          grossAmount: 0,
        }
        current.taxableAmount += Number(line.taxableAmount ?? 0)
        current.taxAmount += Number(line.taxAmount ?? 0)
        current.grossAmount += Number(line.lineTotal ?? 0)
        grouped.set(key, current)
      }
      if (grouped.size === 0) {
        grouped.set('STANDARD|0.00|STANDARD_RATED', {
          taxCode: 'STANDARD',
          taxRatePercent: '0.00',
          taxTreatment: 'STANDARD_RATED',
          taxableAmount: Number(bill.taxableAmount ?? 0),
          taxAmount: Number(bill.taxAmount ?? 0),
          grossAmount: Number(bill.totalAmount ?? 0),
        })
      }
      const at = bill.billDate instanceof Date ? bill.billDate : new Date()
      for (const line of grouped.values()) {
        const idempotencyKey = `tax.tx:VENDOR_BILL:${String(bill._id)}:${line.taxCode}:${line.taxRatePercent}`
        await transactions.updateOne(
          { organizationId: bill.organizationId, idempotencyKey },
          {
            $setOnInsert: {
              organizationId: bill.organizationId,
              legalEntityId: bill.legalEntityId,
              branchId: bill.branchId,
              sourceType: 'VENDOR_BILL',
              sourceId: bill._id,
              documentNumber: bill.documentNumber,
              customerDisplayName: bill.vendorName,
              transactionDate: at,
              taxCode: line.taxCode,
              taxRatePercent: line.taxRatePercent,
              taxTreatment: line.taxTreatment,
              taxableAmount: line.taxableAmount.toFixed(2),
              taxAmount: line.taxAmount.toFixed(2),
              grossAmount: line.grossAmount.toFixed(2),
              currency: String(bill.currency ?? 'AED'),
              taxPeriodId: await periodIdFor(bill.organizationId, bill.legalEntityId, at),
              pricingMode: 'EXCLUSIVE',
              idempotencyKey,
              createdBy: bill.postedBy ?? bill.createdBy,
              createdAt: new Date(),
            },
          },
          { upsert: true },
        )
      }
    }
  },
}
