import { ACCOUNT_ROLES, ACCOUNT_STATUSES, ACCOUNT_TYPES } from '../../constants/accounting.js'
import { BANK_ACCOUNT_STATUSES } from '../../constants/banking.js'
import {
  findAccountByCode,
  findAccountById,
  findMappedAccountId,
  insertAccount,
  listAllAccounts,
} from '../../repositories/accounting/accounting.repository.js'
import { BankAccount } from '../../models/banking.model.js'
import { conflict, invalidField } from '../../utils/httpErrors.js'
import { ensureDefaultChartAccounts } from '../accounting/chart-seed.service.js'
import { normalBalanceForType } from '../accounting/accounting-rules.js'
import { toObjectId } from '../../repositories/object-id.js'

export async function resolveOperatingBankGlId(organizationId: string, legalEntityId: string) {
  const mapped = await findMappedAccountId(organizationId, legalEntityId, ACCOUNT_ROLES.BANK)
  const orgId = toObjectId(organizationId)
  const leId = toObjectId(legalEntityId)
  if (!orgId || !leId) return mapped
  const accounts = await BankAccount.find({
    organizationId: orgId,
    legalEntityId: leId,
    status: BANK_ACCOUNT_STATUSES.ACTIVE,
  })
    .sort({ createdAt: 1 })
    .lean()
  if (!accounts.length) return mapped
  const mappedBank = mapped
    ? accounts.find((row) => String(row.glAccountId) === mapped)
    : undefined
  return String((mappedBank ?? accounts[0]).glAccountId)
}

export async function findBankAccountByGlAccountId(organizationId: string, glAccountId: string) {
  const orgId = toObjectId(organizationId)
  const glId = toObjectId(glAccountId)
  if (!orgId || !glId) return null
  return BankAccount.findOne({ organizationId: orgId, glAccountId: glId }).lean()
}

export async function allocateBankGlAccount(input: {
  organizationId: string
  legalEntityId: string
  requestedGlAccountId?: string
  accountName: string
  actorUserId: string
}) {
  await ensureDefaultChartAccounts(input.organizationId, input.legalEntityId, input.actorUserId)
  const mappedId = await findMappedAccountId(input.organizationId, input.legalEntityId, ACCOUNT_ROLES.BANK)
  const requestedId = input.requestedGlAccountId || mappedId
  if (!requestedId) throw invalidField('glAccountId', 'Bank GL account is required.')

  const requested = await findAccountById(requestedId)
  if (!requested || requested.organizationId !== input.organizationId) {
    throw invalidField('glAccountId', 'GL account was not found in this organization.')
  }
  if (requested.accountType !== ACCOUNT_TYPES.ASSET) {
    throw invalidField('glAccountId', 'Bank accounts must map to an asset GL account (never revenue).')
  }
  if (requested.legalEntityId && requested.legalEntityId !== input.legalEntityId) {
    throw invalidField('glAccountId', 'GL account belongs to a different legal entity.')
  }

  const taken = await findBankAccountByGlAccountId(input.organizationId, requested.id)
  if (!taken && requested.isPostable && requested.status === ACCOUNT_STATUSES.ACTIVE) {
    return requested
  }

  const parent =
    (requested.parentAccountId ? await findAccountById(requested.parentAccountId) : null) ??
    (await findAccountByCode(input.organizationId, '1050'))
  if (!parent) throw conflict('Current Assets GL account is missing; seed the chart of accounts first.')

  const existing = await listAllAccounts(input.organizationId)
  const usedCodes = new Set(existing.map((row) => row.code.toUpperCase()))
  let code = ''
  for (let n = 1111; n <= 1199; n += 1) {
    const candidate = String(n)
    if (!usedCodes.has(candidate)) {
      code = candidate
      break
    }
  }
  if (!code) {
    for (let n = 2; n <= 99; n += 1) {
      const candidate = `1110-${n}`
      if (!usedCodes.has(candidate)) {
        code = candidate
        break
      }
    }
  }
  if (!code) throw conflict('No unused bank GL code is available.')

  const created = await insertAccount({
    organizationId: input.organizationId,
    legalEntityId: input.legalEntityId,
    code,
    name: `${input.accountName} ${code}`.slice(0, 200),
    accountType: ACCOUNT_TYPES.ASSET,
    normalBalance: normalBalanceForType(ACCOUNT_TYPES.ASSET),
    parentAccountId: parent.id,
    isSystem: false,
    isPostable: true,
    status: ACCOUNT_STATUSES.ACTIVE,
    isActive: true,
    allowOpeningBalance: true,
    createdBy: input.actorUserId,
  })
  return created
}
