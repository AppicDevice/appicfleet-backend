import {
  ACCOUNT_STATUSES,
  DEFAULT_CHART_SEED,
  LEDGER_STATUSES,
  PERIOD_STATUSES,
} from '../../constants/accounting.js'
import {
  findAccountByCode,
  findAccountByRole,
  findMappedAccountId,
  findOpenPeriodCovering,
  insertAccount,
  insertFiscalPeriod,
  insertFiscalYear,
  listFiscalPeriods,
  listFiscalYears,
  updateAccount,
  upsertAccountMapping,
} from '../../repositories/accounting/accounting.repository.js'
import {
  findActiveBranchDimension,
  findLedgerByLegalEntity,
  insertLedger,
  upsertBranchDimension,
} from '../../repositories/accounting/architecture.repository.js'
import { findBranchById } from '../../repositories/branches/branch.repository.js'
import { findLegalEntityById } from '../../repositories/legal-entities/legal-entity.repository.js'
import { conflict, invalidField, notFound } from '../../utils/httpErrors.js'
import { normalBalanceForType } from './accounting-rules.js'

function yearBounds(accountingDate: Date): { year: number; startDate: Date; endDate: Date } {
  const year = accountingDate.getUTCFullYear()
  return {
    year,
    startDate: new Date(Date.UTC(year, 0, 1, 0, 0, 0, 0)),
    endDate: new Date(Date.UTC(year, 11, 31, 23, 59, 59, 999)),
  }
}

async function ensureLedger(
  organizationId: string,
  legalEntityId: string,
  branchId: string,
  actorUserId: string,
) {
  const branch = await findBranchById(branchId)
  if (!branch || branch.organizationId !== organizationId) throw notFound('Branch was not found.')
  if (branch.legalEntityId !== legalEntityId) {
    throw invalidField(
      'legalEntityId',
      'Cross-entity postings are rejected. Branch belongs to a different legal entity.',
    )
  }

  let ledger = await findLedgerByLegalEntity(organizationId, legalEntityId)
  if (!ledger) {
    const entity = await findLegalEntityById(legalEntityId)
    if (!entity || entity.organizationId !== organizationId) {
      throw notFound('Legal entity was not found.')
    }
    try {
      ledger = await insertLedger({
        organizationId,
        legalEntityId,
        code: `LED-${legalEntityId.slice(-6).toUpperCase()}`,
        name: `${entity.displayName || entity.legalName} Ledger`,
        baseCurrency: entity.defaultCurrency || 'AED',
        status: LEDGER_STATUSES.ACTIVE,
        branchDimensionEnabled: true,
        consolidationEnabled: false,
        createdBy: actorUserId,
        updatedBy: actorUserId,
      })
    } catch {
      ledger = await findLedgerByLegalEntity(organizationId, legalEntityId)
    }
  }
  if (!ledger || ledger.status !== LEDGER_STATUSES.ACTIVE) {
    throw invalidField(
      'legalEntityId',
      'No active ledger exists for this legal entity. Provision accounting architecture first.',
    )
  }

  if (ledger.branchDimensionEnabled) {
    const dimension = await findActiveBranchDimension(organizationId, legalEntityId, branchId)
    if (!dimension) {
      await upsertBranchDimension({
        organizationId,
        ledgerId: ledger.id,
        legalEntityId,
        branchId,
        isActive: true,
        includeInConsolidation: true,
        actorUserId,
      })
    }
  }
}

