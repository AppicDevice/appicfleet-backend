import {
  REPORT_DATE_PRESETS,
  UPCOMING_RETURN_WINDOWS,
  type ReportDatePreset,
  type UpcomingReturnWindow,
} from '../../constants/reporting.js'
import { invalidField } from '../../utils/httpErrors.js'
import { addCalendarDays, getZonedYmd, zonedLocalToUtc } from '../vehicles/fleet-timezone.js'

/**
 * Date strategy (Module 13):
 * - Filters use the resolved report timezone (branch, then legal entity, then UTC).
 * - Ranges are half-open: [from, toExclusive).
 * - Date-only UTC-midnight values keep their calendar day via dateOnlyUtcRange.
 */
export type DateRange = { from: Date; toExclusive: Date; preset: ReportDatePreset; timezone: string }

function reportTimeZone(value?: string): string {
  const raw = value?.trim() || 'UTC'
  try {
    Intl.DateTimeFormat('en-US', { timeZone: raw }).format(new Date())
    return raw
  } catch {
    return 'UTC'
  }
}

function startOfZonedReportDay(date: Date, timeZone: string): Date {
  return zonedLocalToUtc(getZonedYmd(date, timeZone), '00:00', timeZone)
}

function addZonedReportDays(date: Date, days: number, timeZone: string): Date {
  return zonedLocalToUtc(addCalendarDays(getZonedYmd(date, timeZone), days), '00:00', timeZone)
}

function zonedWeekdayMondayBased(ymd: string): number {
  return new Date(`${ymd}T00:00:00Z`).getUTCDay() || 7
}

export function resolveReportDateRange(input: {
  preset?: string
  from?: Date
  to?: Date
  timezone?: string
  now?: Date
}): DateRange {
  const timezone = reportTimeZone(input.timezone)
  const now = input.now ?? new Date()
  const todayYmd = getZonedYmd(now, timezone)
  const today = startOfZonedReportDay(now, timezone)
  const preset = (input.preset?.toUpperCase() || REPORT_DATE_PRESETS.THIS_MONTH) as ReportDatePreset

  if (preset === REPORT_DATE_PRESETS.CUSTOM) {
    if (!input.from || !input.to) throw invalidField('from', 'Custom range requires from and to.')
    if (input.to <= input.from) throw invalidField('to', 'to must be after from.')
    return { from: input.from, toExclusive: input.to, preset, timezone }
  }

  switch (preset) {
    case REPORT_DATE_PRESETS.TODAY:
      return { from: today, toExclusive: addZonedReportDays(today, 1, timezone), preset, timezone }
    case REPORT_DATE_PRESETS.YESTERDAY: {
      const from = addZonedReportDays(today, -1, timezone)
      return { from, toExclusive: today, preset, timezone }
    }
    case REPORT_DATE_PRESETS.THIS_WEEK: {
      const weekday = zonedWeekdayMondayBased(todayYmd)
      const from = zonedLocalToUtc(addCalendarDays(todayYmd, 1 - weekday), '00:00', timezone)
      return { from, toExclusive: addZonedReportDays(from, 7, timezone), preset, timezone }
    }
    case REPORT_DATE_PRESETS.LAST_WEEK: {
      const weekday = zonedWeekdayMondayBased(todayYmd)
      const thisWeekStart = zonedLocalToUtc(addCalendarDays(todayYmd, 1 - weekday), '00:00', timezone)
      const from = addZonedReportDays(thisWeekStart, -7, timezone)
      return { from, toExclusive: thisWeekStart, preset, timezone }
    }
    case REPORT_DATE_PRESETS.THIS_MONTH: {
      const from = zonedLocalToUtc(`${todayYmd.slice(0, 7)}-01`, '00:00', timezone)
      const [year, month] = todayYmd.split('-').map(Number)
      const nextMonth = month === 12 ? `${year! + 1}-01-01` : `${year}-${String(month! + 1).padStart(2, '0')}-01`
      return { from, toExclusive: zonedLocalToUtc(nextMonth, '00:00', timezone), preset, timezone }
    }
    case REPORT_DATE_PRESETS.LAST_MONTH: {
      const [year, month] = todayYmd.split('-').map(Number)
      const prevMonth = month === 1 ? `${year! - 1}-12-01` : `${year}-${String(month! - 1).padStart(2, '0')}-01`
      const thisMonth = `${todayYmd.slice(0, 7)}-01`
      return {
        from: zonedLocalToUtc(prevMonth, '00:00', timezone),
        toExclusive: zonedLocalToUtc(thisMonth, '00:00', timezone),
        preset,
        timezone,
      }
    }
    case REPORT_DATE_PRESETS.THIS_QUARTER: {
      const [year, month] = todayYmd.split('-').map(Number)
      const quarterStartMonth = Math.floor((month! - 1) / 3) * 3 + 1
      const fromYmd = `${year}-${String(quarterStartMonth).padStart(2, '0')}-01`
      const nextQuarterMonth = quarterStartMonth + 3
      const toYmd =
        nextQuarterMonth > 12
          ? `${year! + 1}-01-01`
          : `${year}-${String(nextQuarterMonth).padStart(2, '0')}-01`
      return {
        from: zonedLocalToUtc(fromYmd, '00:00', timezone),
        toExclusive: zonedLocalToUtc(toYmd, '00:00', timezone),
        preset,
        timezone,
      }
    }
    case REPORT_DATE_PRESETS.THIS_YEAR: {
      const year = todayYmd.slice(0, 4)
      return {
        from: zonedLocalToUtc(`${year}-01-01`, '00:00', timezone),
        toExclusive: zonedLocalToUtc(`${Number(year) + 1}-01-01`, '00:00', timezone),
        preset,
        timezone,
      }
    }
    default:
      throw invalidField('preset', 'Unsupported date preset.')
  }
}

