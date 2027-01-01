import { ACCOUNT_ROLES, ACCOUNT_TYPES, JOURNAL_STATUSES, type AccountType } from '../../constants/accounting.js'
import { PERMISSIONS } from '../../constants/permissions.js'
import { toPublicEnum } from '../../constants/vehicles.js'
import {
  findFiscalPeriodById,
  findMappedAccountId,
  listAllAccounts,
  listFiscalPeriods,
  listPeriodBalances,
} from '../../repositories/accounting/accounting.repository.js'
import { JournalEntry, JournalLine } from '../../models/accounting.model.js'
import type { AccessContext } from '../../types/access.js'
import { addMoney, compareMoney, normalizeMoney, subtractMoney } from '../../utils/money.js'
import { invalidField, notFound } from '../../utils/httpErrors.js'
import { assertPermission } from '../authorization/authorization.service.js'
import { addSignedMoney, signedMovement } from './accounting-rules.js'
import { canAccessAccountingScope, resolveAccountingOrganization } from './accounting-access.js'
import { toObjectId } from '../../repositories/object-id.js'

type PeriodTotals = Map<string, { debit: string; credit: string }>

function endOfDay(value: Date) {
  const date = new Date(value)
  if (date.getUTCHours() === 0 && date.getUTCMinutes() === 0 && date.getUTCSeconds() === 0) {
    date.setUTCHours(23, 59, 59, 999)
  }
  return date
}

function addTotals(target: PeriodTotals, accountId: string, debit: string, credit: string) {
  const current = target.get(accountId) ?? { debit: '0.00', credit: '0.00' }
  target.set(accountId, {
    debit: addMoney(current.debit, normalizeMoney(debit)),
    credit: addMoney(current.credit, normalizeMoney(credit)),
  })
}

function signedAbs(value: string) {
  return value.startsWith('-') ? value.slice(1) : value
}

function debitCreditFromSigned(normal: string, signed: string) {
  const negative = signed.startsWith('-')
  const abs = signedAbs(signed)
  if (normal === 'DEBIT') {
    return negative ? { debitBalance: '0.00', creditBalance: abs } : { debitBalance: abs, creditBalance: '0.00' }
  }
  return negative ? { debitBalance: abs, creditBalance: '0.00' } : { debitBalance: '0.00', creditBalance: abs }
}

async function loadPeriod(ctx: AccessContext, query: Record<string, unknown>) {
  const organizationId = resolveAccountingOrganization(ctx, query.organizationId as string | undefined)
  const fiscalPeriodId = String(query.fiscalPeriodId ?? '')
  if (!fiscalPeriodId) throw invalidField('fiscalPeriodId', 'fiscalPeriodId is required.')
  const period = await findFiscalPeriodById(fiscalPeriodId)
  if (!period || period.organizationId !== organizationId || !canAccessAccountingScope(ctx, period)) {
    throw notFound('Fiscal period was not found.')
  }
  if (query.legalEntityId && String(query.legalEntityId) !== period.legalEntityId) {
    throw notFound('Fiscal period was not found.')
  }
  return { organizationId, period }
}

async function totalsForPeriods(organizationId: string, legalEntityId: string, periodIds: string[]) {
  const totals: PeriodTotals = new Map()
  for (const fiscalPeriodId of periodIds) {
    const balances = await listPeriodBalances(organizationId, fiscalPeriodId, legalEntityId)
    for (const row of balances) {
      addTotals(totals, String(row.accountId), String(row.periodDebit), String(row.periodCredit))
    }
  }
  return totals
}

export async function listReportFiscalPeriods(ctx: AccessContext, query: Record<string, unknown>) {
  assertPermission(ctx, PERMISSIONS.REPORTS_FINANCIAL)
  const organizationId = resolveAccountingOrganization(ctx, query.organizationId as string | undefined)
  const periods = await listFiscalPeriods(organizationId, query.legalEntityId as string | undefined)
  return periods
    .filter((period) => canAccessAccountingScope(ctx, period))
    .map((period) => ({
      id: period.id,
      legalEntityId: period.legalEntityId,
      name: period.name,
      startDate: period.startDate.toISOString(),
      endDate: period.endDate.toISOString(),
      status: toPublicEnum(period.status),
    }))
}

