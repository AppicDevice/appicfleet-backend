import {
  ACCOUNT_ROLES,
  DEFAULT_CURRENCY,
  JOURNAL_TYPES,
  SOURCE_MODULES,
} from '../../constants/accounting.js'
import {
  INVESTOR_AGREEMENT_STATUSES,
  INVESTOR_PROFIT_SHARE_METHODS,
  INVESTOR_SETTLEMENT_STATUSES,
  type InvestorProfitShareMethod,
} from '../../constants/investors.js'
import { DOC_STATUSES } from '../../constants/finance.js'
import { PERMISSIONS } from '../../constants/permissions.js'
import { EXPENSE_STATUSES } from '../../constants/procurement.js'
import { OWNERSHIP_TYPES, toPublicEnum } from '../../constants/vehicles.js'
import { Contract } from '../../models/contract.model.js'
import { Invoice } from '../../models/finance.model.js'
import { Expense } from '../../models/procurement.model.js'
import { findMappedAccountId } from '../../repositories/accounting/accounting.repository.js'
import {
  findActiveAgreementForVehicle,
  findInvestorAgreementById,
  findInvestorSettlementById,
  findOverlappingSettlement,
  insertInvestorAgreement,
  insertInvestorSettlement,
  insertInvestorSettlementPayment,
  listInvestorAgreements,
  listInvestorSettlementPayments,
  listInvestorSettlements,
  updateInvestorAgreement,
  updateInvestorSettlement,
  type InvestorAgreementRecord,
  type InvestorSettlementRecord,
} from '../../repositories/investors/investor-agreement.repository.js'
import {
  findInvestorById,
  updateInvestor,
  type InvestorRecord,
} from '../../repositories/investors/investor.repository.js'
import { findVehicleById, updateVehicle } from '../../repositories/vehicles/vehicle.repository.js'
import { toObjectId, toObjectIds } from '../../repositories/object-id.js'
import type { AccessContext, RequestMeta } from '../../types/access.js'
import { addMoney, compareMoney, normalizeMoney, subtractMoney } from '../../utils/money.js'
import { conflict, invalidField, notFound } from '../../utils/httpErrors.js'
import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES, recordAuditEvent } from '../audit/audit.service.js'
import { assertPermission, hasOrganizationAccess, resolveOrganizationScope } from '../authorization/authorization.service.js'
import { createJournalDraft, postJournal } from '../accounting/posting.service.js'
import { ensureOperationalAccountingReady } from '../accounting/operational-readiness.service.js'
import { resolveEffectiveScope, canAccessVehicleId } from './investor-scope.js'
import {
  calculateInvestorSettlement,
  investorPaymentStatus,
  settlementBelongsToInvestor,
} from './investor-settlement.calc.js'

function toAgreementResource(row: InvestorAgreementRecord) {
  return {
    id: row.id,
    investorId: row.investorId,
    agreementNumber: row.agreementNumber,
    investmentAmount: row.investmentAmount,
    vehicles: row.vehicles,
    effectiveFrom: row.effectiveFrom.toISOString(),
    effectiveTo: row.effectiveTo?.toISOString() ?? null,
    profitShareMethod: toPublicEnum(row.profitShareMethod),
    profitSharePercent: row.profitSharePercent,
    agreedDeductionAmount: row.agreedDeductionAmount,
    agreedDeductionPercent: row.agreedDeductionPercent,
    eligibleExpenseCategories: row.eligibleExpenseCategories,
    settlementTerms: row.settlementTerms,
    status: toPublicEnum(row.status),
    legalEntityId: row.legalEntityId,
    branchId: row.branchId,
    createdAt: row.createdAt.toISOString(),
  }
}

function toSettlementResource(row: InvestorSettlementRecord) {
  const unpaid =
    compareMoney(row.currentPayable, row.paidAmount) > 0
      ? subtractMoney(row.currentPayable, row.paidAmount)
      : '0.00'
  return {
    id: row.id,
    investorId: row.investorId,
    agreementId: row.agreementId,
    settlementNumber: row.settlementNumber,
    periodStart: row.periodStart.toISOString(),
    periodEnd: row.periodEnd.toISOString(),
    rentalIncome: row.rentalIncome,
    eligibleExpenses: row.eligibleExpenses,
    agreedDeductions: row.agreedDeductions,
    netProfit: row.netProfit,
    profitSharePercent: row.profitSharePercent,
    profitShareMethod: toPublicEnum(row.profitShareMethod),
    profitShare: row.profitShare,
    previousSettlements: row.previousSettlements,
    currentPayable: row.currentPayable,
    paidAmount: row.paidAmount,
    unpaidAmount: unpaid,
    paymentStatus: toPublicEnum(row.paymentStatus),
    vehicleIds: row.vehicleIds,
    status: toPublicEnum(row.status),
    createdAt: row.createdAt.toISOString(),
  }
}

