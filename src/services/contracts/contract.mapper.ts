import { toPublicEnum } from '../../constants/vehicles.js'
import { resolveFleetTimezone } from '../vehicles/fleet-timezone.js'
import type { ContractRecord } from '../../repositories/contracts/contract.repository.js'
import type { VehicleAssignmentRecord } from '../../repositories/vehicles/vehicle-assignment.repository.js'
import { selectBillableCharges } from './contract-rules.js'

type Row = Record<string, unknown>

function idOf(value: unknown): string {
  if (value && typeof value === 'object' && 'toString' in value) return String(value)
  return String(value ?? '')
}

function iso(value: unknown): string | undefined {
  if (value instanceof Date) return value.toISOString()
  if (typeof value === 'string') return value
  return undefined
}

export function toClosureResource(closure: ContractRecord['closure']) {
  return {
    operationalStatus: toPublicEnum(closure.operationalStatus),
    financialStatus: toPublicEnum(closure.financialStatus),
    depositStatus: toPublicEnum(closure.depositStatus),
    readinessStatus: toPublicEnum(closure.readinessStatus),
    operationalClosedAt: closure.operationalClosedAt?.toISOString(),
    financialSettledAt: closure.financialSettledAt?.toISOString(),
    depositClosedAt: closure.depositClosedAt?.toISOString(),
    readinessReadyAt: closure.readinessReadyAt?.toISOString(),
  }
}

export function toContractResource(contract: ContractRecord) {
  return {
    id: contract.id,
    contractNumber: contract.contractNumber,
    organizationId: contract.organizationId,
    legalEntityId: contract.legalEntityId,
    branchId: contract.branchId,
    type: toPublicEnum(contract.type),
    status: toPublicEnum(contract.status),
    customerId: contract.customerId || undefined,
    customerName: contract.customerSnapshot?.displayName,
    customerType: contract.customerSnapshot ? toPublicEnum(contract.customerSnapshot.type) : undefined,
    companyName: contract.customerSnapshot?.companyName,
    bookingId: contract.bookingId,
    currentVehicleId: contract.currentVehicleId,
    currentPlate: contract.currentPlate,
    vehicleName: contract.currentVehicleName,
    startsAt: contract.startsAt.toISOString(),
    endsAt: contract.endsAt.toISOString(),
    timezone: contract.timezone ? resolveFleetTimezone(contract.timezone) : undefined,
    originalEndsAt: contract.originalEndsAt?.toISOString(),
    currency: contract.currency,
    driverName: contract.driverName,
    authorizedContactName: contract.authorizedContactName,
    additionalDriverCustomerId: contract.additionalDriverCustomerId,
    staffDriverEmployeeId: contract.staffDriverEmployeeId,
    lenderName: contract.lenderName,
    borrowCost: contract.borrowCost,
    notes: contract.notes,
    details: contract.details,
    acceptedTermsVersionId: contract.acceptedTermsVersionId,
    approvedAt: contract.approvedAt?.toISOString(),
    activatedAt: contract.activatedAt?.toISOString(),
    closure: toClosureResource(contract.closure),
    deletedAt: contract.deletedAt?.toISOString(),
    createdAt: contract.createdAt.toISOString(),
    updatedAt: contract.updatedAt.toISOString(),
  }
}

function chargeOf(row: Row) {
  return {
    id: idOf(row._id),
    kind: toPublicEnum(String(row.kind)),
    sourceId: String(row.sourceId),
    supersededBy: row.supersededBy ? String(row.supersededBy) : undefined,
    currency: String(row.currency),
    unitAmount: String(row.unitAmount),
    quantityDays: Number(row.quantityDays),
    totalAmount: String(row.totalAmount),
    taxAmount: row.taxAmount != null ? String(row.taxAmount) : '0.00',
    rateType: toPublicEnum(String(row.rateType)),
    periodStart: iso(row.periodStart),
    periodEnd: iso(row.periodEnd),
    billingStatus: row.billingStatus ? toPublicEnum(String(row.billingStatus)) : 'pending',
  }
}

