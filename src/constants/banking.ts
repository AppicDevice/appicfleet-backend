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
  TRANSFER: 'TRANSFER',
  CHEQUE: 'CHEQUE',
  MANUAL: 'MANUAL',
} as const

export type BankMatchTargetType = (typeof BANK_MATCH_TARGET_TYPES)[keyof typeof BANK_MATCH_TARGET_TYPES]