async function loadAdminInvestor(ctx: AccessContext, investorId: string) {
  const organizationId = resolveOrganizationScope(ctx)
  if (!hasOrganizationAccess(ctx, organizationId)) throw notFound('Investor was not found.')
  const investor = await findInvestorById(investorId)
  if (!investor || investor.organizationId !== organizationId) throw notFound('Investor was not found.')
  return investor
}

function assertPercent(field: string, value: string) {
  const amount = Number(value)
  if (!Number.isFinite(amount) || amount <= 0 || amount > 100) {
    throw invalidField(field, 'Percent must be greater than 0 and at most 100.')
  }
}

async function rentalIncomeForVehicles(
  organizationId: string,
  vehicleIds: string[],
  from: Date,
  toExclusive: Date,
): Promise<string> {
  if (vehicleIds.length === 0) return '0.00'
  const orgId = toObjectId(organizationId)
  const contracts = await Contract.find({
    organizationId: orgId,
    deletedAt: null,
    currentVehicleId: { $in: toObjectIds(vehicleIds) },
  })
    .select('_id currentVehicleId')
    .lean()
  if (contracts.length === 0) return '0.00'
  const invoices = await Invoice.find({
    organizationId: orgId,
    status: DOC_STATUSES.POSTED,
    documentDate: { $gte: from, $lt: toExclusive },
    contractId: { $in: contracts.map((row) => row._id) },
  })
    .select('totalAmount')
    .lean()
  return invoices.reduce((sum, invoice) => addMoney(sum, normalizeMoney(String(invoice.totalAmount ?? '0.00'))), '0.00')
}

async function eligibleExpensesForVehicles(
  organizationId: string,
  vehicleIds: string[],
  from: Date,
  toExclusive: Date,
  categories: string[],
): Promise<string> {
  if (vehicleIds.length === 0) return '0.00'
  const match: Record<string, unknown> = {
    organizationId: toObjectId(organizationId),
    deletedAt: null,
    status: EXPENSE_STATUSES.POSTED,
    vehicleId: { $in: toObjectIds(vehicleIds) },
    expenseDate: { $gte: from, $lt: toExclusive },
  }
  if (categories.length > 0) match.categoryCode = { $in: categories }
  const rows = await Expense.find(match).select('totalAmount').lean()
  return rows.reduce((sum, row) => addMoney(sum, normalizeMoney(String(row.totalAmount ?? '0.00'))), '0.00')
}

async function investorOwnedVehicleIds(agreement: InvestorAgreementRecord): Promise<string[]> {
  const ids: string[] = []
  for (const row of agreement.vehicles) {
    const vehicle = await findVehicleById(row.vehicleId)
    if (!vehicle || vehicle.organizationId !== agreement.organizationId) continue
    if (vehicle.ownershipType !== OWNERSHIP_TYPES.INVESTOR) continue
    if (agreement.effectiveTo && agreement.effectiveTo.getTime() <= Date.now()) continue
    ids.push(vehicle.id)
  }
  return ids
}

async function previousPaidForAgreement(organizationId: string, investorId: string, agreementId: string) {
  const rows = await listInvestorSettlements({ organizationId, investorId, agreementId })
  return rows.reduce((sum, row) => addMoney(sum, row.paidAmount), '0.00')
}

