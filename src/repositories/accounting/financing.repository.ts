import {
  FINANCE_AGREEMENT_STATUSES,
  FINANCE_INSTALLMENT_STATUSES,
  FINANCE_INTEREST_METHODS,
  FINANCE_PAYMENT_FREQUENCIES,
  INVESTOR_INTEREST_STATUSES,
  type FinanceAgreementStatus,
  type FinanceAgreementType,
  type FinanceInstallmentStatus,
  type FinanceInterestMethod,
  type FinancePaymentFrequency,
  type FinancePaymentKind,
} from '../../constants/accounting.js'
import type { FinanceScheduleRow } from '../../services/accounting/financing-amortization.js'
import { FinanceAgreement, FinancePayment, InvestorInterest } from '../../models/accounting.model.js'
import { toObjectId } from '../object-id.js'

type Lean = { _id: { toString(): string }; [key: string]: unknown }

function sid(value: unknown): string {
  return value && typeof value === 'object' && 'toString' in value ? String(value) : String(value ?? '')
}

function toSchedule(rows: unknown): FinanceScheduleRow[] {
  if (!Array.isArray(rows)) return []
  return rows.map((row) => {
    const item = row as Record<string, unknown>
    return {
      installmentNumber: Number(item.installmentNumber),
      dueDate: item.dueDate as Date,
      openingPrincipal: String(item.openingPrincipal),
      interestAmount: String(item.interestAmount),
      principalRepayment: String(item.principalRepayment),
      feeAmount: String(item.feeAmount ?? '0.00'),
      totalInstallment: String(item.totalInstallment),
      closingPrincipal: String(item.closingPrincipal),
      paidInterest: String(item.paidInterest ?? '0.00'),
      paidPrincipal: String(item.paidPrincipal ?? '0.00'),
      paidFees: String(item.paidFees ?? '0.00'),
      status: (item.status as FinanceInstallmentStatus) ?? FINANCE_INSTALLMENT_STATUSES.PENDING,
    }
  })
}

function toAgreement(doc: Lean) {
  return {
    id: doc._id.toString(),
    organizationId: sid(doc.organizationId),
    legalEntityId: sid(doc.legalEntityId),
    branchId: sid(doc.branchId),
    vehicleId: doc.vehicleId ? sid(doc.vehicleId) : undefined,
    agreementNumber: String(doc.agreementNumber),
    agreementType: doc.agreementType as FinanceAgreementType,
    legalOwnerName: String(doc.legalOwnerName),
    counterpartyName: doc.counterpartyName ? String(doc.counterpartyName) : undefined,
    principal: String(doc.principal),
    remainingPrincipal: String(doc.remainingPrincipal),
    interestRatePercent: String(doc.interestRatePercent ?? '0.00'),
    installmentCount: Number(doc.installmentCount),
    currency: String(doc.currency),
    startsOn: doc.startsOn as Date,
    firstInstallmentDate: (doc.firstInstallmentDate as Date | undefined) ?? (doc.startsOn as Date),
    durationMonths: Number(doc.durationMonths ?? doc.installmentCount),
    paymentFrequency: (doc.paymentFrequency as FinancePaymentFrequency) ?? FINANCE_PAYMENT_FREQUENCIES.MONTHLY,
    installmentAmount: doc.installmentAmount ? String(doc.installmentAmount) : undefined,
    downPayment: String(doc.downPayment ?? '0.00'),
    fees: String(doc.fees ?? '0.00'),
    balloonPayment: String(doc.balloonPayment ?? '0.00'),
    interestMethod: (doc.interestMethod as FinanceInterestMethod) ?? FINANCE_INTEREST_METHODS.REDUCING_BALANCE,
    agreementReference: doc.agreementReference ? String(doc.agreementReference) : undefined,
    schedule: toSchedule(doc.schedule),
    status: doc.status as FinanceAgreementStatus,
    createdBy: sid(doc.createdBy),
    updatedBy: doc.updatedBy ? sid(doc.updatedBy) : undefined,
    createdAt: doc.createdAt as Date,
    updatedAt: doc.updatedAt as Date,
  }
}
export type FinanceAgreementRecord = ReturnType<typeof toAgreement>

