import {
  BANK_ACCOUNT_STATUSES,
  BANK_CHEQUE_STATUSES,
  BANK_LINE_MATCH_STATUSES,
  BANK_MATCH_TARGET_TYPES,
  BANK_STATEMENT_STATUSES,
  BANK_TRANSFER_STATUSES,
  BANK_UNMATCHED_BUCKETS,
  type BankAccountStatus,
  type BankChequeStatus,
  type BankMatchTargetType,
  type BankStatementStatus,
  type BankTransferStatus,
} from '../../constants/banking.js'
import { ACCOUNT_ROLES, ACCOUNT_TYPES, JOURNAL_TYPES } from '../../constants/accounting.js'
import { PERMISSIONS } from '../../constants/permissions.js'
import { toPublicEnum } from '../../constants/vehicles.js'
import { findAccountById, findMappedAccountId } from '../../repositories/accounting/accounting.repository.js'
import {
  countBankAccountStats,
  findBankAccountByNumber,
  findStatementLineById,
  insertBankAccount,
  insertBankCheque,
  insertBankMatch,
  insertBankStatement,
  insertBankTransfer,
  listBankAccounts,
  listBankCheques,
  listBankStatements,
  listBankTransfers,
  listStatementLines,
  markStatementReconciled,
  markTransferPosted,
  nextTransferNumber,
  setStatementLineMatch,
  updateBankAccount,
  updateBankChequeStatus,
  type BankAccountRecord,
  type BankChequeRecord,
  type BankStatementLineRecord,
  type BankStatementRecord,
  type BankTransferRecord,
} from '../../repositories/banking/banking.repository.js'
import { allocateBankGlAccount } from './bank-gl.js'
import {
  bookBalanceFromRegister,
  glBalanceForAccount,
  listBankRegister,
  type BankRegisterRow,
} from './banking-register.js'
import { ensureOperationalAccountingReady } from '../accounting/operational-readiness.service.js'
import type { AccessContext, RequestMeta } from '../../types/access.js'
import { conflict, invalidField, notFound } from '../../utils/httpErrors.js'
import { compareMoney, isZeroMoney, normalizeMoney } from '../../utils/money.js'
import { resolvePagination, toPaginated } from '../../utils/pagination.js'
import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES, recordAuditEvent } from '../audit/audit.service.js'
import { assertPermission, hasBranchAccess, hasPermission } from '../authorization/authorization.service.js'
import { createJournalDraft, postJournal } from '../accounting/posting.service.js'
import {
  canAccessBankingRecord,
  isOrganizationWide,
  loadAccessibleBankAccount,
  loadAccessibleBankCheque,
  loadAccessibleBankStatement,
  loadAccessibleBankTransfer,
  resolveBankingOrganization,
} from './banking-access.js'

function maskNumber(value: string | undefined, reveal: boolean) {
  if (!value) return value
  if (reveal) return value
  return `•••• ${value.slice(-4)}`
}