async function ensureChartMappings(organizationId: string, legalEntityId: string, actorUserId: string) {
  const parentCodes = new Set(
    DEFAULT_CHART_SEED.map((seed) => seed.parentCode).filter((code): code is string => Boolean(code)),
  )
  const codeToId = new Map<string, string>()

  for (const seed of DEFAULT_CHART_SEED) {
    let account =
      (seed.role ? await findAccountByRole(organizationId, seed.role) : null) ??
      (await findAccountByCode(organizationId, seed.code))
    if (!account) {
      const parentAccountId = seed.parentCode ? codeToId.get(seed.parentCode) : undefined
      const isHeader = parentCodes.has(seed.code) || !seed.role
      try {
        account = await insertAccount({
          organizationId,
          legalEntityId,
          code: seed.code,
          name: seed.name,
          accountType: seed.accountType,
          normalBalance: normalBalanceForType(seed.accountType),
          parentAccountId,
          isSystem: Boolean(seed.role),
          systemRole: seed.role,
          isPostable: !isHeader || Boolean(seed.role),
          status: ACCOUNT_STATUSES.ACTIVE,
          isActive: true,
          createdBy: actorUserId,
        })
      } catch {
        account =
          (seed.role ? await findAccountByRole(organizationId, seed.role) : null) ??
          (await findAccountByCode(organizationId, seed.code))
      }
    }
    if (!account) continue
    codeToId.set(seed.code, account.id)
    if (seed.role && !account.systemRole) {
      await updateAccount(account.id, { systemRole: seed.role, isSystem: true, updatedBy: actorUserId })
    }
    if (!seed.role) continue
    const mapped = await findMappedAccountId(organizationId, legalEntityId, seed.role)
    if (mapped) continue
    await upsertAccountMapping({
      organizationId,
      legalEntityId,
      role: seed.role,
      accountId: account.id,
      updatedBy: actorUserId,
    })
  }
}

async function ensureOpenPeriod(
  organizationId: string,
  legalEntityId: string,
  accountingDate: Date,
  actorUserId: string,
) {
  const open = await findOpenPeriodCovering(organizationId, legalEntityId, accountingDate)
  if (open) return

  const periods = await listFiscalPeriods(organizationId, legalEntityId)
  const covering = periods.find(
    (period) =>
      period.startDate.getTime() <= accountingDate.getTime() &&
      period.endDate.getTime() >= accountingDate.getTime(),
  )
  if (covering) {
    throw conflict('No open fiscal period covers the accounting date. Closed or locked periods reject ordinary posting.')
  }

  const bounds = yearBounds(accountingDate)
  const years = await listFiscalYears(organizationId, legalEntityId)
  let year = years.find(
    (row) =>
      row.startDate.getTime() <= accountingDate.getTime() && row.endDate.getTime() >= accountingDate.getTime(),
  )
  if (!year) {
    try {
      year = await insertFiscalYear({
        organizationId,
        legalEntityId,
        name: String(bounds.year),
        startDate: bounds.startDate,
        endDate: bounds.endDate,
        status: PERIOD_STATUSES.OPEN,
        createdBy: actorUserId,
      })
    } catch {
      const again = await listFiscalYears(organizationId, legalEntityId)
      year = again.find((row) => row.name === String(bounds.year))
    }
  }
  if (!year) {
    throw conflict('No open fiscal period covers the accounting date. Closed or locked periods reject ordinary posting.')
  }

  const periodNumber =
    periods
      .filter((period) => period.fiscalYearId === year.id)
      .reduce((max, period) => Math.max(max, period.periodNumber), 0) + 1
  try {
    await insertFiscalPeriod({
      organizationId,
      legalEntityId,
      fiscalYearId: year.id,
      name: `${bounds.year} P${periodNumber}`,
      periodNumber,
      startDate: year.startDate.getTime() <= bounds.startDate.getTime() ? year.startDate : bounds.startDate,
      endDate: year.endDate.getTime() >= bounds.endDate.getTime() ? year.endDate : bounds.endDate,
      status: PERIOD_STATUSES.OPEN,
      createdBy: actorUserId,
    })
  } catch {
    const created = await findOpenPeriodCovering(organizationId, legalEntityId, accountingDate)
    if (!created) {
      throw conflict('No open fiscal period covers the accounting date. Closed or locked periods reject ordinary posting.')
    }
  }
}

/**
 * Operational posting needs a ledger, chart mappings, and an open period.
 * Missing setup is created for the legal entity. A closed period is left closed.
 */
export async function ensureOperationalAccountingReady(input: {
  organizationId: string
  legalEntityId: string
  branchId: string
  accountingDate: Date
  actorUserId: string
}) {
  await ensureLedger(input.organizationId, input.legalEntityId, input.branchId, input.actorUserId)
  await ensureChartMappings(input.organizationId, input.legalEntityId, input.actorUserId)
  await ensureOpenPeriod(input.organizationId, input.legalEntityId, input.accountingDate, input.actorUserId)
}
