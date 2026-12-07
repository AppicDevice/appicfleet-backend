/**
 * D071–D074 pure rules — no DB / side effects.
 */
import {
  PROTECTED_CONFIG_KEYS,
  type ConfigScope,
  type FieldType,
  type WorkflowStepMode,
} from '../../constants/configuration.js'

const PROTECTED = new Set<string>(PROTECTED_CONFIG_KEYS)

export function isProtectedConfigKey(key: string): boolean {
  return PROTECTED.has(key.trim())
}

/** Mandatory legal/security rules cannot be disabled (D071). */
export function assertConfigValuesAllowed(values: Record<string, unknown>): string | null {
  for (const key of Object.keys(values)) {
    if (!isProtectedConfigKey(key)) continue
    const value = values[key]
    if (value === false || value === 0 || value === 'false' || value === '0' || value === null) {
      return `Protected configuration key "${key}" cannot be disabled.`
    }
  }
  return null
}

/** Inheritance order: branch → legal entity → organization → country (most specific first). */
export function configScopePriority(scope: ConfigScope): number {
  switch (scope) {
    case 'BRANCH':
      return 4
    case 'LEGAL_ENTITY':
      return 3
    case 'ORGANIZATION':
      return 2
    case 'COUNTRY':
      return 1
    default:
      return 0
  }
}

export function mergeConfigLayers(
  layers: Array<{ scope: ConfigScope; values: Record<string, unknown> }>,
): Record<string, unknown> {
  const ordered = [...layers].sort((a, b) => configScopePriority(a.scope) - configScopePriority(b.scope))
  return ordered.reduce<Record<string, unknown>>((acc, layer) => ({ ...acc, ...layer.values }), {})
}

/** Preview which keys change when applying a candidate overlay (D071 impact preview). */
export function previewConfigImpact(
  current: Record<string, unknown>,
  candidate: Record<string, unknown>,
): Array<{ key: string; from: unknown; to: unknown; protected: boolean }> {
  const keys = new Set([...Object.keys(current), ...Object.keys(candidate)])
  const changes: Array<{ key: string; from: unknown; to: unknown; protected: boolean }> = []
  for (const key of keys) {
    const from = current[key]
    const to = candidate[key]
    if (JSON.stringify(from) === JSON.stringify(to)) continue
    changes.push({ key, from, to, protected: isProtectedConfigKey(key) })
  }
  return changes.sort((a, b) => a.key.localeCompare(b.key))
}

/** Reject field dependency cycles (D073). */
export function hasFieldDependencyCycle(
  fields: Array<{ key: string; dependsOn?: string[] }>,
): boolean {
  const graph = new Map<string, string[]>()
  for (const field of fields) {
    graph.set(field.key, field.dependsOn ?? [])
  }
  const visiting = new Set<string>()
  const visited = new Set<string>()

  function dfs(node: string): boolean {
    if (visiting.has(node)) return true
    if (visited.has(node)) return false
    visiting.add(node)
    for (const next of graph.get(node) ?? []) {
      if (dfs(next)) return true
    }
    visiting.delete(node)
    visited.add(node)
    return false
  }

  for (const key of graph.keys()) {
    if (dfs(key)) return true
  }
  return false
}

export function assertStatutoryFieldsRetained(
  previous: Array<{ key: string; statutory?: boolean }>,
  next: Array<{ key: string; statutory?: boolean }>,
): string | null {
  const nextKeys = new Set(next.map((field) => field.key))
  for (const field of previous) {
    if (field.statutory && !nextKeys.has(field.key)) {
      return `Protected statutory field "${field.key}" cannot be removed.`
    }
  }
  return null
}

/** Safe arithmetic formulas only: numbers, + - * / ( ) and whitespace (D073). */
export function evaluateSafeFormula(expression: string, vars: Record<string, number>): number | null {
  const replaced = expression.replace(/[A-Za-z_][A-Za-z0-9_]*/g, (token) => {
    if (!(token in vars)) throw new Error(`Unknown variable ${token}`)
    return String(vars[token])
  })
  if (!/^[\d\s+\-*/().]+$/.test(replaced)) return null
  // eslint-disable-next-line no-new-func
  const result = Function(`"use strict"; return (${replaced});`)()
  return typeof result === 'number' && Number.isFinite(result) ? result : null
}

export function isSupportedFieldType(value: string): value is FieldType {
  return ['TEXT', 'NUMBER', 'BOOLEAN', 'DATE', 'SELECT', 'MONEY'].includes(value)
}

export function normalizeWorkflowMode(mode: string): WorkflowStepMode | null {
  const upper = mode.toUpperCase()
  if (upper === 'SINGLE' || upper === 'SEQUENTIAL' || upper === 'PARALLEL') return upper
  return null
}

/**
 * Material payload change requires revalidation (D074).
 * Compare stable JSON of business payload hashes/fields.
 */
export function requiresReapproval(previousPayload: unknown, nextPayload: unknown): boolean {
  return JSON.stringify(previousPayload ?? null) !== JSON.stringify(nextPayload ?? null)
}

/** No self-approval (D072 / D074). */
export function isSelfApproval(actorUserId: string, subjectUserId?: string | null): boolean {
  return Boolean(subjectUserId && actorUserId === subjectUserId)
}

export function isGrantExpired(endsAt: Date | undefined | null, now = new Date()): boolean {
  return Boolean(endsAt && endsAt.getTime() <= now.getTime())
}
