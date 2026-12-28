import { env } from '../../../config/env.js'
import type { AccessContext, RequestMeta } from '../../../types/access.js'
import { conflict, invalidField } from '../../../utils/httpErrors.js'
import { resolveVehicleOrganization } from '../../vehicles/vehicle-access.js'
import { createChatCompletion, isOpenAiConfigured, type OpenAiChatMessage } from '../openai.client.js'
import { isReadTool, parseFleetAssistantModel } from './fleet-assistant.model.js'
import { fleetAssistantKnowledgeText, relatedToolsForQuestion } from './fleet-assistant.knowledge.js'
import { buildFleetAssistantContext, FLEET_ASSISTANT_SYSTEM_PROMPT } from './fleet-assistant.prompt.js'
import { fleetAssistantOffTopicReply, isFleetAssistantOffTopic } from './fleet-assistant.scope.js'
import { executeFleetAssistantRead, executeFleetAssistantWrite } from './fleet-assistant.tools.js'

const MAX_TOOL_ROUNDS = 5

export type FleetAssistantChatMessage = { role: 'user' | 'assistant'; content: string }

export type FleetAssistantPendingWrite = {
  name: 'update_customer' | 'update_vehicle'
  arguments: Record<string, unknown>
  summary: string
}

export type FleetAssistantTurnResult = {
  reply: string
  pendingWrite: FleetAssistantPendingWrite | null
}

export function fleetAssistantStatus() {
  const configured = isOpenAiConfigured()
  return {
    configured,
    model: configured ? env.openaiModel || process.env.OPENAI_MODEL || 'gpt-4o' : null,
  }
}

export async function runFleetAssistantTurn(
  ctx: AccessContext,
  meta: RequestMeta,
  input: {
    organizationId?: string
    locale?: string
    messages: FleetAssistantChatMessage[]
    confirmWrite?: { name: 'update_customer' | 'update_vehicle'; arguments: Record<string, unknown> }
  },
): Promise<FleetAssistantTurnResult> {
  if (!isOpenAiConfigured()) {
    throw conflict('OpenAI is not configured. Set OPENAI_API_KEY on the API server.')
  }
  if (!input.messages.length) {
    throw invalidField('messages', 'Send at least one user message.')
  }

  const organizationId = resolveVehicleOrganization(ctx, input.organizationId)
  const locale = input.locale === 'ar' ? 'ar' : 'en'

  if (!input.confirmWrite && isFleetAssistantOffTopic(input.messages)) {
    return { reply: fleetAssistantOffTopicReply(locale), pendingWrite: null }
  }

  if (input.confirmWrite) {
    const written = await executeFleetAssistantWrite(
      ctx,
      meta,
      input.confirmWrite.name,
      input.confirmWrite.arguments,
    )
    const reply = await completeReply({
      organizationId,
      locale,
      messages: input.messages,
      extra: written.ok
        ? `The confirmed write succeeded. Result: ${JSON.stringify(written.data)}`
        : `The confirmed write failed: ${written.error}`,
    })
    return { reply, pendingWrite: null }
  }

  const snapshot = await executeFleetAssistantRead(ctx, organizationId, 'fleet_snapshot', {})
  const lastUser = [...input.messages].reverse().find((row) => row.role === 'user')?.content ?? ''
  const prefetchNames = relatedToolsForQuestion(lastUser).filter(isReadTool)
  const prefetched = await Promise.all(
    prefetchNames.map(async (name) => ({
      name,
      ...(await executeFleetAssistantRead(
        ctx,
        organizationId,
        name,
        name === 'module_guide' ? {} : {},
      )),
    })),
  )
  const messages: OpenAiChatMessage[] = [
    { role: 'system', content: FLEET_ASSISTANT_SYSTEM_PROMPT },
    {
      role: 'system',
      content: buildFleetAssistantContext({
        organizationId,
        locale,
        nowIso: new Date().toISOString(),
      }),
    },
    {
      role: 'system',
      content: `Module guide for this console:\n${fleetAssistantKnowledgeText()}`,
    },
    {
      role: 'system',
      content: `Live organization snapshot (complete counts, organization-scoped):\n${JSON.stringify(snapshot)}`,
    },
    ...(prefetched.length
      ? [
          {
            role: 'system' as const,
            content: `Prefetched lookups for this question (trusted, organization-scoped):\n${JSON.stringify(prefetched)}`,
          },
        ]
      : []),
    ...input.messages.map((row) => ({ role: row.role, content: row.content })),
  ]

  for (let round = 0; round < MAX_TOOL_ROUNDS; round += 1) {
    const content = await createChatCompletion({
      messages,
      temperature: 0.2,
      responseFormat: 'json_object',
    })
    const turn = parseFleetAssistantModel(content)

    if (turn.action === 'tools' && turn.tools?.length) {
      const results = []
      for (const tool of turn.tools) {
        results.push({
          name: tool.name,
          ...(await executeFleetAssistantRead(ctx, organizationId, tool.name, tool.args ?? {})),
        })
      }
      messages.push({ role: 'assistant', content })
      messages.push({
        role: 'user',
        content: `Tool results (trusted, organization-scoped):\n${JSON.stringify(results)}`,
      })
      continue
    }

    if (turn.action === 'propose_write' && turn.write) {
      return {
        reply: turn.reply?.trim() || turn.write.summary,
        pendingWrite: {
          name: turn.write.name,
          arguments: turn.write.args,
          summary: turn.write.summary,
        },
      }
    }

    const reply = turn.reply?.trim() || 'I could not form a reply. Please try again.'
    if (reply.startsWith('{') && /"action"\s*:/.test(reply)) {
      return {
        reply: 'I could not complete that lookup. Please ask again.',
        pendingWrite: null,
      }
    }
    return { reply, pendingWrite: null }
  }

  return {
    reply: 'I reached the lookup limit. Ask a narrower question about one module, record, or invoice.',
    pendingWrite: null,
  }
}

async function completeReply(input: {
  organizationId: string
  locale: 'en' | 'ar'
  messages: FleetAssistantChatMessage[]
  extra: string
}): Promise<string> {
  const content = await createChatCompletion({
    temperature: 0.2,
    responseFormat: 'json_object',
    messages: [
      { role: 'system', content: FLEET_ASSISTANT_SYSTEM_PROMPT },
      {
        role: 'system',
        content: buildFleetAssistantContext({
          organizationId: input.organizationId,
          locale: input.locale,
          nowIso: new Date().toISOString(),
        }),
      },
      ...input.messages.map((row) => ({ role: row.role, content: row.content })),
      { role: 'user', content: input.extra },
    ],
  })
  const turn = parseFleetAssistantModel(content)
  return turn.reply?.trim() || input.extra
}
