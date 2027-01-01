import { FLEET_DEFAULT_TIMEZONE } from '../../../constants/vehicles.js'
import { resolveBranchTimezone } from '../../contracts/contract-timezone.js'
import { formatFleetDate, formatFleetTime, resolveFleetTimezone } from '../../vehicles/fleet-timezone.js'
import { getVehicle } from '../../vehicles/vehicle.service.js'
import type { AccessContext } from '../../../types/access.js'
import { normalizeAssistantInstant } from '../contract-assistant/contract-assistant.mapping.js'

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

export async function assistantTimeZoneForVehicle(
  ctx: AccessContext,
  vehicleId?: string,
  storedTimezone?: string,
): Promise<string> {
  if (storedTimezone?.trim()) return resolveFleetTimezone(storedTimezone)
  if (!vehicleId) return FLEET_DEFAULT_TIMEZONE
  try {
    const vehicle = asRecord(await getVehicle(ctx, vehicleId))
    const branchId = typeof vehicle.branchId === 'string' ? vehicle.branchId : undefined
    return resolveBranchTimezone(branchId)
  } catch {
    return FLEET_DEFAULT_TIMEZONE
  }
}

/** Convert an assistant date-time into a UTC ISO instant in the operational timezone. */
export function assistantInstant(value: string | undefined, timeZone: string): string | undefined {
  if (!value?.trim()) return undefined
  return normalizeAssistantInstant(value, timeZone, { reinterpretUtcClockAsLocal: true })
}

export function formatAssistantInstant(value: string | Date | undefined, timeZone: string): string {
  if (!value) return ''
  const iso = value instanceof Date ? value.toISOString() : value
  const date = formatFleetDate(iso, timeZone)
  const time = formatFleetTime(iso, timeZone)
  if (!date || !time) return iso
  return `${date} ${time} (${timeZone})`
}

export function assistantWallClock(value: string | undefined, timeZone: string): string | undefined {
  if (!value?.trim()) return value
  const raw = value.trim()
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(raw)) return raw
  const formatted = raw.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})/)
  if (formatted && !/[zZ]|[+-]\d{2}:\d{2}$/.test(raw)) return `${formatted[1]}T${formatted[2]}`
  if (/[zZ]$/.test(raw) && formatted) return `${formatted[1]}T${formatted[2]}`
  let iso = raw
  if (/[+-]\d{2}:\d{2}$/.test(raw)) {
    const date = new Date(raw)
    if (Number.isNaN(date.getTime())) return raw
    iso = date.toISOString()
  } else {
    const instant = assistantInstant(raw, timeZone)
    if (!instant) return raw
    iso = instant
  }
  const date = formatFleetDate(iso, timeZone)
  const time = formatFleetTime(iso, timeZone)
  if (!date || !time) return raw
  return `${date}T${time}`
}
