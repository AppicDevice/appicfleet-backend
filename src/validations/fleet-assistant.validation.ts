import { z } from 'zod'
import { FLEET_ASSISTANT_WRITE_TOOLS } from '../services/ai/fleet-assistant/fleet-assistant.model.js'
import { objectIdSchema } from './common.validation.js'

export const fleetAssistantTurnBodySchema = z.object({
  organizationId: objectIdSchema.optional(),
  locale: z.enum(['en', 'ar']).optional(),
  messages: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().trim().min(1).max(32000),
      }),
    )
    .min(1),
  confirmWrite: z
    .object({
      name: z.enum(FLEET_ASSISTANT_WRITE_TOOLS),
      arguments: z.record(z.string(), z.unknown()),
    })
    .optional(),
  submitForm: z
    .object({
      name: z.enum(FLEET_ASSISTANT_WRITE_TOOLS),
      values: z.record(z.string(), z.unknown()),
    })
    .optional(),
})

export type FleetAssistantTurnBody = z.infer<typeof fleetAssistantTurnBodySchema>