async function toAccountResource(ctx: AccessContext, row: BankAccountRecord) {
  const reveal = hasPermission(ctx, PERMISSIONS.BANKING_MANAGE)
  const gl = await findAccountById(row.glAccountId)
  const register = await listBankRegister(row)
  const bookBalance = bookBalanceFromRegister(row.openingBalance, register)
  const glBalance = await glBalanceForAccount(row.organizationId, row.glAccountId)
  return {
    id: row.id,
    organizationId: row.organizationId,
    legalEntityId: row.legalEntityId,
    branchId: row.branchId,
    name: row.name,
    accountNumber: maskNumber(row.accountNumber, reveal) ?? row.accountNumber,
    bankName: row.bankName,
    currency: row.currency,
    glAccountId: row.glAccountId,
    glAccountCode: gl?.code,
    iban: maskNumber(row.iban, reveal),
    swiftCode: row.swiftCode,
    openingBalance: row.openingBalance,
    bookBalance,
    glBalance,
    glAgrees: compareMoney(bookBalance, glBalance) === 0,
    status: toPublicEnum(row.status),
    notes: row.notes,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

async function postBankJournal(
  ctx: AccessContext,
  account: BankAccountRecord,
  input: {
    accountingDate: Date
    description: string
    sourceType: string
    sourceId: string
    sourceKey: string
    lines: Array<{ accountId: string; debit: string; credit: string; description?: string; reference?: string }>
  },
  meta: RequestMeta,
) {
  await ensureOperationalAccountingReady({
    organizationId: account.organizationId,
    legalEntityId: account.legalEntityId,
    branchId: account.branchId,
    accountingDate: input.accountingDate,
    actorUserId: ctx.userId,
  })
  const draft = await createJournalDraft(
    ctx,
    {
      organizationId: account.organizationId,
      legalEntityId: account.legalEntityId,
      branchId: account.branchId,
      journalType: JOURNAL_TYPES.BANK,
      accountingDate: input.accountingDate,
      description: input.description,
      sourceModule: 'banking',
      sourceType: input.sourceType,
      sourceId: input.sourceId,
      sourceIdempotencyKey: input.sourceKey,
      currency: account.currency,
      lines: input.lines,
    },
    meta,
    { trustOperationalCaller: true },
  )
  if (String(draft.status).toUpperCase() === 'POSTED') return draft
  return postJournal(ctx, draft.id, meta, { bypassSensitivityGate: true, trustOperationalCaller: true })
}

function sameDay(left: Date, right: string) {
  return left.toISOString().slice(0, 10) === right
}

function daysApart(left: Date, right: string) {
  const a = Date.parse(left.toISOString().slice(0, 10))
  const b = Date.parse(right)
  return Math.abs(a - b) / 86_400_000
}

function textHit(haystack: string | undefined, needle: string | undefined) {
  if (!haystack || !needle) return false
  return haystack.toLowerCase().includes(needle.toLowerCase()) || needle.toLowerCase().includes(haystack.toLowerCase())
}

function classifyUnmatched(
  line: BankStatementLineRecord,
  lines: BankStatementLineRecord[],
  register: BankRegisterRow[],
) {
  const amount = normalizeMoney(line.amount)
  const duplicate = lines.some(
    (other) =>
      other.id !== line.id &&
      compareMoney(normalizeMoney(other.amount), amount) === 0 &&
      other.lineDate.toISOString().slice(0, 10) === line.lineDate.toISOString().slice(0, 10) &&
      (other.reference ?? '') === (line.reference ?? '') &&
      (other.bankTransactionId ?? '') === (line.bankTransactionId ?? ''),
  )
  if (duplicate) return BANK_UNMATCHED_BUCKETS.DUPLICATE
  if (/charge|fee|commission/i.test(`${line.description} ${line.counterparty ?? ''}`)) {
    return BANK_UNMATCHED_BUCKETS.BANK_CHARGE
  }
  const timing = register.some(
    (row) =>
      compareMoney(row.signedAmount, amount) === 0 &&
      daysApart(line.lineDate, row.date) > 0 &&
      daysApart(line.lineDate, row.date) <= 5,
  )
  if (timing) return BANK_UNMATCHED_BUCKETS.TIMING
  return compareMoney(amount, '0.00') >= 0 ? BANK_UNMATCHED_BUCKETS.DEPOSIT : BANK_UNMATCHED_BUCKETS.WITHDRAWAL
}

function pickAutoMatch(line: BankStatementLineRecord, register: BankRegisterRow[], used: Set<string>) {
  const amount = normalizeMoney(line.amount)
  const open = register.filter((row) => !used.has(`${row.targetType}:${row.id}`))
  const byBankId = line.bankTransactionId
    ? open.filter((row) => row.bankTransactionId === line.bankTransactionId || row.reference === line.bankTransactionId)
    : []
  if (byBankId.length === 1 && compareMoney(byBankId[0].signedAmount, amount) === 0) return byBankId[0]
  const byRef = line.reference
    ? open.filter(
        (row) =>
          (row.reference === line.reference || row.bankTransactionId === line.reference) &&
          compareMoney(row.signedAmount, amount) === 0 &&
          sameDay(line.lineDate, row.date),
      )
    : []
  if (byRef.length === 1) return byRef[0]
  const byParty = open.filter(
    (row) =>
      compareMoney(row.signedAmount, amount) === 0 &&
      sameDay(line.lineDate, row.date) &&
      (textHit(row.counterparty, line.counterparty) || textHit(row.description, line.counterparty) || textHit(row.counterparty, line.description)),
  )
  if (byParty.length === 1) return byParty[0]
  const byAmountDate = open.filter(
    (row) => compareMoney(row.signedAmount, amount) === 0 && sameDay(line.lineDate, row.date),
  )
  if (byAmountDate.length === 1) return byAmountDate[0]
  return null
}

function toStatementResource(row: BankStatementRecord) {
  return {
    id: row.id,
    organizationId: row.organizationId,
    legalEntityId: row.legalEntityId,
    branchId: row.branchId,
    bankAccountId: row.bankAccountId,
    statementDate: row.statementDate.toISOString().slice(0, 10),
    periodStart: row.periodStart.toISOString().slice(0, 10),
    periodEnd: row.periodEnd.toISOString().slice(0, 10),
    openingBalance: row.openingBalance,
    closingBalance: row.closingBalance,
    currency: row.currency,
    status: toPublicEnum(row.status),
    externalReference: row.externalReference,
    lineCount: row.lineCount,
    matchedCount: row.matchedCount,
    createdAt: row.createdAt.toISOString(),
  }
}

function toTransferResource(row: BankTransferRecord) {
  return {
    id: row.id,
    organizationId: row.organizationId,
    legalEntityId: row.legalEntityId,
    branchId: row.branchId,
    transferNumber: row.transferNumber,
    fromBankAccountId: row.fromBankAccountId,
    toBankAccountId: row.toBankAccountId,
    amount: row.amount,
    currency: row.currency,
    transferDate: row.transferDate.toISOString().slice(0, 10),
    description: row.description,
    status: toPublicEnum(row.status),
    /** D046 acceptance: internal transfer must never create revenue. */
    createsRevenue: false,
    journalId: row.journalId,
    createdAt: row.createdAt.toISOString(),
  }
}

function toChequeResource(row: BankChequeRecord) {
  return {
    id: row.id,
    organizationId: row.organizationId,
    legalEntityId: row.legalEntityId,
    branchId: row.branchId,
    bankAccountId: row.bankAccountId,
    chequeNumber: row.chequeNumber,
    payee: row.payee,
    amount: row.amount,
    currency: row.currency,
    issueDate: row.issueDate.toISOString().slice(0, 10),
    clearDate: row.clearDate?.toISOString().slice(0, 10),
    status: toPublicEnum(row.status),
    memo: row.memo,
    createdAt: row.createdAt.toISOString(),
  }
}

async function audit(
  action: (typeof AUDIT_ACTIONS)[keyof typeof AUDIT_ACTIONS],
  entityType: (typeof AUDIT_ENTITY_TYPES)[keyof typeof AUDIT_ENTITY_TYPES],
  entityId: string,
  organizationId: string,
  branchId: string,
  userId: string,
  meta: RequestMeta,
  metadata?: Record<string, unknown>,
) {
  await recordAuditEvent({
    action,
    entityType,
    entityId,
    organizationId,
    branchId,
    actorUserId: userId,
    metadata,
    meta,
  })
}

async function assertAssetBankGl(glAccountId: string, organizationId: string, field: string) {
  const account = await findAccountById(glAccountId)
  if (!account || account.organizationId !== organizationId) {
    throw invalidField(field, 'GL account was not found in this organization.')
  }
  if (!account.isPostable) {
    throw invalidField(field, 'GL account must be postable.')
  }
  if (account.accountType !== ACCOUNT_TYPES.ASSET) {
    throw invalidField(field, 'Bank accounts must map to an asset GL account (never revenue).')
  }
  return account
}

export async function listBankAccountDirectory(
  ctx: AccessContext,
  query: {
    organizationId?: string
    search?: string
    status?: string
    legalEntityId?: string
    branchId?: string
    page?: number
    pageSize?: number
    limit?: number
  },
) {
  assertPermission(ctx, PERMISSIONS.BANKING_VIEW)
  const organizationId = resolveBankingOrganization(ctx, query.organizationId)
  if (query.branchId && !hasBranchAccess(ctx, query.branchId, organizationId)) {
    throw notFound('Branch was not found.')
  }
  const orgWide = isOrganizationWide(ctx)
  const pagination = resolvePagination(query)
  const page = await listBankAccounts({
    organizationId,
    branchIds: orgWide ? undefined : [...ctx.branchIds],
    legalEntityIds: !orgWide && ctx.legalEntityIds.length > 0 ? [...ctx.legalEntityIds] : undefined,
    skip: pagination.skip,
    take: pagination.take,
    search: query.search,
    status: query.status?.toUpperCase() as BankAccountStatus | undefined,
    legalEntityId: query.legalEntityId,
    branchId: query.branchId,
  })
  const items = []
  for (const row of page.items) items.push(await toAccountResource(ctx, row))
  return toPaginated(items, pagination.page, pagination.limit, page.total)
}

export async function getBankAccountStats(ctx: AccessContext, organizationId?: string) {
  assertPermission(ctx, PERMISSIONS.BANKING_VIEW)
  const orgId = resolveBankingOrganization(ctx, organizationId)
  const orgWide = isOrganizationWide(ctx)
  return countBankAccountStats({
    organizationId: orgId,
    branchIds: orgWide ? undefined : [...ctx.branchIds],
    legalEntityIds: !orgWide && ctx.legalEntityIds.length > 0 ? [...ctx.legalEntityIds] : undefined,
  })
}

export async function getBankAccount(ctx: AccessContext, id: string) {
  assertPermission(ctx, PERMISSIONS.BANKING_VIEW)
  return toAccountResource(ctx, await loadAccessibleBankAccount(ctx, id))
}

export async function createBankAccount(
  ctx: AccessContext,
  body: {
    organizationId?: string
    legalEntityId: string
    branchId: string
    name: string
    accountNumber?: string
    bankName: string
    currency: string
    glAccountId?: string
    iban?: string
    swiftCode?: string
    openingBalance?: string
    notes?: string
  },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.BANKING_MANAGE)
  const organizationId = resolveBankingOrganization(ctx, body.organizationId)
  if (!hasBranchAccess(ctx, body.branchId, organizationId)) throw notFound('Branch was not found.')
  if (!canAccessBankingRecord(ctx, { organizationId, branchId: body.branchId, legalEntityId: body.legalEntityId })) {
    throw notFound('Scope was not found.')
  }
  const iban = body.iban?.trim()
  const accountNumber = (body.accountNumber?.trim() || iban || '').replace(/\s+/g, '')
  if (!accountNumber) throw invalidField('accountNumber', 'Account number or IBAN is required.')
  if (await findBankAccountByNumber(organizationId, accountNumber)) {
    throw conflict('A bank account with this account number already exists.')
  }
  const gl = await allocateBankGlAccount({
    organizationId,
    legalEntityId: body.legalEntityId,
    requestedGlAccountId: body.glAccountId,
    accountName: body.name.trim(),
    actorUserId: ctx.userId,
  })
  await assertAssetBankGl(gl.id, organizationId, 'glAccountId')
  const openingBalance = normalizeMoney(body.openingBalance ?? '0.00')
  const account = await insertBankAccount({
    organizationId,
    legalEntityId: body.legalEntityId,
    branchId: body.branchId,
    name: body.name.trim(),
    accountNumber,
    bankName: body.bankName.trim(),
    currency: body.currency,
    glAccountId: gl.id,
    iban,
    swiftCode: body.swiftCode?.trim(),
    openingBalance,
    notes: body.notes?.trim(),
    createdBy: ctx.userId,
  })
  if (!isZeroMoney(openingBalance)) {
    const equityId = await findMappedAccountId(organizationId, body.legalEntityId, ACCOUNT_ROLES.OPENING_EQUITY)
    if (!equityId) throw conflict('Opening equity account mapping is not configured.')
    const inbound = compareMoney(openingBalance, '0.00') > 0
    const amount = inbound ? openingBalance : openingBalance.replace(/^-/, '')
    await postBankJournal(
      ctx,
      account,
      {
        accountingDate: new Date(),
        description: `Opening balance ${account.name}`,
        sourceType: 'BANK_OPENING',
        sourceId: account.id,
        sourceKey: `bank-opening:${account.id}`,
        lines: inbound
          ? [
              { accountId: account.glAccountId, debit: amount, credit: '0.00', description: 'Bank opening balance' },
              { accountId: equityId, debit: '0.00', credit: amount, description: 'Opening equity' },
            ]
          : [
              { accountId: equityId, debit: amount, credit: '0.00', description: 'Opening equity' },
              { accountId: account.glAccountId, debit: '0.00', credit: amount, description: 'Bank opening balance' },
            ],
      },
      meta,
    )
  }
  await audit(
    AUDIT_ACTIONS.BANK_ACCOUNT_CREATE,
    AUDIT_ENTITY_TYPES.BANK_ACCOUNT,
    account.id,
    organizationId,
    account.branchId,
    ctx.userId,
    meta,
  )
  return toAccountResource(ctx, account)
}

export async function updateBankAccountRecord(
  ctx: AccessContext,
  id: string,
  body: {
    name?: string
    bankName?: string
    iban?: string | null
    swiftCode?: string | null
    notes?: string | null
    status?: string
  },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.BANKING_MANAGE)
  const existing = await loadAccessibleBankAccount(ctx, id)
  const status = body.status?.toUpperCase() as BankAccountStatus | undefined
  if (status && !(Object.values(BANK_ACCOUNT_STATUSES) as string[]).includes(status)) {
    throw invalidField('status', 'Unsupported bank account status.')
  }
  const updated = await updateBankAccount(existing.id, {
    name: body.name?.trim(),
    bankName: body.bankName?.trim(),
    iban: body.iban === null ? null : body.iban?.trim(),
    swiftCode: body.swiftCode === null ? null : body.swiftCode?.trim(),
    notes: body.notes === null ? null : body.notes?.trim(),
    status,
    updatedBy: ctx.userId,
  })
  if (!updated) throw conflict('Bank account could not be updated.')
  await audit(
    AUDIT_ACTIONS.BANK_ACCOUNT_UPDATE,
    AUDIT_ENTITY_TYPES.BANK_ACCOUNT,
    updated.id,
    updated.organizationId,
    updated.branchId,
    ctx.userId,
    meta,
  )
  return toAccountResource(ctx, updated)
}

