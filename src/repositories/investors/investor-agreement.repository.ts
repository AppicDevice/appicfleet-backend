import {
  INVESTOR_AGREEMENT_STATUSES,
  INVESTOR_PAYMENT_STATUSES,
  INVESTOR_SETTLEMENT_STATUSES,
  type InvestorAgreementStatus,
  type InvestorPaymentStatus,
  type InvestorProfitShareMethod,
  type InvestorSettlementStatus,
} from '../../constants/investors.js'
import {
  InvestorAgreement,
  InvestorCounter,
  InvestorSettlement,
  InvestorSettlementPayment,
} from '../../models/investor.model.js'
import { toObjectId, toObjectIds } from '../object-id.js'

type LeanDoc = Record<string, unknown> & { _id: { toString(): string } }

export type InvestorAgreementVehicle = { vehicleId: string; ownershipPercent: string }

export type InvestorAgreementRecord = {
  id: string
  organizationId: string
  investorId: string
  legalEntityId: string
  branchId: string
  agreementNumber: string
  investmentAmount: string
  vehicles: InvestorAgreementVehicle[]
  effectiveFrom: Date
  effectiveTo?: Date
  profitShareMethod: InvestorProfitShareMethod
  profitSharePercent: string
  agreedDeductionAmount: string
  agreedDeductionPercent: string
  eligibleExpenseCategories: string[]
  settlementTerms: string
  status: InvestorAgreementStatus
  createdBy: string
  createdAt: Date
  updatedAt: Date
}

export type InvestorSettlementRecord = {
  id: string
  organizationId: string
  investorId: string
  agreementId: string
  legalEntityId: string
  branchId: string
  settlementNumber: string
  periodStart: Date
  periodEnd: Date
  rentalIncome: string
  eligibleExpenses: string
  agreedDeductions: string
  netProfit: string
  profitSharePercent: string
  profitShareMethod: InvestorProfitShareMethod
  profitShare: string
  previousSettlements: string
  currentPayable: string
  paidAmount: string
  paymentStatus: InvestorPaymentStatus
  vehicleIds: string[]
  accrualJournalId?: string
  status: InvestorSettlementStatus
  createdBy: string
  createdAt: Date
  updatedAt: Date
}

export type InvestorSettlementPaymentRecord = {
  id: string
  organizationId: string
  investorId: string
  settlementId: string
  amount: string
  paymentDate: Date
  journalId?: string
  createdBy: string
  createdAt: Date
}

function strId(value: unknown): string {
  return String(value)
}

async function allocateCounter(organizationId: string, name: string, prefix: string): Promise<string> {
  const orgId = toObjectId(organizationId)
  if (!orgId) throw new Error('organizationId is required')
  const counter = await InvestorCounter.findOneAndUpdate(
    { organizationId: orgId, name },
    { $inc: { seq: 1 } },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
  ).lean()
  return `${prefix}-${String(counter?.seq ?? 1).padStart(6, '0')}`
}

function toAgreement(doc: LeanDoc): InvestorAgreementRecord {
  const vehicles = Array.isArray(doc.vehicles)
    ? (doc.vehicles as Array<Record<string, unknown>>).map((row) => ({
        vehicleId: strId(row.vehicleId),
        ownershipPercent: String(row.ownershipPercent),
      }))
    : []
  return {
    id: doc._id.toString(),
    organizationId: strId(doc.organizationId),
    investorId: strId(doc.investorId),
    legalEntityId: strId(doc.legalEntityId),
    branchId: strId(doc.branchId),
    agreementNumber: String(doc.agreementNumber),
    investmentAmount: String(doc.investmentAmount),
    vehicles,
    effectiveFrom: doc.effectiveFrom as Date,
    effectiveTo: doc.effectiveTo as Date | undefined,
    profitShareMethod: doc.profitShareMethod as InvestorProfitShareMethod,
    profitSharePercent: String(doc.profitSharePercent),
    agreedDeductionAmount: String(doc.agreedDeductionAmount ?? '0.00'),
    agreedDeductionPercent: String(doc.agreedDeductionPercent ?? '0.00'),
    eligibleExpenseCategories: Array.isArray(doc.eligibleExpenseCategories)
      ? doc.eligibleExpenseCategories.map((item) => String(item))
      : [],
    settlementTerms: String(doc.settlementTerms),
    status: doc.status as InvestorAgreementStatus,
    createdBy: strId(doc.createdBy),
    createdAt: doc.createdAt as Date,
    updatedAt: doc.updatedAt as Date,
  }
}