function toPayment(doc: Lean) {
  return {
    id: doc._id.toString(),
    organizationId: sid(doc.organizationId),
    agreementId: sid(doc.agreementId),
    paymentDate: doc.paymentDate as Date,
    totalAmount: String(doc.totalAmount),
    principalPortion: String(doc.principalPortion),
    interestPortion: String(doc.interestPortion),
    remainingPrincipalAfter: String(doc.remainingPrincipalAfter),
    feePortion: String(doc.feePortion ?? '0.00'),
    installmentNumber: doc.installmentNumber ? Number(doc.installmentNumber) : undefined,
    paymentKind: doc.paymentKind ? (String(doc.paymentKind) as FinancePaymentKind) : undefined,
    journalId: doc.journalId ? sid(doc.journalId) : undefined,
    createdBy: sid(doc.createdBy),
    createdAt: doc.createdAt as Date,
  }
}
export type FinancePaymentRecord = ReturnType<typeof toPayment>

function toInterest(doc: Lean) {
  return {
    id: doc._id.toString(),
    organizationId: sid(doc.organizationId),
    legalEntityId: sid(doc.legalEntityId),
    branchId: sid(doc.branchId),
    vehicleId: doc.vehicleId ? sid(doc.vehicleId) : undefined,
    investorName: String(doc.investorName),
    investorReference: doc.investorReference ? String(doc.investorReference) : undefined,
    sharePercent: String(doc.sharePercent),
    status: String(doc.status),
    createdBy: sid(doc.createdBy),
    updatedBy: doc.updatedBy ? sid(doc.updatedBy) : undefined,
    createdAt: doc.createdAt as Date,
    updatedAt: doc.updatedAt as Date,
  }
}
export type InvestorInterestRecord = ReturnType<typeof toInterest>

export async function insertFinanceAgreement(
  input: Omit<
    FinanceAgreementRecord,
    | 'id'
    | 'createdAt'
    | 'updatedAt'
    | 'status'
    | 'firstInstallmentDate'
    | 'durationMonths'
    | 'paymentFrequency'
    | 'downPayment'
    | 'fees'
    | 'balloonPayment'
    | 'interestMethod'
    | 'schedule'
  > & {
    status?: FinanceAgreementStatus
    firstInstallmentDate?: Date
    durationMonths?: number
    paymentFrequency?: FinancePaymentFrequency
    downPayment?: string
    fees?: string
    balloonPayment?: string
    interestMethod?: FinanceInterestMethod
    schedule?: FinanceScheduleRow[]
  },
) {
  const doc = await FinanceAgreement.create({
    ...input,
    firstInstallmentDate: input.firstInstallmentDate ?? input.startsOn,
    durationMonths: input.durationMonths ?? input.installmentCount,
    paymentFrequency: input.paymentFrequency ?? FINANCE_PAYMENT_FREQUENCIES.MONTHLY,
    downPayment: input.downPayment ?? '0.00',
    fees: input.fees ?? '0.00',
    balloonPayment: input.balloonPayment ?? '0.00',
    interestMethod: input.interestMethod ?? FINANCE_INTEREST_METHODS.REDUCING_BALANCE,
    schedule: input.schedule ?? [],
    status: input.status ?? FINANCE_AGREEMENT_STATUSES.DRAFT,
    organizationId: toObjectId(input.organizationId),
    legalEntityId: toObjectId(input.legalEntityId),
    branchId: toObjectId(input.branchId),
    vehicleId: input.vehicleId ? toObjectId(input.vehicleId) : undefined,
    createdBy: toObjectId(input.createdBy),
  })
  return toAgreement(doc.toObject() as Lean)
}

export async function findFinanceAgreementById(id: string) {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const doc = await FinanceAgreement.findById(objectId).lean()
  return doc ? toAgreement(doc as Lean) : null
}

export async function findFinanceAgreementByVehicleId(organizationId: string, vehicleId: string) {
  const orgId = toObjectId(organizationId)
  const vehId = toObjectId(vehicleId)
  if (!orgId || !vehId) return null
  const doc = await FinanceAgreement.findOne({ organizationId: orgId, vehicleId: vehId })
    .sort({ createdAt: -1 })
    .lean()
  return doc ? toAgreement(doc as Lean) : null
}

export async function listFinanceAgreements(input: {
  organizationId: string
  legalEntityId?: string
  skip: number
  take: number
}) {
  const orgId = toObjectId(input.organizationId)
  if (!orgId) return { items: [], total: 0 }
  const filter: Record<string, unknown> = { organizationId: orgId }
  if (input.legalEntityId) filter.legalEntityId = toObjectId(input.legalEntityId)
  const [items, total] = await Promise.all([
    FinanceAgreement.find(filter).sort({ createdAt: -1 }).skip(input.skip).limit(input.take).lean(),
    FinanceAgreement.countDocuments(filter),
  ])
  return { items: items.map((doc) => toAgreement(doc as Lean)), total }
}