export async function listStatementDirectory(
  ctx: AccessContext,
  query: {
    organizationId?: string
    bankAccountId?: string
    status?: string
    page?: number
    pageSize?: number
    limit?: number
  },
) {
  assertPermission(ctx, PERMISSIONS.BANKING_VIEW)
  const organizationId = resolveBankingOrganization(ctx, query.organizationId)
  const orgWide = isOrganizationWide(ctx)
  const pagination = resolvePagination(query)
  const page = await listBankStatements({
    organizationId,
    branchIds: orgWide ? undefined : [...ctx.branchIds],
    skip: pagination.skip,
    take: pagination.take,
    bankAccountId: query.bankAccountId,
    status: query.status?.toUpperCase() as BankStatementStatus | undefined,
  })
  return toPaginated(page.items.map(toStatementResource), pagination.page, pagination.limit, page.total)
}

export async function getBankStatement(ctx: AccessContext, id: string) {
  assertPermission(ctx, PERMISSIONS.BANKING_VIEW)
  const statement = await loadAccessibleBankStatement(ctx, id)
  const lines = await listStatementLines(statement.id)
  const account = await loadAccessibleBankAccount(ctx, statement.bankAccountId)
  const register = await listBankRegister(account)
  const unmatched = {
    deposits: 0,
    withdrawals: 0,
    duplicates: 0,
    bankCharges: 0,
    timingDifferences: 0,
  }
  const mapped = lines.map((line) => {
    const bucket =
      line.matchStatus === BANK_LINE_MATCH_STATUSES.UNMATCHED
        ? classifyUnmatched(line, lines, register)
        : undefined
    if (bucket === BANK_UNMATCHED_BUCKETS.DEPOSIT) unmatched.deposits += 1
    if (bucket === BANK_UNMATCHED_BUCKETS.WITHDRAWAL) unmatched.withdrawals += 1
    if (bucket === BANK_UNMATCHED_BUCKETS.DUPLICATE) unmatched.duplicates += 1
    if (bucket === BANK_UNMATCHED_BUCKETS.BANK_CHARGE) unmatched.bankCharges += 1
    if (bucket === BANK_UNMATCHED_BUCKETS.TIMING) unmatched.timingDifferences += 1
    return {
      id: line.id,
      lineDate: line.lineDate.toISOString().slice(0, 10),
      description: line.description,
      amount: line.amount,
      reference: line.reference,
      counterparty: line.counterparty,
      bankTransactionId: line.bankTransactionId,
      matchStatus: toPublicEnum(line.matchStatus),
      ignoreReason: line.ignoreReason,
      unmatchedBucket: bucket ? toPublicEnum(bucket) : undefined,
      sortOrder: line.sortOrder,
    }
  })
  return {
    ...toStatementResource(statement),
    unmatched,
    lines: mapped,
  }
}

