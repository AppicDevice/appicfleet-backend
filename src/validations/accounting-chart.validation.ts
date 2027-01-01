import { z } from 'zod'
import {
  ACCOUNT_ROLES,
  ACCOUNT_STATUSES,
  ACCOUNT_TYPES,
  CHART_ACTIONS,
} from '../constants/accounting.js'
import { objectIdSchema, paginationQuerySchema } from './common.validation.js'
import { enumInput, instantSchema, optionalText } from './vehicle.validation.js'

const accountTypeInput = enumInput(Object.values(ACCOUNT_TYPES))
const accountStatusInput = enumInput(Object.values(ACCOUNT_STATUSES))
const accountRoleInput = enumInput(Object.values(ACCOUNT_ROLES))

export const listChartQuerySchema = paginationQuerySchema.extend({
  organizationId: objectIdSchema.optional(),
  legalEntityId: objectIdSchema.optional(),
  branchId: objectIdSchema.optional(),
  accountType: accountTypeInput.optional(),
  status: accountStatusInput.optional(),
  isPostable: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => (value === undefined ? undefined : value === 'true')),
  isActive: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => (value === undefined ? undefined : value === 'true')),
  sort: z.enum(['code', 'name', 'accountType', 'createdAt']).optional(),
  order: z.enum(['asc', 'desc']).optional(),
})

export const chartActionParamsSchema = z.object({
  action: z.enum([
    CHART_ACTIONS.CREATE_CUSTOM,
    CHART_ACTIONS.UPDATE,
    CHART_ACTIONS.ARCHIVE,
    CHART_ACTIONS.RESTORE,
    CHART_ACTIONS.SEED,
    CHART_ACTIONS.UPSERT_MAPPING,
    CHART_ACTIONS.DEACTIVATE,
    CHART_ACTIONS.ACTIVATE,
  ]),
})

export const chartActionBodySchema = z
  .object({
    organizationId: objectIdSchema.optional(),
    legalEntityId: objectIdSchema.optional(),
    branchId: objectIdSchema.optional(),
    accountId: objectIdSchema.optional(),
    parentAccountId: objectIdSchema.nullable().optional(),
    openingBalance: optionalText(20),
    code: optionalText(32),
    name: optionalText(200),
    accountType: accountTypeInput.optional(),
    description: optionalText(2000),
    isPostable: z.boolean().optional(),
    role: accountRoleInput.optional(),
    effectiveFrom: instantSchema.optional(),
    reason: optionalText(500),
    expectedVersion: z.number().int().positive().optional(),
  })
  .superRefine((value, ctx) => {
    if (
      value.accountId === undefined &&
      value.legalEntityId === undefined &&
      value.code === undefined
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Provide accountId, legalEntityId, or code for the chart action.',
        path: ['accountId'],
      })
    }
  })

export type ListChartQuery = z.infer<typeof listChartQuerySchema>
export type ChartActionParams = z.infer<typeof chartActionParamsSchema>
export type ChartActionBody = z.infer<typeof chartActionBodySchema>
