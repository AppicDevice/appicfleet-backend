import { rethrowDatabaseError } from '../../exceptions/mongooseError.js'
import { ContractDamage } from '../../models/contract-damage.model.js'
import { toObjectId } from '../object-id.js'

export type ContractDamageRecord = {
  id: string
  contractId: string
  organizationId: string
  branchId: string
  vehicleId?: string
  direction: string
  partType: string
  description: string
  storageKey: string
  originalFilename: string
  byteSize: number
  mimeType: string
  recordedBy: string
  createdAt: Date
}

type PersistableDamage = {
  _id: { toString(): string }
  contractId: { toString(): string }
  organizationId: { toString(): string }
  branchId: { toString(): string }
  vehicleId?: { toString(): string } | null
  direction: string
  partType: string
  description: string
  storageKey: string
  originalFilename: string
  byteSize: number
  mimeType: string
  recordedBy: { toString(): string }
  createdAt: Date
}

function toRecord(doc: PersistableDamage): ContractDamageRecord {
  return {
    id: doc._id.toString(),
    contractId: doc.contractId.toString(),
    organizationId: doc.organizationId.toString(),
    branchId: doc.branchId.toString(),
    vehicleId: doc.vehicleId ? doc.vehicleId.toString() : undefined,
    direction: doc.direction,
    partType: doc.partType,
    description: doc.description,
    storageKey: doc.storageKey,
    originalFilename: doc.originalFilename,
    byteSize: doc.byteSize,
    mimeType: doc.mimeType,
    recordedBy: doc.recordedBy.toString(),
    createdAt: doc.createdAt,
  }
}

export async function insertContractDamage(input: {
  contractId: string
  organizationId: string
  branchId: string
  vehicleId?: string
  direction: string
  partType: string
  description: string
  storageKey: string
  originalFilename: string
  byteSize: number
  mimeType: string
  recordedBy: string
}): Promise<ContractDamageRecord> {
  try {
    const doc = await ContractDamage.create({
      ...input,
      contractId: toObjectId(input.contractId),
      organizationId: toObjectId(input.organizationId),
      branchId: toObjectId(input.branchId),
      vehicleId: input.vehicleId ? toObjectId(input.vehicleId) : undefined,
      recordedBy: toObjectId(input.recordedBy),
    })
    return toRecord(doc)
  } catch (error) {
    rethrowDatabaseError(error, 'The contract damage could not be saved.')
  }
}

export async function listContractDamages(
  contractId: string,
  organizationId: string,
): Promise<ContractDamageRecord[]> {
  const contractObjectId = toObjectId(contractId)
  const organizationObjectId = toObjectId(organizationId)
  if (!contractObjectId || !organizationObjectId) return []
  const docs = await ContractDamage.find({
    contractId: contractObjectId,
    organizationId: organizationObjectId,
  })
    .sort({ createdAt: -1, _id: -1 })
    .lean()
  return docs.map((doc) => toRecord(doc as PersistableDamage))
}

export async function findContractDamage(
  contractId: string,
  organizationId: string,
  damageId: string,
): Promise<ContractDamageRecord | null> {
  const contractObjectId = toObjectId(contractId)
  const organizationObjectId = toObjectId(organizationId)
  const damageObjectId = toObjectId(damageId)
  if (!contractObjectId || !organizationObjectId || !damageObjectId) return null
  const doc = await ContractDamage.findOne({
    _id: damageObjectId,
    contractId: contractObjectId,
    organizationId: organizationObjectId,
  }).lean()
  return doc ? toRecord(doc as PersistableDamage) : null
}
