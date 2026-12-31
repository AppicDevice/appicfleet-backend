import { Schema, model } from 'mongoose'
import {
  CHARGE_KINDS,
  CLOSURE_DEPOSIT_STATUSES,
  CLOSURE_FINANCIAL_STATUSES,
  CLOSURE_OPERATIONAL_STATUSES,
  CLOSURE_READINESS_STATUSES,
  CONTRACT_STATUSES,
  CONTRACT_TYPES,
  REPLACEMENT_STATUSES,
  SETTLEMENT_KINDS,
  SETTLEMENT_STATUSES,
  SIGNATURE_STATUSES,
  TERMS_STATUSES,
} from '../constants/contracts.js'

const snapshotSchema = new Schema(
  {
    customerNumber: { type: String, required: true },
    displayName: { type: String, required: true },
    type: { type: String, required: true },
    email: { type: String },
    phone: { type: String },
    companyName: { type: String },
  },
  { _id: false },
)

const contractSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    legalEntityId: { type: Schema.Types.ObjectId, ref: 'LegalEntity', required: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    contractNumber: { type: String, required: true, trim: true, maxlength: 32 },
    type: { type: String, required: true, enum: Object.values(CONTRACT_TYPES) },
    status: { type: String, required: true, enum: Object.values(CONTRACT_STATUSES) },
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: false },
    customerSnapshot: { type: snapshotSchema },
    bookingId: { type: Schema.Types.ObjectId, ref: 'Booking' },
    /** Pointer to the vehicle of the open window. History lives on vehicle_assignments. */
    currentVehicleId: { type: Schema.Types.ObjectId, ref: 'Vehicle' },
    currentPlate: { type: String, trim: true, maxlength: 20 },
    /** Denormalized vehicle label (make + model) for list/detail display. */
    currentVehicleName: { type: String, trim: true, maxlength: 140 },
    currentVin: { type: String, trim: true, maxlength: 32 },
    startsAt: { type: Date, required: true },
    endsAt: { type: Date, required: true },
    /** IANA timezone of the rental branch at the time the contract terms were agreed. */
    timezone: { type: String, trim: true, maxlength: 64 },
    /** Set at activation. Extensions do not change it. */
    originalEndsAt: { type: Date },
    currency: { type: String, trim: true, uppercase: true, maxlength: 3 },
    driverName: { type: String, trim: true, maxlength: 200 },
    authorizedContactName: { type: String, trim: true, maxlength: 200 },
    /** Standalone customer created from the contract additional-driver fields. */
    additionalDriverCustomerId: { type: Schema.Types.ObjectId, ref: 'Customer' },
    /** HR employee (category DRIVER) assigned as staff / chauffeur. */
    staffDriverEmployeeId: { type: Schema.Types.ObjectId, ref: 'Employee' },
    lenderName: { type: String, trim: true, maxlength: 200 },
    borrowCost: { type: String, trim: true, maxlength: 20 },
    notes: { type: String, trim: true, maxlength: 2000 },
    details: { type: Schema.Types.Mixed },
    acceptedTermsVersionId: { type: Schema.Types.ObjectId },
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    approvedAt: { type: Date },
    activatedAt: { type: Date },
    /** D040 — independent closure dimensions. */
    closure: {
      operationalStatus: {
        type: String,
        enum: Object.values(CLOSURE_OPERATIONAL_STATUSES),
        default: CLOSURE_OPERATIONAL_STATUSES.OPEN,
      },
      financialStatus: {
        type: String,
        enum: Object.values(CLOSURE_FINANCIAL_STATUSES),
        default: CLOSURE_FINANCIAL_STATUSES.OPEN,
      },
      depositStatus: {
        type: String,
        enum: Object.values(CLOSURE_DEPOSIT_STATUSES),
        default: CLOSURE_DEPOSIT_STATUSES.OPEN,
      },
      readinessStatus: {
        type: String,
        enum: Object.values(CLOSURE_READINESS_STATUSES),
        default: CLOSURE_READINESS_STATUSES.BLOCKED,
      },
      operationalClosedAt: { type: Date },
      financialSettledAt: { type: Date },
      depositClosedAt: { type: Date },
      readinessReadyAt: { type: Date },
      updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    /** Client create attempt. A timed-out submit rolls this contract back by this key. */
    createKey: { type: String, trim: true, maxlength: 80 },
    /** Customers created only for this create attempt, removed if the create is rolled back. */
    createCustomerIds: { type: [Schema.Types.ObjectId], default: undefined },
    deletedAt: { type: Date, default: null, index: true },
    deletedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    /** Captured on soft-delete so restore can reverse vehicle release. */
    trashSnapshot: {
      vehicleId: { type: Schema.Types.ObjectId, ref: 'Vehicle' },
      assignmentStartsAt: { type: Date },
      assignmentEndsAt: { type: Date },
      hadOpenAssignment: { type: Boolean, default: false },
    },
  },
  { timestamps: true, collection: 'contracts' },
)

