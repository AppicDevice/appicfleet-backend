import { JOURNAL_STATUSES } from '../../constants/accounting.js'
import { PERMISSIONS } from '../../constants/permissions.js'
import { AppError } from '../../exceptions/AppError.js'
import { ERROR_CODES } from '../../exceptions/errorCodes.js'
import { findJournalById } from '../../repositories/accounting/accounting.repository.js'
import {
  completeFinancialOperation,
  failFinancialOperation,
  findFinancialOperationById,
  findFinancialOperationByKey,
  findFinancialOperationBySource,
  findFinancialOperationByTypeAndSource,
  insertFinancialOperation,
  reclaimFinancialOperation,
  type FinancialOperationRecord,
} from '../../repositories/finance/financial-operation.repository.js'
import type { AccessContext, RequestMeta } from '../../types/access.js'
import { conflict, notFound } from '../../utils/httpErrors.js'
import { logger } from '../../lib/logger/index.js'
import { assertAnyPermission, assertPermission } from '../authorization/authorization.service.js'
import {
  FINANCIAL_OPERATION_STATUSES,
  FINANCIAL_OPERATION_TYPES,
  FINANCIAL_OPERATION_WAIT_ATTEMPTS,
  FINANCIAL_OPERATION_WAIT_MS,
  decideFinancialOperationClaim,
  defaultFinancialIdempotencyKey,
  financialOperationSourceEvent,
  hashFinancialOperationPayload,
  isConfirmedFinancialFailure,
  type FinancialOperationType,
} from './financial-operation-rules.js'

export type FinancialOperationResult = {
  documentId?: string
  documentNumber?: string
  documentStatus?: string
  journalId?: string
  journalNumber?: string
  journalStatus?: string
}

