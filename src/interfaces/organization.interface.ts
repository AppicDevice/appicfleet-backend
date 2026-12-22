import type { EntityStatus } from '../constants/roles.js'

/** Per-organization PDF letterhead + terms. */
export interface IOrganizationPdfBranding {
  letterheadImageStorageKey?: string
  letterheadImageMimeType?: string
  /** @deprecated Legacy; read as letterhead fallback until migrated. */
  headerImageStorageKey?: string
  /** @deprecated Legacy; read as letterhead fallback until migrated. */
  headerImageMimeType?: string
  /** @deprecated Legacy footer images are no longer used on PDFs. */
  footerImageStorageKey?: string
  /** @deprecated Legacy footer images are no longer used on PDFs. */
  footerImageMimeType?: string
  /** Organization terms & conditions shown on the contract PDF (next page). */
  termsAndConditions?: string
}

export interface IOrganization {
  name: string
  /** Unique, uppercase business code (for example `ORG-A`). Immutable after creation. */
  code: string
  status: EntityStatus
  /** Yes = daily fraction of the period rate × contract days. Default No (ceil leftover days). */
  applyProratedRental?: boolean
  pdfBranding?: IOrganizationPdfBranding
  createdAt: Date
  updatedAt: Date
}