export async function getProfitAndLoss(ctx: AccessContext, query: Record<string, unknown>) {
  assertPermission(ctx, PERMISSIONS.REPORTS_FINANCIAL)
  const { organizationId, period } = await loadPeriod(ctx, query)
  const [accounts, totals] = await Promise.all([
    listAllAccounts(organizationId),
    totalsForPeriods(organizationId, period.legalEntityId, [period.id]),
  ])
  const revenue: Array<Record<string, unknown>> = []
  const expenses: Array<Record<string, unknown>> = []
  let totalRevenue = '0.00'
  let totalExpense = '0.00'
  for (const account of accounts) {
    const movement = totals.get(account.id)
    if (!movement) continue
    const signed = signedMovement(account.normalBalance as 'DEBIT' | 'CREDIT', movement.debit, movement.credit)
    if (compareMoney(signedAbs(signed), '0.00') === 0) continue
    const row = {
      accountId: account.id,
      accountCode: account.code,
      accountName: account.name,
      accountType: toPublicEnum(account.accountType as AccountType),
      amount: signed,
      periodDebit: movement.debit,
      periodCredit: movement.credit,
    }
    if (account.accountType === ACCOUNT_TYPES.REVENUE) {
      revenue.push(row)
      totalRevenue = addSignedMoney(totalRevenue, signed)
    } else if (account.accountType === ACCOUNT_TYPES.EXPENSE) {
      expenses.push(row)
      totalExpense = addSignedMoney(totalExpense, signed)
    }
  }
  const netProfit = addSignedMoney(totalRevenue, totalExpense.startsWith('-') ? totalExpense.slice(1) : `-${totalExpense}`)
  return {
    fiscalPeriodId: period.id,
    periodName: period.name,
    legalEntityId: period.legalEntityId,
    from: period.startDate.toISOString(),
    to: period.endDate.toISOString(),
    source: 'posted_period_balances',
    revenue,
    expenses,
    totalRevenue,
    totalExpense,
    netProfit,
  }
}

export async function getBalanceSheet(ctx: AccessContext, query: Record<string, unknown>) {
  assertPermission(ctx, PERMISSIONS.REPORTS_FINANCIAL)
  const { organizationId, period } = await loadPeriod(ctx, query)
  const periods = (await listFiscalPeriods(organizationId, period.legalEntityId)).filter(
    (row) => row.startDate.getTime() <= period.startDate.getTime(),
  )
  const [accounts, totals] = await Promise.all([
    listAllAccounts(organizationId),
    totalsForPeriods(
      organizationId,
      period.legalEntityId,
      periods.map((row) => row.id),
    ),
  ])
  const assets: Array<Record<string, unknown>> = []
  const liabilities: Array<Record<string, unknown>> = []
  const equity: Array<Record<string, unknown>> = []
  let totalAssets = '0.00'
  let totalLiabilities = '0.00'
  let totalEquity = '0.00'
  let cumulativeProfit = '0.00'
  for (const account of accounts) {
    const movement = totals.get(account.id)
    if (!movement) continue
    const signed = signedMovement(account.normalBalance as 'DEBIT' | 'CREDIT', movement.debit, movement.credit)
    if (compareMoney(signedAbs(signed), '0.00') === 0) continue
    const balances = debitCreditFromSigned(String(account.normalBalance), signed)
    const row = {
      accountId: account.id,
      accountCode: account.code,
      accountName: account.name,
      accountType: toPublicEnum(account.accountType as AccountType),
      amount: signed,
      ...balances,
    }
    if (account.accountType === ACCOUNT_TYPES.ASSET) {
      assets.push(row)
      totalAssets = addSignedMoney(totalAssets, signed)
    } else if (account.accountType === ACCOUNT_TYPES.LIABILITY) {
      liabilities.push(row)
      totalLiabilities = addSignedMoney(totalLiabilities, signed)
    } else if (account.accountType === ACCOUNT_TYPES.EQUITY) {
      equity.push(row)
      totalEquity = addSignedMoney(totalEquity, signed)
    } else if (account.accountType === ACCOUNT_TYPES.REVENUE || account.accountType === ACCOUNT_TYPES.EXPENSE) {
      cumulativeProfit =
        account.accountType === ACCOUNT_TYPES.REVENUE
          ? addSignedMoney(cumulativeProfit, signed)
          : addSignedMoney(cumulativeProfit, signed.startsWith('-') ? signed.slice(1) : `-${signed}`)
    }
  }
  const equityAndEarnings = addSignedMoney(totalEquity, cumulativeProfit)
  const liabilitiesAndEquity = addSignedMoney(totalLiabilities, equityAndEarnings)
  const difference =
    compareMoney(signedAbs(totalAssets), signedAbs(liabilitiesAndEquity)) >= 0
      ? subtractMoney(signedAbs(totalAssets), signedAbs(liabilitiesAndEquity))
      : subtractMoney(signedAbs(liabilitiesAndEquity), signedAbs(totalAssets))
  return {
    fiscalPeriodId: period.id,
    periodName: period.name,
    legalEntityId: period.legalEntityId,
    asOf: period.endDate.toISOString(),
    source: 'posted_period_balances',
    assets,
    liabilities,
    equity,
    totalAssets,
    totalLiabilities,
    totalEquity,
    currentEarnings: cumulativeProfit,
    liabilitiesAndEquity,
    difference,
    balanced: totalAssets === liabilitiesAndEquity,
  }
}

