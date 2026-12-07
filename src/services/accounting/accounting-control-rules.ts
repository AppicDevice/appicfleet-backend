/**
 * D041 — Accounting control helpers (unique source, opening balance, recurring keys).
 * Pure functions only; posting remains in posting.service.
 */

/** Stable unique source for a manual journal once it posts (D041 acceptance). */
export function buildManualJournalSourceKey(journalId: string): string {
  return `manual:${journalId}`
}

/** One opening-balance control journal per legal entity + fiscal year. */
export function buildOpeningBalanceSourceKey(legalEntityId: string, fiscalYearId: string): string {
  return `opening-balance:${legalEntityId}:${fiscalYearId}`
}

/** Idempotent recurring run key for a template occurrence. */
export function buildRecurringRunSourceKey(templateId: string, occurrenceKey: string): string {
  return `recurring:${templateId}:${occurrenceKey}`
}

/** UTC calendar day key YYYY-MM-DD. */
export function toOccurrenceDayKey(date: Date): string {
  const y = date.getUTCFullYear()
  const m = String(date.getUTCMonth() + 1).padStart(2, '0')
  const d = String(date.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function nextMonthlyRunDate(from: Date, dayOfMonth: number): Date {
  const day = Math.min(Math.max(1, Math.floor(dayOfMonth)), 28)
  const year = from.getUTCFullYear()
  const month = from.getUTCMonth()
  const candidate = new Date(Date.UTC(year, month, day))
  if (candidate.getTime() > from.getTime()) return candidate
  return new Date(Date.UTC(year, month + 1, day))
}

export function isAccountingDateOnFiscalYearStart(accountingDate: Date, fiscalYearStart: Date): boolean {
  return (
    accountingDate.getUTCFullYear() === fiscalYearStart.getUTCFullYear() &&
    accountingDate.getUTCMonth() === fiscalYearStart.getUTCMonth() &&
    accountingDate.getUTCDate() === fiscalYearStart.getUTCDate()
  )
}