export async function importBankStatement(
  ctx: AccessContext,
  body: {
    organizationId?: string
    bankAccountId: string
    statementDate: Date
    periodStart: Date
    periodEnd: Date
    openingBalance: string
    closingBalance: string
    externalReference?: string
    lines: Array<{
      lineDate: Date
      description: string
      amount: string
      reference?: string
      counterparty?: string
      bankTransactionId?: string
    }>
  },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.BANKING_RECONCILE)
  const account = await loadAccessibleBankAccount(ctx, body.bankAccountId)
  if (account.status !== BANK_ACCOUNT_STATUSES.ACTIVE) {
    throw conflict('Only active bank accounts can import statements.')
  }
  if (!body.lines?.length) throw invalidField('lines', 'At least one statement line is required.')
  const statement = await insertBankStatement({
    organizationId: account.organizationId,
    legalEntityId: account.legalEntityId,
    branchId: account.branchId,
    bankAccountId: account.id,
    statementDate: body.statementDate,
    periodStart: body.periodStart,
    periodEnd: body.periodEnd,
    openingBalance: normalizeMoney(body.openingBalance),
    closingBalance: normalizeMoney(body.closingBalance),
    currency: account.currency,
    externalReference: body.externalReference?.trim(),
    createdBy: ctx.userId,
    lines: body.lines.map((line) => ({
      lineDate: line.lineDate,
      description: line.description.trim(),
      amount: normalizeMoney(line.amount),
      reference: line.reference?.trim(),
      counterparty: line.counterparty?.trim(),
      bankTransactionId: line.bankTransactionId?.trim(),
    })),
  })
  await autoMatchStatement(ctx, statement.id, meta)
  await audit(
    AUDIT_ACTIONS.BANK_STATEMENT_IMPORT,
    AUDIT_ENTITY_TYPES.BANK_STATEMENT,
    statement.id,
    account.organizationId,
    account.branchId,
    ctx.userId,
    meta,
    { lineCount: body.lines.length },
  )
  return getBankStatement(ctx, statement.id)
}

