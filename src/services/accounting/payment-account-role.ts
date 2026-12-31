import { ACCOUNT_ROLES, type AccountRole } from '../../constants/accounting.js'
import { PAYMENT_METHODS } from '../../constants/finance.js'

/** Map a customer payment method to a configurable chart-of-accounts role. */
export function paymentMethodAccountRole(method?: string, useBank?: boolean): AccountRole {
  const value = String(method ?? '').toUpperCase()
  if (value === PAYMENT_METHODS.CASH || value === PAYMENT_METHODS.OTHER) return ACCOUNT_ROLES.CASH
  if (value === PAYMENT_METHODS.BANK_TRANSFER) return ACCOUNT_ROLES.BANK
  if (value === PAYMENT_METHODS.CARD) return ACCOUNT_ROLES.CARD_CLEARING
  if (value === PAYMENT_METHODS.ONLINE) return ACCOUNT_ROLES.ONLINE_PAYMENT_CLEARING
  if (value === PAYMENT_METHODS.CHEQUE) return ACCOUNT_ROLES.CHEQUES_RECEIVABLE
  return useBank ? ACCOUNT_ROLES.BANK : ACCOUNT_ROLES.CASH
}
