import { Schema, model } from 'mongoose'

/** D021 — plate / VIN history (immutable rows). */
const plateHistorySchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    vehicleId: { type: Schema.Types.ObjectId, ref: 'Vehicle', required: true, index: true },
    field: { type: String, required: true, enum: ['plateNumber', 'vin'] },
    previousValue: { type: String, trim: true, maxlength: 32, default: null },
    nextValue: { type: String, trim: true, maxlength: 32, default: null },
    changedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    reason: { type: String, trim: true, maxlength: 240, default: '' },
  },
  { timestamps: { createdAt: true, updatedAt: false }, collection: 'vehicle_plate_history' },
)
plateHistorySchema.index({ organizationId: 1, vehicleId: 1, createdAt: -1 })

/** D028 — paperless inspections + damage evidence. */
const vehicleInspectionSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    vehicleId: { type: Schema.Types.ObjectId, ref: 'Vehicle', required: true, index: true },
    contractId: { type: Schema.Types.ObjectId, ref: 'Contract', default: null },
    kind: {
      type: String,
      required: true,
      enum: ['HANDOVER', 'RETURN', 'PERIODIC', 'DAMAGE', 'PREP'],
    },
    status: {
      type: String,
      required: true,
      enum: ['OPEN', 'COMPLETED', 'DISPUTED'],
      default: 'OPEN',
    },
    occurredAt: { type: Date, required: true },
    mileageKm: { type: Number, min: 0, validate: Number.isInteger },
    fuelPercent: { type: Number, min: 0, max: 100 },
    checklist: { type: Schema.Types.Mixed, default: {} },
    damageNotes: { type: String, trim: true, maxlength: 2000, default: '' },
    /** Damage is observed only — never auto-liability (D028 acceptance). */
    createsCustomerLiability: { type: Boolean, default: false },
    signatureName: { type: String, trim: true, maxlength: 120, default: '' },
    disputed: { type: Boolean, default: false },
    disputeReason: { type: String, trim: true, maxlength: 500, default: '' },
    evidenceKeys: { type: [String], default: [] },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true, collection: 'vehicle_inspections' },
)
vehicleInspectionSchema.index({ organizationId: 1, vehicleId: 1, occurredAt: -1 })

/** D029 — branch transfers (no remote immobilization). */
const vehicleTransferSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    vehicleId: { type: Schema.Types.ObjectId, ref: 'Vehicle', required: true, index: true },
    fromBranchId: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    toBranchId: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    status: {
      type: String,
      required: true,
      enum: ['REQUESTED', 'IN_TRANSIT', 'COMPLETED', 'CANCELLED'],
      default: 'REQUESTED',
    },
    reason: { type: String, trim: true, maxlength: 500, default: '' },
    parkingSlot: { type: String, trim: true, maxlength: 80, default: '' },
    requestedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    completedAt: { type: Date, default: null },
  },
  { timestamps: true, collection: 'vehicle_transfers' },
)
vehicleTransferSchema.index({ organizationId: 1, vehicleId: 1, status: 1 })

/** Fuel log entries (Vehicle 360 / fuel tab). */
const vehicleFuelLogSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    vehicleId: { type: Schema.Types.ObjectId, ref: 'Vehicle', required: true, index: true },
    occurredAt: { type: Date, required: true },
    liters: { type: String, required: true, trim: true, maxlength: 16 },
    amount: { type: String, required: true, trim: true, maxlength: 16 },
    currency: { type: String, required: true, uppercase: true, trim: true, match: /^[A-Z]{3}$/ },
    odometerKm: { type: Number, min: 0, validate: Number.isInteger },
    notes: { type: String, trim: true, maxlength: 500, default: '' },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false }, collection: 'vehicle_fuel_logs' },
)
vehicleFuelLogSchema.index({ organizationId: 1, vehicleId: 1, occurredAt: -1 })

/** D027 — insurance / registration claims. */
const vehicleClaimSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    vehicleId: { type: Schema.Types.ObjectId, ref: 'Vehicle', required: true, index: true },
    claimNumber: { type: String, required: true, trim: true, maxlength: 80 },
    insurer: { type: String, trim: true, maxlength: 120, default: '' },
    status: {
      type: String,
      required: true,
      enum: ['OPEN', 'UNDER_REVIEW', 'SETTLED', 'REJECTED'],
      default: 'OPEN',
    },
    occurredAt: { type: Date, required: true },
    description: { type: String, required: true, trim: true, maxlength: 2000 },
    amount: { type: String, trim: true, maxlength: 16, default: null },
    currency: { type: String, uppercase: true, trim: true, match: /^[A-Z]{3}$/, default: null },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true, collection: 'vehicle_claims' },
)
vehicleClaimSchema.index({ organizationId: 1, vehicleId: 1, createdAt: -1 })
vehicleClaimSchema.index({ organizationId: 1, claimNumber: 1 }, { unique: true })

/** D025 — bulk reversible percentage price rules. */
const vehiclePriceRuleSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    percentChange: { type: Number, required: true, min: -90, max: 500 },
    rateType: { type: String, enum: ['DAILY', 'WEEKLY', 'MONTHLY', 'ALL'], default: 'ALL' },
    category: { type: String, trim: true, maxlength: 60, default: '' },
    vehicleIds: { type: [{ type: Schema.Types.ObjectId, ref: 'Vehicle' }], default: [] },
    /** Inclusive calendar window. Dated rules apply at quote time and do not rewrite rate cards. */
    effectiveFrom: { type: Date, default: null },
    effectiveTo: { type: Date, default: null },
    status: { type: String, required: true, enum: ['ACTIVE', 'DISABLED'], default: 'ACTIVE' },
    /** Snapshots of rate card id → amount before adjustment (for restore). */
    snapshots: {
      type: [
        {
          rateCardId: { type: Schema.Types.ObjectId, ref: 'VehicleRateCard', required: true },
          previousAmount: { type: String, required: true },
        },
      ],
      default: [],
    },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    disabledAt: { type: Date, default: null },
  },
  { timestamps: true, collection: 'vehicle_price_rules' },
)
vehiclePriceRuleSchema.index({ organizationId: 1, status: 1, createdAt: -1 })

const vehicleMileageHistorySchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    vehicleId: { type: Schema.Types.ObjectId, ref: 'Vehicle', required: true, index: true },
    mileageKm: { type: Number, required: true, min: 0 },
    fuelPercent: { type: Number, min: 0, max: 100 },
    source: {
      type: String,
      required: true,
      enum: ['CREATE', 'HANDOVER', 'RETURN', 'REPLACEMENT', 'INSPECTION', 'CORRECTION', 'MASTER'],
    },
    contractId: { type: Schema.Types.ObjectId, ref: 'Contract' },
    occurredAt: { type: Date, required: true },
    reason: { type: String, trim: true, maxlength: 500, default: '' },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false }, collection: 'vehicle_mileage_history' },
)
vehicleMileageHistorySchema.index({ organizationId: 1, vehicleId: 1, occurredAt: -1 })

export const VehiclePlateHistory = model('VehiclePlateHistory', plateHistorySchema)
export const VehicleMileageHistory = model('VehicleMileageHistory', vehicleMileageHistorySchema)
export const VehicleInspection = model('VehicleInspection', vehicleInspectionSchema)
export const VehicleTransfer = model('VehicleTransfer', vehicleTransferSchema)
export const VehicleFuelLog = model('VehicleFuelLog', vehicleFuelLogSchema)
export const VehicleClaim = model('VehicleClaim', vehicleClaimSchema)
export const VehiclePriceRule = model('VehiclePriceRule', vehiclePriceRuleSchema)