async function postMappedJournal(
  ctx: AccessContext,
  input: {
    organizationId: string
    legalEntityId: string
    branchId: string
    accountingDate: Date
    description: string
    reference: string
    sourceType: string
    sourceId: string
    idempotencyKey: string
    journalType: string
    lines: Array<{ accountId: string; debit: string; credit: string }>
  },
  meta: RequestMeta,
) {
  await ensureOperationalAccountingReady({
    organizationId: input.organizationId,
    legalEntityId: input.legalEntityId,
    branchId: input.branchId,
    accountingDate: input.accountingDate,
    actorUserId: ctx.userId,
  })
  const draft = await createJournalDraft(
    ctx,
    {
      organizationId: input.organizationId,
      legalEntityId: input.legalEntityId,
      branchId: input.branchId,
      journalType: input.journalType,
      accountingDate: input.accountingDate,
      description: input.description,
      reference: input.reference,
      currency: DEFAULT_CURRENCY,
      sourceModule: SOURCE_MODULES.ACCOUNTING,
      sourceType: input.sourceType,
      sourceId: input.sourceId,
      sourceIdempotencyKey: input.idempotencyKey,
      lines: input.lines,
    },
    meta,
    { trustOperationalCaller: true },
  )
  if (String(draft.status).toUpperCase() !== 'POSTED') {
    await postJournal(ctx, draft.id, meta, { bypassSensitivityGate: true, trustOperationalCaller: true })
  }
  return draft.id
}

async function requireMappedPair(
  organizationId: string,
  legalEntityId: string,
  debitRole: (typeof ACCOUNT_ROLES)[keyof typeof ACCOUNT_ROLES],
  creditRole: (typeof ACCOUNT_ROLES)[keyof typeof ACCOUNT_ROLES],
) {
  const debitId = await findMappedAccountId(organizationId, legalEntityId, debitRole)
  const creditId = await findMappedAccountId(organizationId, legalEntityId, creditRole)
  if (!debitId || !creditId) {
    throw conflict(`Map ${debitRole} and ${creditRole} before posting investor settlements.`)
  }
  return { debitId, creditId }
}

export async function listAdminInvestorAgreements(ctx: AccessContext, investorId: string) {
  assertPermission(ctx, PERMISSIONS.INVESTORS_VIEW)
  const investor = await loadAdminInvestor(ctx, investorId)
  const items = await listInvestorAgreements({ organizationId: investor.organizationId, investorId: investor.id })
  return { items: items.map(toAgreementResource) }
}

