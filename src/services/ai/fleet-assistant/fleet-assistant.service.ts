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
import { getContract } from '../../contracts/contract.service.js'
import { getBooking } from '../../bookings/booking.service.js'
import { formatAssistantInstant } from './fleet-assistant.time.js'
import { FLEET_DEFAULT_TIMEZONE } from '../../../constants/vehicles.js'
import { executeFleetAssistantRead, executeFleetAssistantWrite } from './fleet-assistant.tools.js'
import {
  buildFleetAssistantForm,
  detectFleetAssistantFormIntent,
  extractFleetAssistantFormHints,
  normalizeFleetAssistantFormValues,
  resolveFleetAssistantFormHints,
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
    if (input.submitForm.name === 'cancel_booking') {
      return cancelBookingPreview(locale, values, checked)
    }
    if (input.submitForm.name === 'confirm_booking') {
      return confirmBookingPreview(locale, values, checked)
    }
    const form = await buildFleetAssistantForm(ctx, organizationId, input.submitForm.name, input.submitForm.values)
    const payload = asRecord(asRecord(checked.data).payload)
    const clock = previewClock(payload)
    const summary = [
      summarizeFleetAssistantForm(
        input.submitForm.name,
        {
          ...values,
          ...(clock.startsAt ? { startsAt: clock.startsAt } : {}),
          ...(clock.endsAt ? { endsAt: clock.endsAt } : {}),
          ...(clock.scheduledAt ? { scheduledAt: clock.scheduledAt } : {}),
        },
        form.fields,
      ),
      typeof payload.status === 'string' ? `Status: ${payload.status}` : '',
      clock.timezone ? `Timezone: ${clock.timezone}` : '',
      typeof payload.note === 'string' ? payload.note : '',
    ]
      .filter(Boolean)
      .join('\n')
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
    return {
      reply: await confirmedWriteReply(ctx, locale, input.confirmWrite.name, written),
      pendingWrite: null,
      pendingForm: null,
    }
  }

  const lastUser = [...input.messages].reverse().find((row) => row.role === 'user')?.content ?? ''
  const formIntent = detectFleetAssistantFormIntent(lastUser)
  if (formIntent) {
    const hints = extractFleetAssistantFormHints(lastUser, formIntent)
    let values = hints
    try {
      values = await resolveFleetAssistantFormHints(ctx, organizationId, formIntent, hints)
    } catch {
      values = hints
    }
    if ((formIntent === 'cancel_booking' || formIntent === 'confirm_booking') && typeof values.id === 'string' && values.id) {
      const checked = await validateFleetAssistantWrite(ctx, organizationId, formIntent, values)
      if (checked.ok) {
        return formIntent === 'cancel_booking'
          ? cancelBookingPreview(locale, values, checked)
          : confirmBookingPreview(locale, values, checked)
      }
      const form = await buildFleetAssistantForm(ctx, organizationId, formIntent, values, checked.error)
      return {
        reply: checked.error,
        pendingWrite: null,
        pendingForm: form,
      }
    }
    const form = await buildFleetAssistantForm(ctx, organizationId, formIntent, values)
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
      const checked = await validateFleetAssistantWrite(ctx, organizationId, turn.write.name, turn.write.args)
      if (!checked.ok) {
        return {
          reply: checked.error,
          pendingWrite: null,
          pendingForm: await buildFleetAssistantForm(
            ctx,
            organizationId,
            turn.write.name,
            turn.write.args,
            checked.error,
          ),
        }
      }
      if (turn.write.name === 'cancel_booking') {
        return cancelBookingPreview(locale, turn.write.args, checked)
      }
      if (turn.write.name === 'confirm_booking') {
        return confirmBookingPreview(locale, turn.write.args, checked)
      }
      const payload = asRecord(asRecord(checked.data).payload)
      const clock = previewClock(payload)
      const summaryParts = [
        turn.write.summary,
        clock.startsAt ? `Pickup: ${clock.startsAt}` : '',
        clock.endsAt ? `Return: ${clock.endsAt}` : '',
        clock.scheduledAt ? `Scheduled: ${clock.scheduledAt}` : '',
        clock.timezone ? `Timezone: ${clock.timezone}` : '',
        typeof payload.status === 'string' ? `Status: ${payload.status}` : '',
        typeof payload.note === 'string' ? payload.note : '',
      ].filter(Boolean)
      return {
        reply: turn.reply?.trim() || summaryParts.join('\n'),
        pendingWrite: {
          name: turn.write.name,
          arguments: turn.write.args,
          summary: summaryParts.join('\n'),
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

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function previewClock(payload: Record<string, unknown>) {
  const after = asRecord(payload.after)
  const pick = (key: string) => {
    if (typeof payload[key] === 'string') return payload[key]
    if (typeof after[key] === 'string') return after[key]
    return undefined
  }
  return {
    startsAt: pick('startsAt'),
    endsAt: pick('endsAt'),
    scheduledAt: pick('scheduledAt'),
    timezone: pick('timezone'),
  }
}

function confirmBookingPreview(
  locale: 'en' | 'ar',
  values: Record<string, unknown>,
  checked: { ok: true; data: unknown } | { ok: false; error: string },
): FleetAssistantTurnResult {
  const payload = checked.ok ? asRecord(asRecord(checked.data).payload) : {}
  const id = typeof payload.id === 'string' ? payload.id : typeof values.id === 'string' ? values.id : ''
  const bookingNumber = typeof payload.bookingNumber === 'string' ? payload.bookingNumber : ''
  const lines = [
    bookingNumber ? `Booking: ${bookingNumber}` : id ? `Booking: ${id}` : '',
    typeof payload.status === 'string' ? `Status: ${payload.status}` : '',
    typeof payload.vehiclePlate === 'string' && payload.vehiclePlate ? `Vehicle: ${payload.vehiclePlate}` : '',
    typeof payload.startsAt === 'string' ? `Pickup: ${payload.startsAt}` : '',
    typeof payload.endsAt === 'string' ? `Return: ${payload.endsAt}` : '',
    typeof payload.timezone === 'string' ? `Timezone: ${payload.timezone}` : '',
    typeof payload.note === 'string' ? payload.note : '',
  ].filter(Boolean)
  return {
    reply:
      locale === 'ar'
        ? 'راجع تأكيد هذا الحجز. أكّد فقط إذا كنت تريد تأكيده.'
        : 'Please review this booking confirmation. Confirm only if you want to confirm the booking.',
    pendingWrite: {
      name: 'confirm_booking',
      arguments: { id },
      summary: `Confirm booking\n${lines.join('\n')}`,
    },
    pendingForm: null,
  }
}

function cancelBookingPreview(
  locale: 'en' | 'ar',
  values: Record<string, unknown>,
  checked: { ok: true; data: unknown } | { ok: false; error: string },
): FleetAssistantTurnResult {
  const payload = checked.ok ? asRecord(asRecord(checked.data).payload) : {}
  const id = typeof payload.id === 'string' ? payload.id : typeof values.id === 'string' ? values.id : ''
  const reason =
    typeof payload.reason === 'string'
      ? payload.reason
      : typeof values.reason === 'string'
        ? values.reason
        : 'Cancelled from the fleet assistant'
  const bookingNumber = typeof payload.bookingNumber === 'string' ? payload.bookingNumber : ''
  const lines = [
    bookingNumber ? `Booking: ${bookingNumber}` : id ? `Booking: ${id}` : '',
    typeof payload.status === 'string' ? `Status: ${payload.status}` : '',
    typeof payload.vehiclePlate === 'string' && payload.vehiclePlate ? `Vehicle: ${payload.vehiclePlate}` : '',
    typeof payload.startsAt === 'string' ? `Pickup: ${payload.startsAt}` : '',
    typeof payload.endsAt === 'string' ? `Return: ${payload.endsAt}` : '',
    typeof payload.timezone === 'string' ? `Timezone: ${payload.timezone}` : '',
    `Reason: ${reason}`,
  ].filter(Boolean)
  return {
    reply:
      locale === 'ar'
        ? 'راجع إلغاء هذا الحجز. أكّد فقط إذا كنت تريد الإلغاء.'
        : 'Please review this booking cancellation. Confirm only if you want to cancel it.',
    pendingWrite: {
      name: 'cancel_booking',
      arguments: { id, reason },
      summary: `Cancel booking\n${lines.join('\n')}`,
    },
    pendingForm: null,
  }
}

async function confirmedWriteReply(
  ctx: AccessContext,
  locale: 'en' | 'ar',
  name: FleetAssistantWriteTool,
  written: { ok: true; data: unknown } | { ok: false; error: string },
): Promise<string> {
  if (!written.ok) {
    if (name === 'cancel_booking') {
      return locale === 'ar' ? `لم يتم إلغاء الحجز. ${written.error}` : `The booking was not cancelled. ${written.error}`
    }
    if (name === 'confirm_booking') {
      return locale === 'ar' ? `لم يتم تأكيد الحجز. ${written.error}` : `The booking was not confirmed. ${written.error}`
    }
    return locale === 'ar' ? `لم يتم حفظ السجل. ${written.error}` : `The record was not saved. ${written.error}`
  }
  const data = asRecord(written.data)
  if (name === 'confirm_booking') {
    const id = typeof data.id === 'string' ? data.id : ''
    const number = typeof data.bookingNumber === 'string' ? data.bookingNumber : ''
    if (!id || String(data.status ?? '').toLowerCase() !== 'confirmed') {
      return locale === 'ar' ? 'لم يتم تأكيد الحجز.' : 'The booking was not confirmed.'
    }
    return locale === 'ar'
      ? `تم تأكيد الحجز ${number || id} وتم حجز المركبة لهذه الفترة.`
      : `Booking ${number || id} was confirmed and the vehicle is reserved for this window.`
  }
  if (name === 'cancel_booking') {
    const id = typeof data.id === 'string' ? data.id : ''
    const number = typeof data.bookingNumber === 'string' ? data.bookingNumber : ''
    if (!id || String(data.status ?? '').toLowerCase() !== 'cancelled') {
      return locale === 'ar' ? 'لم يتم إلغاء الحجز.' : 'The booking was not cancelled.'
    }
    return locale === 'ar'
      ? `تم إلغاء الحجز ${number || id} وتم تحرير نافذة الحجز.`
      : `Booking ${number || id} was cancelled and its reservation window was released.`
  }
  if (name === 'create_contract') {
    const id = typeof data.id === 'string' ? data.id : ''
    if (!id) {
      return locale === 'ar' ? 'لم يتم إنشاء العقد.' : 'The contract was not created.'
    }
    try {
      const saved = asRecord(await getContract(ctx, id))
      const number = typeof saved.contractNumber === 'string' ? saved.contractNumber : ''
      if (!saved.id || !number) {
        return locale === 'ar' ? 'لم يتم إنشاء العقد.' : 'The contract was not created.'
      }
      const zone =
        typeof saved.timezone === 'string' && saved.timezone
          ? saved.timezone
          : typeof data.timezone === 'string' && data.timezone
            ? data.timezone
            : FLEET_DEFAULT_TIMEZONE
      const starts = typeof saved.startsAt === 'string' ? formatAssistantInstant(saved.startsAt, zone) : ''
      const ends = typeof saved.endsAt === 'string' ? formatAssistantInstant(saved.endsAt, zone) : ''
      const window = starts && ends ? ` ${starts} – ${ends}.` : ''
      return locale === 'ar'
        ? `تم حفظ العقد ${number} كمسودة.${window}`
        : `Contract ${number} was saved as a draft.${window}`
    } catch {
      return locale === 'ar' ? 'لم يتم إنشاء العقد.' : 'The contract was not created.'
    }
  }
  if (name === 'create_booking' || name === 'update_booking') {
    const id = typeof data.id === 'string' ? data.id : ''
    if (!id) {
      return locale === 'ar' ? 'لم يتم حفظ الحجز.' : 'The booking was not saved.'
    }
    try {
      const saved = await getBooking(ctx, id)
      const zone = saved.timezone || (typeof data.timezone === 'string' ? data.timezone : '') || FLEET_DEFAULT_TIMEZONE
      const starts = formatAssistantInstant(saved.startsAt, zone)
      const ends = formatAssistantInstant(saved.endsAt, zone)
      const window = starts && ends ? ` ${starts} – ${ends}.` : ''
      if (name === 'create_booking' && String(saved.status).toLowerCase() !== 'draft') {
        return locale === 'ar'
          ? `تم حفظ الحجز ${saved.bookingNumber} بحالة ${saved.status} وليس كمسودة.`
          : `Booking ${saved.bookingNumber} was saved with status ${saved.status}. It is not a draft.`
      }
      if (name === 'create_booking') {
        return locale === 'ar'
          ? `تم حفظ الحجز ${saved.bookingNumber} كمسودة.${window} أكّده من الحجوزات عندما تريد حجز المركبة.`
          : `Booking ${saved.bookingNumber} was saved as a draft.${window} Confirm it from Bookings when you want to reserve the vehicle.`
      }
      return locale === 'ar'
        ? `تم حفظ الحجز ${saved.bookingNumber}.${window}`
        : `Booking ${saved.bookingNumber} was saved.${window}`
    } catch {
      return locale === 'ar' ? 'لم يتم حفظ الحجز.' : 'The booking was not saved.'
    }
  }
  const label =
    (typeof data.contractNumber === 'string' && data.contractNumber) ||
    (typeof data.documentNumber === 'string' && data.documentNumber) ||
    (typeof data.bookingNumber === 'string' && data.bookingNumber) ||
    (typeof data.employeeNumber === 'string' && data.employeeNumber) ||
    (typeof data.plateNumber === 'string' && data.plateNumber) ||
    (typeof data.id === 'string' && data.id) ||
    ''
  if (!label) {
    return locale === 'ar' ? 'لم يتم حفظ السجل.' : 'The record was not saved.'
  }
  return locale === 'ar' ? `تم حفظ السجل ${label}.` : `The record ${label} was saved.`
}
