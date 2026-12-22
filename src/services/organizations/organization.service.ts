import { ENTITY_STATUSES } from '../../constants/roles.js'
import { AppError } from '../../exceptions/AppError.js'
import { ERROR_CODES } from '../../exceptions/errorCodes.js'
import {
  createOrganization,
  findOrganizationById,
  listOrganizations,
  resolveLetterheadStorage,
  updateOrganization,
  type OrganizationPdfBranding,
  type OrganizationRecord,
} from '../../repositories/organizations/organization.repository.js'
import type { AccessContext, RequestMeta } from '../../types/access.js'
import { invalidField, notFound, toEntityStatus, toPublicEntityStatus } from '../../utils/httpErrors.js'
import { resolvePagination, toPaginated } from '../../utils/pagination.js'
import type {
  CreateOrganizationBody,
  ListOrganizationsQuery,
  UpdateOrganizationBody,
} from '../../validations/organization.validation.js'
import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES, recordAuditEvent } from '../audit/audit.service.js'
import { hasOrganizationAccess } from '../authorization/authorization.service.js'
import {
  decodeBase64Content,
  isAllowedMimeType,
  matchesMagicBytes,
  sanitizeFilename,
} from '../customers/upload-rules.js'
import { getStorage } from '../storage/index.js'

export type OrganizationPdfBrandingResource = {
  hasLetterheadImage: boolean
  termsAndConditions?: string
}

export type OrganizationResource = {
  id: string
  name: string
  code: string
  status: 'active' | 'inactive'
  applyProratedRental: boolean
  pdfBranding?: OrganizationPdfBrandingResource
  createdAt: string
  updatedAt: string
}

export type OrganizationPdfImageDownload = {
  bytes: Buffer
  mimeType: string
  filename: string
}

type BrandingImageUpload = {
  filename: string
  mimeType: string
  contentBase64: string
}

function toPublicBranding(branding?: OrganizationPdfBranding): OrganizationPdfBrandingResource | undefined {
  const letterhead = resolveLetterheadStorage(branding)
  if (!letterhead.storageKey && !branding?.termsAndConditions) {
    return undefined
  }
  return {
    hasLetterheadImage: Boolean(letterhead.storageKey),
    termsAndConditions: branding?.termsAndConditions,
  }
}

function toResource(organization: OrganizationRecord): OrganizationResource {
  return {
    id: organization.id,
    name: organization.name,
    code: organization.code,
    status: toPublicEntityStatus(organization.status),
    applyProratedRental: organization.applyProratedRental === true,
    pdfBranding: toPublicBranding(organization.pdfBranding),
    createdAt: organization.createdAt.toISOString(),
    updatedAt: organization.updatedAt.toISOString(),
  }
}

async function storeLetterheadPdf(upload: BrandingImageUpload): Promise<{ storageKey: string; mimeType: string }> {
  const filename = sanitizeFilename(upload.filename)
  if (!filename.ok) throw invalidField('filename', filename.reason)
  if (upload.mimeType !== 'application/pdf' || !isAllowedMimeType(upload.mimeType)) {
    throw invalidField('mimeType', 'Use a PDF letterhead file.')
  }
  const decoded = decodeBase64Content(upload.contentBase64)
  if (!decoded.ok) {
    const message =
      decoded.reason === 'too_large'
        ? 'The PDF is too large (5 MB maximum).'
        : decoded.reason === 'empty'
          ? 'The PDF is empty.'
          : 'The PDF content is not valid base64.'
    throw invalidField('contentBase64', message)
  }
  if (!matchesMagicBytes(upload.mimeType, decoded.bytes)) {
    throw invalidField('contentBase64', 'The file content does not match its declared type.')
  }
  const storage = getStorage()
  const { storageKey } = await storage.put(decoded.bytes, { mimeType: upload.mimeType })
  return { storageKey, mimeType: upload.mimeType }
}

async function applyBrandingImageUpdates(
  current: OrganizationPdfBranding | undefined,
  input?: {
    letterheadImage?: BrandingImageUpload | null
    termsAndConditions?: string | null
  },
): Promise<OrganizationPdfBranding | undefined> {
  if (!input) return current

  const next: OrganizationPdfBranding = { ...(current ?? {}) }
  const storage = getStorage()
  const staleKeys: string[] = []

  if (input.letterheadImage === null) {
    if (next.letterheadImageStorageKey) staleKeys.push(next.letterheadImageStorageKey)
    if (next.headerImageStorageKey) staleKeys.push(next.headerImageStorageKey)
    delete next.letterheadImageStorageKey
    delete next.letterheadImageMimeType
    delete next.headerImageStorageKey
    delete next.headerImageMimeType
  } else if (input.letterheadImage) {
    const stored = await storeLetterheadPdf(input.letterheadImage)
    if (next.letterheadImageStorageKey) staleKeys.push(next.letterheadImageStorageKey)
    if (next.headerImageStorageKey) staleKeys.push(next.headerImageStorageKey)
    next.letterheadImageStorageKey = stored.storageKey
    next.letterheadImageMimeType = stored.mimeType
    delete next.headerImageStorageKey
    delete next.headerImageMimeType
  }

  // Footer images are retired; drop any leftover storage on branding updates.
  if (next.footerImageStorageKey) {
    staleKeys.push(next.footerImageStorageKey)
    delete next.footerImageStorageKey
    delete next.footerImageMimeType
  }

  if (input.termsAndConditions !== undefined) {
    const text = input.termsAndConditions?.trim() || undefined
    if (text) next.termsAndConditions = text
    else delete next.termsAndConditions
  }

  for (const key of staleKeys) {
    await storage.remove(key).catch(() => undefined)
  }

  if (!resolveLetterheadStorage(next).storageKey && !next.termsAndConditions) {
    return undefined
  }
  return next
}

