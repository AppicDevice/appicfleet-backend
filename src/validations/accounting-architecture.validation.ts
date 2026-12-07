import { z } from 'zod'
import { ARCHITECTURE_ACTIONS, LEDGER_STATUSES } from '../constants/accounting.js'
import { objectIdSchema, paginationQuerySchema } from './common.validation.js'
import { enumInput, optionalText } from './vehicle.validation.js'

const ledgerStatusInput = enumInput(Object.values(LEDGER_STATUSES))

export const listArchitectureQuerySchema = paginationQuerySchema.extend({
  organizationId: objectIdSchema.optional(),
  legalEntityId: objectIdSchema.optional(),
  status: ledgerStatusInput.optional(),
})

export const architectureActionParamsSchema = z.object({
  action: z.enum([
    ARCHITECTURE_ACTIONS.PROVISION,
    ARCHITECTURE_ACTIONS.UPDATE,
    ARCHITECTURE_ACTIONS.SET_BRANCH_DIMENSION,
    ARCHITECTURE_ACTIONS.VALIDATE_SCOPE,
  ]),
})

export const architectureActionBodySchema = z
  .object({
    organizationId: objectIdSchema.optional(),
    legalEntityId: objectIdSchema.optional(),
    ledgerId: objectIdSchema.optional(),
    branchId: objectIdSchema.optional(),
    code: optionalText(32),
    name: optionalText(200),
    status: ledgerStatusInput.optional(),
    consolidationEnabled: z.boolean().optional(),
    branchDimensionEnabled: z.boolean().optional(),
    syncBranches: z.boolean().optional(),
    isActive: z.boolean().optional(),
    includeInConsolidation: z.boolean().optional(),
    expectedVersion: z.number().int().positive().optional(),
  })
  .superRefine((value, ctx) => {
    // Action-specific required fields are enforced in the service with clear messages.
    if (value.legalEntityId === undefined && value.ledgerId === undefined && value.branchId === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Provide at least one of legalEntityId, ledgerId, or branchId.',
        path: ['legalEntityId'],
      })
    }
  })

export type ListArchitectureQuery = z.infer<typeof listArchitectureQuerySchema>
export type ArchitectureActionParams = z.infer<typeof architectureActionParamsSchema>
export type ArchitectureActionBody = z.infer<typeof architectureActionBodySchema>