export async function createInvestorAgreement(
  ctx: AccessContext,
  investorId: string,
  body: {
    investmentAmount: string
    vehicleIds: string[]
    ownershipPercent: string
    effectiveFrom: Date
    effectiveTo?: Date
    profitShareMethod: string
    profitSharePercent: string
    agreedDeductionAmount?: string
    agreedDeductionPercent?: string
    eligibleExpenseCategories?: string[]
    settlementTerms: string
  },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.INVESTORS_MANAGE)
  const investor = await loadAdminInvestor(ctx, investorId)
  if (body.vehicleIds.length === 0) throw invalidField('vehicleIds', 'Link at least one vehicle.')
  assertPercent('ownershipPercent', body.ownershipPercent)
  assertPercent('profitSharePercent', body.profitSharePercent)
  const method = body.profitShareMethod.toUpperCase() as InvestorProfitShareMethod
  if (!Object.values(INVESTOR_PROFIT_SHARE_METHODS).includes(method)) {
    throw invalidField('profitShareMethod', 'Use net_profit or revenue.')
  }
  if (body.effectiveTo && body.effectiveTo.getTime() <= body.effectiveFrom.getTime()) {
    throw invalidField('effectiveTo', 'Effective end must be after the effective date.')
  }

  const vehicles = []
  let legalEntityId = ''
  let branchId = ''
  for (const vehicleId of body.vehicleIds) {
    const vehicle = await findVehicleById(vehicleId)
    if (!vehicle || vehicle.organizationId !== investor.organizationId) {
      throw invalidField('vehicleIds', 'Vehicle was not found.')
    }
    const existing = await findActiveAgreementForVehicle(investor.organizationId, vehicle.id)
    if (existing && existing.investorId !== investor.id) {
      throw conflict('Vehicle is already linked to another investor agreement.')
    }
    if (existing && existing.investorId === investor.id) {
      throw conflict('Vehicle is already linked to an active agreement for this investor.')
    }
    if (!legalEntityId) {
      legalEntityId = vehicle.legalEntityId
      branchId = vehicle.branchId
    }
    await updateVehicle(vehicle.id, vehicle.organizationId, {
      ownershipType: OWNERSHIP_TYPES.INVESTOR,
      ownership: {
        investorName: investor.displayName,
        investorReference: investor.investorNumber,
        investmentAgreement: 'pending',
        ownershipPercentage: normalizeMoney(body.ownershipPercent),
        revenueSharePercent: normalizeMoney(body.profitSharePercent),
        profitDistribution: method.toLowerCase(),
        settlementNotes: body.settlementTerms,
      },
    })
    vehicles.push({ vehicleId: vehicle.id, ownershipPercent: normalizeMoney(body.ownershipPercent) })
  }

  const agreement = await insertInvestorAgreement({
    organizationId: investor.organizationId,
    investorId: investor.id,
    legalEntityId,
    branchId,
    investmentAmount: normalizeMoney(body.investmentAmount),
    vehicles,
    effectiveFrom: body.effectiveFrom,
    effectiveTo: body.effectiveTo,
    profitShareMethod: method,
    profitSharePercent: normalizeMoney(body.profitSharePercent),
    agreedDeductionAmount: normalizeMoney(body.agreedDeductionAmount ?? '0.00'),
    agreedDeductionPercent: normalizeMoney(body.agreedDeductionPercent ?? '0.00'),
    eligibleExpenseCategories: (body.eligibleExpenseCategories ?? []).map((item) => item.toUpperCase()),
    settlementTerms: body.settlementTerms.trim(),
    status: INVESTOR_AGREEMENT_STATUSES.ACTIVE,
    createdBy: ctx.userId,
  })

  for (const row of vehicles) {
    const vehicle = await findVehicleById(row.vehicleId)
    if (!vehicle) continue
    await updateVehicle(vehicle.id, vehicle.organizationId, {
      ownership: {
        ...(vehicle.ownership ?? {}),
        investmentAgreement: agreement.agreementNumber,
      },
    })
  }

  const nextVehicleIds = [...new Set([...investor.scope.vehicleIds, ...vehicles.map((row) => row.vehicleId)])]
  const nextReportKeys = [...new Set([...investor.scope.reportKeys, 'FINANCIAL_SUMMARY' as const])]
  await updateInvestor(investor.id, {
    scope: {
      ...investor.scope,
      vehicleIds: nextVehicleIds,
      reportKeys: nextReportKeys,
    },
  })

  await recordAuditEvent({
    action: AUDIT_ACTIONS.INVESTOR_AGREEMENT_CREATE,
    entityType: AUDIT_ENTITY_TYPES.INVESTOR_AGREEMENT,
    entityId: agreement.id,
    actorUserId: ctx.userId,
    organizationId: investor.organizationId,
    metadata: { investorId: investor.id, vehicleIds: vehicles.map((row) => row.vehicleId) },
    meta,
  })
  return toAgreementResource(agreement)
}

export async function closeInvestorAgreement(
  ctx: AccessContext,
  investorId: string,
  agreementId: string,
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.INVESTORS_MANAGE)
  const investor = await loadAdminInvestor(ctx, investorId)
  const agreement = await findInvestorAgreementById(agreementId)
  if (!agreement || agreement.investorId !== investor.id || agreement.organizationId !== investor.organizationId) {
    throw notFound('Agreement was not found.')
  }
  const updated = await updateInvestorAgreement(agreement.id, {
    status: INVESTOR_AGREEMENT_STATUSES.CLOSED,
    effectiveTo: new Date(),
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.INVESTOR_AGREEMENT_UPDATE,
    entityType: AUDIT_ENTITY_TYPES.INVESTOR_AGREEMENT,
    entityId: agreement.id,
    actorUserId: ctx.userId,
    organizationId: investor.organizationId,
    meta,
  })
  return toAgreementResource(updated ?? agreement)
}

async function previewForAgreement(
  agreement: InvestorAgreementRecord,
  periodStart: Date,
  periodEnd: Date,
) {
  if (agreement.status !== INVESTOR_AGREEMENT_STATUSES.ACTIVE) {
    throw conflict('Settlement requires an active signed agreement.')
  }
  if (periodEnd.getTime() <= periodStart.getTime()) {
    throw invalidField('periodEnd', 'Period end must be after period start.')
  }
  const vehicleIds = await investorOwnedVehicleIds(agreement)
  const from = periodStart
  const toExclusive = periodEnd
  const [rentalIncome, eligibleExpenses, previousSettlements] = await Promise.all([
    rentalIncomeForVehicles(agreement.organizationId, vehicleIds, from, toExclusive),
    eligibleExpensesForVehicles(
      agreement.organizationId,
      vehicleIds,
      from,
      toExclusive,
      agreement.eligibleExpenseCategories,
    ),
    previousPaidForAgreement(agreement.organizationId, agreement.investorId, agreement.id),
  ])
  const calc = calculateInvestorSettlement({
    rentalIncome,
    eligibleExpenses,
    agreedDeductionAmount: agreement.agreedDeductionAmount,
    agreedDeductionPercent: agreement.agreedDeductionPercent,
    profitSharePercent: agreement.profitSharePercent,
    profitShareMethod: agreement.profitShareMethod,
    previousSettlements,
  })
  return { ...calc, vehicleIds, agreementId: agreement.id, investorId: agreement.investorId }
}