export type RunFinancialOperationInput<T> = {
  ctx: AccessContext
  meta: RequestMeta
  organizationId: string
  legalEntityId: string
  branchId?: string
  operationType: FinancialOperationType
  sourceId: string
  payload?: Record<string, unknown>
  execute: (operation: FinancialOperationRecord) => Promise<T>
  recover: (operation: FinancialOperationRecord) => Promise<T | null>
  resultOf: (value: T) => FinancialOperationResult
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function operationInProgress(operation: FinancialOperationRecord): AppError {
  return new AppError(
    'This financial operation is still being processed. Check its status before submitting again.',
    409,
    ERROR_CODES.OPERATION_IN_PROGRESS,
    { details: { operationId: operation.id, status: operation.status } },
  )
}

async function journalMeta(journalId?: string) {
  if (!journalId) return {}
  const journal = await findJournalById(journalId)
  if (!journal) return { journalId }
  return {
    journalId: journal.id,
    journalNumber: journal.journalNumber,
    journalStatus: String(journal.status),
  }
}

export async function enrichFinancialResult(result: FinancialOperationResult): Promise<FinancialOperationResult> {
  const journal = await journalMeta(result.journalId)
  return { ...result, ...journal }
}

async function waitForOperation(operation: FinancialOperationRecord): Promise<FinancialOperationRecord> {
  let current = operation
  for (let attempt = 0; attempt < FINANCIAL_OPERATION_WAIT_ATTEMPTS; attempt += 1) {
    await sleep(FINANCIAL_OPERATION_WAIT_MS)
    const latest = await findFinancialOperationById(current.id)
    if (!latest) return current
    current = latest
    if (current.status !== FINANCIAL_OPERATION_STATUSES.PROCESSING) return current
    if (current.lockExpiresAt.getTime() <= Date.now()) return current
  }
  return current
}

async function resolveExistingOperation(input: {
  organizationId: string
  legalEntityId: string
  operationType: string
  sourceEvent: string
  idempotencyKey: string
}): Promise<FinancialOperationRecord | null> {
  return (
    (await findFinancialOperationBySource({
      organizationId: input.organizationId,
      legalEntityId: input.legalEntityId,
      operationType: input.operationType,
      sourceEvent: input.sourceEvent,
    })) ?? (await findFinancialOperationByKey(input.organizationId, input.idempotencyKey))
  )
}

export async function runFinancialOperation<T>(input: RunFinancialOperationInput<T>): Promise<T> {
  const payload = { sourceId: input.sourceId, operationType: input.operationType, ...(input.payload ?? {}) }
  const eventKey = typeof payload.eventKey === 'string' ? payload.eventKey.trim() : ''
  const sourceEvent = eventKey
    ? `${financialOperationSourceEvent(input.operationType, input.sourceId)}:${eventKey}`
    : financialOperationSourceEvent(input.operationType, input.sourceId)
  const requestHash = hashFinancialOperationPayload({
    sourceId: input.sourceId,
    operationType: input.operationType,
    eventKey,
  })
  const clientKey = input.meta.idempotencyKey?.trim()
  const idempotencyKey =
    clientKey ||
    defaultFinancialIdempotencyKey(
      input.organizationId,
      input.legalEntityId,
      input.operationType,
      sourceEvent,
    )

  if (clientKey) {
    const keyed = await findFinancialOperationByKey(input.organizationId, clientKey)
    if (keyed && (keyed.operationType !== input.operationType || keyed.sourceId !== input.sourceId)) {
      throw conflict('Idempotency key was reused with a different payload.')
    }
  }

  let claimed = await insertFinancialOperation({
    organizationId: input.organizationId,
    legalEntityId: input.legalEntityId,
    branchId: input.branchId,
    operationType: input.operationType,
    sourceEvent,
    sourceId: input.sourceId,
    idempotencyKey,
    requestHash,
    actorUserId: input.ctx.userId,
    requestId: input.meta.requestId,
    correlationId: input.meta.correlationId,
  })

  let operation: FinancialOperationRecord
  if (claimed.created) {
    operation = claimed.operation
  } else {
    const existing = await resolveExistingOperation({
      organizationId: input.organizationId,
      legalEntityId: input.legalEntityId,
      operationType: input.operationType,
      sourceEvent,
      idempotencyKey,
    })
    if (!existing) throw conflict('The financial operation could not be claimed.')
    const decision = decideFinancialOperationClaim({
      existingHash: existing.requestHash,
      requestHash,
      status: existing.status,
      lockExpiresAt: existing.lockExpiresAt,
    })
    if (decision === 'mismatch') {
      throw conflict('Idempotency key was reused with a different payload.')
    }
    if (decision === 'replay') {
      const recovered = await input.recover(existing)
      if (recovered) return recovered
      throw conflict('The original financial operation completed, but the document could not be reloaded.')
    }
    if (decision === 'busy') {
      const waited = await waitForOperation(existing)
      if (waited.status === FINANCIAL_OPERATION_STATUSES.COMPLETED) {
        const recovered = await input.recover(waited)
        if (recovered) return recovered
      }
      if (waited.status === FINANCIAL_OPERATION_STATUSES.PROCESSING && waited.lockExpiresAt.getTime() > Date.now()) {
        throw operationInProgress(waited)
      }
    }
    const reclaimed = await reclaimFinancialOperation(existing.id, requestHash)
    if (!reclaimed) {
      const latest = (await findFinancialOperationById(existing.id)) ?? existing
      if (latest.status === FINANCIAL_OPERATION_STATUSES.COMPLETED) {
        const recovered = await input.recover(latest)
        if (recovered) return recovered
      }
      throw operationInProgress(latest)
    }
    operation = reclaimed
  }

  logger.info('Financial operation started', {
    module: 'finance',
    operation: input.operationType,
    operationId: operation.id,
    sourceId: input.sourceId,
    requestId: input.meta.requestId,
    correlationId: input.meta.correlationId,
  })

  try {
    const recoveredFirst = await input.recover(operation)
    if (recoveredFirst) {
      const result = await enrichFinancialResult(input.resultOf(recoveredFirst))
      await completeFinancialOperation(operation.id, { ...result, allocationApplied: true })
      return recoveredFirst
    }

    const value = await input.execute(operation)
    const result = await enrichFinancialResult(input.resultOf(value))
    await completeFinancialOperation(operation.id, { ...result, allocationApplied: true })
    logger.info('Financial operation completed', {
      module: 'finance',
      operation: input.operationType,
      operationId: operation.id,
      sourceId: input.sourceId,
      documentNumber: result.documentNumber,
      journalNumber: result.journalNumber,
      requestId: input.meta.requestId,
      correlationId: input.meta.correlationId,
    })
    return value
  } catch (error) {
    const recovered = await input.recover(operation).catch(() => null)
    if (recovered) {
      const result = await enrichFinancialResult(input.resultOf(recovered))
      await completeFinancialOperation(operation.id, { ...result, allocationApplied: true })
      logger.info('Financial operation recovered after an interrupted response', {
        module: 'finance',
        operation: input.operationType,
        operationId: operation.id,
        sourceId: input.sourceId,
        requestId: input.meta.requestId,
        correlationId: input.meta.correlationId,
      })
      return recovered
    }

    const message = error instanceof Error ? error.message : 'Financial operation failed.'
    if (isConfirmedFinancialFailure(error)) {
      await failFinancialOperation(operation.id, message)
    } else {
      logger.warn('Financial operation outcome is unknown', {
        module: 'finance',
        operation: input.operationType,
        operationId: operation.id,
        sourceId: input.sourceId,
        requestId: input.meta.requestId,
        correlationId: input.meta.correlationId,
      })
    }
    throw error
  }
}

function assertOperationView(ctx: AccessContext, operationType: string) {
  if (operationType === FINANCIAL_OPERATION_TYPES.INVOICE_POST) {
    assertPermission(ctx, PERMISSIONS.INVOICE_VIEW)
    return
  }
  if (operationType === FINANCIAL_OPERATION_TYPES.CREDIT_NOTE_POST) {
    assertPermission(ctx, PERMISSIONS.CREDIT_NOTE_VIEW)
    return
  }
  if (operationType === FINANCIAL_OPERATION_TYPES.DEBIT_NOTE_POST) {
    assertPermission(ctx, PERMISSIONS.DEBIT_NOTE_VIEW)
    return
  }
  if (
    operationType === FINANCIAL_OPERATION_TYPES.PAYMENT_COMPLETE ||
    operationType === FINANCIAL_OPERATION_TYPES.PAYMENT_CREATE
  ) {
    assertPermission(ctx, PERMISSIONS.PAYMENT_VIEW)
    return
  }
  if (operationType === FINANCIAL_OPERATION_TYPES.REFUND_EXECUTE) {
    assertPermission(ctx, PERMISSIONS.REFUND_VIEW)
    return
  }
  if (operationType === FINANCIAL_OPERATION_TYPES.ADJUSTMENT_POST) {
    assertPermission(ctx, PERMISSIONS.FINANCIAL_ADJUSTMENT_VIEW)
    return
  }
  if (
    operationType === FINANCIAL_OPERATION_TYPES.CONTRACT_EXTEND ||
    operationType === FINANCIAL_OPERATION_TYPES.CONTRACT_REPLACE ||
    operationType === FINANCIAL_OPERATION_TYPES.CONTRACT_CLOSE
  ) {
    assertPermission(ctx, PERMISSIONS.CONTRACT_VIEW)
    return
  }
  assertAnyPermission(ctx, [
    PERMISSIONS.INVOICE_VIEW,
    PERMISSIONS.CREDIT_NOTE_VIEW,
    PERMISSIONS.PAYMENT_VIEW,
    PERMISSIONS.FINANCIAL_ADJUSTMENT_VIEW,
  ])
}

export function toFinancialOperationResource(operation: FinancialOperationRecord) {
  return {
    id: operation.id,
    organizationId: operation.organizationId,
    legalEntityId: operation.legalEntityId,
    operationType: operation.operationType,
    sourceEvent: operation.sourceEvent,
    sourceId: operation.sourceId,
    status: operation.status.toLowerCase(),
    allocationApplied: operation.allocationApplied,
    documentId: operation.documentId,
    documentNumber: operation.documentNumber,
    documentStatus: operation.documentStatus,
    journalId: operation.journalId,
    journalNumber: operation.journalNumber,
    journalStatus: operation.journalStatus,
    recoverable: operation.status !== FINANCIAL_OPERATION_STATUSES.COMPLETED,
    errorMessage: operation.status === FINANCIAL_OPERATION_STATUSES.FAILED ? operation.errorMessage : undefined,
    completedAt: operation.completedAt?.toISOString(),
    failedAt: operation.failedAt?.toISOString(),
    updatedAt: operation.updatedAt.toISOString(),
  }
}

export async function getFinancialOperation(ctx: AccessContext, id: string) {
  const operation = await findFinancialOperationById(id)
  if (!operation) throw notFound('Financial operation was not found.')
  if (!ctx.accessAllOrganizations && ctx.organizationId !== operation.organizationId) {
    throw notFound('Financial operation was not found.')
  }
  assertOperationView(ctx, operation.operationType)
  return toFinancialOperationResource(operation)
}

export async function lookupFinancialOperation(
  ctx: AccessContext,
  query: { operationType: string; sourceId: string; organizationId?: string },
) {
  const organizationId = query.organizationId ?? ctx.organizationId
  if (!organizationId) throw notFound('Financial operation was not found.')
  if (!ctx.accessAllOrganizations && ctx.organizationId !== organizationId) {
    throw notFound('Financial operation was not found.')
  }
  assertOperationView(ctx, query.operationType)
  const operation = await findFinancialOperationByTypeAndSource({
    organizationId,
    operationType: query.operationType,
    sourceId: query.sourceId,
  })
  if (!operation) {
    return {
      status: 'not_started',
      operationType: query.operationType,
      sourceId: query.sourceId,
      recoverable: true,
    }
  }
  return toFinancialOperationResource(operation)
}

export function postedJournalStatus(status?: string) {
  return String(status ?? '').toUpperCase() === JOURNAL_STATUSES.POSTED
}