contractSchema.index(
  { organizationId: 1, contractNumber: 1 },
  { unique: true, partialFilterExpression: { deletedAt: null } },
)
contractSchema.index({ organizationId: 1, branchId: 1, status: 1, startsAt: 1, deletedAt: 1 })
contractSchema.index({ organizationId: 1, customerId: 1, startsAt: 1, deletedAt: 1 })
contractSchema.index({ organizationId: 1, currentVehicleId: 1, startsAt: 1, deletedAt: 1 })
contractSchema.index({ organizationId: 1, deletedAt: 1 })
contractSchema.index(
  { organizationId: 1, createKey: 1 },
  { unique: true, partialFilterExpression: { createKey: { $type: 'string' }, deletedAt: null } },
)
contractSchema.index(
  { bookingId: 1 },
  {
    unique: true,
    partialFilterExpression: { bookingId: { $type: 'objectId' }, deletedAt: null },
  },
)

const termsSchema = new Schema(
  {
    contractId: { type: Schema.Types.ObjectId, ref: 'Contract', required: true },
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    version: { type: Number, required: true, min: 1 },
    content: { type: String, required: true, maxlength: 200_000 },
    status: { type: String, required: true, enum: Object.values(TERMS_STATUSES) },
    effectiveAt: { type: Date },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false }, collection: 'contract_terms_versions' },
)
termsSchema.index({ contractId: 1, version: 1 }, { unique: true })

const chargeSchema = new Schema(
  {
    contractId: { type: Schema.Types.ObjectId, ref: 'Contract', required: true },
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    kind: { type: String, required: true, enum: Object.values(CHARGE_KINDS) },
    /** D035 — unique with kind+contractId; blocks duplicate event charges. */
    sourceId: { type: String, required: true },
    supersededBy: { type: String },
    currency: { type: String, required: true },
    unitAmount: { type: String, required: true },
    quantityDays: { type: Number, required: true, min: 1 },
    totalAmount: { type: String, required: true },
    /** Snapshot at charge time (percent string e.g. "5.00"). */
    taxRatePercent: { type: String, trim: true, maxlength: 12, default: '0.00' },
    taxAmount: { type: String, trim: true, maxlength: 20, default: '0.00' },
    /** D035 — WAIVER must never feed deposit refund liability. */
    liabilityKind: {
      type: String,
      enum: ['NONE', 'WAIVER', 'SECURITY_DEPOSIT'],
      default: 'NONE',
    },
    billingStatus: {
      type: String,
      enum: ['PENDING', 'INVOICED', 'CREDITED', 'WAIVED'],
      default: 'PENDING',
    },
    rateType: { type: String, required: true },
    periodStart: { type: Date, required: true },
    periodEnd: { type: Date, required: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false }, collection: 'contract_charges' },
)
chargeSchema.index({ contractId: 1, kind: 1, sourceId: 1 }, { unique: true })

