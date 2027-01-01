import { z } from 'zod'
import { FLEET_ASSISTANT_MODULE_TOOLS } from './fleet-assistant.modules.js'

export const FLEET_ASSISTANT_READ_TOOLS = [
  'search_vehicles',
  'get_vehicle',
  'search_customers',
  'get_customer',
  'search_contracts',
  'get_contract',
  'search_bookings',
  'get_booking',
  'search_invoices',
  'get_invoice',
  'search_fines',
  'get_fine',
  'latest_salik',
  'latest_rta',
  'dashboard_overview',
  'diagnose_fleet',
  'fleet_snapshot',
  'validate_write',
  ...FLEET_ASSISTANT_MODULE_TOOLS,
] as const

export const FLEET_ASSISTANT_WRITE_TOOLS = [
  'create_customer',
  'update_customer',
  'create_vehicle',
  'update_vehicle',
  'create_booking',
  'update_booking',
  'confirm_booking',
  'cancel_booking',
  'create_contract',
  'create_employee',
  'update_employee',
  'create_invoice',
  'create_payment',
  'create_vendor',
  'create_expense',
  'create_work_order',
  'create_addon',
] as const

export type FleetAssistantReadTool = (typeof FLEET_ASSISTANT_READ_TOOLS)[number]
export type FleetAssistantWriteTool = (typeof FLEET_ASSISTANT_WRITE_TOOLS)[number]

const readToolSchema = z.enum(FLEET_ASSISTANT_READ_TOOLS)
const writeToolSchema = z.enum(FLEET_ASSISTANT_WRITE_TOOLS)

const modelTurnSchema = z.object({
  action: z.enum(['tools', 'reply', 'propose_write', 'collect_form']),
  reply: z.string().optional(),
  tools: z
    .array(
      z.object({
        name: readToolSchema,
        args: z.record(z.string(), z.unknown()).optional(),
      }),
    )
    .optional(),
  write: z
    .object({
      name: writeToolSchema,
      args: z.record(z.string(), z.unknown()),
      summary: z.string().trim().min(1).max(2500),
    })
    .optional(),
  form: z
    .object({
      name: writeToolSchema,
      values: z.record(z.string(), z.unknown()).optional(),
    })
    .optional(),
})

export type FleetAssistantModelTurn = z.infer<typeof modelTurnSchema>

export function isReadTool(name: string): name is FleetAssistantReadTool {
  return (FLEET_ASSISTANT_READ_TOOLS as readonly string[]).includes(name)
}

export function isWriteTool(name: string): name is FleetAssistantWriteTool {
  return (FLEET_ASSISTANT_WRITE_TOOLS as readonly string[]).includes(name)
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function toolCall(name: string, args: unknown) {
  return {
    action: 'tools' as const,
    tools: [{ name: name as FleetAssistantReadTool, args: asRecord(args) }],
  }
}

/** Accept the documented turn JSON, or a shorthand tool call the model sometimes emits. */
function coerceModelTurn(value: unknown): FleetAssistantModelTurn | null {
  const record = asRecord(value)
  const parsed = modelTurnSchema.safeParse(record)
  if (parsed.success) return parsed.data

  const action = typeof record.action === 'string' ? record.action : ''
  if (isReadTool(action)) return toolCall(action, record.args)

  const name = typeof record.name === 'string' ? record.name : ''
  if (isReadTool(name)) return toolCall(name, record.args)

  if (Array.isArray(record.tools)) {
    const tools = modelTurnSchema.safeParse({ action: 'tools', tools: record.tools })
    if (tools.success) return tools.data
  }

  if (action === 'collect_form' && record.form) {
    const form = modelTurnSchema.safeParse({
      action: 'collect_form',
      form: record.form,
      reply: typeof record.reply === 'string' ? record.reply : undefined,
    })
    if (form.success) return form.data
  }
  return null
}

function extractJsonObject(content: string): unknown {
  const trimmed = content.trim()
  try {
    return JSON.parse(trimmed)
  } catch {
    const start = trimmed.indexOf('{')
    const end = trimmed.lastIndexOf('}')
    if (start >= 0 && end > start) return JSON.parse(trimmed.slice(start, end + 1))
    throw new Error('No JSON object')
  }
}

/** Model JSON, or a plain reply if the payload is not the expected object. */
export function parseFleetAssistantModel(content: string): FleetAssistantModelTurn {
  try {
    const coerced = coerceModelTurn(extractJsonObject(content))
    if (coerced) return coerced
  } catch {
    // Fall through to a plain-text reply.
  }
  const reply = content.trim()
  if (reply.startsWith('{') && /"action"\s*:/.test(reply)) {
    return { action: 'reply', reply: 'I could not complete that lookup. Please ask again.' }
  }
  return { action: 'reply', reply: reply || 'I could not read that response.' }
}
