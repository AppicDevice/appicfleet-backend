import { FinancialOperation } from '../../models/financial-operation.model.js'
import { toObjectId } from '../object-id.js'
import {
  FINANCIAL_OPERATION_LOCK_MS,
  FINANCIAL_OPERATION_STATUSES,
  type FinancialOperationStatus,
} from '../../services/finance/financial-operation-rules.js'

export type FinancialOperationRecord = {
  id: string
  organizationId: string
  legalEntityId: string
  branchId?: string
  operationType: string
  sourceEvent: string
  sourceId: string
  idempotencyKey: string
  requestHash: string
  status: FinancialOperationStatus
  allocationApplied: boolean
  documentId?: string
  documentNumber?: string
  documentStatus?: string
  journalId?: string
  journalNumber?: string
  journalStatus?: string
  errorMessage?: string
  actorUserId: string
  requestId?: string
  correlationId?: string
  lockExpiresAt: Date
  completedAt?: Date
  failedAt?: Date
  createdAt: Date
  updatedAt: Date
}

type LeanDoc = Record<string, unknown> & { _id: { toString(): string } }

function sid(value: unknown): string | undefined {
  if (value == null) return undefined
  return String(value)
}

function toOperation(doc: LeanDoc): FinancialOperationRecord {
  return {
    id: doc._id.toString(),
    organizationId: String(doc.organizationId),
    legalEntityId: String(doc.legalEntityId),
    branchId: sid(doc.branchId),
    operationType: String(doc.operationType),
    sourceEvent: String(doc.sourceEvent),
    sourceId: String(doc.sourceId),
    idempotencyKey: String(doc.idempotencyKey),
    requestHash: String(doc.requestHash),
    status: String(doc.status) as FinancialOperationStatus,
    allocationApplied: Boolean(doc.allocationApplied),
    documentId: sid(doc.documentId),
    documentNumber: sid(doc.documentNumber),
    documentStatus: sid(doc.documentStatus),
    journalId: sid(doc.journalId),
    journalNumber: sid(doc.journalNumber),
    journalStatus: sid(doc.journalStatus),
    errorMessage: sid(doc.errorMessage),
    actorUserId: String(doc.actorUserId),
    requestId: sid(doc.requestId),
    correlationId: sid(doc.correlationId),
    lockExpiresAt: doc.lockExpiresAt as Date,
    completedAt: doc.completedAt as Date | undefined,
    failedAt: doc.failedAt as Date | undefined,
    createdAt: doc.createdAt as Date,
    updatedAt: doc.updatedAt as Date,
  }
}

function isDuplicateKey(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && (error as { code?: number }).code === 11000)
}

export async function findFinancialOperationById(id: string) {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const doc = await FinancialOperation.findById(objectId).lean()
  return doc ? toOperation(doc as LeanDoc) : null
}

export async function findFinancialOperationBySource(input: {
  organizationId: string
  legalEntityId: string
  operationType: string
  sourceEvent: string
}) {
  const organizationId = toObjectId(input.organizationId)
  const legalEntityId = toObjectId(input.legalEntityId)
  if (!organizationId || !legalEntityId) return null
  const doc = await FinancialOperation.findOne({
    organizationId,
    legalEntityId,
    operationType: input.operationType,
    sourceEvent: input.sourceEvent,
  }).lean()
  return doc ? toOperation(doc as LeanDoc) : null
}

export async function findFinancialOperationByKey(organizationId: string, idempotencyKey: string) {
  const orgId = toObjectId(organizationId)
  if (!orgId || !idempotencyKey.trim()) return null
  const doc = await FinancialOperation.findOne({
    organizationId: orgId,
    idempotencyKey: idempotencyKey.trim(),
  }).lean()
  return doc ? toOperation(doc as LeanDoc) : null
}