async function autoMatchStatement(ctx: AccessContext, statementId: string, meta: RequestMeta) {
  const statement = await loadAccessibleBankStatement(ctx, statementId)
  const account = await loadAccessibleBankAccount(ctx, statement.bankAccountId)
  const register = await listBankRegister(account)
  const lines = await listStatementLines(statement.id)
  const used = new Set<string>()
  for (const line of lines) {
    if (line.matchStatus !== BANK_LINE_MATCH_STATUSES.UNMATCHED) continue
    const hit = pickAutoMatch(line, register, used)
    if (!hit) continue
    used.add(`${hit.targetType}:${hit.id}`)
    await insertBankMatch({
      organizationId: statement.organizationId,
      statementLineId: line.id,
      bankAccountId: statement.bankAccountId,
      targetType: hit.targetType,
      targetId: hit.id,
      amount: line.amount,
      matchedBy: ctx.userId,
      notes: 'Automatic match',
    })
    await setStatementLineMatch(line.id, BANK_LINE_MATCH_STATUSES.MATCHED, statement.id, 1)
    await audit(
      AUDIT_ACTIONS.BANK_LINE_MATCH,
      AUDIT_ENTITY_TYPES.BANK_STATEMENT,
      statement.id,
      statement.organizationId,
      statement.branchId,
      ctx.userId,
      meta,
      { lineId: line.id, targetType: hit.targetType, targetId: hit.id, automatic: true },
    )
  }
}

export async function autoMatchBankStatement(ctx: AccessContext, id: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.BANKING_RECONCILE)
  const statement = await loadAccessibleBankStatement(ctx, id)
  if (statement.status === BANK_STATEMENT_STATUSES.RECONCILED) {
    throw conflict('Reconciled statements cannot be matched further.')
  }
  await autoMatchStatement(ctx, id, meta)
  return getBankStatement(ctx, id)
}

