import {
  CHARGE_KINDS,
  CLOSURE_DEPOSIT_STATUSES,
  CLOSURE_FINANCIAL_STATUSES,
  CLOSURE_OPERATIONAL_STATUSES,
  CLOSURE_READINESS_STATUSES,
  CONTRACT_STATUSES,
} from '../../constants/contracts.js'
import { REFUND_SOURCES, REFUND_STATUSES } from '../../constants/charges.js'
import { DEPOSIT_STATUSES, DOC_STATUSES, INVOICE_LINE_SOURCES, PAYMENT_STATUSES } from '../../constants/finance.js'
import { PERMISSIONS } from '../../constants/permissions.js'
import { PHYSICAL_STATUSES, toPublicEnum } from '../../constants/vehicles.js'
import { listRefundsForContract } from '../../repositories/charges/charges.repository.js'
import {
  allocateSettlementNumber,
  findIssuedFinalStatement,
  findReturn,
  insertFinalStatement,
  listCharges,
  listSettlementsForContract,
  patchContractClosure,
  type ContractClosureState,
  type ContractRecord,
  type ContractSettlementRecord,
} from '../../repositories/contracts/contract.repository.js'
import {
  findPaymentById,
  listAllocationsByInvoice,
  listDeposits,
  listInvoiceLines,
  listInvoices,
} from '../../repositories/finance/finance.repository.js'
import { findVehicleById } from '../../repositories/vehicles/vehicle.repository.js'
import type { AccessContext, RequestMeta } from '../../types/access.js'
import { addMoney, compareMoney, normalizeMoney } from '../../utils/money.js'
import { conflict, invalidField } from '../../utils/httpErrors.js'
import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES, recordAuditEvent } from '../audit/audit.service.js'
import { assertPermission } from '../authorization/authorization.service.js'
import { loadAccessibleContract } from './contract-access.js'
import { runFinancialOperation } from '../finance/financial-operation.service.js'
import { FINANCIAL_OPERATION_TYPES } from '../finance/financial-operation-rules.js'

export type ClosureResource = {
  operationalStatus: string
  financialStatus: string
  depositStatus: string
  readinessStatus: string
  operationalClosedAt?: string
  financialSettledAt?: string
  depositClosedAt?: string
  readinessReadyAt?: string
  allClosed: boolean
}

export type SettlementResource = {
  id: string
  statementNumber: string
  kind: string
  status: string
  currency: string
  lines: Array<{ description: string; amount: string; sourceKind?: string; sourceId?: string }>
  totalAmount: string
  isTaxInvoice: boolean
  disclaimer: string
  snapshot?: Record<string, unknown>
  issuedAt?: string
  createdAt: string
}

function toClosureResource(closure: ContractClosureState): ClosureResource {
  return {
    operationalStatus: toPublicEnum(closure.operationalStatus),
    financialStatus: toPublicEnum(closure.financialStatus),
    depositStatus: toPublicEnum(closure.depositStatus),
    readinessStatus: toPublicEnum(closure.readinessStatus),
    operationalClosedAt: closure.operationalClosedAt?.toISOString(),
    financialSettledAt: closure.financialSettledAt?.toISOString(),
    depositClosedAt: closure.depositClosedAt?.toISOString(),
    readinessReadyAt: closure.readinessReadyAt?.toISOString(),
    allClosed:
      closure.operationalStatus === CLOSURE_OPERATIONAL_STATUSES.CLOSED &&
      closure.financialStatus === CLOSURE_FINANCIAL_STATUSES.SETTLED &&
      (closure.depositStatus === CLOSURE_DEPOSIT_STATUSES.RELEASED ||
        closure.depositStatus === CLOSURE_DEPOSIT_STATUSES.APPLIED ||
        closure.depositStatus === CLOSURE_DEPOSIT_STATUSES.OPEN) &&
      closure.readinessStatus === CLOSURE_READINESS_STATUSES.READY,
  }
}

function toSettlementResource(row: ContractSettlementRecord): SettlementResource {
  return {
    id: row.id,
    statementNumber: row.statementNumber,
    kind: toPublicEnum(row.kind),
    status: toPublicEnum(row.status),
    currency: row.currency,
    lines: row.lines,
    totalAmount: row.totalAmount,
    isTaxInvoice: row.isTaxInvoice,
    disclaimer: row.disclaimer,
    snapshot: row.snapshot,
    issuedAt: row.issuedAt?.toISOString(),
    createdAt: row.createdAt.toISOString(),
  }
}