export async function findFinancialOperationByTypeAndSource(input: {
  organizationId: string
  operationType: string
  sourceId: string
}) {
  const organizationId = toObjectId(input.organizationId)
  if (!organizationId) return null
  const doc = await FinancialOperation.findOne({
    organizationId,
    operationType: input.operationType,
    sourceId: input.sourceId,
  })
    .sort({ createdAt: -1 })
    .lean()
  return doc ? toOperation(doc as LeanDoc) : null
}

export async function insertFinancialOperation(input: {
  organizationId: string
  legalEntityId: string
  branchId?: string
  operationType: string
  sourceEvent: string
  sourceId: string
  idempotencyKey: string
  requestHash: string
  actorUserId: string
  requestId?: string
  correlationId?: string
}): Promise<{ created: true; operation: FinancialOperationRecord } | { created: false }> {
  try {
    const created = await FinancialOperation.create({
      organizationId: toObjectId(input.organizationId),
      legalEntityId: toObjectId(input.legalEntityId),
      branchId: input.branchId ? toObjectId(input.branchId) : undefined,
      operationType: input.operationType,
      sourceEvent: input.sourceEvent,
      sourceId: input.sourceId,
      idempotencyKey: input.idempotencyKey,
      requestHash: input.requestHash,
      status: FINANCIAL_OPERATION_STATUSES.PROCESSING,
      allocationApplied: false,
      actorUserId: toObjectId(input.actorUserId),
      requestId: input.requestId,
      correlationId: input.correlationId,
      lockExpiresAt: new Date(Date.now() + FINANCIAL_OPERATION_LOCK_MS),
    })
    return { created: true, operation: toOperation(created.toObject() as LeanDoc) }
  } catch (error) {
    if (isDuplicateKey(error)) return { created: false }
    throw error
  }
}

export async function reclaimFinancialOperation(id: string, requestHash: string) {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const doc = await FinancialOperation.findOneAndUpdate(
    {
      _id: objectId,
      requestHash,
      $or: [
        { status: FINANCIAL_OPERATION_STATUSES.FAILED },
        { status: FINANCIAL_OPERATION_STATUSES.PROCESSING, lockExpiresAt: { $lte: new Date() } },
      ],
    },
    {
      $set: {
        status: FINANCIAL_OPERATION_STATUSES.PROCESSING,
        lockExpiresAt: new Date(Date.now() + FINANCIAL_OPERATION_LOCK_MS),
        errorMessage: undefined,
        failedAt: undefined,
      },
    },
    { returnDocument: 'after' },
  ).lean()
  return doc ? toOperation(doc as LeanDoc) : null
}

export async function completeFinancialOperation(
  id: string,
  result: {
    documentId?: string
    documentNumber?: string
    documentStatus?: string
    journalId?: string
    journalNumber?: string
    journalStatus?: string
    allocationApplied?: boolean
  },
) {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const doc = await FinancialOperation.findByIdAndUpdate(
    objectId,
    {
      $set: {
        status: FINANCIAL_OPERATION_STATUSES.COMPLETED,
        allocationApplied: result.allocationApplied ?? true,
        documentId: result.documentId,
        documentNumber: result.documentNumber,
        documentStatus: result.documentStatus,
        journalId: result.journalId,
        journalNumber: result.journalNumber,
        journalStatus: result.journalStatus,
        completedAt: new Date(),
        errorMessage: undefined,
      },
    },
    { returnDocument: 'after' },
  ).lean()
  return doc ? toOperation(doc as LeanDoc) : null
}

export async function failFinancialOperation(id: string, errorMessage: string) {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const doc = await FinancialOperation.findByIdAndUpdate(
    objectId,
    {
      $set: {
        status: FINANCIAL_OPERATION_STATUSES.FAILED,
        errorMessage: errorMessage.slice(0, 500),
        failedAt: new Date(),
      },
    },
    { returnDocument: 'after' },
  ).lean()
  return doc ? toOperation(doc as LeanDoc) : null
}

export async function markFinancialOperationAllocation(id: string) {
  const objectId = toObjectId(id)
  if (!objectId) return
  await FinancialOperation.updateOne({ _id: objectId }, { $set: { allocationApplied: true } })
}
