import type { EntityStatus } from '../constants/roles.js'

/** Per-organization PDF letterhead images + terms (optional header/footer). */
export interface IOrganizationPdfBranding {
  headerImageStorageKey?: string
  headerImageMimeType?: string
  footerImageStorageKey?: string
  footerImageMimeType?: string
  /** Organization terms & conditions shown on the contract PDF (next page). */
  termsAndConditions?: string
}

export interface IOrganization {
  name: string
  /** Unique, uppercase business code (for example `ORG-A`). Immutable after creation. */
  code: string
  status: EntityStatus
  pdfBranding?: IOrganizationPdfBranding
  createdAt: Date
  updatedAt: Date
}