function moneyOf(value: unknown): string {
  if (value == null) return '0.00'
  const text = String(value).trim().replace(/,/g, '')
  if (!text || !/^-?\d+(\.\d+)?$/.test(text)) return '0.00'
  return normalizeMoney(text)
}

async function buildFinalStatementSnapshot(contract: ContractRecord) {
  const { loadContractFinancials } = await import('./contract-financial-summary.service.js')
  const financials = await loadContractFinancials(contract)
  const postedInvoices = financials.invoices.filter((row) => row.status === DOC_STATUSES.POSTED)
  const charges = await listCharges(contract.id)
  const chargeKindById = new Map(
    charges.map((row) => {
      const doc = row as { _id: { toString(): string }; kind: string }
      return [String(doc._id), String(doc.kind).toUpperCase()]
    }),
  )

  let originalRentalAmount = '0.00'
  let extensionAmount = '0.00'
  let additionalCharges = '0.00'
  let vatAmount = '0.00'
  let discountAmount = '0.00'
  let totalInvoiceAmount = '0.00'
  let paymentsReceived = '0.00'
  let creditedAmount = '0.00'
  let outstandingBalance = '0.00'
  const invoiceRows: Array<Record<string, string>> = []
  const paymentRows: Array<Record<string, string>> = []
  const seenPayments = new Set<string>()
  let classifiedLineCount = 0
  let originalRentalSourceId: string | undefined
  let extensionSourceId: string | undefined

  if (postedInvoices.length > 0) {
    for (const invoice of postedInvoices) {
      const invoiceTotal = moneyOf(invoice.totalAmount)
      const invoiceVat = moneyOf(invoice.taxAmount)
      const invoiceDiscount = moneyOf(invoice.discountTotal)
      const invoicePaid = moneyOf(invoice.paidAmount)
      const invoiceOutstanding = moneyOf(invoice.outstandingAmount)
      totalInvoiceAmount = addMoney(totalInvoiceAmount, invoiceTotal)
      vatAmount = addMoney(vatAmount, invoiceVat)
      discountAmount = addMoney(discountAmount, invoiceDiscount)
      paymentsReceived = addMoney(paymentsReceived, invoicePaid)
      creditedAmount = addMoney(creditedAmount, moneyOf(invoice.creditedAmount))
      outstandingBalance = addMoney(outstandingBalance, invoiceOutstanding)
      invoiceRows.push({
        id: invoice.id,
        documentNumber: invoice.documentNumber ?? invoice.id,
        totalAmount: invoiceTotal,
        taxAmount: invoiceVat,
        discountTotal: invoiceDiscount,
        paidAmount: invoicePaid,
        creditedAmount: moneyOf(invoice.creditedAmount),
        outstandingAmount: invoiceOutstanding,
      })

      const lines = await listInvoiceLines(invoice.id)
      for (const line of lines) {
        classifiedLineCount += 1
        const sourceId = line.sourceId ? String(line.sourceId) : undefined
        const kind =
          line.sourceType === INVOICE_LINE_SOURCES.CONTRACT_CHARGE && sourceId
            ? chargeKindById.get(sourceId)
            : undefined
        const gross = moneyOf(line.lineTotal)
        if (kind === CHARGE_KINDS.RENTAL) {
          originalRentalAmount = addMoney(originalRentalAmount, gross)
          originalRentalSourceId = originalRentalSourceId ?? sourceId
        } else if (kind === CHARGE_KINDS.EXTENSION) {
          extensionAmount = addMoney(extensionAmount, gross)
          extensionSourceId = extensionSourceId ?? sourceId
        } else {
          additionalCharges = addMoney(additionalCharges, gross)
        }
      }

      const allocations = await listAllocationsByInvoice(invoice.id)
      for (const allocation of allocations) {
        const paymentId = String(allocation.paymentId)
        const payment = await findPaymentById(paymentId)
        if (!payment || payment.status !== PAYMENT_STATUSES.COMPLETED) continue
        const key = `${payment.id}:${invoice.id}`
        if (seenPayments.has(key)) continue
        seenPayments.add(key)
        paymentRows.push({
          id: payment.id,
          paymentNumber: payment.paymentNumber ?? payment.id,
          invoiceNumber: invoice.documentNumber ?? invoice.id,
          amount: moneyOf(allocation.amount),
          paymentDate: payment.paymentDate.toISOString(),
          method: toPublicEnum(payment.method),
        })
      }
    }
    if (classifiedLineCount === 0) {
      originalRentalAmount = financials.issuedOriginalRental
        ? moneyOf(financials.issuedOriginalRental.lineTotal)
        : addMoney(
            moneyOf(financials.summary.originalContractAmount),
            moneyOf(financials.summary.originalVatAmount),
          )
      originalRentalSourceId = financials.issuedOriginalRental?.chargeId
      extensionAmount = moneyOf(financials.summary.extensionRentalCharges)
      additionalCharges = addMoney(
        moneyOf(financials.summary.additionalRentalCharges),
        moneyOf(financials.summary.replacementRentalAdjustments),
      )
    }
  } else {
    originalRentalAmount = addMoney(
      moneyOf(financials.summary.originalContractAmount),
      moneyOf(financials.summary.originalVatAmount),
    )
    extensionAmount = moneyOf(financials.summary.extensionRentalCharges)
    additionalCharges = addMoney(
      moneyOf(financials.summary.additionalRentalCharges),
      moneyOf(financials.summary.replacementRentalAdjustments),
    )
    vatAmount = moneyOf(financials.summary.contractVat)
    totalInvoiceAmount = moneyOf(financials.summary.contractGrandTotal)
    paymentsReceived = moneyOf(financials.summary.paidAmount)
    outstandingBalance = moneyOf(financials.summary.outstandingBalance)
  }

  const refunds = (await listRefundsForContract(contract.organizationId, contract.id)).filter(
    (row) =>
      row.status === REFUND_STATUSES.COMPLETED && String(row.sourceKind).toUpperCase() !== REFUND_SOURCES.DEPOSIT,
  )
  const refundTotal = refunds.reduce((sum, row) => addMoney(sum, moneyOf(row.amount)), '0.00')

  const snapshot = {
    customerName: contract.customerSnapshot?.displayName ?? '',
    customerPhone: contract.customerSnapshot?.phone ?? '',
    contractNumber: contract.contractNumber,
    vehiclePlate: contract.currentPlate ?? '',
    vehicleName: contract.currentVehicleName ?? '',
    originalRentalAmount,
    extensionAmount,
    additionalCharges,
    discountAmount,
    vatAmount,
    totalInvoiceAmount,
    paymentsReceived,
    creditedAmount,
    refunds: refundTotal,
    outstandingBalance,
    invoices: invoiceRows,
    payments: paymentRows,
    refundsList: refunds.map((row) => ({
      id: row.id,
      documentNumber: row.documentNumber ?? row.id,
      amount: moneyOf(row.amount),
      sourceKind: toPublicEnum(row.sourceKind),
      status: toPublicEnum(row.status),
    })),
    source: postedInvoices.length > 0 ? 'posted_invoices' : 'contract_charges',
  }

  const lines = [
    {
      description: 'Original rental including VAT',
      amount: originalRentalAmount,
      sourceKind: postedInvoices.length > 0 ? 'INVOICE' : 'CONTRACT_CHARGE',
      sourceId: originalRentalSourceId,
    },
    {
      description: 'Extension including VAT',
      amount: extensionAmount,
      sourceKind: postedInvoices.length > 0 ? 'INVOICE' : 'CONTRACT_CHARGE',
      sourceId: extensionSourceId,
    },
    {
      description: 'Additional charges including VAT',
      amount: additionalCharges,
      sourceKind: postedInvoices.length > 0 ? 'INVOICE' : 'CONTRACT_CHARGE',
    },
    {
      description: 'Discounts',
      amount: discountAmount,
      sourceKind: 'INVOICE',
    },
    {
      description: 'VAT amount',
      amount: vatAmount,
      sourceKind: postedInvoices.length > 0 ? 'INVOICE' : 'CONTRACT_CHARGE',
    },
    {
      description: 'Total invoice amount',
      amount: totalInvoiceAmount,
      sourceKind: postedInvoices.length > 0 ? 'INVOICE' : 'CONTRACT_CHARGE',
    },
    {
      description: 'Payments received',
      amount: paymentsReceived,
      sourceKind: 'INVOICE',
    },
    {
      description: 'Refunds',
      amount: refundTotal,
      sourceKind: 'REFUND',
    },
    {
      description: 'Outstanding balance',
      amount: outstandingBalance,
      sourceKind: 'INVOICE',
    },
  ]

  return { snapshot, lines, totalAmount: totalInvoiceAmount, outstandingBalance }
}