const amendmentSchema = new Schema(
  {
    contractId: { type: Schema.Types.ObjectId, ref: 'Contract', required: true },
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    previousChargeId: { type: Schema.Types.ObjectId, required: true },
    previousTotal: { type: String, required: true },
    newUnitAmount: { type: String, required: true },
    newTotal: { type: String, required: true },
    currency: { type: String, required: true },
    quantityDays: { type: Number, required: true },
    reason: { type: String, required: true, maxlength: 500 },
    effectiveAt: { type: Date, required: true },
    idempotencyKey: { type: String, trim: true, maxlength: 80 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false }, collection: 'contract_pricing_amendments' },
)
amendmentSchema.index({ contractId: 1, createdAt: 1 })
amendmentSchema.index(
  { contractId: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } },
)

const extensionSchema = new Schema(
  {
    contractId: { type: Schema.Types.ObjectId, ref: 'Contract', required: true },
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    assignmentId: { type: Schema.Types.ObjectId, ref: 'VehicleAssignment', required: true },
    /** Human reference unique per contract, e.g. EXT-01. */
    extensionReference: { type: String, trim: true, maxlength: 24 },
    previousEndsAt: { type: Date },
    newEndsAt: { type: Date },
    startsAt: { type: Date, required: true },
    endsAt: { type: Date, required: true },
    currency: { type: String, required: true },
    unitAmount: { type: String, required: true },
    quantityDays: { type: Number, required: true },
    totalAmount: { type: String, required: true },
    rateType: { type: String, required: true },
    rentalPeriod: { type: String, trim: true, maxlength: 24 },
    pricingPolicy: { type: String, trim: true, maxlength: 40 },
    discountAmount: { type: String, trim: true, maxlength: 20, default: '0.00' },
    netAmount: { type: String, trim: true, maxlength: 20 },
    vatCode: { type: String, trim: true, uppercase: true, maxlength: 32 },
    taxRatePercent: { type: String, trim: true, maxlength: 12 },
    vatAmount: { type: String, trim: true, maxlength: 20 },
    grossAmount: { type: String, trim: true, maxlength: 20 },
    invoiceId: { type: Schema.Types.ObjectId, ref: 'Invoice' },
    financialEventId: { type: String, trim: true, maxlength: 64 },
    idempotencyKey: { type: String, trim: true, maxlength: 80 },
    /** D037 — stored consent; invoice alone must never create this row. */
    renewalConsent: { type: Boolean, required: true, default: true },
    renewalConsentBy: { type: Schema.Types.ObjectId, ref: 'User' },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false }, collection: 'contract_extensions' },
)
extensionSchema.index({ contractId: 1, startsAt: 1 }, { unique: true })
extensionSchema.index(
  { contractId: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } },
)
extensionSchema.index(
  { contractId: 1, extensionReference: 1 },
  { unique: true, partialFilterExpression: { extensionReference: { $type: 'string' } } },
)
extensionSchema.index({ organizationId: 1, createdAt: 1 })

