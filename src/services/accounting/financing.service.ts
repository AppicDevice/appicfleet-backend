import {
  ACCOUNT_ROLES,
  DEFAULT_CURRENCY,
  FINANCE_AGREEMENT_STATUSES,
  FINANCE_AGREEMENT_TYPES,
  JOURNAL_TYPES,
  SOURCE_MODULES,
  type FinanceAgreementType,
} from '../../constants/accounting.js'
import { PERMISSIONS } from '../../constants/permissions.js'
import { OWNERSHIP_TYPES, toPublicEnum } from '../../constants/vehicles.js'
import { findMappedAccountId } from '../../repositories/accounting/accounting.repository.js'
import {
  findFinanceAgreementById,
  findFinanceAgreementByVehicleId,
  insertFinanceAgreement,
  insertFinancePayment,
  insertInvestorInterest,
  listFinanceAgreements,
  listFinancePayments,
  listInvestorInterests,
  updateFinanceAgreement,
} from '../../repositories/accounting/financing.repository.js'
import type { AccessContext, RequestMeta } from '../../types/access.js'
import {
  addMoney,
  compareMoney,
  normalizeMoney,
  percentOfMoney,
  subtractMoney,
} from '../../utils/money.js'
import { conflict, invalidField, notFound } from '../../utils/httpErrors.js'
import { resolvePagination, toPaginated } from '../../utils/pagination.js'
import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES, recordAuditEvent } from '../audit/audit.service.js'
import { assertPermission, hasBranchAccess } from '../authorization/authorization.service.js'
import { findVehicleById } from '../../repositories/vehicles/vehicle.repository.js'
import { assertAgreementMatchesVehicle } from '../vehicles/ownership-links.js'
import { resolveAccountingOrganization } from './accounting-access.js'
import { createJournalDraft, postJournal } from './posting.service.js'

function toAgreementResource(row: NonNullable<Awaited<ReturnType<typeof findFinanceAgreementById>>>) {
  return {
    id: row.id,
    organizationId: row.organizationId,
    legalEntityId: row.legalEntityId,
    branchId: row.branchId,
    vehicleId: row.vehicleId,
    agreementNumber: row.agreementNumber,
    agreementType: toPublicEnum(row.agreementType),
    legalOwnerName: row.legalOwnerName,
    counterpartyName: row.counterpartyName,
    principal: row.principal,
    remainingPrincipal: row.remainingPrincipal,
    interestRatePercent: row.interestRatePercent,
    installmentCount: row.installmentCount,
    currency: row.currency,
    startsOn: row.startsOn.toISOString(),
    status: toPublicEnum(row.status),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

/**
 * Split a payment into interest (expense) and principal (liability reduction).
 * Interest is computed first on remaining principal; remainder reduces principal.
 */
export function splitFinancePayment(input: {
  remainingPrincipal: string
  interestRatePercent: string
  paymentAmount: string
}) {
  const remaining = normalizeMoney(input.remainingPrincipal)
  const payment = normalizeMoney(input.paymentAmount)
  if (compareMoney(payment, '0.00') <= 0) {
    throw invalidField('paymentAmount', 'Payment must be greater than zero.')
  }
  const interestDue = percentOfMoney(remaining, normalizeMoney(input.interestRatePercent))
  const interestPortion = compareMoney(interestDue, payment) > 0 ? payment : interestDue
  let principalPortion = subtractMoney(payment, interestPortion, true)
  if (compareMoney(principalPortion, remaining) > 0) {
    principalPortion = remaining
  }
  const remainingAfter = subtractMoney(remaining, principalPortion, true)
  const totalApplied = addMoney(principalPortion, interestPortion)
  return {
    interestPortion,
    principalPortion,
    remainingPrincipalAfter: remainingAfter,
    totalApplied,
  }
}

export async function listFinancingAgreements(ctx: AccessContext, query: Record<string, unknown>) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_VIEW)
  const organizationId = resolveAccountingOrganization(ctx, query.organizationId as string | undefined)
  const pagination = resolvePagination(query)
  const page = await listFinanceAgreements({
    organizationId,
    legalEntityId: query.legalEntityId as string | undefined,
    skip: pagination.skip,
    take: pagination.take,
  })
  return toPaginated(
    page.items.map((row) => toAgreementResource(row)),
    pagination.page,
    pagination.limit,
    page.total,
  )
}

