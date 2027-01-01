import { z } from 'zod'
import { objectIdSchema, paginationQuerySchema } from './common.validation.js'

const moneySchema = z
  .string()
  .trim()
  .regex(/^-?\d+(\.\d{1,2})?$/, 'Amount must be a decimal with up to 2 places.')

const dateSchema = z.coerce.date()

export const listBankAccountsQuerySchema = paginationQuerySchema.extend({
  organizationId: objectIdSchema.optional(),
  search: z.string().trim().max(200).optional(),
  status: z.string().trim().max(40).optional(),
  legalEntityId: objectIdSchema.optional(),
  branchId: objectIdSchema.optional(),
})

export const createBankAccountBodySchema = z
  .object({
    organizationId: objectIdSchema.optional(),
    legalEntityId: objectIdSchema,
    branchId: objectIdSchema,
    name: z.string().trim().min(1).max(200),
    accountNumber: z.string().trim().max(64).optional(),
    bankName: z.string().trim().min(1).max(200),
    currency: z.string().trim().length(3),
    glAccountId: objectIdSchema.optional(),
    iban: z.string().trim().max(64).optional(),
    swiftCode: z.string().trim().max(32).optional(),
    openingBalance: moneySchema.optional(),
    notes: z.string().trim().max(2000).optional(),
  })
  .refine((body) => Boolean(body.accountNumber?.trim() || body.iban?.trim()), {
    message: 'Account number or IBAN is required.',
    path: ['accountNumber'],
  })

export const updateBankAccountBodySchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  bankName: z.string().trim().min(1).max(200).optional(),
  iban: z.string().trim().max(64).nullable().optional(),
  swiftCode: z.string().trim().max(32).nullable().optional(),
  notes: z.string().trim().max(2000).nullable().optional(),
  status: z.string().trim().max(40).optional(),
})

export const listBankStatementsQuerySchema = paginationQuerySchema.extend({
  organizationId: objectIdSchema.optional(),
  bankAccountId: objectIdSchema.optional(),
  status: z.string().trim().max(40).optional(),
})

export const importBankStatementBodySchema = z.object({
  organizationId: objectIdSchema.optional(),
  bankAccountId: objectIdSchema,
  statementDate: dateSchema,
  periodStart: dateSchema,
  periodEnd: dateSchema,
  openingBalance: moneySchema,
  closingBalance: moneySchema,
  externalReference: z.string().trim().max(120).optional(),
  lines: z
    .array(
      z.object({
        lineDate: dateSchema,
        description: z.string().trim().min(1).max(500),
        amount: moneySchema,
        reference: z.string().trim().max(120).optional(),
        counterparty: z.string().trim().max(200).optional(),
        bankTransactionId: z.string().trim().max(120).optional(),
      }),
    )
    .min(1)
    .max(500),
})

export const matchStatementLineBodySchema = z.object({
  lineId: objectIdSchema,
  targetType: z.string().trim().min(1).max(40),
  targetId: z.string().trim().min(1).max(64),
  notes: z.string().trim().max(500).optional(),
})

export const ignoreStatementLineBodySchema = z.object({
  lineId: objectIdSchema,
  reason: z.string().trim().min(1).max(500),
})

export const listBankTransactionsQuerySchema = paginationQuerySchema.extend({
  organizationId: objectIdSchema.optional(),
  bankAccountId: objectIdSchema,
})

export const createBankChargeBodySchema = z.object({
  organizationId: objectIdSchema.optional(),
  bankAccountId: objectIdSchema,
  amount: moneySchema,
  chargeDate: dateSchema,
  description: z.string().trim().min(1).max(500),
  reference: z.string().trim().max(120).optional(),
})

export const listBankTransfersQuerySchema = paginationQuerySchema.extend({
  organizationId: objectIdSchema.optional(),
  status: z.string().trim().max(40).optional(),
})

export const createBankTransferBodySchema = z.object({
  organizationId: objectIdSchema.optional(),
  fromBankAccountId: objectIdSchema,
  toBankAccountId: objectIdSchema,
  amount: moneySchema,
  transferDate: dateSchema,
  description: z.string().trim().max(500).optional(),
  idempotencyKey: z.string().trim().max(120).optional(),
})

export const listBankChequesQuerySchema = paginationQuerySchema.extend({
  organizationId: objectIdSchema.optional(),
  bankAccountId: objectIdSchema.optional(),
  status: z.string().trim().max(40).optional(),
})

export const createBankChequeBodySchema = z.object({
  organizationId: objectIdSchema.optional(),
  bankAccountId: objectIdSchema,
  chequeNumber: z.string().trim().min(1).max(40),
  payee: z.string().trim().min(1).max(200),
  amount: moneySchema,
  issueDate: dateSchema,
  memo: z.string().trim().max(500).optional(),
})

export type CreateBankAccountBody = z.infer<typeof createBankAccountBodySchema>
export type UpdateBankAccountBody = z.infer<typeof updateBankAccountBodySchema>
export type ImportBankStatementBody = z.infer<typeof importBankStatementBodySchema>
export type MatchStatementLineBody = z.infer<typeof matchStatementLineBodySchema>
export type IgnoreStatementLineBody = z.infer<typeof ignoreStatementLineBodySchema>
export type CreateBankChargeBody = z.infer<typeof createBankChargeBodySchema>
export type CreateBankTransferBody = z.infer<typeof createBankTransferBodySchema>
export type CreateBankChequeBody = z.infer<typeof createBankChequeBodySchema>