const replacementSchema = new Schema(
  {
    contractId: { type: Schema.Types.ObjectId, ref: 'Contract', required: true },
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    previousVehicleId: { type: Schema.Types.ObjectId, ref: 'Vehicle', required: true },
    replacementVehicleId: { type: Schema.Types.ObjectId, ref: 'Vehicle', required: true },
    previousAssignmentId: { type: Schema.Types.ObjectId, ref: 'VehicleAssignment', required: true },
    replacementAssignmentId: { type: Schema.Types.ObjectId, ref: 'VehicleAssignment', required: true },
    previousPlate: { type: String, required: true },
    replacementPlate: { type: String, required: true },
    reason: { type: String, required: true, maxlength: 500 },
    notes: { type: String, maxlength: 2000 },
    status: { type: String, required: true, enum: Object.values(REPLACEMENT_STATUSES) },
    occurredAt: { type: Date, required: true },
    replacementKind: {
      type: String,
      enum: ['TEMPORARY', 'PERMANENT'],
      default: 'PERMANENT',
    },
    mileageKm: { type: Number, min: 0 },
    newMileageKm: { type: Number, min: 0 },
    newFuelPercent: { type: Number, min: 0, max: 100 },
    previousMileageKm: { type: Number, min: 0 },
    previousFuelPercent: { type: Number, min: 0, max: 100 },
    previousDamageNotes: { type: String, maxlength: 2000 },
    previousOtherNotes: { type: String, maxlength: 2000 },
    otherChargeType: { type: String, maxlength: 80 },
    otherChargeAmount: { type: String, maxlength: 40 },
    otherCharges: {
      type: [
        {
          type: { type: String, maxlength: 80 },
          amount: { type: String, maxlength: 40 },
        },
      ],
      default: undefined,
    },
    /** adjust_amount | additional_amount | recalculate */
    billingMethod: { type: String, maxlength: 40 },
    /** Authoritative allocation snapshot (days, amounts, delta, vat). */
    billingSnapshot: { type: Schema.Types.Mixed },
    invoiceId: { type: Schema.Types.ObjectId, ref: 'Invoice' },
    creditNoteId: { type: Schema.Types.ObjectId, ref: 'CreditNote' },
    financialEventId: { type: String, trim: true, maxlength: 64 },
    expectedReturnAt: { type: Date },
    previousVehicleStatus: { type: String, maxlength: 32 },
    idempotencyKey: { type: String, trim: true, maxlength: 80 },
    holdAssignmentId: { type: Schema.Types.ObjectId, ref: 'VehicleAssignment' },
    restorationAssignmentId: { type: Schema.Types.ObjectId, ref: 'VehicleAssignment' },
    restoredAt: { type: Date },
    requestedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false }, collection: 'contract_replacements' },
)
replacementSchema.index({ contractId: 1, occurredAt: 1 })
replacementSchema.index(
  { contractId: 1, idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } },
)

const handoverSchema = new Schema(
  {
    contractId: { type: Schema.Types.ObjectId, ref: 'Contract', required: true },
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    assignmentId: { type: Schema.Types.ObjectId, ref: 'VehicleAssignment', required: true },
    occurredAt: { type: Date, required: true },
    mileageKm: { type: Number, required: true, min: 0 },
    fuelPercent: { type: Number, required: true, min: 0, max: 100 },
    condition: { type: String, required: true, maxlength: 500 },
    notes: { type: String, maxlength: 2000 },
    acknowledged: { type: Boolean, required: true },
    staffUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false }, collection: 'contract_handovers' },
)
handoverSchema.index({ contractId: 1 }, { unique: true })

const returnSchema = new Schema(
  {
    contractId: { type: Schema.Types.ObjectId, ref: 'Contract', required: true },
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    assignmentId: { type: Schema.Types.ObjectId, ref: 'VehicleAssignment', required: true },
    occurredAt: { type: Date, required: true },
    mileageKm: { type: Number, required: true, min: 0 },
    fuelPercent: { type: Number, required: true, min: 0, max: 100 },
    condition: { type: String, required: true, maxlength: 500 },
    damageNotes: { type: String, maxlength: 2000 },
    notes: { type: String, maxlength: 2000 },
    acknowledged: { type: Boolean, required: true },
    staffUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false }, collection: 'contract_returns' },
)
returnSchema.index({ contractId: 1 }, { unique: true })

const signatureSchema = new Schema(
  {
    contractId: { type: Schema.Types.ObjectId, ref: 'Contract', required: true },
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    termsVersionId: { type: Schema.Types.ObjectId, required: true },
    signerName: { type: String, required: true, trim: true, maxlength: 200 },
    status: { type: String, required: true, enum: Object.values(SIGNATURE_STATUSES) },
    provider: { type: String, required: true, trim: true, maxlength: 40, default: 'internal' },
    signedAt: { type: Date },
    externalEventId: { type: String, trim: true, maxlength: 120 },
  },
  { timestamps: { createdAt: true, updatedAt: true }, collection: 'contract_signatures' },
)
signatureSchema.index({ contractId: 1, termsVersionId: 1, signerName: 1 }, { unique: true })
signatureSchema.index(
  { organizationId: 1, externalEventId: 1 },
  { unique: true, partialFilterExpression: { externalEventId: { $type: 'string' } } },
)

