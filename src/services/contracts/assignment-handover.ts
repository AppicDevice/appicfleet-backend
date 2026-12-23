/**
 * Original and replacement assignments share the same handover fields.
 * Creation readings stay on the first assignment; later hops never rewrite them.
 */

export type AssignmentHandover = {
  kmOut?: number
  fuelOut?: number
  handoverAt?: Date
  condition?: string
  inspectionNotes?: string
}

export type AssignmentHandoverSource = {
  id?: string
  assignmentType?: string | null
  startsAt?: Date | string | null
  kmOut?: number | null
  kmIn?: number | null
  fuelOut?: number | null
  fuelIn?: number | null
  handoverAt?: Date | string | null
  condition?: string | null
  inspectionNotes?: string | null
}

function textOf(value: unknown): string | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed || undefined
}

export function parseHandoverNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim().replace(/,/g, '')
  if (!trimmed) return undefined
  const parsed = Number(trimmed)
  return Number.isFinite(parsed) ? parsed : undefined
}

function firstNumber(...values: unknown[]): number | undefined {
  for (const value of values) {
    const parsed = parseHandoverNumber(value)
    if (parsed != null) return parsed
  }
  return undefined
}

function firstText(...values: unknown[]): string | undefined {
  for (const value of values) {
    const parsed = textOf(value)
    if (parsed) return parsed
  }
  return undefined
}

function asDate(value: Date | string | null | undefined): Date | undefined {
  if (!value) return undefined
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(date.getTime()) ? undefined : date
}

export function isHoldAssignment(row: { assignmentType?: string | null }): boolean {
  return String(row.assignmentType ?? '').toUpperCase() === 'HOLD'
}

/** First rental window on the contract. HOLD rows are never the original handover. */
export function originalContractAssignment<T extends AssignmentHandoverSource & { sourceAssignmentId?: string | null }>(
  rows: readonly T[],
): T | undefined {
  return [...rows]
    .filter((row) => !isHoldAssignment(row))
    .sort((left, right) => {
      const leftAt = asDate(left.startsAt)?.getTime() ?? 0
      const rightAt = asDate(right.startsAt)?.getTime() ?? 0
      return leftAt - rightAt
    })[0]
}

export function isOriginalContractAssignment(row: AssignmentHandoverSource & { sourceAssignmentId?: string | null }): boolean {
  const type = String(row.assignmentType ?? 'CONTRACT').toUpperCase()
  return !isHoldAssignment(row) && type !== 'REPLACEMENT' && type !== 'RESTORATION' && !row.sourceAssignmentId
}

/**
 * Readings entered on the contract form / official handover.
 * Form keys are `mileage` and `fuel`; PDFs also look at kmOut / fuelPercent.
 */
export function originalHandoverFromDetails(
  details: Record<string, unknown> | undefined,
  extras?: {
    startsAt?: Date | string | null
    notes?: string | null
    condition?: string | null
    mileageKm?: number | null
    fuelPercent?: number | null
    occurredAt?: Date | string | null
    handoverNotes?: string | null
  },
): AssignmentHandover {
  const source = details ?? {}
  const kmOut = firstNumber(extras?.mileageKm, source.mileage, source.kmOut, source.odometer, source.mileageKm)
  const fuelOut = firstNumber(extras?.fuelPercent, source.fuel, source.fuelPercent, source.fuelLevel)
  const condition = firstText(
    extras?.condition,
    source.condition,
    source.vehicleCondition,
    source.handoverCondition,
  )
  const inspectionNotes = firstText(
    extras?.handoverNotes,
    source.handoverNotes,
    source.conditionNotes,
    extras?.notes,
  )
  const handoverAt = asDate(extras?.occurredAt) ?? asDate(extras?.startsAt)
  return {
    ...(kmOut != null ? { kmOut } : {}),
    ...(fuelOut != null ? { fuelOut } : {}),
    ...(handoverAt ? { handoverAt } : {}),
    ...(condition ? { condition } : {}),
    ...(inspectionNotes ? { inspectionNotes } : {}),
  }
}

/** Keep original form readings addressable by both form keys and PDF keys. Pricing is untouched. */
export function withOriginalHandoverAliases(
  details: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  if (!details) return details
  const handover = originalHandoverFromDetails(details)
  return {
    ...details,
    ...(handover.kmOut != null
      ? { mileage: String(handover.kmOut), kmOut: String(handover.kmOut) }
      : {}),
    ...(handover.fuelOut != null
      ? { fuel: String(handover.fuelOut), fuelPercent: String(handover.fuelOut) }
      : {}),
  }
}

export function assignmentHandoverInsert(handover: AssignmentHandover): AssignmentHandover {
  return {
    ...(handover.kmOut != null ? { kmOut: handover.kmOut } : {}),
    ...(handover.fuelOut != null ? { fuelOut: handover.fuelOut } : {}),
    ...(handover.handoverAt ? { handoverAt: handover.handoverAt } : {}),
    ...(handover.condition ? { condition: handover.condition } : {}),
    ...(handover.inspectionNotes ? { inspectionNotes: handover.inspectionNotes } : {}),
  }
}

/** Fill only empty handover fields. Existing KM-out / fuel-out stay frozen. */
export function missingAssignmentHandoverPatch(
  assignment: AssignmentHandoverSource,
  handover: AssignmentHandover,
): AssignmentHandover {
  const patch: AssignmentHandover = {}
  if (assignment.kmOut == null && handover.kmOut != null) patch.kmOut = handover.kmOut
  if (assignment.fuelOut == null && handover.fuelOut != null) patch.fuelOut = handover.fuelOut
  if (!assignment.handoverAt && handover.handoverAt) patch.handoverAt = handover.handoverAt
  if (!textOf(assignment.condition) && handover.condition) patch.condition = handover.condition
  if (!textOf(assignment.inspectionNotes) && handover.inspectionNotes) {
    patch.inspectionNotes = handover.inspectionNotes
  }
  return patch
}

export function handoverPatchIsEmpty(patch: AssignmentHandover): boolean {
  return (
    patch.kmOut == null &&
    patch.fuelOut == null &&
    !patch.handoverAt &&
    !patch.condition &&
    !patch.inspectionNotes
  )
}

export function assignmentPdfHandoverFallbacks(input: {
  assignment?: AssignmentHandoverSource | null
  details?: Record<string, unknown>
  handoverMileageKm?: number | null
  handoverFuelPercent?: number | null
  allowOriginalDetails?: boolean
}): { kmOut?: string; fuelOut?: string } {
  const assignment = input.assignment
  const detailsHandover = input.allowOriginalDetails
    ? originalHandoverFromDetails(input.details, {
        mileageKm: input.handoverMileageKm,
        fuelPercent: input.handoverFuelPercent,
      })
    : {}
  const kmOut =
    assignment?.kmOut != null
      ? String(assignment.kmOut)
      : detailsHandover.kmOut != null
        ? String(detailsHandover.kmOut)
        : input.handoverMileageKm != null
          ? String(input.handoverMileageKm)
          : undefined
  const fuelOut =
    assignment?.fuelOut != null
      ? String(assignment.fuelOut)
      : detailsHandover.fuelOut != null
        ? String(detailsHandover.fuelOut)
        : input.handoverFuelPercent != null
          ? String(input.handoverFuelPercent)
          : undefined
  return {
    ...(kmOut ? { kmOut } : {}),
    ...(fuelOut ? { fuelOut } : {}),
  }
}