export async function previewInvestorSettlement(
  ctx: AccessContext,
  investorId: string,
  body: { agreementId: string; periodStart: Date; periodEnd: Date },
) {
  assertPermission(ctx, PERMISSIONS.INVESTORS_VIEW)
  const investor = await loadAdminInvestor(ctx, investorId)
  const agreement = await findInvestorAgreementById(body.agreementId)
  if (!agreement || agreement.investorId !== investor.id) throw notFound('Agreement was not found.')
  const preview = await previewForAgreement(agreement, body.periodStart, body.periodEnd)
  return {
    ...preview,
    profitShareMethod: toPublicEnum(preview.profitShareMethod),
    paymentStatus: toPublicEnum(preview.paymentStatus),
  }
}

export async function createInvestorSettlement(
  ctx: AccessContext,
  investorId: string,
  body: { agreementId: string; periodStart: Date; periodEnd: Date },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.INVESTORS_MANAGE)
  const investor = await loadAdminInvestor(ctx, investorId)
  const agreement = await findInvestorAgreementById(body.agreementId)
  if (!agreement || agreement.investorId !== investor.id) throw notFound('Agreement was not found.')
  const overlap = await findOverlappingSettlement(agreement.id, body.periodStart, body.periodEnd)
  if (overlap) throw conflict('A settlement already exists for this agreement and period.')
  const preview = await previewForAgreement(agreement, body.periodStart, body.periodEnd)

  let accrualJournalId: string | undefined
  if (compareMoney(preview.profitShare, '0.00') > 0) {
    const mapped = await requireMappedPair(
      agreement.organizationId,
      agreement.legalEntityId,
      ACCOUNT_ROLES.RENTAL_REVENUE,
      ACCOUNT_ROLES.INVESTOR_PAYABLE,
    )
    accrualJournalId = await postMappedJournal(
      ctx,
      {
        organizationId: agreement.organizationId,
        legalEntityId: agreement.legalEntityId,
        branchId: agreement.branchId,
        accountingDate: body.periodEnd,
        description: `Investor profit share ${investor.investorNumber}`,
        reference: agreement.agreementNumber,
        sourceType: 'INVESTOR_SETTLEMENT_ACCRUAL',
        sourceId: agreement.id,
        idempotencyKey: `investor.settlement.accrual:${agreement.id}:${body.periodStart.toISOString()}:${body.periodEnd.toISOString()}`,
        journalType: JOURNAL_TYPES.GENERAL,
        lines: [
          { accountId: mapped.debitId, debit: preview.profitShare, credit: '0.00' },
          { accountId: mapped.creditId, debit: '0.00', credit: preview.profitShare },
        ],
      },
      meta,
    )
  }

  const settlement = await insertInvestorSettlement({
    organizationId: investor.organizationId,
    investorId: investor.id,
    agreementId: agreement.id,
    legalEntityId: agreement.legalEntityId,
    branchId: agreement.branchId,
    periodStart: body.periodStart,
    periodEnd: body.periodEnd,
    rentalIncome: preview.rentalIncome,
    eligibleExpenses: preview.eligibleExpenses,
    agreedDeductions: preview.agreedDeductions,
    netProfit: preview.netProfit,
    profitSharePercent: preview.profitSharePercent,
    profitShareMethod: preview.profitShareMethod,
    profitShare: preview.profitShare,
    previousSettlements: preview.previousSettlements,
    currentPayable: preview.currentPayable,
    paidAmount: '0.00',
    paymentStatus: preview.paymentStatus,
    vehicleIds: preview.vehicleIds,
    accrualJournalId,
    status: INVESTOR_SETTLEMENT_STATUSES.POSTED,
    createdBy: ctx.userId,
  })

  await recordAuditEvent({
    action: AUDIT_ACTIONS.INVESTOR_SETTLEMENT_POST,
    entityType: AUDIT_ENTITY_TYPES.INVESTOR_SETTLEMENT,
    entityId: settlement.id,
    actorUserId: ctx.userId,
    organizationId: investor.organizationId,
    metadata: { profitShare: preview.profitShare, investorId: investor.id },
    meta,
  })
  return toSettlementResource(settlement)
}