const statusEventSchema = new Schema(
  {
    contractId: { type: Schema.Types.ObjectId, ref: 'Contract', required: true },
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    fromStatus: { type: String, enum: Object.values(CONTRACT_STATUSES) },
    toStatus: { type: String, required: true, enum: Object.values(CONTRACT_STATUSES) },
    reason: { type: String, maxlength: 500 },
    actorUserId: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: { createdAt: true, updatedAt: false }, collection: 'contract_status_events' },
)
statusEventSchema.index({ contractId: 1, createdAt: 1 })

const counterSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    name: { type: String, required: true, default: 'contract' },
    seq: { type: Number, required: true, default: 0 },
  },
  { collection: 'contract_counters' },
)
counterSchema.index({ organizationId: 1, name: 1 }, { unique: true })

const idempotencySchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    key: { type: String, required: true, maxlength: 200 },
    requestHash: { type: String, required: true },
    contractId: { type: Schema.Types.ObjectId, ref: 'Contract' },
    /** Amendment retries: pending while the first request is still writing. */
    status: { type: String, enum: ['pending', 'completed'] },
    operation: { type: String, maxlength: 40 },
  },
  { timestamps: true, collection: 'contract_idempotency_keys' },
)
idempotencySchema.index({ organizationId: 1, key: 1 }, { unique: true })

const settlementLineSchema = new Schema(
  {
    description: { type: String, required: true, trim: true, maxlength: 500 },
    amount: { type: String, required: true },
    sourceKind: { type: String, trim: true, maxlength: 40 },
    sourceId: { type: String, trim: true, maxlength: 80 },
  },
  { _id: false },
)

/** D040 — final statement; explicitly not a tax invoice. */
const settlementSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    legalEntityId: { type: Schema.Types.ObjectId, ref: 'LegalEntity', required: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    contractId: { type: Schema.Types.ObjectId, ref: 'Contract', required: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer', required: true },
    statementNumber: { type: String, required: true, trim: true, maxlength: 40 },
    kind: {
      type: String,
      required: true,
      enum: Object.values(SETTLEMENT_KINDS),
      default: SETTLEMENT_KINDS.FINAL_STATEMENT,
    },
    status: {
      type: String,
      required: true,
      enum: Object.values(SETTLEMENT_STATUSES),
      default: SETTLEMENT_STATUSES.DRAFT,
    },
    currency: { type: String, required: true, uppercase: true, maxlength: 3 },
    lines: { type: [settlementLineSchema], default: [] },
    totalAmount: { type: String, required: true },
    /** Frozen issue-time breakdown from posted invoices, payments, and refunds. */
    snapshot: { type: Schema.Types.Mixed },
    /** Hard marker so finance never treats this as a tax invoice. */
    isTaxInvoice: { type: Boolean, required: true, default: false },
    disclaimer: {
      type: String,
      required: true,
      default: 'Final statement — not a tax invoice.',
    },
    issuedAt: { type: Date },
    issuedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true, collection: 'contract_settlements' },
)
settlementSchema.index({ organizationId: 1, statementNumber: 1 }, { unique: true })
settlementSchema.index({ contractId: 1, kind: 1, status: 1 })

export const Contract = model('Contract', contractSchema)
export const ContractTermsVersion = model('ContractTermsVersion', termsSchema)
export const ContractCharge = model('ContractCharge', chargeSchema)
export const ContractSettlement = model('ContractSettlement', settlementSchema)
export const ContractPricingAmendment = model('ContractPricingAmendment', amendmentSchema)
export const ContractExtension = model('ContractExtension', extensionSchema)
export const ContractReplacement = model('ContractReplacement', replacementSchema)
export const ContractHandover = model('ContractHandover', handoverSchema)
export const ContractReturn = model('ContractReturn', returnSchema)
export const ContractSignature = model('ContractSignature', signatureSchema)
export const ContractStatusEvent = model('ContractStatusEvent', statusEventSchema)
export const ContractCounter = model('ContractCounter', counterSchema)
export const ContractIdempotency = model('ContractIdempotency', idempotencySchema)