export async function getFinancingAgreement(ctx: AccessContext, id: string) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_VIEW)
  const agreement = await findFinanceAgreementById(id)
  if (!agreement) throw notFound('Finance agreement was not found.')
  const payments = await listFinancePayments(agreement.id)
  return {
    ...toAgreementResource(agreement),
    payments: payments.map((row) => ({
      id: row.id,
      paymentDate: row.paymentDate.toISOString(),
      totalAmount: row.totalAmount,
      principalPortion: row.principalPortion,
      interestPortion: row.interestPortion,
      remainingPrincipalAfter: row.remainingPrincipalAfter,
      journalId: row.journalId,
      createdAt: row.createdAt.toISOString(),
    })),
  }
}

export async function createFinancingAgreement(
  ctx: AccessContext,
  body: {
    organizationId?: string
    legalEntityId: string
    branchId: string
    agreementNumber: string
    agreementType: FinanceAgreementType
    legalOwnerName: string
    counterpartyName?: string
    principal: string
    interestRatePercent?: string
    installmentCount: number
    startsOn: Date
    vehicleId?: string
    currency?: string
    activate?: boolean
  },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_MANAGE_FINANCING)
  const organizationId = resolveAccountingOrganization(ctx, body.organizationId)
  if (!hasBranchAccess(ctx, body.branchId, organizationId)) throw notFound('Branch was not found.')
  if (!Object.values(FINANCE_AGREEMENT_TYPES).includes(body.agreementType)) {
    throw invalidField('agreementType', 'Unsupported agreement type.')
  }
  const principal = normalizeMoney(body.principal)
  if (body.vehicleId) {
    const vehicle = await findVehicleById(body.vehicleId)
    if (!vehicle || vehicle.organizationId !== organizationId) throw notFound('Vehicle was not found.')
    await assertAgreementMatchesVehicle(vehicle, body.agreementType)
    if (
      vehicle.ownershipType === OWNERSHIP_TYPES.FINANCED &&
      vehicle.ownership?.financedAmount &&
      compareMoney(principal, normalizeMoney(vehicle.ownership.financedAmount)) !== 0
    ) {
      throw invalidField('principal', 'Principal must match the vehicle financed principal.')
    }
    const existingAgreement = await findFinanceAgreementByVehicleId(organizationId, vehicle.id)
    if (existingAgreement && existingAgreement.status !== FINANCE_AGREEMENT_STATUSES.CANCELLED) {
      throw conflict('This vehicle already has a finance agreement.')
    }
  }
  const agreement = await insertFinanceAgreement({
    organizationId,
    legalEntityId: body.legalEntityId,
    branchId: body.branchId,
    vehicleId: body.vehicleId,
    agreementNumber: body.agreementNumber.trim().toUpperCase(),
    agreementType: body.agreementType,
    legalOwnerName: body.legalOwnerName.trim(),
    counterpartyName: body.counterpartyName?.trim(),
    principal,
    remainingPrincipal: principal,
    interestRatePercent: normalizeMoney(body.interestRatePercent ?? '0.00'),
    installmentCount: body.installmentCount,
    currency: (body.currency ?? DEFAULT_CURRENCY).toUpperCase(),
    startsOn: body.startsOn,
    status: body.activate ? FINANCE_AGREEMENT_STATUSES.ACTIVE : FINANCE_AGREEMENT_STATUSES.DRAFT,
    createdBy: ctx.userId,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.FINANCE_AGREEMENT_CREATE,
    entityType: AUDIT_ENTITY_TYPES.FINANCE_AGREEMENT,
    entityId: agreement.id,
    actorUserId: ctx.userId,
    organizationId,
    metadata: { principal, agreementType: body.agreementType },
    meta,
  })
  return toAgreementResource(agreement)
}