export async function ignoreStatementLine(
  ctx: AccessContext,
  statementId: string,
  body: { lineId: string; reason: string },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.BANKING_RECONCILE)
  const statement = await loadAccessibleBankStatement(ctx, statementId)
  if (statement.status === BANK_STATEMENT_STATUSES.RECONCILED) {
    throw conflict('Reconciled statements cannot be changed.')
  }
  const line = await findStatementLineById(body.lineId)
  if (!line || line.statementId !== statement.id) throw notFound('Statement line was not found.')
  if (line.matchStatus !== BANK_LINE_MATCH_STATUSES.UNMATCHED) {
    throw conflict('Only unmatched statement lines can be ignored.')
  }
  await setStatementLineMatch(line.id, BANK_LINE_MATCH_STATUSES.IGNORED, statement.id, 1, {
    ignoreReason: body.reason.trim(),
  })
  await audit(
    AUDIT_ACTIONS.BANK_LINE_MATCH,
    AUDIT_ENTITY_TYPES.BANK_STATEMENT,
    statement.id,
    statement.organizationId,
    statement.branchId,
    ctx.userId,
    meta,
    { lineId: line.id, ignored: true, reason: body.reason.trim() },
  )
  return getBankStatement(ctx, statement.id)
}

export async function matchStatementLine(
  ctx: AccessContext,
  statementId: string,
  body: {
    lineId: string
    targetType: string
    targetId: string
    notes?: string
  },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.BANKING_RECONCILE)
  const statement = await loadAccessibleBankStatement(ctx, statementId)
  if (statement.status === BANK_STATEMENT_STATUSES.RECONCILED) {
    throw conflict('Reconciled statements cannot be matched further.')
  }
  const line = await findStatementLineById(body.lineId)
  if (!line || line.statementId !== statement.id) throw notFound('Statement line was not found.')
  if (line.matchStatus === BANK_LINE_MATCH_STATUSES.MATCHED) {
    throw conflict('Statement line is already matched.')
  }
  const targetType = body.targetType.toUpperCase() as BankMatchTargetType
  if (!(Object.values(BANK_MATCH_TARGET_TYPES) as string[]).includes(targetType)) {
    throw invalidField('targetType', 'Unsupported match target type.')
  }
  await insertBankMatch({
    organizationId: statement.organizationId,
    statementLineId: line.id,
    bankAccountId: statement.bankAccountId,
    targetType,
    targetId: body.targetId,
    amount: line.amount,
    matchedBy: ctx.userId,
    notes: body.notes?.trim(),
  })
  await setStatementLineMatch(line.id, BANK_LINE_MATCH_STATUSES.MATCHED, statement.id, 1)
  await audit(
    AUDIT_ACTIONS.BANK_LINE_MATCH,
    AUDIT_ENTITY_TYPES.BANK_STATEMENT,
    statement.id,
    statement.organizationId,
    statement.branchId,
    ctx.userId,
    meta,
    { lineId: line.id, targetType, targetId: body.targetId },
  )
  return getBankStatement(ctx, statement.id)
}

export async function reconcileBankStatement(ctx: AccessContext, id: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.BANKING_RECONCILE)
  const statement = await loadAccessibleBankStatement(ctx, id)
  const lines = await listStatementLines(statement.id)
  const unmatched = lines.filter((line) => line.matchStatus === BANK_LINE_MATCH_STATUSES.UNMATCHED)
  if (unmatched.length) {
    throw conflict('All statement lines must be matched or ignored before reconciliation.')
  }
  const reconciled = await markStatementReconciled(statement.id)
  if (!reconciled) throw conflict('Statement could not be reconciled.')
  await audit(
    AUDIT_ACTIONS.BANK_STATEMENT_RECONCILE,
    AUDIT_ENTITY_TYPES.BANK_STATEMENT,
    reconciled.id,
    reconciled.organizationId,
    reconciled.branchId,
    ctx.userId,
    meta,
  )
  return getBankStatement(ctx, reconciled.id)
}

export async function listTransferDirectory(
  ctx: AccessContext,
  query: { organizationId?: string; status?: string; page?: number; pageSize?: number; limit?: number },
) {
  assertPermission(ctx, PERMISSIONS.BANKING_VIEW)
  const organizationId = resolveBankingOrganization(ctx, query.organizationId)
  const orgWide = isOrganizationWide(ctx)
  const pagination = resolvePagination(query)
  const page = await listBankTransfers({
    organizationId,
    branchIds: orgWide ? undefined : [...ctx.branchIds],
    skip: pagination.skip,
    take: pagination.take,
    status: query.status?.toUpperCase() as BankTransferStatus | undefined,
  })
  return toPaginated(page.items.map(toTransferResource), pagination.page, pagination.limit, page.total)
}

export async function getBankTransfer(ctx: AccessContext, id: string) {
  assertPermission(ctx, PERMISSIONS.BANKING_VIEW)
  return toTransferResource(await loadAccessibleBankTransfer(ctx, id))
}

/**
 * D046 — create and post an internal bank transfer.
 * Acceptance: never creates revenue (only Dr destination bank / Cr source bank assets).
 */
