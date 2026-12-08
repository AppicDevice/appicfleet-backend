/**
 * D032 — Rental CRM enums. Stored UPPERCASE; public API uses toPublicEnum (lowercase).
 * CRM quotes are commercial proposals only — accepting one must never post a journal.
 */

export const LEAD_STAGES = {
  NEW: 'NEW',
  CONTACTED: 'CONTACTED',
  QUALIFIED: 'QUALIFIED',
  PROPOSAL: 'PROPOSAL',
  WON: 'WON',
  LOST: 'LOST',
  DISQUALIFIED: 'DISQUALIFIED',
} as const
export type LeadStage = (typeof LEAD_STAGES)[keyof typeof LEAD_STAGES]

export const LEAD_SOURCES = {
  MANUAL: 'MANUAL',
  WEBSITE: 'WEBSITE',
  WALK_IN: 'WALK_IN',
  REFERRAL: 'REFERRAL',
  PARTNER: 'PARTNER',
  OTHER: 'OTHER',
} as const
export type LeadSource = (typeof LEAD_SOURCES)[keyof typeof LEAD_SOURCES]

export const CRM_QUOTE_STATUSES = {
  DRAFT: 'DRAFT',
  SENT: 'SENT',
  ACCEPTED: 'ACCEPTED',
  REJECTED: 'REJECTED',
  EXPIRED: 'EXPIRED',
  CANCELLED: 'CANCELLED',
} as const
export type CrmQuoteStatus = (typeof CRM_QUOTE_STATUSES)[keyof typeof CRM_QUOTE_STATUSES]

export const FOLLOWUP_STATUSES = {
  OPEN: 'OPEN',
  DONE: 'DONE',
  CANCELLED: 'CANCELLED',
} as const
export type FollowupStatus = (typeof FOLLOWUP_STATUSES)[keyof typeof FOLLOWUP_STATUSES]

export const COMMISSION_STATUSES = {
  ACCRUED: 'ACCRUED',
  PAID: 'PAID',
  VOID: 'VOID',
} as const
export type CommissionStatus = (typeof COMMISSION_STATUSES)[keyof typeof COMMISSION_STATUSES]

export const LEAD_SORT_FIELDS = ['leadNumber', 'createdAt', 'stage', 'contactName', 'expectedValue'] as const
export type LeadSortField = (typeof LEAD_SORT_FIELDS)[number]

export const CRM_QUOTE_SORT_FIELDS = ['quoteNumber', 'createdAt', 'status', 'totalAmount'] as const
export type CrmQuoteSortField = (typeof CRM_QUOTE_SORT_FIELDS)[number]

/** Pipeline stages that remain open for sales activity. */
export const OPEN_LEAD_STAGES: readonly LeadStage[] = [
  LEAD_STAGES.NEW,
  LEAD_STAGES.CONTACTED,
  LEAD_STAGES.QUALIFIED,
  LEAD_STAGES.PROPOSAL,
]

export const DEFAULT_CRM_CURRENCY = 'AED'
