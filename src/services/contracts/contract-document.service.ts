import {
  CONTRACT_DOCUMENT_TYPES,
  CONTRACT_STATUSES,
  CONTRACT_TYPES,
} from '../../constants/contracts.js'
import { PERMISSIONS } from '../../constants/permissions.js'
import { toPublicEnum } from '../../constants/vehicles.js'
import {
  deleteContractDocument as deleteContractDocumentRecord,
  findContractDocument,
  insertContractDocument,
  type ContractDocumentRecord,
} from '../../repositories/contracts/contract-document.repository.js'
import type { AccessContext, RequestMeta } from '../../types/access.js'
import { forbiddenError, invalidField, notFound } from '../../utils/httpErrors.js'
import type { UploadContractDocumentBody } from '../../validations/contract.validation.js'
import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES, recordAuditEvent } from '../audit/audit.service.js'
import { hasPermission } from '../authorization/authorization.service.js'
import { getStorage } from '../storage/index.js'
import { decodeBase64Content, isAllowedMimeType, matchesMagicBytes, sanitizeFilename } from '../customers/upload-rules.js'
import { loadAccessibleContract } from './contract-access.js'

export type ContractDocumentResource = {
  id: string
  documentType: string
  originalFilename: string
  byteSize: number
  mimeType: string
  createdAt: string
}

function toResource(document: ContractDocumentRecord): ContractDocumentResource {
  return {
    id: document.id,
    documentType: toPublicEnum(document.documentType),
    originalFilename: document.originalFilename,
    byteSize: document.byteSize,
    mimeType: document.mimeType,
    createdAt: document.createdAt.toISOString(),
  }
}

export type ContractDocumentDownload = {
  bytes: Buffer
  filename: string
  mimeType: string
}

export async function uploadContractDocument(
  ctx: AccessContext,
  contractId: string,
  input: UploadContractDocumentBody,
  meta: RequestMeta,
): Promise<ContractDocumentResource> {
  const contract = await loadAccessibleContract(ctx, contractId)
  const canUpdate = hasPermission(ctx, PERMISSIONS.CONTRACT_UPDATE)
  const canManageOwnContractFiles =
    hasPermission(ctx, PERMISSIONS.CONTRACT_CREATE) &&
    (contract.status === CONTRACT_STATUSES.DRAFT || contract.status === CONTRACT_STATUSES.ACTIVE) &&
    contract.createdBy === ctx.userId
  if (!canUpdate && !canManageOwnContractFiles) {
    throw forbiddenError('You do not have permission to upload contract documents.')
  }
  if (!Object.values(CONTRACT_DOCUMENT_TYPES).includes(input.documentType)) {
    throw invalidField('documentType', 'Choose a valid contract document type.')
  }
  const filename = sanitizeFilename(input.filename)
  if (!filename.ok) throw invalidField('filename', filename.reason)
  if (!isAllowedMimeType(input.mimeType)) {
    throw invalidField('mimeType', 'Use a JPEG, PNG, WebP or PDF file.')
  }

  const decoded = decodeBase64Content(input.contentBase64)
  if (!decoded.ok) {
    const message = decoded.reason === 'too_large'
      ? 'The file is too large (5 MB maximum).'
      : decoded.reason === 'empty'
        ? 'The file is empty.'
        : 'The file content is not valid base64.'
    throw invalidField('contentBase64', message)
  }
  if (!matchesMagicBytes(input.mimeType, decoded.bytes)) {
    throw invalidField('contentBase64', 'The file content does not match its declared type.')
  }

  const storage = getStorage()
  const { storageKey } = await storage.put(decoded.bytes, { mimeType: input.mimeType })
  let document: ContractDocumentRecord
  try {
    document = await insertContractDocument({
      contractId: contract.id,
      organizationId: contract.organizationId,
      branchId: contract.branchId,
      documentType: input.documentType,
      storageKey,
      originalFilename: filename.filename,
      byteSize: decoded.bytes.length,
      mimeType: input.mimeType,
      uploadedBy: ctx.userId,
    })
  } catch (error) {
    await storage.remove(storageKey).catch(() => undefined)
    throw error
  }

  await recordAuditEvent({
    action: AUDIT_ACTIONS.CONTRACT_UPDATE,
    entityType: AUDIT_ENTITY_TYPES.CONTRACT,
    entityId: contract.id,
    actorUserId: ctx.userId,
    organizationId: contract.organizationId,
    branchId: contract.branchId,
    metadata: {
      contractDocumentId: document.id,
      documentType: document.documentType,
      byteSize: document.byteSize,
      mimeType: document.mimeType,
    },
    meta,
  })

  // Draft B2C / Draft B2B activate (and promote to B2C / B2B) once the pad signature lands.
  if (
    input.documentType === CONTRACT_DOCUMENT_TYPES.CUSTOMER_SIGNATURE &&
    document.byteSize > 0 &&
    contract.status === CONTRACT_STATUSES.DRAFT &&
    (contract.type === CONTRACT_TYPES.DRAFT_B2C || contract.type === CONTRACT_TYPES.DRAFT_B2B) &&
    hasPermission(ctx, PERMISSIONS.CONTRACT_ACTIVATE)
  ) {
    try {
      const { activateDraftContractAfterSignature } = await import('./contract.service.js')
      await activateDraftContractAfterSignature(ctx, contract.id, meta)
    } catch {
      // Keep the uploaded signature even if activation fails; a later save/retry can activate.
    }
  }

  return toResource(document)
}