export async function listAllFinanceAgreements(organizationId: string, legalEntityId?: string) {
  const orgId = toObjectId(organizationId)
  if (!orgId) return []
  const filter: Record<string, unknown> = { organizationId: orgId }
  if (legalEntityId) filter.legalEntityId = toObjectId(legalEntityId)
  const items = await FinanceAgreement.find(filter).lean()
  return items.map((doc) => toAgreement(doc as Lean))
}

export async function updateFinanceAgreement(
  id: string,
  patch: Partial<{
    remainingPrincipal: string
    installmentAmount: string
    schedule: FinanceScheduleRow[]
    status: FinanceAgreementStatus
    updatedBy: string
  }>,
) {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const doc = await FinanceAgreement.findByIdAndUpdate(
    objectId,
    {
      $set: {
        ...patch,
        updatedBy: patch.updatedBy ? toObjectId(patch.updatedBy) : undefined,
      },
    },
    { new: true },
  ).lean()
  return doc ? toAgreement(doc as Lean) : null
}

export async function insertFinancePayment(
  input: Omit<FinancePaymentRecord, 'id' | 'createdAt' | 'feePortion'> & { feePortion?: string },
) {
  const doc = await FinancePayment.create({
    ...input,
    feePortion: input.feePortion ?? '0.00',
    organizationId: toObjectId(input.organizationId),
    agreementId: toObjectId(input.agreementId),
    journalId: input.journalId ? toObjectId(input.journalId) : undefined,
    createdBy: toObjectId(input.createdBy),
  })
  return toPayment(doc.toObject() as Lean)
}

export async function listFinancePayments(agreementId: string) {
  const items = await FinancePayment.find({ agreementId: toObjectId(agreementId) })
    .sort({ paymentDate: -1 })
    .lean()
  return items.map((doc) => toPayment(doc as Lean))
}

export async function findInvestorInterestById(id: string) {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const doc = await InvestorInterest.findById(objectId).lean()
  return doc ? toInterest(doc as Lean) : null
}

export async function findInvestorInterestByVehicleId(organizationId: string, vehicleId: string) {
  const orgId = toObjectId(organizationId)
  const vehId = toObjectId(vehicleId)
  if (!orgId || !vehId) return null
  const doc = await InvestorInterest.findOne({
    organizationId: orgId,
    vehicleId: vehId,
    status: INVESTOR_INTEREST_STATUSES.ACTIVE,
  })
    .sort({ createdAt: -1 })
    .lean()
  return doc ? toInterest(doc as Lean) : null
}

export async function insertInvestorInterest(
  input: Omit<InvestorInterestRecord, 'id' | 'createdAt' | 'updatedAt' | 'status'> & {
    status?: string
  },
) {
  const doc = await InvestorInterest.create({
    ...input,
    status: input.status ?? INVESTOR_INTEREST_STATUSES.ACTIVE,
    organizationId: toObjectId(input.organizationId),
    legalEntityId: toObjectId(input.legalEntityId),
    branchId: toObjectId(input.branchId),
    vehicleId: input.vehicleId ? toObjectId(input.vehicleId) : undefined,
    createdBy: toObjectId(input.createdBy),
  })
  return toInterest(doc.toObject() as Lean)
}

export async function updateInvestorInterest(
  id: string,
  patch: Partial<{ status: string; updatedBy: string }>,
) {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const doc = await InvestorInterest.findByIdAndUpdate(
    objectId,
    {
      $set: {
        ...patch,
        updatedBy: patch.updatedBy ? toObjectId(patch.updatedBy) : undefined,
      },
    },
    { new: true },
  ).lean()
  return doc ? toInterest(doc as Lean) : null
}

export async function listInvestorInterests(input: {
  organizationId: string
  legalEntityId?: string
  skip: number
  take: number
}) {
  const orgId = toObjectId(input.organizationId)
  if (!orgId) return { items: [], total: 0 }
  const filter: Record<string, unknown> = { organizationId: orgId }
  if (input.legalEntityId) filter.legalEntityId = toObjectId(input.legalEntityId)
  const [items, total] = await Promise.all([
    InvestorInterest.find(filter).sort({ createdAt: -1 }).skip(input.skip).limit(input.take).lean(),
    InvestorInterest.countDocuments(filter),
  ])
  return { items: items.map((doc) => toInterest(doc as Lean)), total }
}
