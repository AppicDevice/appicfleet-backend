import type { MigrationDefinition } from './types.js'

/**
 * Restore expense workflow fields and outstanding liability amounts.
 * Existing POSTED rows stay posted; unpaid balances are reconstructed from payment status.
 */
export const migration057ExpenseWorkflow: MigrationDefinition = {
  id: '057_expense_workflow',
  name: 'Expense VAT, payment balances and workflow fields',
  async up({ db }) {
    const expenses = db.collection('expenses')
    await expenses.updateMany(
      { paymentStatus: 'PENDING' },
      { $set: { paymentStatus: 'UNPAID' } },
    )
    const rows = await expenses.find({ deletedAt: null }).toArray()
    for (const row of rows) {
      const total = String(row.totalAmount ?? row.amount ?? '0.00')
      const tax = String(row.taxAmount ?? '0.00')
      const taxable =
        row.taxableAmount ??
        (Number(total) - Number(tax) >= 0 ? (Number(total) - Number(tax)).toFixed(2) : String(row.amount ?? total))
      const paid = String(row.paymentStatus ?? '').toUpperCase() === 'PAID'
      await expenses.updateOne(
        { _id: row._id },
        {
          $set: {
            taxableAmount: String(taxable),
            paidAmount: row.paidAmount ?? (paid ? total : '0.00'),
            outstandingAmount: row.outstandingAmount ?? (paid ? '0.00' : total),
            postedAsPaid: row.postedAsPaid ?? (paid && String(row.status) === 'POSTED'),
            taxCode: row.taxCode ?? (Number(tax) > 0 ? 'STANDARD' : 'EXEMPT'),
          },
        },
      )
    }
  },
}
