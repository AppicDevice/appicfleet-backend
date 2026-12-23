import type { FilterQuery } from 'mongoose'
import { ENTITY_STATUSES, type EntityStatus } from '../../constants/roles.js'
import { rethrowDatabaseError } from '../../exceptions/mongooseError.js'
import type { IOrganization } from '../../interfaces/organization.interface.js'
import { Organization } from '../../models/organization.model.js'
import { escapeRegex, omitUndefined, toObjectId } from '../object-id.js'

export type OrganizationPdfBranding = {
  letterheadImageStorageKey?: string
  letterheadImageMimeType?: string
  /** Legacy header — treated as letterhead when letterhead is empty. */
  headerImageStorageKey?: string
  headerImageMimeType?: string
  footerImageStorageKey?: string
  footerImageMimeType?: string
  termsAndConditions?: string
}

/** Resolved letterhead storage (letterhead first, then legacy header). */
export function resolveLetterheadStorage(branding?: OrganizationPdfBranding | null): {
  storageKey?: string
  mimeType?: string
} {
  if (!branding) return {}
  if (branding.letterheadImageStorageKey) {
    return {
      storageKey: branding.letterheadImageStorageKey,
      mimeType: branding.letterheadImageMimeType,
    }
  }
  if (branding.headerImageStorageKey) {
    return {
      storageKey: branding.headerImageStorageKey,
      mimeType: branding.headerImageMimeType,
    }
  }
  return {}
}

export type OrganizationRecord = {
  id: string
  name: string
  code: string
  status: EntityStatus
  applyProratedRental: boolean
  pdfBranding?: OrganizationPdfBranding
  createdAt: Date
  updatedAt: Date
}

type PersistableOrganization = {
  _id: { toString(): string }
  name: string
  code: string
  status: string
  applyProratedRental?: boolean | null
  pdfBranding?: {
    letterheadImageStorageKey?: string | null
    letterheadImageMimeType?: string | null
    headerImageStorageKey?: string | null
    headerImageMimeType?: string | null
    footerImageStorageKey?: string | null
    footerImageMimeType?: string | null
    termsAndConditions?: string | null
  } | null
  createdAt: Date
  updatedAt: Date
}

function toPdfBranding(
  value?: PersistableOrganization['pdfBranding'],
): OrganizationPdfBranding | undefined {
  if (!value) return undefined
  const branding: OrganizationPdfBranding = {
    letterheadImageStorageKey: value.letterheadImageStorageKey?.trim() || undefined,
    letterheadImageMimeType: value.letterheadImageMimeType?.trim() || undefined,
    headerImageStorageKey: value.headerImageStorageKey?.trim() || undefined,
    headerImageMimeType: value.headerImageMimeType?.trim() || undefined,
    footerImageStorageKey: value.footerImageStorageKey?.trim() || undefined,
    footerImageMimeType: value.footerImageMimeType?.trim() || undefined,
    termsAndConditions: value.termsAndConditions?.trim() || undefined,
  }
  if (
    !branding.letterheadImageStorageKey &&
    !branding.headerImageStorageKey &&
    !branding.footerImageStorageKey &&
    !branding.termsAndConditions
  ) {
    return undefined
  }
  return branding
}

function toRecord(doc: PersistableOrganization): OrganizationRecord {
  return {
    id: doc._id.toString(),
    name: doc.name,
    code: doc.code,
    status: doc.status === ENTITY_STATUSES.ACTIVE ? ENTITY_STATUSES.ACTIVE : ENTITY_STATUSES.INACTIVE,
    applyProratedRental: doc.applyProratedRental === true,
    pdfBranding: toPdfBranding(doc.pdfBranding),
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  }
}

export async function findOldestActiveOrganizationId(): Promise<string | null> {
  const doc = await Organization.findOne({ status: ENTITY_STATUSES.ACTIVE }).sort({ createdAt: 1, _id: 1 }).select('_id').lean()
  return doc ? String(doc._id) : null
}

export async function findOrganizationById(id: string): Promise<OrganizationRecord | null> {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const doc = await Organization.findById(objectId).lean()
  return doc ? toRecord(doc as PersistableOrganization) : null
}

export async function listOrganizations(input: {
  skip: number
  take: number
  search?: string
  status?: EntityStatus
  /** When set, only these organizations are visible (tenant scope). */
  onlyIds?: string[]
}): Promise<{ items: OrganizationRecord[]; total: number }> {
  const filter: FilterQuery<IOrganization> = {}
  if (input.status) filter.status = input.status
  if (input.onlyIds) {
    filter._id = { $in: input.onlyIds.map(toObjectId).filter((id) => id !== null) }
  }
  if (input.search) {
    filter.$or = [
      { name: { $regex: escapeRegex(input.search), $options: 'i' } },
      { code: { $regex: escapeRegex(input.search.toUpperCase()) } },
    ]
  }

  try {
    const [items, total] = await Promise.all([
      Organization.find(filter).sort({ name: 1 }).skip(input.skip).limit(input.take).lean(),
      Organization.countDocuments(filter),
    ])
    return { items: items.map((doc) => toRecord(doc as PersistableOrganization)), total }
  } catch (error) {
    rethrowDatabaseError(error, 'Organizations could not be loaded.')
  }
}

export async function createOrganization(input: {
  name: string
  code: string
  status: EntityStatus
  applyProratedRental?: boolean
  pdfBranding?: OrganizationPdfBranding
}): Promise<OrganizationRecord> {
  try {
    const doc = await Organization.create(input)
    return toRecord(doc as PersistableOrganization)
  } catch (error) {
    rethrowDatabaseError(error, 'An organization with this code already exists.')
  }
}

export async function updateOrganization(
  id: string,
  input: {
    name?: string
    status?: EntityStatus
    applyProratedRental?: boolean
    pdfBranding?: OrganizationPdfBranding | null
  },
): Promise<OrganizationRecord | null> {
  const objectId = toObjectId(id)
  if (!objectId) return null
  try {
    const doc = await Organization.findByIdAndUpdate(
      objectId,
      { $set: omitUndefined(input) },
      { new: true, runValidators: true },
    ).lean()
    return doc ? toRecord(doc as PersistableOrganization) : null
  } catch (error) {
    rethrowDatabaseError(error, 'The organization could not be updated.')
  }
}
