/** D046 — Banking. Stored uppercase; API exposes lowercase via toPublicEnum. */

export const BANK_ACCOUNT_STATUSES = {
  ACTIVE: 'ACTIVE',
  INACTIVE: 'INACTIVE',
  CLOSED: 'CLOSED',
} as const

export type BankAccountStatus = (typeof BANK_ACCOUNT_STATUSES)[keyof typeof BANK_ACCOUNT_STATUSES]

export const BANK_STATEMENT_STATUSES = {
  IMPORTED: 'IMPORTED',
  IN_PROGRESS: 'IN_PROGRESS',
  RECONCILED: 'RECONCILED',
} as const

export type BankStatementStatus = (typeof BANK_STATEMENT_STATUSES)[keyof typeof BANK_STATEMENT_STATUSES]

export const BANK_LINE_MATCH_STATUSES = {
  UNMATCHED: 'UNMATCHED',
  MATCHED: 'MATCHED',
  IGNORED: 'IGNORED',
} as const

export type BankLineMatchStatus = (typeof BANK_LINE_MATCH_STATUSES)[keyof typeof BANK_LINE_MATCH_STATUSES]

export const BANK_TRANSFER_STATUSES = {
  DRAFT: 'DRAFT',
  POSTED: 'POSTED',
  CANCELLED: 'CANCELLED',
} as const

export type BankTransferStatus = (typeof BANK_TRANSFER_STATUSES)[keyof typeof BANK_TRANSFER_STATUSES]

export const BANK_CHEQUE_STATUSES = {
  ISSUED: 'ISSUED',
  CLEARED: 'CLEARED',
  VOIDED: 'VOIDED',
  STOPPED: 'STOPPED',
} as const

export type BankChequeStatus = (typeof BANK_CHEQUE_STATUSES)[keyof typeof BANK_CHEQUE_STATUSES]

export const BANK_MATCH_TARGET_TYPES = {
  PAYMENT: 'PAYMENT',
  AP_PAYMENT: 'AP_PAYMENT',
  PAYROLL: 'PAYROLL',
  REFUND: 'REFUND',
  TRANSFER: 'TRANSFER',
  CHEQUE: 'CHEQUE',
  CHARGE: 'CHARGE',
  MANUAL: 'MANUAL',
} as const

export type BankMatchTargetType = (typeof BANK_MATCH_TARGET_TYPES)[keyof typeof BANK_MATCH_TARGET_TYPES]

export const BANK_TXN_KINDS = {
  CUSTOMER_RECEIPT: 'CUSTOMER_RECEIPT',
  VENDOR_PAYMENT: 'VENDOR_PAYMENT',
  PAYROLL_PAYMENT: 'PAYROLL_PAYMENT',
  BANK_CHARGE: 'BANK_CHARGE',
  TRANSFER: 'TRANSFER',
  REFUND: 'REFUND',
  CHEQUE: 'CHEQUE',
  OTHER: 'OTHER',
} as const

export type BankTxnKind = (typeof BANK_TXN_KINDS)[keyof typeof BANK_TXN_KINDS]

export const BANK_UNMATCHED_BUCKETS = {
  DEPOSIT: 'DEPOSIT',
  WITHDRAWAL: 'WITHDRAWAL',
  DUPLICATE: 'DUPLICATE',
  BANK_CHARGE: 'BANK_CHARGE',
  TIMING: 'TIMING',
} as const

export type BankUnmatchedBucket = (typeof BANK_UNMATCHED_BUCKETS)[keyof typeof BANK_UNMATCHED_BUCKETS]