export async function createAndPostBankTransfer(
  ctx: AccessContext,
  body: {
    organizationId?: string
    fromBankAccountId: string
    toBankAccountId: string
    amount: string
    transferDate: Date
    description?: string
    idempotencyKey?: string
  },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.BANKING_TRANSFER)
  if (body.fromBankAccountId === body.toBankAccountId) {
    throw invalidField('toBankAccountId', 'Source and destination bank accounts must differ.')
  }
  const from = await loadAccessibleBankAccount(ctx, body.fromBankAccountId)
  const to = await loadAccessibleBankAccount(ctx, body.toBankAccountId)
  if (from.organizationId !== to.organizationId) {
    throw invalidField('toBankAccountId', 'Both bank accounts must belong to the same organization.')
  }
  if (from.legalEntityId !== to.legalEntityId) {
    throw invalidField('toBankAccountId', 'Internal transfers must stay within the same legal entity.')
  }
  if (from.currency !== to.currency) {
    throw invalidField('toBankAccountId', 'Bank accounts must share the same currency.')
  }
  if (from.status !== BANK_ACCOUNT_STATUSES.ACTIVE || to.status !== BANK_ACCOUNT_STATUSES.ACTIVE) {
    throw conflict('Both bank accounts must be active.')
  }
  const fromGl = await assertAssetBankGl(from.glAccountId, from.organizationId, 'fromBankAccountId')
  const toGl = await assertAssetBankGl(to.glAccountId, to.organizationId, 'toBankAccountId')
  if (fromGl.accountType === ACCOUNT_TYPES.REVENUE || toGl.accountType === ACCOUNT_TYPES.REVENUE) {
    throw conflict('Internal transfer cannot touch revenue accounts.')
  }
  const amount = normalizeMoney(body.amount)
  if (compareMoney(amount, '0.00') <= 0) throw invalidField('amount', 'Transfer amount must be positive.')

  const transferNumber = await nextTransferNumber(from.organizationId)
  const sourceKey = body.idempotencyKey?.trim() || `bank-transfer:${transferNumber}`
  const draft = await insertBankTransfer({
    organizationId: from.organizationId,
    legalEntityId: from.legalEntityId,
    branchId: from.branchId,
    transferNumber,
    fromBankAccountId: from.id,
    toBankAccountId: to.id,
    amount,
    currency: from.currency,
    transferDate: body.transferDate,
    description: body.description?.trim(),
    sourceIdempotencyKey: sourceKey,
    createdBy: ctx.userId,
  })

  const journal = await createJournalDraft(
    ctx,
    {
      organizationId: from.organizationId,
      legalEntityId: from.legalEntityId,
      branchId: from.branchId,
      journalType: JOURNAL_TYPES.BANK,
      accountingDate: body.transferDate,
      description: body.description?.trim() || `Bank transfer ${transferNumber}`,
      sourceModule: 'banking',
      sourceType: 'BANK_TRANSFER',
      sourceId: draft.id,
      sourceIdempotencyKey: sourceKey,
      currency: from.currency,
      lines: [
        {
          accountId: to.glAccountId,
          debit: amount,
          credit: '0.00',
          description: `Transfer in from ${from.name}`,
          reference: transferNumber,
        },
        {
          accountId: from.glAccountId,
          debit: '0.00',
          credit: amount,
          description: `Transfer out to ${to.name}`,
          reference: transferNumber,
        },
      ],
    },
    meta,
  )

  const posted = await postJournal(ctx, journal.id, meta)
  const transfer = await markTransferPosted(draft.id, posted.id)
  if (!transfer) throw conflict('Transfer could not be posted.')
  if (transfer.createsRevenue) {
    throw conflict('Internal transfer incorrectly flagged as revenue-creating.')
  }
  await audit(
    AUDIT_ACTIONS.BANK_TRANSFER_POST,
    AUDIT_ENTITY_TYPES.BANK_TRANSFER,
    transfer.id,
    transfer.organizationId,
    transfer.branchId,
    ctx.userId,
    meta,
    { journalId: posted.id, createsRevenue: false },
  )
  return toTransferResource(transfer)
}

export async function listChequeDirectory(
  ctx: AccessContext,
  query: {
    organizationId?: string
    bankAccountId?: string
    status?: string
    page?: number
    pageSize?: number
    limit?: number
  },
) {
  assertPermission(ctx, PERMISSIONS.BANKING_VIEW)
  const organizationId = resolveBankingOrganization(ctx, query.organizationId)
  const orgWide = isOrganizationWide(ctx)
  const pagination = resolvePagination(query)
  const page = await listBankCheques({
    organizationId,
    branchIds: orgWide ? undefined : [...ctx.branchIds],
    skip: pagination.skip,
    take: pagination.take,
    bankAccountId: query.bankAccountId,
    status: query.status?.toUpperCase() as BankChequeStatus | undefined,
  })
  return toPaginated(page.items.map(toChequeResource), pagination.page, pagination.limit, page.total)
}

export async function getBankCheque(ctx: AccessContext, id: string) {
  assertPermission(ctx, PERMISSIONS.BANKING_VIEW)
  return toChequeResource(await loadAccessibleBankCheque(ctx, id))
}

