import { env } from '../../../config/env.js'
import type { AccessContext, RequestMeta } from '../../../types/access.js'
import { conflict, invalidField } from '../../../utils/httpErrors.js'
import { resolveVehicleOrganization } from '../../vehicles/vehicle-access.js'
import { createChatCompletion, isOpenAiConfigured, type OpenAiChatMessage } from '../openai.client.js'
import {
  isReadTool,
  parseFleetAssistantModel,
  type FleetAssistantWriteTool,
} from './fleet-assistant.model.js'
import { fleetAssistantKnowledgeText, relatedToolsForQuestion } from './fleet-assistant.knowledge.js'
import { buildFleetAssistantContext, FLEET_ASSISTANT_SYSTEM_PROMPT } from './fleet-assistant.prompt.js'
import { fleetAssistantOffTopicReply, isFleetAssistantOffTopic } from './fleet-assistant.scope.js'
import { executeFleetAssistantRead, executeFleetAssistantWrite } from './fleet-assistant.tools.js'
import {
  buildFleetAssistantForm,
  detectFleetAssistantFormIntent,
  normalizeFleetAssistantFormValues,
  summarizeFleetAssistantForm,
  type FleetAssistantPendingForm,
} from './fleet-assistant.forms.js'
import { validateFleetAssistantWrite } from './fleet-assistant.writes.js'

export type FleetAssistantChatMessage = { role: 'user' | 'assistant'; content: string }

export type FleetAssistantPendingWrite = {
  name: FleetAssistantWriteTool
  arguments: Record<string, unknown>
  summary: string
}

export type FleetAssistantTurnResult = {
  reply: string
  pendingWrite: FleetAssistantPendingWrite | null
  pendingForm: FleetAssistantPendingForm | null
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
    confirmWrite?: { name: FleetAssistantWriteTool; arguments: Record<string, unknown> }
    submitForm?: { name: FleetAssistantWriteTool; values: Record<string, unknown> }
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

  if (!input.confirmWrite && !input.submitForm && isFleetAssistantOffTopic(input.messages)) {
    return { reply: fleetAssistantOffTopicReply(locale), pendingWrite: null, pendingForm: null }
  }

  if (input.submitForm) {
    const values = normalizeFleetAssistantFormValues(input.submitForm.name, input.submitForm.values)
    const checked = await validateFleetAssistantWrite(ctx, organizationId, input.submitForm.name, values)
    if (!checked.ok) {
      return {
        reply: checked.error,
        pendingWrite: null,
        pendingForm: await buildFleetAssistantForm(
          ctx,
          organizationId,
          input.submitForm.name,
          input.submitForm.values,
          checked.error,
        ),
      }
    }
    const form = await buildFleetAssistantForm(ctx, organizationId, input.submitForm.name, input.submitForm.values)
    const summary = summarizeFleetAssistantForm(input.submitForm.name, values, form.fields)
    return {
      reply:
        locale === 'ar'
          ? 'راجع هذه التفاصيل. أكّد لحفظ السجل.'
          : 'Please review these details. Confirm to save the record.',
      pendingWrite: {
        name: input.submitForm.name,
        arguments: values,
        summary,
      },
      pendingForm: null,
    }
  }

  if (input.confirmWrite) {
    const written = await executeFleetAssistantWrite(
      ctx,
      meta,
      input.confirmWrite.name,
      input.confirmWrite.arguments,
      organizationId,
    )
    const reply = await completeReply({
      organizationId,
      locale,
      messages: input.messages,
      extra: written.ok
        ? `The confirmed write succeeded. Result: ${JSON.stringify(written.data)}`
        : `The confirmed write failed: ${written.error}`,
    })
    return { reply, pendingWrite: null, pendingForm: null }
  }

  const lastUser = [...input.messages].reverse().find((row) => row.role === 'user')?.content ?? ''
  const formIntent = detectFleetAssistantFormIntent(lastUser)
  if (formIntent) {
    const form = await buildFleetAssistantForm(ctx, organizationId, formIntent)
    return {
      reply:
        locale === 'ar'
          ? 'املأ الحقول أدناه ثم تابع.'
          : 'Fill in the fields below, then continue.',
      pendingWrite: null,
      pendingForm: form,
    }
  }

  const snapshot = await executeFleetAssistantRead(ctx, organizationId, 'fleet_snapshot', {})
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

  while (true) {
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
        pendingForm: null,
      }
    }

    if (turn.action === 'collect_form' && turn.form?.name) {
      const form = await buildFleetAssistantForm(ctx, organizationId, turn.form.name, turn.form.values ?? {})
      return {
        reply:
          turn.reply?.trim() ||
          (locale === 'ar' ? 'املأ الحقول أدناه ثم تابع.' : 'Fill in the fields below, then continue.'),
        pendingWrite: null,
        pendingForm: form,
      }
    }

    const reply = turn.reply?.trim() || 'I could not form a reply. Please try again.'
    if (reply.startsWith('{') && /"action"\s*:/.test(reply)) {
      return {
        reply: 'I could not complete that lookup. Please ask again.',
        pendingWrite: null,
        pendingForm: null,
      }
    }
    return { reply, pendingWrite: null, pendingForm: null }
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
