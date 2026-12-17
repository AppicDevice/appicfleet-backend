import {
  DAMAGE_DIRECTIONS,
  DAMAGE_PART_TYPES,
  type DamageDirection,
  type DamagePartType,
} from '../../constants/contracts.js'
import { PERMISSIONS } from '../../constants/permissions.js'
import { toPublicEnum } from '../../constants/vehicles.js'
import {
  findContractDamage,
  insertContractDamage,
  listContractDamages,
  type ContractDamageRecord,
} from '../../repositories/contracts/contract-damage.repository.js'
import type { AccessContext, RequestMeta } from '../../types/access.js'
import { forbiddenError, invalidField, notFound } from '../../utils/httpErrors.js'
import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES, recordAuditEvent } from '../audit/audit.service.js'
import { hasPermission } from '../authorization/authorization.service.js'
import {
  decodeBase64Content,
  isAllowedMimeType,
  matchesMagicBytes,
  sanitizeFilename,
} from '../customers/upload-rules.js'
import { generateContractPdfDocument } from '../pdf/operational-documents.service.js'
import { getStorage } from '../storage/index.js'
import { loadAccessibleContract } from './contract-access.js'

const IMAGE_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp'])

export type ContractDamageResource = {
  id: string
  direction: string
  partType: string
  description: string
  originalFilename: string
  byteSize: number
  mimeType: string
  createdAt: string
}

export type CreateContractDamageInput = {
  direction: DamageDirection
  partType: DamagePartType
  description: string
  filename: string
  mimeType: string
  contentBase64: string
}

function toResource(damage: ContractDamageRecord): ContractDamageResource {
  return {
    id: damage.id,
    direction: toPublicEnum(damage.direction),
    partType: toPublicEnum(damage.partType),
    description: damage.description,
    originalFilename: damage.originalFilename,
    byteSize: damage.byteSize,
    mimeType: damage.mimeType,
    createdAt: damage.createdAt.toISOString(),
  }
}

export async function listDamagesForContract(
  ctx: AccessContext,
  contractId: string,
): Promise<ContractDamageResource[]> {
  const contract = await loadAccessibleContract(ctx, contractId)
  const rows = await listContractDamages(contract.id, contract.organizationId)
  return rows.map(toResource)
}

export async function createContractDamage(
  ctx: AccessContext,
  contractId: string,
  input: CreateContractDamageInput,
  meta: RequestMeta,
): Promise<ContractDamageResource> {
  const contract = await loadAccessibleContract(ctx, contractId)
  const canUpdate = hasPermission(ctx, PERMISSIONS.CONTRACT_UPDATE)
  const canHandover = hasPermission(ctx, PERMISSIONS.CONTRACT_HANDOVER)
  const canReturn = hasPermission(ctx, PERMISSIONS.CONTRACT_RETURN)
  if (!canUpdate && !canHandover && !canReturn) {
    throw forbiddenError('You do not have permission to record contract damages.')
  }

  if (!Object.values(DAMAGE_DIRECTIONS).includes(input.direction)) {
    throw invalidField('direction', 'Choose IN or OUT.')
  }
  if (!Object.values(DAMAGE_PART_TYPES).includes(input.partType)) {
    throw invalidField('partType', 'Choose a valid vehicle part.')
  }
  const description = input.description.trim()
  if (!description) throw invalidField('description', 'Describe the damage.')

  const filename = sanitizeFilename(input.filename)
  if (!filename.ok) throw invalidField('filename', filename.reason)
  if (!isAllowedMimeType(input.mimeType) || !IMAGE_MIME_TYPES.has(input.mimeType)) {
    throw invalidField('mimeType', 'Use a JPEG, PNG or WebP image.')
  }

  const decoded = decodeBase64Content(input.contentBase64)
  if (!decoded.ok) {
    const message =
      decoded.reason === 'too_large'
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
  let damage: ContractDamageRecord
  try {
    damage = await insertContractDamage({
      contractId: contract.id,
      organizationId: contract.organizationId,
      branchId: contract.branchId,
      vehicleId: contract.currentVehicleId,
      direction: input.direction,
      partType: input.partType,
      description,
      storageKey,
      originalFilename: filename.filename,
      byteSize: decoded.bytes.length,
      mimeType: input.mimeType,
      recordedBy: ctx.userId,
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
      contractDamageId: damage.id,
      direction: damage.direction,
      partType: damage.partType,
    },
    meta,
  })

  try {
    await generateContractPdfDocument(ctx, contract, meta, { reason: 'updated' })
  } catch (error) {
    // Damage save must not fail if PDF regeneration fails.
    console.error('[contract-damage] PDF regeneration failed after damage save', {
      contractId: contract.id,
      damageId: damage.id,
      error: error instanceof Error ? error.message : String(error),
    })
  }

  return toResource(damage)
}

export async function downloadContractDamageImage(
  ctx: AccessContext,
  contractId: string,
  damageId: string,
): Promise<{ bytes: Buffer; filename: string; mimeType: string }> {
  const contract = await loadAccessibleContract(ctx, contractId)
  const damage = await findContractDamage(contract.id, contract.organizationId, damageId)
  if (!damage) throw notFound('Damage record was not found.')
  const bytes = await getStorage().read(damage.storageKey)
  return {
    bytes,
    filename: damage.originalFilename,
    mimeType: damage.mimeType,
  }
}
