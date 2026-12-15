import { rethrowDatabaseError } from '../../exceptions/mongooseError.js'
import { ContractDocument } from '../../models/contract-document.model.js'
import { toObjectId } from '../object-id.js'

export type ContractDocumentRecord = {
  id: string
  contractId: string
  organizationId: string
  branchId: string
  documentType: string
  storageKey: string
  originalFilename: string
  byteSize: number
  mimeType: string
  uploadedBy: string
  createdAt: Date
}

type PersistableDocument = {
  _id: { toString(): string }
  contractId: { toString(): string }
  organizationId: { toString(): string }
  branchId: { toString(): string }
  documentType: string
  storageKey: string
  originalFilename: string
  byteSize: number
  mimeType: string
  uploadedBy: { toString(): string }
  createdAt: Date
}

function toRecord(doc: PersistableDocument): ContractDocumentRecord {
  return {
    id: doc._id.toString(),
    contractId: doc.contractId.toString(),
    organizationId: doc.organizationId.toString(),
    branchId: doc.branchId.toString(),
    documentType: doc.documentType,
    storageKey: doc.storageKey,
    originalFilename: doc.originalFilename,
    byteSize: doc.byteSize,
    mimeType: doc.mimeType,
    uploadedBy: doc.uploadedBy.toString(),
    createdAt: doc.createdAt,
  }
}

export async function insertContractDocument(input: {
  contractId: string
  organizationId: string
  branchId: string
  documentType: string
  storageKey: string
  originalFilename: string
  byteSize: number
  mimeType: string
  uploadedBy: string
}): Promise<ContractDocumentRecord> {
  try {
    const doc = await ContractDocument.create({
      ...input,
      contractId: toObjectId(input.contractId),
      organizationId: toObjectId(input.organizationId),
      branchId: toObjectId(input.branchId),
      uploadedBy: toObjectId(input.uploadedBy),
    })
    return toRecord(doc)
  } catch (error) {
    rethrowDatabaseError(error, 'The contract document could not be saved.')
  }
}

export async function listContractDocuments(
  contractId: string,
  organizationId: string,
): Promise<ContractDocumentRecord[]> {
  const contractObjectId = toObjectId(contractId)
  const organizationObjectId = toObjectId(organizationId)
  if (!contractObjectId || !organizationObjectId) return []
  const docs = await ContractDocument.find({
    contractId: contractObjectId,
    organizationId: organizationObjectId,
  })
    .sort({ createdAt: -1, _id: -1 })
    .lean()
  return docs.map((doc) => toRecord(doc as PersistableDocument))
}

export async function findContractDocumentByType(
  contractId: string,
  organizationId: string,
  documentType: string,
): Promise<ContractDocumentRecord | null> {
  const contractObjectId = toObjectId(contractId)
  const organizationObjectId = toObjectId(organizationId)
  if (!contractObjectId || !organizationObjectId) return null
  const doc = await ContractDocument.findOne({
    contractId: contractObjectId,
    organizationId: organizationObjectId,
    documentType,
  })
    .sort({ createdAt: -1, _id: -1 })
    .lean()
  return doc ? toRecord(doc as PersistableDocument) : null
}

export async function findContractDocument(
  contractId: string,
  organizationId: string,
  documentId: string,
): Promise<ContractDocumentRecord | null> {
  const contractObjectId = toObjectId(contractId)
  const organizationObjectId = toObjectId(organizationId)
  const documentObjectId = toObjectId(documentId)
  if (!contractObjectId || !organizationObjectId || !documentObjectId) return null
  const doc = await ContractDocument.findOne({
    _id: documentObjectId,
    contractId: contractObjectId,
    organizationId: organizationObjectId,
  }).lean()
  return doc ? toRecord(doc as PersistableDocument) : null
}

export async function deleteContractDocument(
  contractId: string,
  organizationId: string,
  documentId: string,
): Promise<ContractDocumentRecord | null> {
  const contractObjectId = toObjectId(contractId)
  const organizationObjectId = toObjectId(organizationId)
  const documentObjectId = toObjectId(documentId)
  if (!contractObjectId || !organizationObjectId || !documentObjectId) return null
  const doc = await ContractDocument.findOneAndDelete({
    _id: documentObjectId,
    contractId: contractObjectId,
    organizationId: organizationObjectId,
  }).lean()
  return doc ? toRecord(doc as PersistableDocument) : null
}
