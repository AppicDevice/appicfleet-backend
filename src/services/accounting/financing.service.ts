import {
  ACCOUNT_ROLES,
  DEFAULT_CURRENCY,
  FINANCE_AGREEMENT_STATUSES,
  FINANCE_AGREEMENT_TYPES,
  FINANCE_INSTALLMENT_STATUSES,
  FINANCE_INTEREST_METHODS,
  FINANCE_PAYMENT_FREQUENCIES,
  FINANCE_PAYMENT_KINDS,
  INVESTOR_INTEREST_STATUSES,
  JOURNAL_TYPES,
  SOURCE_MODULES,
  type FinanceAgreementType,
  type FinanceInterestMethod,
  type FinancePaymentFrequency,
  type FinancePaymentKind,
} from '../../constants/accounting.js'
import { PERMISSIONS } from '../../constants/permissions.js'
import { OWNERSHIP_TYPES, toPublicEnum } from '../../constants/vehicles.js'
import { findJournalBySourceKey, findMappedAccountId } from '../../repositories/accounting/accounting.repository.js'
import { findFixedAssetByVehicleId } from '../../repositories/accounting/depreciation.repository.js'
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
  updateInvestorInterest,
  type FinanceAgreementRecord,
} from '../../repositories/accounting/financing.repository.js'
import {
  allocateAgainstSchedule,
  computeContractInstallment,
  earlySettlementAmount,
  generateAmortizationSchedule,
  rebuildUnpaidSchedule,
  type FinanceScheduleRow,
} from './financing-amortization.js'
import type { AccessContext, RequestMeta } from '../../types/access.js'
import { addMoney, compareMoney, normalizeMoney, subtractMoney } from '../../utils/money.js'
import { conflict, invalidField, notFound } from '../../utils/httpErrors.js'
import { resolvePagination, toPaginated } from '../../utils/pagination.js'
import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES, recordAuditEvent } from '../audit/audit.service.js'
import { assertPermission, hasBranchAccess } from '../authorization/authorization.service.js'
import { findVehicleById } from '../../repositories/vehicles/vehicle.repository.js'
import { assertAgreementMatchesVehicle } from '../vehicles/ownership-links.js'
import { resolveAccountingOrganization } from './accounting-access.js'
import { ensureOperationalAccountingReady } from './operational-readiness.service.js'
import { createJournalDraft, postJournal } from './posting.service.js'

function toScheduleResource(row: FinanceScheduleRow) {
  return {
    installmentNumber: row.installmentNumber,
    dueDate: row.dueDate.toISOString(),
    openingPrincipal: row.openingPrincipal,
    interestAmount: row.interestAmount,
    principalRepayment: row.principalRepayment,
    feeAmount: row.feeAmount,
    totalInstallment: row.totalInstallment,
    closingPrincipal: row.closingPrincipal,
    paidInterest: row.paidInterest,
    paidPrincipal: row.paidPrincipal,
    paidFees: row.paidFees,
    status: toPublicEnum(row.status),
  }
}

function financingReports(
  agreement: FinanceAgreementRecord,
  payments: Awaited<ReturnType<typeof listFinancePayments>>,
  asOf = new Date(),
) {
  const interestPaid = payments.reduce((sum, row) => addMoney(sum, row.interestPortion), '0.00')
  const feesPaid = payments.reduce((sum, row) => addMoney(sum, row.feePortion ?? '0.00'), agreement.fees)
  const future = agreement.schedule.filter(
    (row) => row.status !== FINANCE_INSTALLMENT_STATUSES.PAID && row.dueDate.getTime() >= asOf.getTime(),
  )
  const overdue = agreement.schedule.filter((row) => row.status === FINANCE_INSTALLMENT_STATUSES.OVERDUE)
  return {
    totalFinancedAmount: agreement.principal,
    principalOutstanding: agreement.remainingPrincipal,
    interestPaid,
    futureInstallments: future.length,
    overdueInstallments: overdue.length,
    earlySettlementAmount: earlySettlementAmount(agreement.schedule, asOf),
    vehicleFinancingCost: addMoney(interestPaid, feesPaid),
  }
}

