/**
 * Read-only comparison of posted rental invoices against the central calculator.
 * Historical invoices are never rewritten here.
 */
import { CHARGE_KINDS } from '../../constants/contracts.js'
import { PERMISSIONS } from '../../constants/permissions.js'
import { listCharges, type ContractRecord } from '../../repositories/contracts/contract.repository.js'
import { listInvoiceLines, listInvoices } from '../../repositories/finance/finance.repository.js'
import type { AccessContext } from '../../types/access.js'
import { compareMoney, normalizeMoney } from '../../utils/money.js'
import { assertPermission } from '../authorization/authorization.service.js'
import { loadAccessibleContract } from '../contracts/contract-access.js'
import { calculateContractRental } from '../pricing/rental-pricing.service.js'

export type RentalInvoiceMismatch = {
  invoiceId: string
  documentNumber?: string
  status: string
  invoiceRentalAmount: string
  expectedRentalAmount: string
  invoiceTotalAmount: string
  paidAmount: string
  correction:
    | 'none'
    | 'void_unpaid_and_reissue'
    | 'credit_note_then_reissue'
}

export type RentalInvoiceReconciliation = {
  contractId: string
  expected: {
    billingFrequency: string
    unitPrice: string
    rentalDays: number
    billableQuantity: number
    rentalAmount: string
    vatAmount: string
    totalAmount: string
    partialPeriodPolicy: string
  }
  chargeRentalAmount?: string
  mismatches: RentalInvoiceMismatch[]
  historicalInvoicesUnchanged: true
}

function rentalAmountFromLines(
  lines: Array<{ description: string; quantity: number; unitPrice: string; lineSubtotal: string }>,
): string {
  const rental = lines.find((line) => /rental/i.test(line.description))
  if (!rental) return '0.00'
  return normalizeMoney(rental.lineSubtotal || rental.unitPrice)
}

export async function reconcileContractRentalInvoices(
  ctx: AccessContext,
  contractId: string,
): Promise<RentalInvoiceReconciliation> {
  assertPermission(ctx, PERMISSIONS.CONTRACT_VIEW)
  const contract = await loadAccessibleContract(ctx, contractId)
  return buildReconciliation(contract)
}

export async function buildReconciliation(contract: ContractRecord): Promise<RentalInvoiceReconciliation> {
  const details = (contract.details ?? {}) as Record<string, unknown>
  const originalEndsAt = contract.originalEndsAt ?? contract.endsAt
  const expected = calculateContractRental(details, contract.startsAt, originalEndsAt, '0.00')
  const charges = await listCharges(contract.id)
  const rentalCharge = charges.find(
    (row) => String(row.kind) === CHARGE_KINDS.RENTAL && !row.supersededBy,
  )
  const invoices = await listInvoices({
    organizationId: contract.organizationId,
    contractId: contract.id,
    skip: 0,
    take: 100,
    sort: 'createdAt',
    order: 'asc',
  })

  const mismatches: RentalInvoiceMismatch[] = []
  for (const invoice of invoices.items) {
    if (invoice.source && String(invoice.source).toUpperCase() === 'CONTRACT_SUPPLEMENT') continue
    const lines = await listInvoiceLines(invoice.id)
    const invoiceRentalAmount = rentalAmountFromLines(lines)
    if (compareMoney(invoiceRentalAmount, expected.rentalAmount) === 0) continue
    const unpaid = compareMoney(normalizeMoney(invoice.outstandingAmount), normalizeMoney(invoice.totalAmount)) === 0
    mismatches.push({
      invoiceId: invoice.id,
      documentNumber: invoice.documentNumber,
      status: invoice.status,
      invoiceRentalAmount,
      expectedRentalAmount: expected.rentalAmount,
      invoiceTotalAmount: invoice.totalAmount,
      paidAmount: invoice.paidAmount,
      correction: unpaid && invoice.status === 'POSTED' ? 'void_unpaid_and_reissue' : 'credit_note_then_reissue',
    })
  }

  return {
    contractId: contract.id,
    expected: {
      billingFrequency: expected.billingFrequency,
      unitPrice: expected.unitPrice,
      rentalDays: expected.rentalDays,
      billableQuantity: expected.billableQuantity,
      rentalAmount: expected.rentalAmount,
      vatAmount: expected.vatAmount,
      totalAmount: expected.totalAmount,
      partialPeriodPolicy: expected.partialPeriodPolicy,
    },
    chargeRentalAmount: rentalCharge ? normalizeMoney(String(rentalCharge.totalAmount ?? '0')) : undefined,
    mismatches,
    historicalInvoicesUnchanged: true,
  }
}