/** UTC-midnight bounds that keep date-only payment dates on their stored calendar day. */
export function dateOnlyUtcRange(range: DateRange): { from: Date; toExclusive: Date } {
  const fromYmd = getZonedYmd(range.from, range.timezone)
  const lastInstant = new Date(range.toExclusive.getTime() - 1)
  const toYmd = getZonedYmd(lastInstant, range.timezone)
  return {
    from: new Date(`${fromYmd}T00:00:00.000Z`),
    toExclusive: new Date(`${addCalendarDays(toYmd, 1)}T00:00:00.000Z`),
  }
}

export function previousPeriod(range: DateRange): DateRange {
  const durationMs = range.toExclusive.getTime() - range.from.getTime()
  return {
    from: new Date(range.from.getTime() - durationMs),
    toExclusive: new Date(range.from.getTime()),
    preset: REPORT_DATE_PRESETS.CUSTOM,
    timezone: range.timezone,
  }
}

export function resolveUpcomingWindow(
  window: string | undefined,
  now = new Date(),
  timezone = 'UTC',
): { from: Date; toExclusive: Date } {
  const zone = reportTimeZone(timezone)
  const key = (window?.toUpperCase() || UPCOMING_RETURN_WINDOWS.NEXT_7_DAYS) as UpcomingReturnWindow
  const from = now
  const today = startOfZonedReportDay(now, zone)
  switch (key) {
    case UPCOMING_RETURN_WINDOWS.TODAY: {
      return { from: now < today ? today : now, toExclusive: addZonedReportDays(today, 1, zone) }
    }
    case UPCOMING_RETURN_WINDOWS.NEXT_24H:
      return { from, toExclusive: new Date(now.getTime() + 24 * 60 * 60 * 1000) }
    case UPCOMING_RETURN_WINDOWS.NEXT_3_DAYS:
      return { from, toExclusive: addZonedReportDays(today, 3, zone) }
    case UPCOMING_RETURN_WINDOWS.NEXT_7_DAYS:
    default:
      return { from, toExclusive: addZonedReportDays(today, 7, zone) }
  }
}

export function percentChange(current: number, previous: number): number | null {
  if (previous === 0) return current === 0 ? 0 : null
  return Math.round(((current - previous) / previous) * 10000) / 100
}
