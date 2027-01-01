import { FLEET_DEFAULT_TIMEZONE } from '../../constants/vehicles.js'

export type ZonedParts = {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
  ymd: string
}

export function resolveFleetTimezone(branchTimezone?: string | null): string {
  const value = branchTimezone?.trim()
  if (!value) return FLEET_DEFAULT_TIMEZONE
  try {
    Intl.DateTimeFormat('en-US', { timeZone: value }).format(new Date())
    return value
  } catch {
    return FLEET_DEFAULT_TIMEZONE
  }
}

function parseParts(date: Date, timeZone: string): ZonedParts {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: resolveFleetTimezone(timeZone),
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  })
  const bag: Record<string, string> = {}
  for (const part of fmt.formatToParts(date)) {
    if (part.type !== 'literal') bag[part.type] = part.value
  }
  const year = Number(bag.year)
  const month = Number(bag.month)
  const day = Number(bag.day)
  return {
    year,
    month,
    day,
    hour: Number(bag.hour),
    minute: Number(bag.minute),
    second: Number(bag.second),
    ymd: `${year.toString().padStart(4, '0')}-${month.toString().padStart(2, '0')}-${day
      .toString()
      .padStart(2, '0')}`,
  }
}

export function getZonedYmd(date: Date, timeZone: string): string {
  return parseParts(date, timeZone).ymd
}

/** UTC instant of local midnight for the civil day that contains `date`. */
export function startOfZonedDay(date: Date, timeZone: string): Date {
  return zonedLocalToUtc(getZonedYmd(date, timeZone), '00:00', timeZone)
}

function convertZonedLocal(ymd: string, hm: string, timeZone: string): Date {
  const [year, month, day] = ymd.split('-').map(Number)
  const [hour, minute] = hm.split(':').map(Number)
  if (!year || !month || !day || hour === undefined || minute === undefined) {
    throw new Error('Invalid date or time')
  }
  let utcMillis = Date.UTC(year, month - 1, day, hour, minute, 0)
  for (let i = 0; i < 3; i += 1) {
    const parts = parseParts(new Date(utcMillis), timeZone)
    const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second)
    const desired = Date.UTC(year, month - 1, day, hour, minute, 0)
    utcMillis += desired - asUtc
  }
  return new Date(utcMillis)
}

export type ZonedLocalInspection =
  | { status: 'valid'; instant: Date }
  | { status: 'invalid' }
  | { status: 'ambiguous'; earlier: Date; later: Date }

/** Detect skipped and repeated local times around daylight-saving changes. */
export function inspectZonedLocal(ymd: string, hm: string, timeZone: string): ZonedLocalInspection {
  let converted: Date
  try {
    converted = convertZonedLocal(ymd, hm, timeZone)
  } catch {
    return { status: 'invalid' }
  }
  const [hour, minute] = hm.split(':').map(Number)
  const parts = parseParts(converted, timeZone)
  if (parts.ymd !== ymd || parts.hour !== hour || parts.minute !== minute) {
    return { status: 'invalid' }
  }
  const matches: Date[] = [converted]
  for (const delta of [-3_600_000, 3_600_000, -7_200_000, 7_200_000]) {
    const candidate = new Date(converted.getTime() + delta)
    const candidateParts = parseParts(candidate, timeZone)
    if (
      candidateParts.ymd === ymd &&
      candidateParts.hour === hour &&
      candidateParts.minute === minute &&
      !matches.some((row) => row.getTime() === candidate.getTime())
    ) {
      matches.push(candidate)
    }
  }
  if (matches.length > 1) {
    matches.sort((a, b) => a.getTime() - b.getTime())
    return { status: 'ambiguous', earlier: matches[0]!, later: matches[matches.length - 1]! }
  }
  return { status: 'valid', instant: converted }
}

/**
 * Convert YYYY-MM-DD + HH:mm in `timeZone` to a UTC Date.
 * Skipped DST local times throw. Repeated local times use the earlier occurrence.
 */
export function zonedLocalToUtc(ymd: string, hm: string, timeZone: string): Date {
  const inspected = inspectZonedLocal(ymd, hm, timeZone)
  if (inspected.status === 'invalid') {
    throw new Error('That local time does not exist in this timezone because of a daylight-saving change.')
  }
  if (inspected.status === 'ambiguous') return inspected.earlier
  return inspected.instant
}

/** Keep the same civil clock when the applicable IANA zone changes. */
export function reclockWallTime(iso: string, fromZone: string, toZone: string): string {
  if (resolveFleetTimezone(fromZone) === resolveFleetTimezone(toZone)) {
    const instant = new Date(iso)
    return Number.isNaN(instant.getTime()) ? iso : instant.toISOString()
  }
  const date = formatFleetDate(iso, fromZone)
  const time = formatFleetTime(iso, fromZone)
  if (!date || !time) return iso
  return zonedLocalToUtc(date, time, toZone).toISOString()
}

/** Calendar date that must not shift with timezone. Date-only strings stay unchanged. */
export function formatFleetDateOnly(value?: Date | string | null): string | undefined {
  if (!value) return undefined
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed
  }
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return undefined
  return date.toISOString().slice(0, 10)
}

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

/** Civil date in the fleet timezone, e.g. 2026-12-16. Date-only strings stay unchanged. */
export function formatFleetDate(value?: Date | string | null, timeZone = FLEET_DEFAULT_TIMEZONE): string | undefined {
  if (!value) return undefined
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed
  }
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return undefined
  const parts = parseParts(date, timeZone)
  return `${parts.year.toString().padStart(4, '0')}-${pad2(parts.month)}-${pad2(parts.day)}`
}

/** Local clock time in the fleet timezone, e.g. 18:40. */
export function formatFleetTime(
  value?: Date | string | null,
  timeZone = FLEET_DEFAULT_TIMEZONE,
  withSeconds = false,
): string | undefined {
  if (!value) return undefined
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return undefined
  const parts = parseParts(date, timeZone)
  return withSeconds
    ? `${pad2(parts.hour)}:${pad2(parts.minute)}:${pad2(parts.second)}`
    : `${pad2(parts.hour)}:${pad2(parts.minute)}`
}

export function addCalendarDays(ymd: string, days: number): string {
  const [year, month, day] = ymd.split('-').map(Number)
  const dt = new Date(Date.UTC(year!, month! - 1, day! + days))
  return `${dt.getUTCFullYear().toString().padStart(4, '0')}-${(dt.getUTCMonth() + 1)
    .toString()
    .padStart(2, '0')}-${dt.getUTCDate().toString().padStart(2, '0')}`
}
