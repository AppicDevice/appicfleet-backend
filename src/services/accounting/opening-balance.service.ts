import {
  ACCOUNT_ROLES,
  DEFAULT_CURRENCY,
  JOURNAL_TYPES,
  SOURCE_MODULES,
} from '../../constants/accounting.js'
import { PERMISSIONS } from '../../constants/permissions.js'
import {
  findFiscalYearById,
  findJournalBySourceKey,
  findMappedAccountId,
  findOpenPeriodCovering,
  listFiscalPeriods,
} from '../../repositories/accounting/accounting.repository.js'
import type { AccessContext, RequestMeta } from '../../types/access.js'
import { addMoney, compareMoney, normalizeMoney, subtractMoney } from '../../utils/money.js'
import { conflict, invalidField, notFound } from '../../utils/httpErrors.js'
import { assertPermission, hasBranchAccess } from '../authorization/authorization.service.js'
import {
  buildOpeningBalanceSourceKey,
  isAccountingDateOnFiscalYearStart,
} from './accounting-control-rules.js'
import { resolveAccountingOrganization } from './accounting-access.js'
import { assertAccountingPostingScope } from './architecture.service.js'
import { createJournalDraft, type JournalLineBody } from './posting.service.js'

export type OpeningBalanceBody = {
  organizationId?: string
  legalEntityId: string
  branchId: string
  fiscalYearId: string
  accountingDate?: Date
  description?: string
  reference?: string
  currency?: string
  /** Optional equity/suspense offset; resolved from OPENING_EQUITY then SUSPENSE mapping when omitted. */
  equityAccountId?: string
  lines: JournalLineBody[]
}

/**
 * D041 — create a unique opening-balance control journal for a fiscal year.
 * Reuses createJournalDraft (sensitive → approval) with a stable source key.
 */
export async function createOpeningBalanceJournal(
  ctx: AccessContext,
  body: OpeningBalanceBody,
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_ADJUST)
  const organizationId = resolveAccountingOrganization(ctx, body.organizationId)
  if (!hasBranchAccess(ctx, body.branchId, organizationId)) throw notFound('Branch was not found.')
  await assertAccountingPostingScope(ctx, {
    organizationId,
    legalEntityId: body.legalEntityId,
    branchId: body.branchId,
  })

  const year = await findFiscalYearById(body.fiscalYearId)
  if (!year || year.organizationId !== organizationId || year.legalEntityId !== body.legalEntityId) {
    throw notFound('Fiscal year was not found.')
  }

  const sourceKey = buildOpeningBalanceSourceKey(body.legalEntityId, body.fiscalYearId)
  const existing = await findJournalBySourceKey(organizationId, sourceKey)
  if (existing) {
    throw conflict('An opening balance journal already exists for this legal entity and fiscal year.')
  }

  const accountingDate = body.accountingDate ?? year.startDate
  if (!isAccountingDateOnFiscalYearStart(accountingDate, year.startDate)) {
    throw invalidField('accountingDate', 'Opening balance date must match the fiscal year start date.')
  }

  const period = await findOpenPeriodCovering(organizationId, body.legalEntityId, accountingDate)
  if (!period || period.fiscalYearId !== year.id) {
    throw conflict('No open fiscal period covers the fiscal year start for opening balances.')
  }

  const periodsInYear = await listFiscalPeriods(organizationId, body.legalEntityId, year.id)
  const firstPeriod = [...periodsInYear].sort((a, b) => a.periodNumber - b.periodNumber)[0]
  if (firstPeriod && firstPeriod.id !== period.id) {
    throw conflict('Opening balances must post into the first open period of the fiscal year.')
  }

  if (!body.lines?.length) throw invalidField('lines', 'At least one opening balance line is required.')

  let totalDebit = '0.00'
  let totalCredit = '0.00'
  const lines: JournalLineBody[] = body.lines.map((line, index) => {
    const debit = normalizeMoney(line.debit ?? '0.00')
    const credit = normalizeMoney(line.credit ?? '0.00')
    totalDebit = addMoney(totalDebit, debit)
    totalCredit = addMoney(totalCredit, credit)
    return {
      ...line,
      debit,
      credit,
      description: line.description ?? `Opening balance line ${index + 1}`,
    }
  })

  const difference =
    compareMoney(totalDebit, totalCredit) >= 0
      ? subtractMoney(totalDebit, totalCredit)
      : subtractMoney(totalCredit, totalDebit)

  if (compareMoney(difference, '0.00') !== 0) {
    let equityAccountId = body.equityAccountId
    if (!equityAccountId) {
      equityAccountId =
        (await findMappedAccountId(organizationId, body.legalEntityId, ACCOUNT_ROLES.OPENING_EQUITY, accountingDate)) ??
        (await findMappedAccountId(organizationId, body.legalEntityId, ACCOUNT_ROLES.SUSPENSE, accountingDate)) ??
        undefined
    }
    if (!equityAccountId) {
      throw invalidField(
        'equityAccountId',
        'Opening balance lines are unbalanced and no OPENING_EQUITY or SUSPENSE mapping is configured.',
      )
    }
    if (compareMoney(totalDebit, totalCredit) > 0) {
      lines.push({
        accountId: equityAccountId,
        credit: difference,
        description: 'Opening balance equity offset',
      })
    } else {
      lines.push({
        accountId: equityAccountId,
        debit: difference,
        description: 'Opening balance equity offset',
      })
    }
  }

  if (lines.length < 2) {
    throw invalidField('lines', 'Opening balance requires at least two balancing lines.')
  }

  return createJournalDraft(
    ctx,
    {
      organizationId,
      legalEntityId: body.legalEntityId,
      branchId: body.branchId,
      journalType: JOURNAL_TYPES.OPENING_BALANCE,
      accountingDate,
      description: (body.description ?? `Opening balances ${year.name}`).trim(),
      reference: body.reference ?? `OB-${year.name}`,
      currency: body.currency ?? DEFAULT_CURRENCY,
      sourceModule: SOURCE_MODULES.ACCOUNTING,
      sourceType: 'OPENING_BALANCE',
      sourceIdempotencyKey: sourceKey,
      lines,
    },
    meta,
  )
}
