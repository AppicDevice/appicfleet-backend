import { rethrowDatabaseError } from '../../exceptions/mongooseError.js'
import { IntegrationCredential } from '../../models/integration-credential.model.js'
import { toObjectId } from '../object-id.js'

export type IntegrationCredentialRecord = {
  id: string
  organizationId: string
  keyHash?: string
  keyPrefix?: string
  status: 'ACTIVE' | 'INACTIVE'
}

type Lean = {
  _id: { toString(): string }
  organizationId: { toString(): string }
  keyHash?: string | null
  keyPrefix?: string | null
  status: 'ACTIVE' | 'INACTIVE'
}

function toRecord(doc: Lean): IntegrationCredentialRecord {
  return {
    id: doc._id.toString(),
    organizationId: doc.organizationId.toString(),
    keyHash: doc.keyHash ?? undefined,
    keyPrefix: doc.keyPrefix ?? undefined,
    status: doc.status,
  }
}

export async function findCredentialByKeyHash(keyHash: string): Promise<IntegrationCredentialRecord | null> {
  const doc = await IntegrationCredential.findOne({ keyHash, status: 'ACTIVE' }).lean()
  return doc ? toRecord(doc as Lean) : null
}

export async function findCredentialByOrganization(
  organizationId: string,
): Promise<IntegrationCredentialRecord | null> {
  const orgId = toObjectId(organizationId)
  if (!orgId) return null
  const doc = await IntegrationCredential.findOne({ organizationId: orgId }).lean()
  return doc ? toRecord(doc as Lean) : null
}

export async function upsertCredentialKey(input: {
  organizationId: string
  keyHash: string
  keyPrefix: string
}): Promise<IntegrationCredentialRecord> {
  const orgId = toObjectId(input.organizationId)
  if (!orgId) throw new Error('organizationId is required')
  try {
    const doc = await IntegrationCredential.findOneAndUpdate(
      { organizationId: orgId },
      {
        $set: { keyHash: input.keyHash, keyPrefix: input.keyPrefix, status: 'ACTIVE' },
        $setOnInsert: { organizationId: orgId },
      },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
    ).lean()
    return toRecord(doc as Lean)
  } catch (error) {
    rethrowDatabaseError(error, 'An integration credential already exists.')
  }
}