/** Recompute independent closure states from live deposits, invoices, return, vehicle. */
export async function recomputeClosureState(
  contract: ContractRecord,
  actorUserId?: string,
): Promise<ContractClosureState> {
  const vehicleReturn = await findReturn(contract.id)
  const deposits = await listDeposits({
    organizationId: contract.organizationId,
    contractId: contract.id,
    skip: 0,
    take: 100,
    sort: 'createdAt',
    order: 'desc',
  })
  const invoices = await listInvoices({
    organizationId: contract.organizationId,
    contractId: contract.id,
    skip: 0,
    take: 200,
    sort: 'createdAt',
    order: 'desc',
  })

  let operationalStatus: ContractClosureState['operationalStatus'] = CLOSURE_OPERATIONAL_STATUSES.OPEN
  if (contract.status === CONTRACT_STATUSES.COMPLETED || contract.status === CONTRACT_STATUSES.TERMINATED) {
    operationalStatus = CLOSURE_OPERATIONAL_STATUSES.CLOSED
  } else if (vehicleReturn) {
    operationalStatus = CLOSURE_OPERATIONAL_STATUSES.RETURNED
  }

  const openInvoice = invoices.items.some(
    (row) =>
      row.status === DOC_STATUSES.POSTED &&
      compareMoney(normalizeMoney(row.outstandingAmount || '0'), '0.00') > 0,
  )
  const financialStatus: ContractClosureState['financialStatus'] = openInvoice
    ? CLOSURE_FINANCIAL_STATUSES.OPEN
    : invoices.items.length > 0
      ? CLOSURE_FINANCIAL_STATUSES.SETTLED
      : contract.closure.financialStatus === CLOSURE_FINANCIAL_STATUSES.WRITE_OFF
        ? CLOSURE_FINANCIAL_STATUSES.WRITE_OFF
        : CLOSURE_FINANCIAL_STATUSES.OPEN

  let depositStatus: ContractClosureState['depositStatus'] = CLOSURE_DEPOSIT_STATUSES.OPEN
  if (deposits.items.length > 0) {
    const anyHeld = deposits.items.some(
      (row) =>
        row.status === DEPOSIT_STATUSES.HELD || row.status === DEPOSIT_STATUSES.PARTIALLY_APPLIED,
    )
    const allReleased = deposits.items.every((row) => row.status === DEPOSIT_STATUSES.RELEASED)
    const allApplied = deposits.items.every((row) => row.status === DEPOSIT_STATUSES.APPLIED)
    if (anyHeld) depositStatus = CLOSURE_DEPOSIT_STATUSES.HELD
    else if (allReleased) depositStatus = CLOSURE_DEPOSIT_STATUSES.RELEASED
    else if (allApplied) depositStatus = CLOSURE_DEPOSIT_STATUSES.APPLIED
    else depositStatus = CLOSURE_DEPOSIT_STATUSES.HELD
  }

  let readinessStatus: ContractClosureState['readinessStatus'] = CLOSURE_READINESS_STATUSES.BLOCKED
  if (contract.currentVehicleId) {
    const vehicle = await findVehicleById(contract.currentVehicleId)
    if (vehicle?.physicalStatus === PHYSICAL_STATUSES.READY) {
      readinessStatus = CLOSURE_READINESS_STATUSES.READY
    }
  } else if (operationalStatus === CLOSURE_OPERATIONAL_STATUSES.CLOSED) {
    readinessStatus = CLOSURE_READINESS_STATUSES.READY
  }

  const previous = contract.closure
  const next: ContractClosureState = {
    operationalStatus,
    financialStatus,
    depositStatus,
    readinessStatus,
    operationalClosedAt:
      operationalStatus === CLOSURE_OPERATIONAL_STATUSES.CLOSED
        ? previous.operationalClosedAt ?? new Date()
        : undefined,
    financialSettledAt:
      financialStatus === CLOSURE_FINANCIAL_STATUSES.SETTLED
        ? previous.financialSettledAt ?? new Date()
        : previous.financialSettledAt,
    depositClosedAt:
      depositStatus === CLOSURE_DEPOSIT_STATUSES.RELEASED ||
      depositStatus === CLOSURE_DEPOSIT_STATUSES.APPLIED
        ? previous.depositClosedAt ?? new Date()
        : previous.depositClosedAt,
    readinessReadyAt:
      readinessStatus === CLOSURE_READINESS_STATUSES.READY
        ? previous.readinessReadyAt ?? new Date()
        : previous.readinessReadyAt,
    updatedBy: actorUserId ?? previous.updatedBy,
  }
  return next
}