function classifyCashFlow(sourceModule: string, sourceType?: string) {
  const module = sourceModule.toUpperCase()
  const type = (sourceType ?? '').toUpperCase()
  if (module === 'BANKING' || type.includes('TRANSFER')) return 'transfers'
  if (type.includes('ASSET') || type.includes('DISPOSAL') || type.includes('CAPITAL')) return 'investing'
  if (module === 'ACCOUNTING' && (type.includes('FINANCE') || type.includes('LOAN') || type.includes('INVESTOR'))) {
    return 'financing'
  }
  if (type.includes('FINANCE') || type.includes('LOAN') || type.includes('INVESTOR')) return 'financing'
  return 'operating'
}

async function cashAccountIds(organizationId: string, legalEntityId: string, asOf: Date) {
  const mapped = (
    await Promise.all([
      findMappedAccountId(organizationId, legalEntityId, ACCOUNT_ROLES.CASH, asOf),
      findMappedAccountId(organizationId, legalEntityId, ACCOUNT_ROLES.BANK, asOf),
    ])
  ).filter((id): id is string => Boolean(id))
  if (mapped.length > 0) return [...new Set(mapped)]
  const accounts = await listAllAccounts(organizationId)
  return accounts
    .filter((row) => row.systemRole === ACCOUNT_ROLES.CASH || row.systemRole === ACCOUNT_ROLES.BANK)
    .map((row) => row.id)
}

