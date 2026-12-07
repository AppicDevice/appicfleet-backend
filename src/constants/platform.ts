/** D091 / D012 / D092 / D079 / D080 platform foundation constants (Express/Mongo adaptation). */

export const OUTBOX_STATUSES = {
  PENDING: 'pending',
  PROCESSING: 'processing',
  PROCESSED: 'processed',
  FAILED: 'failed',
  DEAD: 'dead',
} as const

export type OutboxStatus = (typeof OUTBOX_STATUSES)[keyof typeof OUTBOX_STATUSES]

export const TENANT_ISOLATION_MODES = {
  SHARED: 'shared',
  DEDICATED: 'dedicated',
} as const

export type TenantIsolationMode = (typeof TENANT_ISOLATION_MODES)[keyof typeof TENANT_ISOLATION_MODES]

export const SECURITY_INCIDENT_STATUSES = {
  OPEN: 'open',
  INVESTIGATING: 'investigating',
  RESOLVED: 'resolved',
  CLOSED: 'closed',
} as const

export type SecurityIncidentStatus =
  (typeof SECURITY_INCIDENT_STATUSES)[keyof typeof SECURITY_INCIDENT_STATUSES]

export const AUTH_FACTOR_KINDS = {
  PASSWORD: 'password',
  TOTP: 'totp',
} as const

export type AuthFactorKind = (typeof AUTH_FACTOR_KINDS)[keyof typeof AUTH_FACTOR_KINDS]

export const THEME_PREFERENCES = ['system', 'light', 'dark'] as const
export type ThemePreferenceValue = (typeof THEME_PREFERENCES)[number]

/** Blueprint module codes registered for extraction / readiness reporting. */
export const FOUNDATION_MODULE_CODES = [
  'D012',
  'D072',
  'D079',
  'D080',
  'D091',
  'D092',
] as const
