import {
  CLOSURE_DEPOSIT_STATUSES,
  CLOSURE_FINANCIAL_STATUSES,
  CLOSURE_OPERATIONAL_STATUSES,
  CLOSURE_READINESS_STATUSES,
  CONTRACT_STATUSES,
} from '../../constants/contracts.js'
import { DEPOSIT_STATUSES, DOC_STATUSES } from '../../constants/finance.js'
import { PERMISSIONS } from '../../constants/permissions.js'
import { PHYSICAL_STATUSES, toPublicEnum } from '../../constants/vehicles.js'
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
import { listDeposits, listInvoices } from '../../repositories/finance/finance.repository.js'
import { findVehicleById } from '../../repositories/vehicles/vehicle.repository.js'
import type { AccessContext, RequestMeta } from '../../types/access.js'
import { addMoney, compareMoney, normalizeMoney } from '../../utils/money.js'
import { conflict, invalidField } from '../../utils/httpErrors.js'
import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES, recordAuditEvent } from '../audit/audit.service.js'
import { assertPermission } from '../authorization/authorization.service.js'
import { selectBillableCharges } from './contract-rules.js'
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
    issuedAt: row.issuedAt?.toISOString(),
    createdAt: row.createdAt.toISOString(),
  }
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
    next.operationalStatus = upper as ContractClosureState['operationalStatus']
    if (upper === CLOSURE_OPERATIONAL_STATUSES.CLOSED) next.operationalClosedAt = new Date()
  }
  if (body.financialStatus) {
    const upper = body.financialStatus.toUpperCase()
    if (!(Object.values(CLOSURE_FINANCIAL_STATUSES) as string[]).includes(upper)) {
      throw invalidField('financialStatus', 'Invalid financial closure status.')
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

  try {
    const { ensureRentalCharge } = await import('../finance/contract-invoice.service.js')
    await ensureRentalCharge(contract, ctx.userId)
  } catch {
    // Settlement still uses stored charges if rental repair cannot run.
  }

  const charges = await listCharges(contract.id)
  let issuedOriginal: { chargeId: string; taxableAmount: string } | null = null
  try {
    const { loadContractFinancials } = await import('./contract-financial-summary.service.js')
    const financials = await loadContractFinancials(contract)
    issuedOriginal = financials.issuedOriginalRental
      ? {
          chargeId: financials.issuedOriginalRental.chargeId,
          taxableAmount: financials.issuedOriginalRental.taxableAmount,
        }
      : null
  } catch {
    issuedOriginal = null
  }
  const mapped = charges.map((row) => {
    const doc = row as {
      _id: { toString(): string }
      kind: string
      sourceId: string
      supersededBy?: string
      totalAmount: string
    }
    const id = String(doc._id)
    return {
      id,
      kind: String(doc.kind),
      sourceId: String(doc.sourceId),
      supersededBy: doc.supersededBy ? String(doc.supersededBy) : undefined,
      totalAmount:
        issuedOriginal && id === issuedOriginal.chargeId
          ? issuedOriginal.taxableAmount
          : String(doc.totalAmount),
    }
  })
  const billableIds = new Set(selectBillableCharges(mapped).map((row) => row.id))
  const lines = mapped
    .filter((charge) => billableIds.has(charge.id))
    .map((charge) => ({
      description: `${toPublicEnum(charge.kind)} charge`,
      amount: normalizeMoney(charge.totalAmount),
      sourceKind: 'CONTRACT_CHARGE',
      sourceId: charge.id,
    }))
  const totalAmount = lines.reduce((sum, line) => addMoney(sum, line.amount), '0.00')
  const statementNumber = await allocateSettlementNumber(contract.organizationId)
  const statement = await insertFinalStatement({
    organizationId: contract.organizationId,
    legalEntityId: contract.legalEntityId,
    branchId: contract.branchId,
    contractId: contract.id,
    customerId: contract.customerId,
    statementNumber,
    currency: (contract.currency ?? 'AED').toUpperCase(),
    lines,
    totalAmount,
    createdBy: ctx.userId,
  })

  const closure = await recomputeClosureState(contract, ctx.userId)
  if (closure.financialStatus === CLOSURE_FINANCIAL_STATUSES.OPEN && lines.length === 0) {
    closure.financialStatus = CLOSURE_FINANCIAL_STATUSES.SETTLED
    closure.financialSettledAt = new Date()
  }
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
      totalAmount,
    },
    meta,
  })
  return toSettlementResource(statement)
}