export async function listOrganizationDirectory(ctx: AccessContext, query: ListOrganizationsQuery) {
  const pagination = resolvePagination(query)
  const result = await listOrganizations({
    skip: pagination.skip,
    take: pagination.take,
    search: query.search?.trim() ? query.search.trim() : undefined,
    status: query.status ? toEntityStatus(query.status) : undefined,
    onlyIds: ctx.accessAllOrganizations ? undefined : ctx.organizationId ? [ctx.organizationId] : [],
  })
  return toPaginated(result.items.map(toResource), pagination.page, pagination.limit, result.total)
}

async function loadAccessible(ctx: AccessContext, id: string): Promise<OrganizationRecord> {
  const organization = await findOrganizationById(id)
  if (!organization || !hasOrganizationAccess(ctx, organization.id)) {
    throw notFound('Organization was not found.')
  }
  return organization
}

export async function getOrganization(ctx: AccessContext, id: string): Promise<OrganizationResource> {
  return toResource(await loadAccessible(ctx, id))
}

export async function getOrganizationPdfImage(
  ctx: AccessContext,
  id: string,
  slot: 'letterhead',
): Promise<OrganizationPdfImageDownload> {
  const organization = await loadAccessible(ctx, id)
  const letterhead = resolveLetterheadStorage(organization.pdfBranding)
  if (!letterhead.storageKey) throw notFound('PDF letterhead image was not found.')
  const mimeType = letterhead.mimeType || 'image/png'
  const bytes = await getStorage().read(letterhead.storageKey)
  const extension = mimeType === 'application/pdf' ? 'pdf' : (mimeType.split('/')[1] ?? 'bin')
  return {
    bytes,
    mimeType,
    filename: `${organization.code.toLowerCase()}-pdf-${slot}.${extension}`,
  }
}

export async function addOrganization(
  ctx: AccessContext,
  input: CreateOrganizationBody,
  meta: RequestMeta,
): Promise<OrganizationResource> {
  if (!ctx.accessAllOrganizations) {
    throw new AppError('Only platform administrators can create organizations.', 403, ERROR_CODES.FORBIDDEN)
  }

  const pdfBranding = await applyBrandingImageUpdates(undefined, input.pdfBranding)
  const organization = await createOrganization({
    name: input.name.trim(),
    code: input.code,
    status: input.status ? toEntityStatus(input.status) : ENTITY_STATUSES.ACTIVE,
    applyProratedRental: input.applyProratedRental === true,
    pdfBranding,
  })

  await recordAuditEvent({
    action: AUDIT_ACTIONS.ORGANIZATION_CREATE,
    entityType: AUDIT_ENTITY_TYPES.ORGANIZATION,
    entityId: organization.id,
    actorUserId: ctx.userId,
    organizationId: organization.id,
    metadata: {
      code: organization.code,
      status: organization.status,
      hasLetterheadImage: Boolean(resolveLetterheadStorage(pdfBranding).storageKey),
      applyProratedRental: organization.applyProratedRental,
    },
    meta,
  })
  return toResource(organization)
}

export async function changeOrganization(
  ctx: AccessContext,
  id: string,
  input: UpdateOrganizationBody,
  meta: RequestMeta,
): Promise<OrganizationResource> {
  const existing = await loadAccessible(ctx, id)

  const status = input.status ? toEntityStatus(input.status) : undefined
  if (status && status !== existing.status && !ctx.accessAllOrganizations) {
    throw new AppError(
      'Only platform administrators can change an organization status.',
      403,
      ERROR_CODES.FORBIDDEN,
    )
  }

  const pdfBranding =
    input.pdfBranding === undefined
      ? undefined
      : await applyBrandingImageUpdates(existing.pdfBranding, input.pdfBranding)

  const updated = await updateOrganization(id, {
    name: input.name?.trim(),
    status,
    applyProratedRental: input.applyProratedRental,
    ...(input.pdfBranding === undefined ? {} : { pdfBranding: pdfBranding ?? null }),
  })
  if (!updated) throw notFound('Organization was not found.')

  await recordAuditEvent({
    action: AUDIT_ACTIONS.ORGANIZATION_UPDATE,
    entityType: AUDIT_ENTITY_TYPES.ORGANIZATION,
    entityId: updated.id,
    actorUserId: ctx.userId,
    organizationId: updated.id,
    metadata: {
      before: {
        name: existing.name,
        status: existing.status,
        hasLetterheadImage: Boolean(resolveLetterheadStorage(existing.pdfBranding).storageKey),
        applyProratedRental: existing.applyProratedRental,
      },
      after: {
        name: updated.name,
        status: updated.status,
        hasLetterheadImage: Boolean(resolveLetterheadStorage(updated.pdfBranding).storageKey),
        applyProratedRental: updated.applyProratedRental,
      },
    },
    meta,
  })
  return toResource(updated)
}