export function toContractDetail(input: {
  contract: ContractRecord
  assignments: VehicleAssignmentRecord[]
  charges: Row[]
  terms: Row[]
  signatures: Row[]
  extensions: Row[]
  replacements: Row[]
  amendments: Row[]
  handover: Row | null
  vehicleReturn: Row | null
  history: Row[]
  settlements?: Array<{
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
    issuedAt?: Date
    createdAt: Date
  }>
  documents: {
    id: string
    documentType: string
    originalFilename: string
    byteSize: number
    mimeType: string
    createdAt: Date
  }[]
  damages?: {
    id: string
    direction: string
    partType: string
    description: string
    originalFilename: string
    byteSize: number
    mimeType: string
    createdAt: Date
  }[]
  agreementHistory?: {
    id: string
    reason: string
    originalFilename: string
    byteSize: number
    mimeType: string
    createdAt: string
  }[]
  financials?: Record<string, unknown>
  replacementPricing?: Record<string, unknown>
  currentMileageKm?: number
  currentFuelPercent?: number
}) {
  const charges = input.charges.map(chargeOf)
  return {
    ...toContractResource(input.contract),
    settlements: (input.settlements ?? []).map((row) => ({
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
    })),
    assignments: input.assignments.map((row) => ({
      id: row.id,
      vehicleId: row.vehicleId,
      vehiclePlate: row.vehiclePlate,
      branchId: row.branchId,
      startsAt: row.startsAt.toISOString(),
      endsAt: row.endsAt.toISOString(),
      plannedEndsAt: row.plannedEndsAt?.toISOString(),
      closedAt: row.closedAt?.toISOString(),
      status: toPublicEnum(row.status),
      assignmentType: row.assignmentType ? toPublicEnum(row.assignmentType) : undefined,
      sourceAssignmentId: row.sourceAssignmentId,
      reason: row.reason,
      kmOut: row.kmOut,
      kmIn: row.kmIn,
      fuelOut: row.fuelOut,
      fuelIn: row.fuelIn,
      inspectionNotes: row.inspectionNotes,
      condition: row.condition,
      damageNotes: row.damageNotes,
      handoverAt: row.handoverAt?.toISOString(),
      returnAt: row.returnAt?.toISOString(),
      createdBy: row.createdBy,
      approvedBy: row.approvedBy,
      dailyRate: row.dailyRate,
      rateAmount: row.rateAmount,
      ratePeriod: row.ratePeriod,
      rentalPeriod: row.rentalPeriod,
      rentalAmount: row.rentalAmount,
      currency: row.currency,
      replacementId: row.replacementId,
    })),
    charges,
    billableCharges: selectBillableCharges(charges),
    terms: input.terms.map((row) => ({
      id: idOf(row._id),
      version: Number(row.version),
      content: String(row.content),
      status: toPublicEnum(String(row.status)),
      effectiveAt: iso(row.effectiveAt),
      createdAt: iso(row.createdAt),
    })),
    signatures: input.signatures.map((row) => ({
      id: idOf(row._id),
      termsVersionId: idOf(row.termsVersionId),
      signerName: String(row.signerName),
      status: toPublicEnum(String(row.status)),
      provider: String(row.provider),
      signedAt: iso(row.signedAt),
    })),
    extensions: input.extensions.map((row) => ({
      id: idOf(row._id),
      extensionReference: row.extensionReference ? String(row.extensionReference) : undefined,
      previousEndsAt: iso(row.previousEndsAt),
      newEndsAt: iso(row.newEndsAt),
      startsAt: iso(row.startsAt),
      endsAt: iso(row.endsAt),
      currency: String(row.currency),
      unitAmount: String(row.unitAmount),
      quantityDays: Number(row.quantityDays),
      totalAmount: String(row.totalAmount),
      rentalPeriod: row.rentalPeriod ? String(row.rentalPeriod) : undefined,
      pricingPolicy: row.pricingPolicy ? String(row.pricingPolicy) : undefined,
      discountAmount: row.discountAmount ? String(row.discountAmount) : undefined,
      netAmount: row.netAmount ? String(row.netAmount) : undefined,
      vatCode: row.vatCode ? String(row.vatCode) : undefined,
      vatAmount: row.vatAmount ? String(row.vatAmount) : undefined,
      grossAmount: row.grossAmount ? String(row.grossAmount) : undefined,
      invoiceId: row.invoiceId ? idOf(row.invoiceId) : undefined,
      financialEventId: row.financialEventId ? String(row.financialEventId) : undefined,
    })),
    replacements: input.replacements.map((row) => ({
      id: idOf(row._id),
      previousVehicleId: idOf(row.previousVehicleId),
      replacementVehicleId: idOf(row.replacementVehicleId),
      previousAssignmentId: idOf(row.previousAssignmentId),
      replacementAssignmentId: idOf(row.replacementAssignmentId),
      previousPlate: String(row.previousPlate),
      replacementPlate: String(row.replacementPlate),
      reason: String(row.reason),
      status: toPublicEnum(String(row.status)),
      occurredAt: iso(row.occurredAt),
      replacementKind: row.replacementKind ? toPublicEnum(String(row.replacementKind)) : undefined,
      billingMethod: row.billingMethod ? String(row.billingMethod) : undefined,
      billingSnapshot:
        row.billingSnapshot && typeof row.billingSnapshot === 'object'
          ? (row.billingSnapshot as Record<string, unknown>)
          : undefined,
      expectedReturnAt: iso(row.expectedReturnAt),
      previousMileageKm: row.previousMileageKm != null ? Number(row.previousMileageKm) : undefined,
      previousFuelPercent: row.previousFuelPercent != null ? Number(row.previousFuelPercent) : undefined,
      newMileageKm: row.newMileageKm != null ? Number(row.newMileageKm) : undefined,
      newFuelPercent: row.newFuelPercent != null ? Number(row.newFuelPercent) : undefined,
      previousVehicleStatus: row.previousVehicleStatus
        ? toPublicEnum(String(row.previousVehicleStatus))
        : undefined,
      restoredAt: iso(row.restoredAt),
    })),
    amendments: input.amendments.map((row) => ({
      id: idOf(row._id),
      previousTotal: String(row.previousTotal),
      newUnitAmount: String(row.newUnitAmount),
      newTotal: String(row.newTotal),
      currency: String(row.currency),
      reason: String(row.reason),
      effectiveAt: iso(row.effectiveAt),
    })),
    handover: input.handover
      ? {
          occurredAt: iso(input.handover.occurredAt),
          mileageKm: Number(input.handover.mileageKm),
          fuelPercent: Number(input.handover.fuelPercent),
          condition: String(input.handover.condition),
          notes: input.handover.notes ? String(input.handover.notes) : undefined,
          acknowledged: Boolean(input.handover.acknowledged),
        }
      : undefined,
    vehicleReturn: input.vehicleReturn
      ? {
          occurredAt: iso(input.vehicleReturn.occurredAt),
          mileageKm: Number(input.vehicleReturn.mileageKm),
          fuelPercent: Number(input.vehicleReturn.fuelPercent),
          condition: String(input.vehicleReturn.condition),
          damageNotes: input.vehicleReturn.damageNotes ? String(input.vehicleReturn.damageNotes) : undefined,
          notes: input.vehicleReturn.notes ? String(input.vehicleReturn.notes) : undefined,
          acknowledged: Boolean(input.vehicleReturn.acknowledged),
        }
      : undefined,
    history: input.history.map((row) => ({
      id: idOf(row._id),
      fromStatus: row.fromStatus ? toPublicEnum(String(row.fromStatus)) : undefined,
      toStatus: toPublicEnum(String(row.toStatus)),
      reason: row.reason ? String(row.reason) : undefined,
      createdAt: iso(row.createdAt),
    })),
    documents: input.documents.map((document) => ({
      id: document.id,
      documentType: toPublicEnum(document.documentType),
      originalFilename: document.originalFilename,
      byteSize: document.byteSize,
      mimeType: document.mimeType,
      createdAt: document.createdAt.toISOString(),
    })),
    damages: (input.damages ?? []).map((damage) => ({
      id: damage.id,
      direction: toPublicEnum(damage.direction),
      partType: toPublicEnum(damage.partType),
      description: damage.description,
      originalFilename: damage.originalFilename,
      byteSize: damage.byteSize,
      mimeType: damage.mimeType,
      createdAt: damage.createdAt.toISOString(),
    })),
    agreementHistory: input.agreementHistory ?? [],
    financials: input.financials,
    replacementPricing: input.replacementPricing,
    ...(input.currentMileageKm != null ? { currentMileageKm: input.currentMileageKm } : {}),
    ...(input.currentFuelPercent != null ? { currentFuelPercent: input.currentFuelPercent } : {}),
  }
}

export type ContractDetail = ReturnType<typeof toContractDetail>