export async function getContractClosure(ctx: AccessContext, id: string) {
  assertPermission(ctx, PERMISSIONS.CONTRACT_VIEW)
  const contract = await loadAccessibleContract(ctx, id)
  const recomputed = await recomputeClosureState(contract, ctx.userId)
  // Persist recomputed snapshot so UI stays consistent.
  const saved = await patchContractClosure(contract.id, contract.organizationId, recomputed)
  const settlements = await listSettlementsForContract(contract.id)
  return {
    closure: toClosureResource(saved?.closure ?? recomputed),
    settlements: settlements.map(toSettlementResource),
  }
}

export async function updateContractClosure(
  ctx: AccessContext,
  id: string,
  body: {
    operationalStatus?: string
    financialStatus?: string
    depositStatus?: string
    readinessStatus?: string
  },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.CONTRACT_UPDATE)
  const contract = await loadAccessibleContract(ctx, id)
  const base = await recomputeClosureState(contract, ctx.userId)

  const next: ContractClosureState = { ...base, updatedBy: ctx.userId }
  if (body.operationalStatus) {
    const upper = body.operationalStatus.toUpperCase()
    if (!(Object.values(CLOSURE_OPERATIONAL_STATUSES) as string[]).includes(upper)) {
      throw invalidField('operationalStatus', 'Invalid operational closure status.')
    }
    if (
      upper === CLOSURE_OPERATIONAL_STATUSES.CLOSED &&
      contract.status !== CONTRACT_STATUSES.COMPLETED &&
      contract.status !== CONTRACT_STATUSES.TERMINATED
    ) {
      throw invalidField(
        'operationalStatus',
        'Operational closure requires the contract to be completed first.',
      )
    }
    next.operationalStatus = upper as ContractClosureState['operationalStatus']
    if (upper === CLOSURE_OPERATIONAL_STATUSES.CLOSED) next.operationalClosedAt = new Date()
  }
  if (body.financialStatus) {
    const upper = body.financialStatus.toUpperCase()
    if (!(Object.values(CLOSURE_FINANCIAL_STATUSES) as string[]).includes(upper)) {
      throw invalidField('financialStatus', 'Invalid financial closure status.')
    }
    if (
      upper === CLOSURE_FINANCIAL_STATUSES.SETTLED &&
      base.financialStatus === CLOSURE_FINANCIAL_STATUSES.OPEN
    ) {
      throw invalidField(
        'financialStatus',
        'Financial settlement cannot be marked while invoices still have an outstanding balance.',
      )
    }
    next.financialStatus = upper as ContractClosureState['financialStatus']
    if (upper === CLOSURE_FINANCIAL_STATUSES.SETTLED) next.financialSettledAt = new Date()
  }
  if (body.depositStatus) {
    const upper = body.depositStatus.toUpperCase()
    if (!(Object.values(CLOSURE_DEPOSIT_STATUSES) as string[]).includes(upper)) {
      throw invalidField('depositStatus', 'Invalid deposit closure status.')
    }
    next.depositStatus = upper as ContractClosureState['depositStatus']
    if (
      upper === CLOSURE_DEPOSIT_STATUSES.RELEASED ||
      upper === CLOSURE_DEPOSIT_STATUSES.APPLIED
    ) {
      next.depositClosedAt = new Date()
    }
  }
  if (body.readinessStatus) {
    const upper = body.readinessStatus.toUpperCase()
    if (!(Object.values(CLOSURE_READINESS_STATUSES) as string[]).includes(upper)) {
      throw invalidField('readinessStatus', 'Invalid readiness closure status.')
    }
    next.readinessStatus = upper as ContractClosureState['readinessStatus']
    if (upper === CLOSURE_READINESS_STATUSES.READY) next.readinessReadyAt = new Date()
  }

  const saved = await patchContractClosure(contract.id, contract.organizationId, next)
  if (!saved) throw conflict('Contract closure could not be updated.')
  await recordAuditEvent({
    action: AUDIT_ACTIONS.CONTRACT_COMPLETE,
    entityType: AUDIT_ENTITY_TYPES.CONTRACT,
    entityId: contract.id,
    actorUserId: ctx.userId,
    organizationId: contract.organizationId,
    branchId: contract.branchId,
    metadata: {
      closureUpdate: true,
      operationalStatus: next.operationalStatus,
      financialStatus: next.financialStatus,
      depositStatus: next.depositStatus,
      readinessStatus: next.readinessStatus,
    },
    meta,
  })
  return toClosureResource(saved.closure)
}