function toSettlement(doc: LeanDoc): InvestorSettlementRecord {
  return {
    id: doc._id.toString(),
    organizationId: strId(doc.organizationId),
    investorId: strId(doc.investorId),
    agreementId: strId(doc.agreementId),
    legalEntityId: strId(doc.legalEntityId),
    branchId: strId(doc.branchId),
    settlementNumber: String(doc.settlementNumber),
    periodStart: doc.periodStart as Date,
    periodEnd: doc.periodEnd as Date,
    rentalIncome: String(doc.rentalIncome),
    eligibleExpenses: String(doc.eligibleExpenses),
    agreedDeductions: String(doc.agreedDeductions),
    netProfit: String(doc.netProfit),
    profitSharePercent: String(doc.profitSharePercent),
    profitShareMethod: doc.profitShareMethod as InvestorProfitShareMethod,
    profitShare: String(doc.profitShare),
    previousSettlements: String(doc.previousSettlements),
    currentPayable: String(doc.currentPayable),
    paidAmount: String(doc.paidAmount ?? '0.00'),
    paymentStatus: (doc.paymentStatus as InvestorPaymentStatus) ?? INVESTOR_PAYMENT_STATUSES.UNPAID,
    vehicleIds: Array.isArray(doc.vehicleIds) ? doc.vehicleIds.map((id) => strId(id)) : [],
    accrualJournalId: doc.accrualJournalId ? strId(doc.accrualJournalId) : undefined,
    status: (doc.status as InvestorSettlementStatus) ?? INVESTOR_SETTLEMENT_STATUSES.POSTED,
    createdBy: strId(doc.createdBy),
    createdAt: doc.createdAt as Date,
    updatedAt: doc.updatedAt as Date,
  }
}

function toPayment(doc: LeanDoc): InvestorSettlementPaymentRecord {
  return {
    id: doc._id.toString(),
    organizationId: strId(doc.organizationId),
    investorId: strId(doc.investorId),
    settlementId: strId(doc.settlementId),
    amount: String(doc.amount),
    paymentDate: doc.paymentDate as Date,
    journalId: doc.journalId ? strId(doc.journalId) : undefined,
    createdBy: strId(doc.createdBy),
    createdAt: doc.createdAt as Date,
  }
}

export async function allocateAgreementNumber(organizationId: string): Promise<string> {
  return allocateCounter(organizationId, 'agreement', 'AGR')
}

export async function allocateSettlementNumber(organizationId: string): Promise<string> {
  return allocateCounter(organizationId, 'settlement', 'STL')
}

export async function insertInvestorAgreement(
  input: Omit<InvestorAgreementRecord, 'id' | 'createdAt' | 'updatedAt' | 'agreementNumber'> & {
    agreementNumber?: string
  },
): Promise<InvestorAgreementRecord> {
  const agreementNumber = input.agreementNumber ?? (await allocateAgreementNumber(input.organizationId))
  const doc = await InvestorAgreement.create({
    ...input,
    agreementNumber,
    organizationId: toObjectId(input.organizationId),
    investorId: toObjectId(input.investorId),
    legalEntityId: toObjectId(input.legalEntityId),
    branchId: toObjectId(input.branchId),
    createdBy: toObjectId(input.createdBy),
    vehicles: input.vehicles.map((row) => ({
      vehicleId: toObjectId(row.vehicleId),
      ownershipPercent: row.ownershipPercent,
    })),
  })
  return toAgreement(doc.toObject() as LeanDoc)
}

export async function findInvestorAgreementById(id: string): Promise<InvestorAgreementRecord | null> {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const doc = await InvestorAgreement.findById(objectId).lean()
  return doc ? toAgreement(doc as LeanDoc) : null
}

export async function listInvestorAgreements(input: {
  organizationId: string
  investorId: string
}): Promise<InvestorAgreementRecord[]> {
  const docs = await InvestorAgreement.find({
    organizationId: toObjectId(input.organizationId),
    investorId: toObjectId(input.investorId),
  })
    .sort({ createdAt: -1 })
    .lean()
  return docs.map((doc) => toAgreement(doc as LeanDoc))
}

export async function findActiveAgreementForVehicle(
  organizationId: string,
  vehicleId: string,
): Promise<InvestorAgreementRecord | null> {
  const doc = await InvestorAgreement.findOne({
    organizationId: toObjectId(organizationId),
    status: INVESTOR_AGREEMENT_STATUSES.ACTIVE,
    'vehicles.vehicleId': toObjectId(vehicleId),
  }).lean()
  return doc ? toAgreement(doc as LeanDoc) : null
}