export async function listAdminInvestorSettlements(ctx: AccessContext, investorId: string) {
  assertPermission(ctx, PERMISSIONS.INVESTORS_VIEW)
  const investor = await loadAdminInvestor(ctx, investorId)
  const items = await listInvestorSettlements({ organizationId: investor.organizationId, investorId: investor.id })
  return { items: items.map(toSettlementResource) }
}

export async function getAdminInvestorSettlement(ctx: AccessContext, investorId: string, settlementId: string) {
  assertPermission(ctx, PERMISSIONS.INVESTORS_VIEW)
  const investor = await loadAdminInvestor(ctx, investorId)
  const settlement = await findInvestorSettlementById(settlementId)
  if (!settlement || !settlementBelongsToInvestor(settlement, investor)) throw notFound('Settlement was not found.')
  const payments = await listInvestorSettlementPayments(settlement.id)
  return {
    ...toSettlementResource(settlement),
    payments: payments.map((row) => ({
      id: row.id,
      amount: row.amount,
      paymentDate: row.paymentDate.toISOString(),
    })),
  }
}

export async function payInvestorSettlement(
  ctx: AccessContext,
  investorId: string,
  settlementId: string,
  body: { amount: string; paymentDate?: Date; useBank?: boolean },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.INVESTORS_MANAGE)
  const investor = await loadAdminInvestor(ctx, investorId)
  const settlement = await findInvestorSettlementById(settlementId)
  if (!settlement || !settlementBelongsToInvestor(settlement, investor)) throw notFound('Settlement was not found.')
  const amount = normalizeMoney(body.amount)
  if (compareMoney(amount, '0.00') <= 0) throw invalidField('amount', 'Payment amount must be positive.')
  const unpaid =
    compareMoney(settlement.currentPayable, settlement.paidAmount) > 0
      ? subtractMoney(settlement.currentPayable, settlement.paidAmount)
      : '0.00'
  if (compareMoney(amount, unpaid) > 0) throw invalidField('amount', 'Payment cannot exceed the unpaid payable.')
  const paymentDate = body.paymentDate ?? new Date()
  const cashRole = body.useBank ? ACCOUNT_ROLES.BANK : ACCOUNT_ROLES.CASH
  const mapped = await requireMappedPair(
    settlement.organizationId,
    settlement.legalEntityId,
    ACCOUNT_ROLES.INVESTOR_PAYABLE,
    cashRole,
  )
  const journalId = await postMappedJournal(
    ctx,
    {
      organizationId: settlement.organizationId,
      legalEntityId: settlement.legalEntityId,
      branchId: settlement.branchId,
      accountingDate: paymentDate,
      description: `Investor settlement payment ${settlement.settlementNumber}`,
      reference: settlement.settlementNumber,
      sourceType: 'INVESTOR_SETTLEMENT_PAYMENT',
      sourceId: settlement.id,
      idempotencyKey: `investor.settlement.pay:${settlement.id}:${settlement.paidAmount}:${amount}`,
      journalType: JOURNAL_TYPES.PAYMENT,
      lines: [
        { accountId: mapped.debitId, debit: amount, credit: '0.00' },
        { accountId: mapped.creditId, debit: '0.00', credit: amount },
      ],
    },
    meta,
  )
  const paidAmount = addMoney(settlement.paidAmount, amount)
  const paymentStatus = investorPaymentStatus(settlement.currentPayable, paidAmount)
  const updated = await updateInvestorSettlement(settlement.id, { paidAmount, paymentStatus })
  await insertInvestorSettlementPayment({
    organizationId: settlement.organizationId,
    investorId: settlement.investorId,
    settlementId: settlement.id,
    amount,
    paymentDate,
    journalId,
    createdBy: ctx.userId,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.INVESTOR_SETTLEMENT_PAY,
    entityType: AUDIT_ENTITY_TYPES.INVESTOR_SETTLEMENT,
    entityId: settlement.id,
    actorUserId: ctx.userId,
    organizationId: investor.organizationId,
    metadata: { amount, paymentStatus },
    meta,
  })
  return toSettlementResource(updated ?? settlement)
}