function toAgreementResource(row: FinanceAgreementRecord) {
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
    financingProvider: row.counterpartyName ?? row.legalOwnerName,
    principal: row.principal,
    remainingPrincipal: row.remainingPrincipal,
    interestRatePercent: row.interestRatePercent,
    installmentCount: row.installmentCount,
    currency: row.currency,
    startsOn: row.startsOn.toISOString(),
    firstInstallmentDate: row.firstInstallmentDate.toISOString(),
    durationMonths: row.durationMonths,
    paymentFrequency: toPublicEnum(row.paymentFrequency),
    installmentAmount: row.installmentAmount,
    downPayment: row.downPayment,
    fees: row.fees,
    balloonPayment: row.balloonPayment,
    interestMethod: toPublicEnum(row.interestMethod),
    agreementReference: row.agreementReference,
    status: toPublicEnum(row.status),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

async function ensureAgreementSchedule(agreement: FinanceAgreementRecord) {
  if (agreement.schedule.length > 0) return agreement
  const installmentAmount =
    agreement.installmentAmount ??
    computeContractInstallment({
      principal: agreement.principal,
      balloonPayment: agreement.balloonPayment,
      annualRatePercent: agreement.interestRatePercent,
      installmentCount: agreement.installmentCount,
      frequency: agreement.paymentFrequency,
      method: agreement.interestMethod,
    })
  const schedule = generateAmortizationSchedule({
    principal: agreement.remainingPrincipal,
    annualRatePercent: agreement.interestRatePercent,
    installmentCount: agreement.installmentCount,
    frequency: agreement.paymentFrequency,
    method: agreement.interestMethod,
    firstInstallmentDate: agreement.firstInstallmentDate,
    balloonPayment: agreement.balloonPayment,
    fees: '0.00',
    installmentAmount,
  })
  const updated = await updateFinanceAgreement(agreement.id, { schedule, installmentAmount })
  return updated ?? { ...agreement, schedule, installmentAmount }
}

/**
 * Split a payment using the current installment period rate, not the full annual rate.
 * Interest = period interest on remaining principal; remainder reduces principal.
 */
export function splitFinancePayment(input: {
  remainingPrincipal: string
  interestRatePercent: string
  paymentAmount: string
  paymentFrequency?: FinancePaymentFrequency
  schedule?: FinanceScheduleRow[]
  asOf?: Date
  kind?: FinancePaymentKind
}) {
  const remaining = normalizeMoney(input.remainingPrincipal)
  const payment = normalizeMoney(input.paymentAmount)
  if (compareMoney(payment, '0.00') <= 0) {
    throw invalidField('paymentAmount', 'Payment must be greater than zero.')
  }
  const schedule =
    input.schedule && input.schedule.length > 0
      ? input.schedule
      : generateAmortizationSchedule({
          principal: remaining,
          annualRatePercent: input.interestRatePercent,
          installmentCount: 1,
          frequency: input.paymentFrequency ?? FINANCE_PAYMENT_FREQUENCIES.MONTHLY,
          method: FINANCE_INTEREST_METHODS.REDUCING_BALANCE,
          firstInstallmentDate: input.asOf ?? new Date(),
        })
  const allocated = allocateAgainstSchedule(
    schedule,
    payment,
    input.asOf ?? new Date(),
    input.kind === FINANCE_PAYMENT_KINDS.EARLY_SETTLEMENT
      ? 'EARLY_SETTLEMENT'
      : input.kind === FINANCE_PAYMENT_KINDS.EXTRA_PRINCIPAL
        ? 'EXTRA_PRINCIPAL'
        : 'INSTALLMENT',
    remaining,
  )
  return {
    interestPortion: allocated.interestPortion,
    principalPortion: allocated.principalPortion,
    feePortion: allocated.feePortion,
    remainingPrincipalAfter: allocated.remainingPrincipalAfter,
    totalApplied: allocated.totalApplied,
    installmentNumber: allocated.installmentNumber,
    schedule: allocated.schedule,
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
  const found = await findFinanceAgreementById(id)
  if (!found) throw notFound('Finance agreement was not found.')
  const agreement = await ensureAgreementSchedule(found)
  const payments = await listFinancePayments(agreement.id)
  return {
    ...toAgreementResource(agreement),
    schedule: agreement.schedule.map(toScheduleResource),
    reports: financingReports(agreement, payments),
    payments: payments.map((row) => ({
      id: row.id,
      paymentDate: row.paymentDate.toISOString(),
      totalAmount: row.totalAmount,
      principalPortion: row.principalPortion,
      interestPortion: row.interestPortion,
      feePortion: row.feePortion,
      installmentNumber: row.installmentNumber,
      paymentKind: row.paymentKind ? toPublicEnum(row.paymentKind) : undefined,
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
    firstInstallmentDate?: Date
    durationMonths?: number
    paymentFrequency?: FinancePaymentFrequency
    installmentAmount?: string
    downPayment?: string
    fees?: string
    balloonPayment?: string
    interestMethod?: FinanceInterestMethod
    agreementReference?: string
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
  const interestRatePercent = normalizeMoney(body.interestRatePercent ?? '0.00')
  const paymentFrequency = body.paymentFrequency ?? FINANCE_PAYMENT_FREQUENCIES.MONTHLY
  const interestMethod = body.interestMethod ?? FINANCE_INTEREST_METHODS.REDUCING_BALANCE
  const firstInstallmentDate = body.firstInstallmentDate ?? body.startsOn
  const balloonPayment = normalizeMoney(body.balloonPayment ?? '0.00')
  const fees = normalizeMoney(body.fees ?? '0.00')
  const installmentAmount =
    body.installmentAmount && compareMoney(normalizeMoney(body.installmentAmount), '0.00') > 0
      ? normalizeMoney(body.installmentAmount)
      : computeContractInstallment({
          principal,
          balloonPayment,
          annualRatePercent: interestRatePercent,
          installmentCount: body.installmentCount,
          frequency: paymentFrequency,
          method: interestMethod,
        })
  const schedule = generateAmortizationSchedule({
    principal,
    annualRatePercent: interestRatePercent,
    installmentCount: body.installmentCount,
    frequency: paymentFrequency,
    method: interestMethod,
    firstInstallmentDate,
    balloonPayment,
    fees: '0.00',
    installmentAmount,
  })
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
    interestRatePercent,
    installmentCount: body.installmentCount,
    currency: (body.currency ?? DEFAULT_CURRENCY).toUpperCase(),
    startsOn: body.startsOn,
    firstInstallmentDate,
    durationMonths: body.durationMonths ?? body.installmentCount,
    paymentFrequency,
    installmentAmount,
    downPayment: normalizeMoney(body.downPayment ?? '0.00'),
    fees,
    balloonPayment,
    interestMethod,
    agreementReference: body.agreementReference?.trim(),
    schedule,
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
  if (body.activate && compareMoney(principal, '0.00') > 0) {
    await postFinancingInception(ctx, agreement, meta)
  }
  return getFinancingAgreement(ctx, agreement.id)
}

export async function activateFinancingAgreement(ctx: AccessContext, id: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_MANAGE_FINANCING)
  const found = await findFinanceAgreementById(id)
  if (!found) throw notFound('Finance agreement was not found.')
  if (found.status === FINANCE_AGREEMENT_STATUSES.CANCELLED || found.status === FINANCE_AGREEMENT_STATUSES.CLOSED) {
    throw conflict('Agreement cannot be activated in its current status.')
  }
  const agreement = await ensureAgreementSchedule(found)
  if (compareMoney(agreement.principal, '0.00') > 0) {
    await postFinancingInception(ctx, agreement, meta)
  }
  await updateFinanceAgreement(agreement.id, {
    status: FINANCE_AGREEMENT_STATUSES.ACTIVE,
    updatedBy: ctx.userId,
  })
  return getFinancingAgreement(ctx, agreement.id)
}

async function postFinancingInception(
  ctx: AccessContext,
  agreement: NonNullable<Awaited<ReturnType<typeof findFinanceAgreementById>>>,
  meta: RequestMeta,
) {
  const sourceKey = `finance.inception:${agreement.id}`
  if (await findJournalBySourceKey(agreement.organizationId, sourceKey)) return
  await ensureOperationalAccountingReady({
    organizationId: agreement.organizationId,
    legalEntityId: agreement.legalEntityId,
    branchId: agreement.branchId,
    accountingDate: agreement.startsOn,
    actorUserId: ctx.userId,
  })
  const liabilityId = await findMappedAccountId(
    agreement.organizationId,
    agreement.legalEntityId,
    ACCOUNT_ROLES.FINANCE_LIABILITY,
  )
  if (!liabilityId) throw conflict('Map FINANCE_LIABILITY before activating a finance agreement.')
  const existingAsset = agreement.vehicleId
    ? await findFixedAssetByVehicleId(agreement.organizationId, agreement.vehicleId)
    : null
  const purchaseJournal = existingAsset
    ? await findJournalBySourceKey(agreement.organizationId, `vehicle.purchase:${existingAsset.id}`)
    : null
  const debitRole = purchaseJournal ? ACCOUNT_ROLES.ACCOUNTS_PAYABLE : ACCOUNT_ROLES.VEHICLE_ASSET
  const debitId = await findMappedAccountId(agreement.organizationId, agreement.legalEntityId, debitRole)
  if (!debitId) throw conflict(`Map ${debitRole} before activating a finance agreement.`)
  const bankId = await findMappedAccountId(agreement.organizationId, agreement.legalEntityId, ACCOUNT_ROLES.BANK)
  const interestId = await findMappedAccountId(
    agreement.organizationId,
    agreement.legalEntityId,
    ACCOUNT_ROLES.INTEREST_EXPENSE,
  )
  const downPayment = normalizeMoney(agreement.downPayment ?? '0.00')
  const fees = normalizeMoney(agreement.fees ?? '0.00')
  const lines = [
    { accountId: debitId, debit: agreement.principal, credit: '0.00', vehicleId: agreement.vehicleId },
    { accountId: liabilityId, debit: '0.00', credit: agreement.principal, vehicleId: agreement.vehicleId },
  ]
  if (compareMoney(downPayment, '0.00') > 0) {
    if (!bankId) throw conflict('Map BANK before posting a financed down payment.')
    lines.push(
      { accountId: debitId, debit: downPayment, credit: '0.00', vehicleId: agreement.vehicleId },
      { accountId: bankId, debit: '0.00', credit: downPayment, vehicleId: agreement.vehicleId },
    )
  }
  if (compareMoney(fees, '0.00') > 0) {
    if (!interestId || !bankId) throw conflict('Map INTEREST_EXPENSE and BANK before posting financing fees.')
    lines.push(
      { accountId: interestId, debit: fees, credit: '0.00', vehicleId: agreement.vehicleId },
      { accountId: bankId, debit: '0.00', credit: fees, vehicleId: agreement.vehicleId },
    )
  }
  const draft = await createJournalDraft(
    ctx,
    {
      organizationId: agreement.organizationId,
      legalEntityId: agreement.legalEntityId,
      branchId: agreement.branchId,
      journalType: JOURNAL_TYPES.SYSTEM,
      accountingDate: agreement.startsOn,
      description: `Finance inception ${agreement.agreementNumber}`,
      reference: agreement.agreementReference ?? agreement.agreementNumber,
      currency: agreement.currency,
      sourceModule: SOURCE_MODULES.ACCOUNTING,
      sourceType: 'VEHICLE_FINANCING',
      sourceId: agreement.id,
      sourceIdempotencyKey: sourceKey,
      lines,
    },
    meta,
    { trustOperationalCaller: true },
  )
  if (String(draft.status).toUpperCase() !== 'POSTED') {
    await postJournal(ctx, draft.id, meta, { bypassSensitivityGate: true, trustOperationalCaller: true })
  }
}

export async function previewFinancingPayment(
  ctx: AccessContext,
  id: string,
  paymentAmount: string,
  options?: { paymentDate?: Date; kind?: FinancePaymentKind },
) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_VIEW)
  const found = await findFinanceAgreementById(id)
  if (!found) throw notFound('Finance agreement was not found.')
  const agreement = await ensureAgreementSchedule(found)
  const asOf = options?.paymentDate ?? new Date()
  const kind = options?.kind ?? FINANCE_PAYMENT_KINDS.INSTALLMENT
  const amount =
    kind === FINANCE_PAYMENT_KINDS.EARLY_SETTLEMENT
      ? earlySettlementAmount(agreement.schedule, asOf)
      : paymentAmount
  return {
    ...splitFinancePayment({
      remainingPrincipal: agreement.remainingPrincipal,
      interestRatePercent: agreement.interestRatePercent,
      paymentAmount: amount,
      paymentFrequency: agreement.paymentFrequency,
      schedule: agreement.schedule,
      asOf,
      kind,
    }),
    paymentAmount: amount,
    previewOnly: true,
  }
}

export async function recordFinancingPayment(
  ctx: AccessContext,
  id: string,
  body: { paymentAmount: string; paymentDate?: Date; post?: boolean; kind?: FinancePaymentKind; useBank?: boolean },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_MANAGE_FINANCING)
  const found = await findFinanceAgreementById(id)
  if (!found) throw notFound('Finance agreement was not found.')
  if (
    found.status !== FINANCE_AGREEMENT_STATUSES.ACTIVE &&
    found.status !== FINANCE_AGREEMENT_STATUSES.DRAFT
  ) {
    throw conflict('Agreement cannot accept payments in its current status.')
  }
  const agreement = await ensureAgreementSchedule(found)
  const paymentDate = body.paymentDate ?? new Date()
  const kind = body.kind ?? FINANCE_PAYMENT_KINDS.INSTALLMENT
  const paymentAmount =
    kind === FINANCE_PAYMENT_KINDS.EARLY_SETTLEMENT
      ? earlySettlementAmount(agreement.schedule, paymentDate)
      : body.paymentAmount

  const split = splitFinancePayment({
    remainingPrincipal: agreement.remainingPrincipal,
    interestRatePercent: agreement.interestRatePercent,
    paymentAmount,
    paymentFrequency: agreement.paymentFrequency,
    schedule: agreement.schedule,
    asOf: paymentDate,
    kind,
  })

  await ensureOperationalAccountingReady({
    organizationId: agreement.organizationId,
    legalEntityId: agreement.legalEntityId,
    branchId: agreement.branchId,
    accountingDate: paymentDate,
    actorUserId: ctx.userId,
  })
  const bankRole = body.useBank === false ? ACCOUNT_ROLES.CASH : ACCOUNT_ROLES.BANK
  const bankId = await findMappedAccountId(agreement.organizationId, agreement.legalEntityId, bankRole)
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
  if (!bankId || !liabilityId || !interestExpenseId) {
    throw conflict('Map BANK, FINANCE_LIABILITY and INTEREST_EXPENSE before recording payments.')
  }

  const lines = []
  if (compareMoney(split.principalPortion, '0.00') > 0) {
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
  if (compareMoney(split.feePortion, '0.00') > 0) {
    lines.push({
      accountId: interestExpenseId,
      debit: split.feePortion,
      credit: '0.00',
      description: 'Financing fees',
    })
  }
  lines.push({
    accountId: bankId,
    debit: '0.00',
    credit: split.totalApplied,
    description: 'Bank payment',
  })

  let journal
  try {
    journal = await createJournalDraft(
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
        sourceIdempotencyKey: `finpay:${agreement.id}:${paymentDate.toISOString()}:${split.totalApplied}:${kind}`,
        currency: agreement.currency,
        lines,
      },
      meta,
    )
  } catch (error) {
    const { recordIntegrationFailure } = await import('../integration/integration.service.js')
    await recordIntegrationFailure({
      organizationId: agreement.organizationId,
      actorUserId: ctx.userId,
      correlationId: meta.correlationId,
      sourceModule: 'accounting',
      workflow: 'vehicle.financing',
      aggregateType: 'finance_agreement',
      aggregateId: agreement.id,
      idempotencyKey: `outbox:finpay:${agreement.id}:${paymentDate.toISOString()}:${split.totalApplied}:${kind}`,
      reason: error instanceof Error ? error.message : 'Finance payment post failed',
      recoveryHint: 'Retry the installment payment. The finance payment idempotency key prevents a duplicate journal.',
      retryable: false,
    })
    throw error
  }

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
    feePortion: split.feePortion,
    installmentNumber: split.installmentNumber,
    paymentKind: kind,
    remainingPrincipalAfter: split.remainingPrincipalAfter,
    journalId,
    createdBy: ctx.userId,
  })

  const rebuilt = rebuildUnpaidSchedule(split.schedule, split.remainingPrincipalAfter, {
    annualRatePercent: agreement.interestRatePercent,
    frequency: agreement.paymentFrequency,
    method: agreement.interestMethod,
    balloonPayment: agreement.balloonPayment,
  })
  const closed = compareMoney(split.remainingPrincipalAfter, '0.00') <= 0
  await updateFinanceAgreement(agreement.id, {
    remainingPrincipal: split.remainingPrincipalAfter,
    schedule: rebuilt,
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
      feePortion: split.feePortion,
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

export async function settleInvestorInterest(
  ctx: AccessContext,
  id: string,
  body: { amount: string; settlementDate?: Date; useBank?: boolean },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.ACCOUNTING_MANAGE_FINANCING)
  const interest = await findInvestorInterestById(id)
  if (!interest) throw notFound('Investor interest was not found.')
  if (interest.status !== INVESTOR_INTEREST_STATUSES.ACTIVE) {
    throw conflict('Investor interest is not active.')
  }
  const amount = normalizeMoney(body.amount)
  if (compareMoney(amount, '0.00') <= 0) throw invalidField('amount', 'Settlement amount must be positive.')
  const settlementDate = body.settlementDate ?? new Date()
  await ensureOperationalAccountingReady({
    organizationId: interest.organizationId,
    legalEntityId: interest.legalEntityId,
    branchId: interest.branchId,
    accountingDate: settlementDate,
    actorUserId: ctx.userId,
  })
  const revenueId = await findMappedAccountId(
    interest.organizationId,
    interest.legalEntityId,
    ACCOUNT_ROLES.RENTAL_REVENUE,
  )
  const payableId = await findMappedAccountId(
    interest.organizationId,
    interest.legalEntityId,
    ACCOUNT_ROLES.INVESTOR_PAYABLE,
  )
  const cashId = await findMappedAccountId(
    interest.organizationId,
    interest.legalEntityId,
    body.useBank ? ACCOUNT_ROLES.BANK : ACCOUNT_ROLES.CASH,
  )
  if (!revenueId || !payableId || !cashId) {
    throw conflict('Map RENTAL_REVENUE, INVESTOR_PAYABLE and cash/bank before settling an investor.')
  }
  const draft = await createJournalDraft(
    ctx,
    {
      organizationId: interest.organizationId,
      legalEntityId: interest.legalEntityId,
      branchId: interest.branchId,
      journalType: JOURNAL_TYPES.PAYMENT,
      accountingDate: settlementDate,
      description: `Investor settlement ${interest.investorName}`,
      reference: interest.investorReference ?? interest.id,
      currency: DEFAULT_CURRENCY,
      sourceModule: SOURCE_MODULES.ACCOUNTING,
      sourceType: 'INVESTOR_SETTLEMENT',
      sourceId: interest.id,
      sourceIdempotencyKey: `investor.settlement:${interest.id}:${settlementDate.toISOString()}:${amount}`,
      lines: [
        { accountId: revenueId, debit: amount, credit: '0.00', vehicleId: interest.vehicleId },
        { accountId: payableId, debit: '0.00', credit: amount, vehicleId: interest.vehicleId },
        { accountId: payableId, debit: amount, credit: '0.00', vehicleId: interest.vehicleId },
        { accountId: cashId, debit: '0.00', credit: amount, vehicleId: interest.vehicleId },
      ],
    },
    meta,
    { trustOperationalCaller: true },
  )
  if (String(draft.status).toUpperCase() !== 'POSTED') {
    await postJournal(ctx, draft.id, meta, { bypassSensitivityGate: true, trustOperationalCaller: true })
  }
  await updateInvestorInterest(interest.id, {
    status: INVESTOR_INTEREST_STATUSES.CLOSED,
    updatedBy: ctx.userId,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.INVESTOR_INTEREST_CREATE,
    entityType: AUDIT_ENTITY_TYPES.INVESTOR_INTEREST,
    entityId: interest.id,
    actorUserId: ctx.userId,
    organizationId: interest.organizationId,
    metadata: { settlementAmount: amount },
    meta,
  })
  return {
    id: interest.id,
    status: 'closed',
    settlementAmount: amount,
  }
}
