import type { OrganizationPdfBranding } from '../../repositories/organizations/organization.repository.js'
import { getStorage } from '../storage/index.js'

export type PdfBranding = {
  organizationName: string
  headerImageSrc?: string
  footerImageSrc?: string
  termsAndConditions?: string
}

async function toDataUri(storageKey: string | undefined, mimeType: string | undefined): Promise<string | undefined> {
  if (!storageKey) return undefined
  try {
    const bytes = await getStorage().read(storageKey)
    const mime = mimeType || 'image/png'
    return `data:${mime};base64,${bytes.toString('base64')}`
  } catch {
    return undefined
  }
}

export async function resolvePdfBranding(
  organizationName: string,
  branding?: OrganizationPdfBranding | null,
): Promise<PdfBranding> {
  const [headerImageSrc, footerImageSrc] = await Promise.all([
    toDataUri(branding?.headerImageStorageKey, branding?.headerImageMimeType),
    toDataUri(branding?.footerImageStorageKey, branding?.footerImageMimeType),
  ])
  return {
    organizationName,
    headerImageSrc,
    footerImageSrc,
    termsAndConditions: branding?.termsAndConditions?.trim() || undefined,
  }
}