export async function getAdminInvestorStatement(ctx: AccessContext, investorId: string) {
  assertPermission(ctx, PERMISSIONS.INVESTORS_VIEW)
  const investor = await loadAdminInvestor(ctx, investorId)
  return buildInvestorStatement(investor)
}

export async function getPortalInvestorStatement(ctx: AccessContext, investor: InvestorRecord) {
  assertPermission(ctx, PERMISSIONS.INVESTOR_VIEW_FINANCIAL)
  return buildInvestorStatement(investor)
}

export async function listPortalInvestorSettlements(ctx: AccessContext, investor: InvestorRecord) {
  assertPermission(ctx, PERMISSIONS.INVESTOR_VIEW_FINANCIAL)
  const items = await listInvestorSettlements({ organizationId: investor.organizationId, investorId: investor.id })
  return { items: items.map(toSettlementResource) }
}

export async function getPortalInvestorSettlement(
  ctx: AccessContext,
  investor: InvestorRecord,
  settlementId: string,
) {
  assertPermission(ctx, PERMISSIONS.INVESTOR_VIEW_FINANCIAL)
  const settlement = await findInvestorSettlementById(settlementId)
  if (!settlement || !settlementBelongsToInvestor(settlement, investor)) throw notFound('Settlement was not found.')
  return toSettlementResource(settlement)
}

async function buildInvestorStatement(investor: InvestorRecord) {
  const [agreements, settlements] = await Promise.all([
    listInvestorAgreements({ organizationId: investor.organizationId, investorId: investor.id }),
    listInvestorSettlements({ organizationId: investor.organizationId, investorId: investor.id }),
  ])
  const totals = settlements.reduce(
    (acc, row) => ({
      rentalIncome: addMoney(acc.rentalIncome, row.rentalIncome),
      eligibleExpenses: addMoney(acc.eligibleExpenses, row.eligibleExpenses),
      agreedDeductions: addMoney(acc.agreedDeductions, row.agreedDeductions),
      profitShare: addMoney(acc.profitShare, row.profitShare),
      paidAmount: addMoney(acc.paidAmount, row.paidAmount),
      currentPayable: addMoney(
        acc.currentPayable,
        compareMoney(row.currentPayable, row.paidAmount) > 0
          ? subtractMoney(row.currentPayable, row.paidAmount)
          : '0.00',
      ),
    }),
    {
      rentalIncome: '0.00',
      eligibleExpenses: '0.00',
      agreedDeductions: '0.00',
      profitShare: '0.00',
      paidAmount: '0.00',
      currentPayable: '0.00',
    },
  )
  return {
    investorId: investor.id,
    investorNumber: investor.investorNumber,
    displayName: investor.displayName,
    agreements: agreements.map(toAgreementResource),
    settlements: settlements.map(toSettlementResource),
    totals: {
      ...totals,
      previousSettlements: totals.paidAmount,
      paymentStatus: toPublicEnum(investorPaymentStatus(addMoney(totals.currentPayable, totals.paidAmount), totals.paidAmount)),
    },
  }
}

export async function listInvestorScopedVehicleIds(investor: InvestorRecord): Promise<string[]> {
  const effective = resolveEffectiveScope(investor)
  if (!effective.hasDataAccess) return []
  const agreements = await listInvestorAgreements({
    organizationId: investor.organizationId,
    investorId: investor.id,
  })
  const agreementVehicleIds = [
    ...new Set(agreements.filter((row) => row.status === INVESTOR_AGREEMENT_STATUSES.ACTIVE).flatMap((row) => row.vehicles.map((item) => item.vehicleId))),
  ]
  const candidateIds = effective.vehicleIds.length > 0 ? effective.vehicleIds : agreementVehicleIds
  const allowed: string[] = []
  for (const vehicleId of candidateIds) {
    const vehicle = await findVehicleById(vehicleId)
    if (!vehicle) continue
    if (
      canAccessVehicleId(effective, {
        id: vehicle.id,
        branchId: vehicle.branchId,
        legalEntityId: vehicle.legalEntityId,
        organizationId: vehicle.organizationId,
      })
    ) {
      allowed.push(vehicle.id)
    }
  }
  return allowed
}

export { rentalIncomeForVehicles, toSettlementResource }