export async function getCashFlow(ctx: AccessContext, query: Record<string, unknown>) {
  assertPermission(ctx, PERMISSIONS.REPORTS_FINANCIAL)
  const { organizationId, period } = await loadPeriod(ctx, query)
  const method = String(query.method ?? 'indirect').toLowerCase() === 'direct' ? 'direct' : 'indirect'
  const cashIds = await cashAccountIds(organizationId, period.legalEntityId, period.endDate)
  const priorPeriods = (await listFiscalPeriods(organizationId, period.legalEntityId)).filter(
    (row) => row.startDate.getTime() < period.startDate.getTime(),
  )
  const accounts = await listAllAccounts(organizationId)
  const accountMap = new Map(accounts.map((row) => [row.id, row]))
  const [openingTotals, closingTotals] = await Promise.all([
    totalsForPeriods(
      organizationId,
      period.legalEntityId,
      priorPeriods.map((row) => row.id),
    ),
    totalsForPeriods(
      organizationId,
      period.legalEntityId,
      [...priorPeriods.map((row) => row.id), period.id],
    ),
  ])
  const cashBalance = (totals: PeriodTotals) => {
    let total = '0.00'
    for (const accountId of cashIds) {
      const account = accountMap.get(accountId)
      const movement = totals.get(accountId)
      if (!account || !movement) continue
      total = addSignedMoney(
        total,
        signedMovement(account.normalBalance as 'DEBIT' | 'CREDIT', movement.debit, movement.credit),
      )
    }
    return total
  }
  const openingCash = cashBalance(openingTotals)
  const closingCash = cashBalance(closingTotals)
  const netChange = addSignedMoney(closingCash, openingCash.startsWith('-') ? openingCash.slice(1) : `-${openingCash}`)

  const orgId = toObjectId(organizationId)
  const journals = orgId
    ? await JournalEntry.find({
        organizationId: orgId,
        legalEntityId: toObjectId(period.legalEntityId),
        status: { $in: [JOURNAL_STATUSES.POSTED, JOURNAL_STATUSES.REVERSED] },
        accountingDate: { $gte: period.startDate, $lte: endOfDay(period.endDate) },
      })
        .select({ _id: 1, journalNumber: 1, sourceModule: 1, sourceType: 1, sourceId: 1, accountingDate: 1, journalType: 1 })
        .lean()
    : []
  const journalMap = new Map(journals.map((row) => [String(row._id), row]))
  const cashObjectIds = cashIds.map((id) => toObjectId(id)).filter(Boolean)
  const lines =
    journals.length && cashObjectIds.length
      ? await JournalLine.find({
          organizationId: orgId,
          journalId: { $in: journals.map((row) => row._id) },
          accountId: { $in: cashObjectIds },
        }).lean()
      : []

  const buckets = {
    operating: '0.00',
    investing: '0.00',
    financing: '0.00',
    transfers: '0.00',
  }
  const items = lines.map((line) => {
    const journal = journalMap.get(String(line.journalId))
    const cashIn = normalizeMoney(String(line.debit ?? '0.00'))
    const cashOut = normalizeMoney(String(line.credit ?? '0.00'))
    const movement = compareMoney(cashIn, cashOut) >= 0 ? subtractMoney(cashIn, cashOut) : `-${subtractMoney(cashOut, cashIn)}`
    const section = classifyCashFlow(String(journal?.sourceModule ?? 'MANUAL'), journal?.sourceType ? String(journal.sourceType) : undefined)
    buckets[section as keyof typeof buckets] = addSignedMoney(buckets[section as keyof typeof buckets], movement)
    return {
      id: String(line._id),
      journalId: String(line.journalId),
      journalNumber: journal?.journalNumber ? String(journal.journalNumber) : undefined,
      sourceModule: journal?.sourceModule ? String(journal.sourceModule).toLowerCase() : undefined,
      sourceType: journal?.sourceType ? String(journal.sourceType).toLowerCase() : undefined,
      sourceId: journal?.sourceId ? String(journal.sourceId) : undefined,
      accountingDate: journal?.accountingDate instanceof Date ? journal.accountingDate.toISOString() : undefined,
      section,
      debit: cashIn,
      credit: cashOut,
      movement,
    }
  })

  const pnl = await getProfitAndLoss(ctx, query)
  const depreciationAccount = accounts.find((row) => row.systemRole === ACCOUNT_ROLES.DEPRECIATION_EXPENSE)
  const periodTotals = await totalsForPeriods(organizationId, period.legalEntityId, [period.id])
  const depMovement = depreciationAccount ? periodTotals.get(depreciationAccount.id) : undefined
  const depreciation = depMovement
    ? signedMovement(
        depreciationAccount!.normalBalance as 'DEBIT' | 'CREDIT',
        depMovement.debit,
        depMovement.credit,
      )
    : '0.00'

  const directNet = addSignedMoney(
    addSignedMoney(buckets.operating, buckets.investing),
    addSignedMoney(buckets.financing, buckets.transfers),
  )
  const indirectOperating = addSignedMoney(String(pnl.netProfit), depreciation)
  const residual = addSignedMoney(netChange, directNet.startsWith('-') ? directNet.slice(1) : `-${directNet}`)

  return {
    fiscalPeriodId: period.id,
    periodName: period.name,
    method,
    source: 'cash_and_bank_ledgers',
    openingCash,
    closingCash,
    netChange,
    glClosingCash: closingCash,
    reconciled: compareMoney(signedAbs(directNet), signedAbs(netChange)) === 0 && directNet.startsWith('-') === netChange.startsWith('-'),
    cashAccountIds: cashIds,
    sections:
      method === 'direct'
        ? {
            operating: buckets.operating,
            investing: buckets.investing,
            financing: buckets.financing,
            transfers: buckets.transfers,
            netChange: directNet,
          }
        : {
            netProfit: pnl.netProfit,
            depreciation,
            operatingFromProfit: indirectOperating,
            operating: buckets.operating,
            investing: buckets.investing,
            financing: buckets.financing,
            transfers: buckets.transfers,
            residualToCash: residual,
            netChange,
          },
    items,
  }
}