export async function downloadContractDocument(
  ctx: AccessContext,
  contractId: string,
  documentId: string,
): Promise<ContractDocumentDownload> {
  if (!hasPermission(ctx, PERMISSIONS.CONTRACT_VIEW_SENSITIVE)) {
    throw forbiddenError('You do not have permission to view contract documents.')
  }
  const contract = await loadAccessibleContract(ctx, contractId)
  const document = await findContractDocument(contract.id, contract.organizationId, documentId)
  if (!document) throw notFound('Contract document was not found.')
  const storage = getStorage()
  if (!(await storage.exists(document.storageKey))) throw notFound('Contract document was not found.')
  return {
    bytes: await storage.read(document.storageKey),
    filename: document.originalFilename,
    mimeType: document.mimeType,
  }
}

export async function removeContractDocument(
  ctx: AccessContext,
  contractId: string,
  documentId: string,
  meta: RequestMeta,
): Promise<{ id: string }> {
  const contract = await loadAccessibleContract(ctx, contractId)
  const canUpdate = hasPermission(ctx, PERMISSIONS.CONTRACT_UPDATE)
  const canCompleteOwnDraft =
    hasPermission(ctx, PERMISSIONS.CONTRACT_CREATE) &&
    contract.status === CONTRACT_STATUSES.DRAFT &&
    contract.createdBy === ctx.userId
  if (!canUpdate && !canCompleteOwnDraft) {
    throw forbiddenError('You do not have permission to remove contract documents.')
  }
  if (contract.status !== CONTRACT_STATUSES.DRAFT && !(canUpdate && contract.status === CONTRACT_STATUSES.ACTIVE)) {
    throw invalidField('status', 'Documents can only be removed from draft or active contracts.')
  }

  const existing = await findContractDocument(
    contract.id,
    contract.organizationId,
    documentId,
  )
  if (!existing) throw notFound('Contract document was not found.')
  await getStorage().remove(existing.storageKey)
  const document = await deleteContractDocumentRecord(
    contract.id,
    contract.organizationId,
    documentId,
  )
  if (!document) throw notFound('Contract document was not found.')

  await recordAuditEvent({
    action: AUDIT_ACTIONS.CONTRACT_UPDATE,
    entityType: AUDIT_ENTITY_TYPES.CONTRACT,
    entityId: contract.id,
    actorUserId: ctx.userId,
    organizationId: contract.organizationId,
    branchId: contract.branchId,
    metadata: {
      contractDocumentId: document.id,
      documentType: document.documentType,
      removed: true,
    },
    meta,
  })

  return { id: document.id }
}