export async function previewFinancingPayment(
  ctx: AccessContext,
  id: string,
  paymentAmount: string,
) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_VIEW)
  const agreement = await findFinanceAgreementById(id)
  if (!agreement) throw notFound('Finance agreement was not found.')
  return splitFinancePayment({
    remainingPrincipal: agreement.remainingPrincipal,
    interestRatePercent: agreement.interestRatePercent,
    paymentAmount,
  })
}

export async function recordFinancingPayment(
  ctx: AccessContext,
  id: string,
  body: { paymentAmount: string; paymentDate?: Date; post?: boolean },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_MANAGE_FINANCING)
  const agreement = await findFinanceAgreementById(id)
  if (!agreement) throw notFound('Finance agreement was not found.')
  if (
    agreement.status !== FINANCE_AGREEMENT_STATUSES.ACTIVE &&
    agreement.status !== FINANCE_AGREEMENT_STATUSES.DRAFT
  ) {
    throw conflict('Agreement cannot accept payments in its current status.')
  }

  const split = splitFinancePayment({
    remainingPrincipal: agreement.remainingPrincipal,
    interestRatePercent: agreement.interestRatePercent,
    paymentAmount: body.paymentAmount,
  })

  const cashId = await findMappedAccountId(
    agreement.organizationId,
    agreement.legalEntityId,
    ACCOUNT_ROLES.CASH,
  )
  const liabilityId = await findMappedAccountId(
    agreement.organizationId,
    agreement.legalEntityId,
    ACCOUNT_ROLES.FINANCE_LIABILITY,
  )
  const interestExpenseId = await findMappedAccountId(
    agreement.organizationId,
    agreement.legalEntityId,
    ACCOUNT_ROLES.INTEREST_EXPENSE,
  )
  if (!cashId || !liabilityId || !interestExpenseId) {
    throw conflict('Map CASH, FINANCE_LIABILITY and INTEREST_EXPENSE before recording payments.')
  }

  const lines = []
  if (compareMoney(split.principalPortion, '0.00') > 0) {
    // Principal reduces liability — never expense.
    lines.push({
      accountId: liabilityId,
      debit: split.principalPortion,
      credit: '0.00',
      description: 'Principal repayment',
    })
  }
  if (compareMoney(split.interestPortion, '0.00') > 0) {
    lines.push({
      accountId: interestExpenseId,
      debit: split.interestPortion,
      credit: '0.00',
      description: 'Interest expense',
    })
  }
  lines.push({
    accountId: cashId,
    debit: '0.00',
    credit: split.totalApplied,
    description: 'Cash payment',
  })

  const paymentDate = body.paymentDate ?? new Date()
  const journal = await createJournalDraft(
    ctx,
    {
      organizationId: agreement.organizationId,
      legalEntityId: agreement.legalEntityId,
      branchId: agreement.branchId,
      journalType: JOURNAL_TYPES.PAYMENT,
      accountingDate: paymentDate,
      description: `Finance payment ${agreement.agreementNumber}`,
      sourceModule: SOURCE_MODULES.ACCOUNTING,
      sourceType: 'FINANCE_PAYMENT',
      sourceId: agreement.id,
      sourceIdempotencyKey: `finpay:${agreement.id}:${paymentDate.toISOString()}:${split.totalApplied}`,
      currency: agreement.currency,
      lines,
    },
    meta,
  )

  let journalId = journal.id
  if (body.post !== false) {
    const posted = await postJournal(ctx, journal.id, meta)
    journalId = posted.id
  }

  await insertFinancePayment({
    organizationId: agreement.organizationId,
    agreementId: agreement.id,
    paymentDate,
    totalAmount: split.totalApplied,
    principalPortion: split.principalPortion,
    interestPortion: split.interestPortion,
    remainingPrincipalAfter: split.remainingPrincipalAfter,
    journalId,
    createdBy: ctx.userId,
  })

  const closed = compareMoney(split.remainingPrincipalAfter, '0.00') <= 0
  await updateFinanceAgreement(agreement.id, {
    remainingPrincipal: split.remainingPrincipalAfter,
    status: closed ? FINANCE_AGREEMENT_STATUSES.CLOSED : FINANCE_AGREEMENT_STATUSES.ACTIVE,
    updatedBy: ctx.userId,
  })

  await recordAuditEvent({
    action: AUDIT_ACTIONS.FINANCE_PAYMENT_RECORD,
    entityType: AUDIT_ENTITY_TYPES.FINANCE_AGREEMENT,
    entityId: agreement.id,
    actorUserId: ctx.userId,
    organizationId: agreement.organizationId,
    metadata: {
      principalPortion: split.principalPortion,
      interestPortion: split.interestPortion,
      journalId,
    },
    meta,
  })

  return getFinancingAgreement(ctx, agreement.id)
}

