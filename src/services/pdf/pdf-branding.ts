import {
  resolveLetterheadStorage,
  type OrganizationPdfBranding,
} from '../../repositories/organizations/organization.repository.js'
import { getStorage } from '../storage/index.js'

export type PdfBranding = {
  organizationName: string
  /** Raster letterhead (legacy image uploads) for @react-pdf Image. */
  letterheadImageSrc?: string
  /** When true, PdfHeader reserves top space for a stamped PDF letterhead. */
  reserveLetterheadSpace?: boolean
  termsAndConditions?: string
}

export type ResolvedPdfBranding = {
  branding: PdfBranding
  /** Raw PDF letterhead bytes to stamp after react-pdf render. */
  letterheadPdfBytes?: Buffer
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
): Promise<ResolvedPdfBranding> {
  const letterhead = resolveLetterheadStorage(branding)
  if (!letterhead.storageKey) {
    return {
      branding: {
        organizationName,
        termsAndConditions: branding?.termsAndConditions?.trim() || undefined,
      },
    }
  }

  const mime = letterhead.mimeType || 'application/pdf'
  if (mime === 'application/pdf') {
    try {
      const letterheadPdfBytes = await getStorage().read(letterhead.storageKey)
      return {
        branding: {
          organizationName,
          reserveLetterheadSpace: true,
          termsAndConditions: branding?.termsAndConditions?.trim() || undefined,
        },
        letterheadPdfBytes,
      }
    } catch {
      return {
        branding: {
          organizationName,
          termsAndConditions: branding?.termsAndConditions?.trim() || undefined,
        },
      }
    }
  }

  const letterheadImageSrc = await toDataUri(letterhead.storageKey, mime)
  return {
    branding: {
      organizationName,
      letterheadImageSrc,
      termsAndConditions: branding?.termsAndConditions?.trim() || undefined,
    },
  }
}
