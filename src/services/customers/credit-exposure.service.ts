import { BOOKING_STATUSES } from '../../constants/bookings.js'
import { CUSTOMER_CREDIT_DEFAULT_CURRENCY } from '../../constants/customers.js'
import { DOC_STATUSES } from '../../constants/finance.js'
import { Booking } from '../../models/booking.model.js'
import { Invoice } from '../../models/finance.model.js'
import type { CustomerRecord } from '../../repositories/customers/customer.repository.js'
import { toObjectId } from '../../repositories/object-id.js'
import { conflict } from '../../utils/httpErrors.js'
import { addMoney, compareMoney, normalizeMoney, subtractMoney } from '../../utils/money.js'

export type CustomerCreditSnapshot = {
  limitAmount: string | null
  outstandingInvoices: string
  bookingCommitments: string
  /** outstanding invoices + open booking commitments (D031 includes commitments). */
  exposure: string
  available: string | null
  currency: string
  blacklisted: boolean
  blacklistReason?: string
}

async function sumPostedInvoiceOutstanding(organizationId: string, customerId: string): Promise<string> {
  const orgId = toObjectId(organizationId)
  const custId = toObjectId(customerId)
  if (!orgId || !custId) return '0.00'
  const rows = await Invoice.aggregate<{ amount: unknown }>([
    {
      $match: {
        organizationId: orgId,
        customerId: custId,
        status: DOC_STATUSES.POSTED,
        outstandingAmount: { $nin: ['0', '0.0', '0.00'] },
      },
    },
    { $group: { _id: null, amount: { $sum: { $toDecimal: '$outstandingAmount' } } } },
  ])
  const raw = rows[0]?.amount
  if (raw == null) return '0.00'
  return normalizeMoney(String(raw))
}

async function sumConfirmedBookingCommitments(organizationId: string, customerId: string): Promise<string> {
  const orgId = toObjectId(organizationId)
  const custId = toObjectId(customerId)
  if (!orgId || !custId) return '0.00'
  const rows = await Booking.aggregate<{ amount: unknown }>([
    {
      $match: {
        organizationId: orgId,
        customerId: custId,
        status: BOOKING_STATUSES.CONFIRMED,
      },
    },
    { $group: { _id: null, amount: { $sum: { $toDecimal: '$pricing.totalAmount' } } } },
  ])
  const raw = rows[0]?.amount
  if (raw == null) return '0.00'
  return normalizeMoney(String(raw))
}

export async function computeCustomerCreditExposure(
  customer: CustomerRecord,
): Promise<CustomerCreditSnapshot> {
  const [outstandingInvoices, bookingCommitments] = await Promise.all([
    sumPostedInvoiceOutstanding(customer.organizationId, customer.id),
    sumConfirmedBookingCommitments(customer.organizationId, customer.id),
  ])
  const exposure = addMoney(outstandingInvoices, bookingCommitments)
  const limitAmount =
    customer.creditLimitAmount != null && customer.creditLimitAmount !== ''
      ? normalizeMoney(customer.creditLimitAmount)
      : null
  const available = limitAmount == null ? null : subtractMoney(limitAmount, exposure, true)

  return {
    limitAmount,
    outstandingInvoices,
    bookingCommitments,
    exposure,
    available,
    currency: CUSTOMER_CREDIT_DEFAULT_CURRENCY,
    blacklisted: customer.blacklisted,
    blacklistReason: customer.blacklistReason,
  }
}

/** Blocks rental actions when the customer is blacklisted in this organization. */
export function assertCustomerNotBlacklisted(customer: CustomerRecord): void {
  if (customer.blacklisted) {
    throw conflict(
      customer.blacklistReason?.trim()
        ? `Customer is blacklisted in this organization: ${customer.blacklistReason}`
        : 'Customer is blacklisted in this organization.',
    )
  }
}

/**
 * Ensures current exposure (+ optional additional commitment) stays within the org credit limit.
 * No limit configured → only blacklist is enforced.
 */
export async function assertCreditAllowsCommitment(
  customer: CustomerRecord,
  additionalCommitment = '0.00',
): Promise<CustomerCreditSnapshot> {
  assertCustomerNotBlacklisted(customer)
  const snapshot = await computeCustomerCreditExposure(customer)
  if (snapshot.limitAmount == null) return snapshot

  const projected = addMoney(snapshot.exposure, normalizeMoney(additionalCommitment || '0'))
  if (compareMoney(projected, snapshot.limitAmount) > 0) {
    throw conflict(
      `Credit exposure ${projected} would exceed limit ${snapshot.limitAmount} ${snapshot.currency}.`,
    )
  }
  return snapshot
}
