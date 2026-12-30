import { createHash } from 'node:crypto'

export const FINANCIAL_OPERATION_STATUSES = {
  PROCESSING: 'PROCESSING',
  COMPLETED: 'COMPLETED',
  FAILED: 'FAILED',
} as const

export type FinancialOperationStatus =
  (typeof FINANCIAL_OPERATION_STATUSES)[keyof typeof FINANCIAL_OPERATION_STATUSES]

export const FINANCIAL_OPERATION_TYPES = {
  INVOICE_POST: 'invoice.post',
  CREDIT_NOTE_POST: 'credit_note.post',
  DEBIT_NOTE_POST: 'debit_note.post',
  PAYMENT_COMPLETE: 'payment.complete',
  PAYMENT_CREATE: 'payment.create',
  REFUND_EXECUTE: 'refund.execute',
  ADJUSTMENT_POST: 'financial_adjustment.post',
  CONTRACT_EXTEND: 'contract.extend',
  CONTRACT_REPLACE: 'contract.replace',
  CONTRACT_CLOSE: 'contract.close',
} as const

export type FinancialOperationType =
  (typeof FINANCIAL_OPERATION_TYPES)[keyof typeof FINANCIAL_OPERATION_TYPES]

export const FINANCIAL_OPERATION_LOCK_MS = 5 * 60 * 1000
export const FINANCIAL_OPERATION_WAIT_ATTEMPTS = 20
export const FINANCIAL_OPERATION_WAIT_MS = 250

export type FinancialOperationClaimDecision =
  | 'claimed'
  | 'replay'
  | 'busy'
  | 'mismatch'
  | 'retry'

export function financialOperationSourceEvent(operationType: string, sourceId: string): string {
  return `${operationType}:${sourceId}`
}

export function defaultFinancialIdempotencyKey(
  organizationId: string,
  legalEntityId: string,
  operationType: string,
  sourceEvent: string,
): string {
  return `${organizationId}:${legalEntityId}:${operationType}:${sourceEvent}`
}

export function hashFinancialOperationPayload(payload: Record<string, unknown>): string {
  const keys = Object.keys(payload).sort()
  const stable: Record<string, unknown> = {}
  for (const key of keys) stable[key] = payload[key]
  return createHash('sha256').update(JSON.stringify(stable)).digest('hex')
}

export function decideFinancialOperationClaim(input: {
  existingHash: string
  requestHash: string
  status: string
  lockExpiresAt?: Date | null
  now?: Date
}): FinancialOperationClaimDecision {
  if (input.existingHash !== input.requestHash) return 'mismatch'
  if (input.status === FINANCIAL_OPERATION_STATUSES.COMPLETED) return 'replay'
  if (input.status === FINANCIAL_OPERATION_STATUSES.FAILED) return 'retry'
  if (input.status === FINANCIAL_OPERATION_STATUSES.PROCESSING) {
    const now = input.now ?? new Date()
    if (input.lockExpiresAt && input.lockExpiresAt.getTime() <= now.getTime()) return 'retry'
    return 'busy'
  }
  return 'retry'
}

export function isConfirmedFinancialFailure(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const statusCode = (error as { statusCode?: unknown }).statusCode
  return typeof statusCode === 'number' && statusCode >= 400 && statusCode < 500
}
