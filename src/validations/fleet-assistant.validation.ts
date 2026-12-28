import { z } from 'zod'
import { objectIdSchema } from './common.validation.js'

export const fleetAssistantTurnBodySchema = z.object({
  organizationId: objectIdSchema.optional(),
  locale: z.enum(['en', 'ar']).optional(),
  messages: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().trim().min(1).max(4000),
      }),
    )
    .min(1)
    .max(40),
  confirmWrite: z
    .object({
      name: z.enum(['update_customer', 'update_vehicle']),
      arguments: z.record(z.string(), z.unknown()),
    })
    .optional(),
})

export type FleetAssistantTurnBody = z.infer<typeof fleetAssistantTurnBodySchema>