export async function updateInvestorAgreement(
  id: string,
  patch: Partial<Pick<InvestorAgreementRecord, 'status' | 'vehicles' | 'effectiveTo'>>,
): Promise<InvestorAgreementRecord | null> {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const $set: Record<string, unknown> = {}
  if (patch.status) $set.status = patch.status
  if (patch.effectiveTo) $set.effectiveTo = patch.effectiveTo
  if (patch.vehicles) {
    $set.vehicles = patch.vehicles.map((row) => ({
      vehicleId: toObjectId(row.vehicleId),
      ownershipPercent: row.ownershipPercent,
    }))
  }
  const doc = await InvestorAgreement.findByIdAndUpdate(objectId, { $set }, { returnDocument: 'after' }).lean()
  return doc ? toAgreement(doc as LeanDoc) : null
}

export async function insertInvestorSettlement(
  input: Omit<InvestorSettlementRecord, 'id' | 'createdAt' | 'updatedAt' | 'settlementNumber'> & {
    settlementNumber?: string
  },
): Promise<InvestorSettlementRecord> {
  const settlementNumber = input.settlementNumber ?? (await allocateSettlementNumber(input.organizationId))
  const doc = await InvestorSettlement.create({
    ...input,
    settlementNumber,
    organizationId: toObjectId(input.organizationId),
    investorId: toObjectId(input.investorId),
    agreementId: toObjectId(input.agreementId),
    legalEntityId: toObjectId(input.legalEntityId),
    branchId: toObjectId(input.branchId),
    createdBy: toObjectId(input.createdBy),
    vehicleIds: toObjectIds(input.vehicleIds),
    accrualJournalId: input.accrualJournalId ? toObjectId(input.accrualJournalId) : undefined,
  })
  return toSettlement(doc.toObject() as LeanDoc)
}

export async function findInvestorSettlementById(id: string): Promise<InvestorSettlementRecord | null> {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const doc = await InvestorSettlement.findById(objectId).lean()
  return doc ? toSettlement(doc as LeanDoc) : null
}

export async function listInvestorSettlements(input: {
  organizationId: string
  investorId: string
  agreementId?: string
}): Promise<InvestorSettlementRecord[]> {
  const match: Record<string, unknown> = {
    organizationId: toObjectId(input.organizationId),
    investorId: toObjectId(input.investorId),
  }
  if (input.agreementId) match.agreementId = toObjectId(input.agreementId)
  const docs = await InvestorSettlement.find(match).sort({ periodStart: -1 }).lean()
  return docs.map((doc) => toSettlement(doc as LeanDoc))
}

export async function findOverlappingSettlement(
  agreementId: string,
  periodStart: Date,
  periodEnd: Date,
): Promise<InvestorSettlementRecord | null> {
  const doc = await InvestorSettlement.findOne({
    agreementId: toObjectId(agreementId),
    periodStart: { $lt: periodEnd },
    periodEnd: { $gt: periodStart },
  }).lean()
  return doc ? toSettlement(doc as LeanDoc) : null
}

export async function updateInvestorSettlement(
  id: string,
  patch: Partial<Pick<InvestorSettlementRecord, 'paidAmount' | 'paymentStatus' | 'accrualJournalId'>>,
): Promise<InvestorSettlementRecord | null> {
  const objectId = toObjectId(id)
  if (!objectId) return null
  const $set: Record<string, unknown> = { ...patch }
  if (patch.accrualJournalId) $set.accrualJournalId = toObjectId(patch.accrualJournalId)
  const doc = await InvestorSettlement.findByIdAndUpdate(objectId, { $set }, { returnDocument: 'after' }).lean()
  return doc ? toSettlement(doc as LeanDoc) : null
}

export async function insertInvestorSettlementPayment(
  input: Omit<InvestorSettlementPaymentRecord, 'id' | 'createdAt'>,
): Promise<InvestorSettlementPaymentRecord> {
  const doc = await InvestorSettlementPayment.create({
    ...input,
    organizationId: toObjectId(input.organizationId),
    investorId: toObjectId(input.investorId),
    settlementId: toObjectId(input.settlementId),
    createdBy: toObjectId(input.createdBy),
    journalId: input.journalId ? toObjectId(input.journalId) : undefined,
  })
  return toPayment(doc.toObject() as LeanDoc)
}

export async function listInvestorSettlementPayments(settlementId: string): Promise<InvestorSettlementPaymentRecord[]> {
  const docs = await InvestorSettlementPayment.find({ settlementId: toObjectId(settlementId) })
    .sort({ createdAt: -1 })
    .lean()
  return docs.map((doc) => toPayment(doc as LeanDoc))
}