export async function createBankCheque(
  ctx: AccessContext,
  body: {
    organizationId?: string
    bankAccountId: string
    chequeNumber: string
    payee: string
    amount: string
    issueDate: Date
    memo?: string
  },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.BANKING_MANAGE)
  const account = await loadAccessibleBankAccount(ctx, body.bankAccountId)
  const amount = normalizeMoney(body.amount)
  if (compareMoney(amount, '0.00') <= 0) throw invalidField('amount', 'Cheque amount must be positive.')
  const cheque = await insertBankCheque({
    organizationId: account.organizationId,
    legalEntityId: account.legalEntityId,
    branchId: account.branchId,
    bankAccountId: account.id,
    chequeNumber: body.chequeNumber.trim(),
    payee: body.payee.trim(),
    amount,
    currency: account.currency,
    issueDate: body.issueDate,
    memo: body.memo?.trim(),
    createdBy: ctx.userId,
  })
  await audit(
    AUDIT_ACTIONS.BANK_CHEQUE_CREATE,
    AUDIT_ENTITY_TYPES.BANK_CHEQUE,
    cheque.id,
    account.organizationId,
    account.branchId,
    ctx.userId,
    meta,
  )
  return toChequeResource(cheque)
}

export async function clearBankCheque(ctx: AccessContext, id: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.BANKING_MANAGE)
  const existing = await loadAccessibleBankCheque(ctx, id)
  const cleared = await updateBankChequeStatus(
    existing.id,
    BANK_CHEQUE_STATUSES.ISSUED,
    BANK_CHEQUE_STATUSES.CLEARED,
    new Date(),
  )
  if (!cleared) throw conflict('Only issued cheques can be cleared.')
  await audit(
    AUDIT_ACTIONS.BANK_CHEQUE_CLEAR,
    AUDIT_ENTITY_TYPES.BANK_CHEQUE,
    cleared.id,
    cleared.organizationId,
    cleared.branchId,
    ctx.userId,
    meta,
  )
  return toChequeResource(cleared)
}

export async function voidBankCheque(ctx: AccessContext, id: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.BANKING_MANAGE)
  const existing = await loadAccessibleBankCheque(ctx, id)
  if (existing.status === BANK_CHEQUE_STATUSES.CLEARED) {
    throw conflict('Cleared cheques cannot be voided.')
  }
  const voided = await updateBankChequeStatus(existing.id, existing.status, BANK_CHEQUE_STATUSES.VOIDED)
  if (!voided) throw conflict('Cheque could not be voided.')
  await audit(
    AUDIT_ACTIONS.BANK_CHEQUE_VOID,
    AUDIT_ENTITY_TYPES.BANK_CHEQUE,
    voided.id,
    voided.organizationId,
    voided.branchId,
    ctx.userId,
    meta,
  )
  return toChequeResource(voided)
}

export async function listBankTransactionDirectory(
  ctx: AccessContext,
  query: { organizationId?: string; bankAccountId: string; page?: number; pageSize?: number; limit?: number },
) {
  assertPermission(ctx, PERMISSIONS.BANKING_VIEW)
  const account = await loadAccessibleBankAccount(ctx, query.bankAccountId)
  const pagination = resolvePagination(query)
  const rows = await listBankRegister(account)
  const items = rows.slice(pagination.skip, pagination.skip + pagination.take).map((row) => ({
    ...row,
    kind: toPublicEnum(row.kind),
    targetType: toPublicEnum(row.targetType),
  }))
  return toPaginated(items, pagination.page, pagination.limit, rows.length)
}

export async function createBankCharge(
  ctx: AccessContext,
  body: {
    organizationId?: string
    bankAccountId: string
    amount: string
    chargeDate: Date
    description: string
    reference?: string
  },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.BANKING_MANAGE)
  const account = await loadAccessibleBankAccount(ctx, body.bankAccountId)
  if (account.status !== BANK_ACCOUNT_STATUSES.ACTIVE) throw conflict('Only active bank accounts can record charges.')
  const amount = normalizeMoney(body.amount)
  if (compareMoney(amount, '0.00') <= 0) throw invalidField('amount', 'Charge amount must be positive.')
  const expenseId =
    (await findMappedAccountId(account.organizationId, account.legalEntityId, ACCOUNT_ROLES.RENTAL_EXPENSE)) ??
    (await findAccountById(account.glAccountId))?.id
  if (!expenseId) throw conflict('Expense account mapping is not configured.')
  const chargeKey = `bank-charge:${account.id}:${body.chargeDate.toISOString()}:${amount}:${body.reference ?? body.description}`
  const posted = await postBankJournal(
    ctx,
    account,
    {
      accountingDate: body.chargeDate,
      description: body.description.trim(),
      sourceType: 'BANK_CHARGE',
      sourceId: account.id,
      sourceKey: chargeKey.slice(0, 120),
      lines: [
        { accountId: expenseId, debit: amount, credit: '0.00', description: body.description.trim(), reference: body.reference },
        { accountId: account.glAccountId, debit: '0.00', credit: amount, description: body.description.trim(), reference: body.reference },
      ],
    },
    meta,
  )
  await audit(
    AUDIT_ACTIONS.BANK_ACCOUNT_UPDATE,
    AUDIT_ENTITY_TYPES.BANK_ACCOUNT,
    account.id,
    account.organizationId,
    account.branchId,
    ctx.userId,
    meta,
    { chargeJournalId: posted.id, amount },
  )
  return {
    id: posted.id,
    bankAccountId: account.id,
    amount,
    chargeDate: body.chargeDate.toISOString().slice(0, 10),
    description: body.description.trim(),
    reference: body.reference?.trim(),
  }
}
