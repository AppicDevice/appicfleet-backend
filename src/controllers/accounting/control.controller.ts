import { getRequestMeta } from '../../helpers/requestMeta.js'
import { sendSuccess } from '../../helpers/response.js'
import { requireAccess } from '../../middlewares/auth.middleware.js'
import { getValidated } from '../../middlewares/validation.middleware.js'
import { createOpeningBalanceJournal } from '../../services/accounting/opening-balance.service.js'
import {
  createRecurringJournalTemplate,
  getRecurringJournalTemplate,
  listRecurringJournalTemplates,
  runDueRecurringJournals,
  runRecurringJournalTemplate,
  setRecurringJournalStatus,
} from '../../services/accounting/recurring-journal.service.js'
import type { ValidatedRequest } from '../../types/http.js'
import { asyncHandler } from '../../utils/asyncHandler.js'
import type { CustomerIdParams } from '../../validations/customer.validation.js'
import type {
  createRecurringBodySchema,
  listRecurringQuerySchema,
  openingBalanceBodySchema,
  recurringStatusBodySchema,
  runDueRecurringQuerySchema,
  runRecurringBodySchema,
} from '../../validations/accounting-control.validation.js'
import type { z } from 'zod'

type OpeningBalanceBody = z.infer<typeof openingBalanceBodySchema>
type CreateRecurringBody = z.infer<typeof createRecurringBodySchema>
type ListRecurringQuery = z.infer<typeof listRecurringQuerySchema>
type RecurringStatusBody = z.infer<typeof recurringStatusBodySchema>
type RunRecurringBody = z.infer<typeof runRecurringBodySchema>
type RunDueQuery = z.infer<typeof runDueRecurringQuerySchema>

export const createOpeningBalanceHandler = asyncHandler(async (req, res) => {
  const { body } = getValidated<ValidatedRequest<OpeningBalanceBody>>(req)
  sendSuccess(
    res,
    'Opening balance journal created.',
    await createOpeningBalanceJournal(requireAccess(req), body, getRequestMeta(req)),
    201,
  )
})

export const listRecurringHandler = asyncHandler(async (req, res) => {
  const { query } = getValidated<ValidatedRequest<unknown, ListRecurringQuery>>(req)
  sendSuccess(
    res,
    'Recurring journal templates loaded.',
    await listRecurringJournalTemplates(requireAccess(req), query as Record<string, unknown>),
  )
})

export const getRecurringHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, CustomerIdParams>>(req)
  sendSuccess(
    res,
    'Recurring journal template loaded.',
    await getRecurringJournalTemplate(requireAccess(req), params.id),
  )
})

export const createRecurringHandler = asyncHandler(async (req, res) => {
  const { body } = getValidated<ValidatedRequest<CreateRecurringBody>>(req)
  sendSuccess(
    res,
    'Recurring journal template created.',
    await createRecurringJournalTemplate(requireAccess(req), body, getRequestMeta(req)),
    201,
  )
})

export const setRecurringStatusHandler = asyncHandler(async (req, res) => {
  const { params, body } = getValidated<ValidatedRequest<RecurringStatusBody, unknown, CustomerIdParams>>(req)
  sendSuccess(
    res,
    'Recurring journal status updated.',
    await setRecurringJournalStatus(requireAccess(req), params.id, body.status, getRequestMeta(req)),
  )
})

export const runRecurringHandler = asyncHandler(async (req, res) => {
  const { params, body } = getValidated<ValidatedRequest<RunRecurringBody, unknown, CustomerIdParams>>(req)
  sendSuccess(
    res,
    'Recurring journal run completed.',
    await runRecurringJournalTemplate(requireAccess(req), params.id, body, getRequestMeta(req)),
  )
})

export const runDueRecurringHandler = asyncHandler(async (req, res) => {
  const { query } = getValidated<ValidatedRequest<unknown, RunDueQuery>>(req)
  sendSuccess(
    res,
    'Due recurring journals processed.',
    await runDueRecurringJournals(requireAccess(req), query as Record<string, unknown>, getRequestMeta(req)),
  )
})