export async function listFinancingInvestors(ctx: AccessContext, query: Record<string, unknown>) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_VIEW)
  const organizationId = resolveAccountingOrganization(ctx, query.organizationId as string | undefined)
  const pagination = resolvePagination(query)
  const page = await listInvestorInterests({
    organizationId,
    legalEntityId: query.legalEntityId as string | undefined,
    skip: pagination.skip,
    take: pagination.take,
  })
  return toPaginated(
    page.items.map((row) => ({
      id: row.id,
      organizationId: row.organizationId,
      legalEntityId: row.legalEntityId,
      branchId: row.branchId,
      vehicleId: row.vehicleId,
      investorName: row.investorName,
      investorReference: row.investorReference,
      sharePercent: row.sharePercent,
      status: toPublicEnum(row.status),
      createdAt: row.createdAt.toISOString(),
    })),
    pagination.page,
    pagination.limit,
    page.total,
  )
}

export async function createFinancingInvestor(
  ctx: AccessContext,
  body: {
    organizationId?: string
    legalEntityId: string
    branchId: string
    investorName: string
    investorReference?: string
    sharePercent: string
    vehicleId?: string
  },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_MANAGE_FINANCING)
  const organizationId = resolveAccountingOrganization(ctx, body.organizationId)
  if (!hasBranchAccess(ctx, body.branchId, organizationId)) throw notFound('Branch was not found.')
  const share = normalizeMoney(body.sharePercent)
  if (compareMoney(share, '0.00') <= 0 || compareMoney(share, '100.00') > 0) {
    throw invalidField('sharePercent', 'Share percent must be between 0 and 100.')
  }
  if (body.vehicleId) {
    const vehicle = await findVehicleById(body.vehicleId)
    if (!vehicle || vehicle.organizationId !== organizationId) throw notFound('Vehicle was not found.')
    if (vehicle.ownershipType !== OWNERSHIP_TYPES.INVESTOR) {
      throw invalidField('vehicleId', 'Investor interests apply to investor-owned vehicles.')
    }
    const expected =
      vehicle.ownership?.ownershipPercentage ?? vehicle.ownership?.revenueSharePercent
    if (expected && compareMoney(share, normalizeMoney(expected)) !== 0) {
      throw invalidField(
        'sharePercent',
        'Share percent must match the vehicle ownership or revenue-share percentage.',
      )
    }
  }
  const interest = await insertInvestorInterest({
    organizationId,
    legalEntityId: body.legalEntityId,
    branchId: body.branchId,
    vehicleId: body.vehicleId,
    investorName: body.investorName.trim(),
    investorReference: body.investorReference?.trim(),
    sharePercent: share,
    createdBy: ctx.userId,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.INVESTOR_INTEREST_CREATE,
    entityType: AUDIT_ENTITY_TYPES.INVESTOR_INTEREST,
    entityId: interest.id,
    actorUserId: ctx.userId,
    organizationId,
    metadata: { sharePercent: share },
    meta,
  })
  return {
    id: interest.id,
    organizationId: interest.organizationId,
    legalEntityId: interest.legalEntityId,
    branchId: interest.branchId,
    vehicleId: interest.vehicleId,
    investorName: interest.investorName,
    investorReference: interest.investorReference,
    sharePercent: interest.sharePercent,
    status: toPublicEnum(interest.status),
    createdAt: interest.createdAt.toISOString(),
  }
}
