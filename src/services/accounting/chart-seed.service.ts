import {
  ACCOUNT_STATUSES,
  DEFAULT_CHART_SEED,
  type AccountRole,
} from '../../constants/accounting.js'
import {
  findAccountByCode,
  findAccountByNameAndType,
  findAccountByRole,
  findMappedAccountId,
  insertAccount,
  updateAccount,
  upsertAccountMapping,
} from '../../repositories/accounting/accounting.repository.js'
import { normalBalanceForType } from './accounting-rules.js'

/**
 * Completes the default chart for a legal entity without duplicating matching accounts.
 * Matching order: system role, account code, then name + type.
 */
export async function ensureDefaultChartAccounts(
  organizationId: string,
  legalEntityId: string,
  actorUserId: string,
) {
  const parentCodes = new Set(
    DEFAULT_CHART_SEED.map((seed) => seed.parentCode).filter((code): code is string => Boolean(code)),
  )
  const codeToId = new Map<string, string>()
  let created = 0

  for (const seed of DEFAULT_CHART_SEED) {
    let account =
      (seed.role ? await findAccountByRole(organizationId, seed.role) : null) ??
      (await findAccountByCode(organizationId, seed.code)) ??
      (await findAccountByNameAndType(organizationId, seed.name, seed.accountType))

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
          normalBalance: seed.normalBalance ?? normalBalanceForType(seed.accountType),
          parentAccountId,
          isSystem: Boolean(seed.role) || isHeader,
          systemRole: seed.role,
          isPostable: !isHeader || Boolean(seed.role),
          status: ACCOUNT_STATUSES.ACTIVE,
          isActive: true,
          allowOpeningBalance: Boolean(seed.allowOpeningBalance),
          openingBalance: '0.00',
          createdBy: actorUserId,
        })
        created += 1
      } catch {
        account =
          (seed.role ? await findAccountByRole(organizationId, seed.role) : null) ??
          (await findAccountByCode(organizationId, seed.code)) ??
          (await findAccountByNameAndType(organizationId, seed.name, seed.accountType))
      }
    }

    if (!account) continue
    codeToId.set(seed.code, account.id)

    const patch: Record<string, unknown> = { updatedBy: actorUserId }
    if (seed.role && account.systemRole !== seed.role) {
      patch.systemRole = seed.role
      patch.isSystem = true
    }
    if (seed.normalBalance && account.normalBalance !== seed.normalBalance) {
      patch.normalBalance = seed.normalBalance
    }
    if (seed.allowOpeningBalance && !account.allowOpeningBalance) {
      patch.allowOpeningBalance = true
    }
    if (Object.keys(patch).length > 1) {
      await updateAccount(account.id, patch)
    }

    if (!seed.role) continue
    const mapped = await findMappedAccountId(organizationId, legalEntityId, seed.role)
    if (mapped) continue
    await upsertAccountMapping({
      organizationId,
      legalEntityId,
      role: seed.role as AccountRole,
      accountId: account.id,
      updatedBy: actorUserId,
    })
  }

  for (const seed of DEFAULT_CHART_SEED) {
    if (!seed.parentCode) continue
    const accountId = codeToId.get(seed.code)
    const parentId = codeToId.get(seed.parentCode)
    if (!accountId || !parentId) continue
    const account =
      (await findAccountByCode(organizationId, seed.code)) ??
      (seed.role ? await findAccountByRole(organizationId, seed.role) : null)
    if (account && account.parentAccountId !== parentId) {
      await updateAccount(account.id, { parentAccountId: parentId, updatedBy: actorUserId })
    }
    await updateAccount(parentId, { isPostable: false, updatedBy: actorUserId })
  }

  return { created, total: DEFAULT_CHART_SEED.length }
}