/**
 * D040 — issue a final settlement statement.
 * Never creates or posts a tax invoice (isTaxInvoice is always false).
 */
export async function issueFinalStatement(ctx: AccessContext, id: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.CONTRACT_UPDATE)
  const contract = await loadAccessibleContract(ctx, id)
  return runFinancialOperation({
    ctx,
    meta,
    organizationId: contract.organizationId,
    legalEntityId: contract.legalEntityId,
    branchId: contract.branchId,
    operationType: FINANCIAL_OPERATION_TYPES.CONTRACT_CLOSE,
    sourceId: contract.id,
    payload: { id: contract.id },
    recover: async () => {
      const existing = await findIssuedFinalStatement(contract.id)
      return existing ? toSettlementResource(existing) : null
    },
    execute: () => executeIssueFinalStatement(ctx, id, meta),
    resultOf: (value) => ({
      documentId: value.id,
      documentNumber: value.statementNumber,
      documentStatus: 'issued',
    }),
  })
}

async function executeIssueFinalStatement(ctx: AccessContext, id: string, meta: RequestMeta) {
  const contract = await loadAccessibleContract(ctx, id)
  const existing = await findIssuedFinalStatement(contract.id)
  if (existing) return toSettlementResource(existing)

  const vehicleReturn = await findReturn(contract.id)
  if (!vehicleReturn && contract.status !== CONTRACT_STATUSES.COMPLETED) {
    throw invalidField('return', 'Record return (or complete operationally) before a final statement.')
  }

  const built = await buildFinalStatementSnapshot(contract)
  const statementNumber = await allocateSettlementNumber(contract.organizationId)
  const statement = await insertFinalStatement({
    organizationId: contract.organizationId,
    legalEntityId: contract.legalEntityId,
    branchId: contract.branchId,
    contractId: contract.id,
    customerId: contract.customerId,
    statementNumber,
    currency: (contract.currency ?? 'AED').toUpperCase(),
    lines: built.lines,
    totalAmount: built.totalAmount,
    snapshot: built.snapshot,
    createdBy: ctx.userId,
  })

  const closure = await recomputeClosureState(contract, ctx.userId)
  await patchContractClosure(contract.id, contract.organizationId, {
    ...closure,
    updatedBy: ctx.userId,
  })

  await recordAuditEvent({
    action: AUDIT_ACTIONS.CONTRACT_COMPLETE,
    entityType: AUDIT_ENTITY_TYPES.CONTRACT,
    entityId: contract.id,
    actorUserId: ctx.userId,
    organizationId: contract.organizationId,
    branchId: contract.branchId,
    metadata: {
      finalStatement: true,
      statementNumber,
      isTaxInvoice: false,
      totalAmount: built.totalAmount,
      outstandingBalance: built.outstandingBalance,
    },
    meta,
  })
  return toSettlementResource(statement)
}
