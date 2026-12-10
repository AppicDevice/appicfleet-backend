import { rethrowDatabaseError } from '../../exceptions/mongooseError.js'
import { ContractAgreementHistory } from '../../models/contract-agreement-history.model.js'
import { toObjectId } from '../object-id.js'

export type ContractAgreementHistoryRecord = {
  id: string
  contractId: string
  organizationId: string
  branchId: string
  storageKey: string
  originalFilename: string
  byteSize: number
  mimeType: string
  reason: string
  createdBy: string
  createdAt: Date
}

type Persistable = {
  _id: { toString(): string }
  contractId: { toString(): string }
  organizationId: { toString(): string }
  branchId: { toString(): string }
  storageKey: string
  originalFilename: string
  byteSize: number
  mimeType: string
  reason: string
  createdBy: { toString(): string }
  createdAt: Date
}

function toRecord(doc: Persistable): ContractAgreementHistoryRecord {
  return {
    id: doc._id.toString(),
    contractId: doc.contractId.toString(),
    organizationId: doc.organizationId.toString(),
    branchId: doc.branchId.toString(),
    storageKey: doc.storageKey,
    originalFilename: doc.originalFilename,
    byteSize: doc.byteSize,
    mimeType: doc.mimeType,
    reason: doc.reason,
    createdBy: doc.createdBy.toString(),
    createdAt: doc.createdAt,
  }
}

export async function insertAgreementHistory(input: {
  contractId: string
  organizationId: string
  branchId: string
  storageKey: string
  originalFilename: string
  byteSize: number
  mimeType?: string
  reason: string
  createdBy: string
}): Promise<ContractAgreementHistoryRecord> {
  try {
    const doc = await ContractAgreementHistory.create({
      ...input,
      mimeType: input.mimeType ?? 'application/pdf',
      contractId: toObjectId(input.contractId),
      organizationId: toObjectId(input.organizationId),
      branchId: toObjectId(input.branchId),
      createdBy: toObjectId(input.createdBy),
    })
    return toRecord(doc)
  } catch (error) {
    rethrowDatabaseError(error, 'The rental agreement history could not be saved.')
  }
}

export async function listAgreementHistory(
  contractId: string,
  organizationId: string,
): Promise<ContractAgreementHistoryRecord[]> {
  const contractObjectId = toObjectId(contractId)
  const organizationObjectId = toObjectId(organizationId)
  if (!contractObjectId || !organizationObjectId) return []
  const docs = await ContractAgreementHistory.find({
    contractId: contractObjectId,
    organizationId: organizationObjectId,
  })
    .sort({ createdAt: 1, _id: 1 })
    .lean()
  return docs.map((doc) => toRecord(doc as Persistable))
}

export async function findAgreementHistory(
  contractId: string,
  organizationId: string,
  historyId: string,
): Promise<ContractAgreementHistoryRecord | null> {
  const contractObjectId = toObjectId(contractId)
  const organizationObjectId = toObjectId(organizationId)
  const historyObjectId = toObjectId(historyId)
  if (!contractObjectId || !organizationObjectId || !historyObjectId) return null
  const doc = await ContractAgreementHistory.findOne({
    _id: historyObjectId,
    contractId: contractObjectId,
    organizationId: organizationObjectId,
  }).lean()
  return doc ? toRecord(doc as Persistable) : null
}
