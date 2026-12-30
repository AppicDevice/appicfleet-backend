import { z } from 'zod'
import {
  CLOSURE_DEPOSIT_STATUSES,
  CLOSURE_FINANCIAL_STATUSES,
  CLOSURE_OPERATIONAL_STATUSES,
  CLOSURE_READINESS_STATUSES,
  CONTRACT_DOCUMENT_TYPES,
  CONTRACT_SORT_FIELDS,
  CONTRACT_STATUSES,
  CONTRACT_TYPES,
  DAMAGE_DIRECTIONS,
  DAMAGE_PART_TYPES,
  SIGNATURE_STATUSES,
} from '../constants/contracts.js'
import {
  ALLOWED_UPLOAD_MIME_TYPES,
  CUSTOMER_DOCUMENT_TYPES,
  MAX_UPLOAD_BASE64_LENGTH,
} from '../constants/customers.js'
import { objectIdSchema, paginationQuerySchema } from './common.validation.js'
import { createCustomerBodySchema } from './customer.validation.js'
import { enumInput, instantSchema, moneySchema, optionalText } from './vehicle.validation.js'

const typeInput = enumInput(Object.values(CONTRACT_TYPES))
const statusInput = enumInput(Object.values(CONTRACT_STATUSES))
const signatureInput = enumInput(Object.values(SIGNATURE_STATUSES))

const windowFields = {
  startsAt: instantSchema,
  endsAt: instantSchema,
}

export const createContractBodySchema = z
  .object({
    organizationId: objectIdSchema.optional(),
    type: typeInput,
    customerId: objectIdSchema.optional(),
    newCustomer: createCustomerBodySchema.optional(),
    vehicleId: objectIdSchema.optional(),
    startsAt: instantSchema.optional(),
    endsAt: instantSchema.optional(),
    terms: z.string().trim().max(20000).optional(),
    signerName: optionalText(200),
    driverName: optionalText(200),
    authorizedContactName: optionalText(200),
    lenderName: optionalText(200),
    borrowCost: moneySchema.optional(),
    notes: optionalText(2000),
    details: z.record(z.string(), z.unknown()).optional(),
    createKey: z.string().trim().min(8).max(80).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.customerId && value.newCustomer) {
      ctx.addIssue({ code: 'custom', message: 'Choose either an existing customer or new customer details', path: ['newCustomer'] })
    }
    if (value.startsAt && value.endsAt && value.endsAt.getTime() <= value.startsAt.getTime()) {
      ctx.addIssue({ code: 'custom', message: 'Return must be after pickup', path: ['endsAt'] })
    }
  })

export const updateContractBodySchema = z
  .object({
    type: typeInput.optional(),
    customerId: objectIdSchema.optional(),
    newCustomer: createCustomerBodySchema.optional(),
    vehicleId: objectIdSchema.nullable().optional(),
    startsAt: instantSchema.optional(),
    endsAt: instantSchema.optional(),
    terms: z.string().trim().min(3).max(20000).optional(),
    signerName: optionalText(200),
    driverName: optionalText(200),
    authorizedContactName: optionalText(200),
    lenderName: optionalText(200),
    borrowCost: moneySchema.optional(),
    notes: optionalText(2000),
    details: z.record(z.string(), z.unknown()).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.customerId && value.newCustomer) {
      ctx.addIssue({
        code: 'custom',
        message: 'Choose either an existing customer or new customer details',
        path: ['newCustomer'],
      })
    }
    if (!Object.values(value).some((item) => item !== undefined)) {
      ctx.addIssue({ code: 'custom', message: 'Provide at least one field' })
    }
  })

export const listContractsQuerySchema = paginationQuerySchema.extend({
  organizationId: objectIdSchema.optional(),
  status: statusInput.optional(),
  type: typeInput.optional(),
  branchId: objectIdSchema.optional(),
  customerId: objectIdSchema.optional(),
  vehicleId: objectIdSchema.optional(),
  /** Filter by current vehicle plate (partial, case-insensitive). */
  plate: z.string().trim().max(40).optional(),
  startsFrom: instantSchema.optional(),
  startsTo: instantSchema.optional(),
  activeOnly: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => value === 'true'),
  /** Active list (default) vs Trash. */
  deletedScope: z.enum(['active', 'trash']).optional(),
  sort: z.enum(CONTRACT_SORT_FIELDS).optional(),
  order: z.enum(['asc', 'desc']).optional(),
})

export const contractStatsQuerySchema = z.object({
  organizationId: objectIdSchema.optional(),
  type: typeInput.optional(),
  branchId: objectIdSchema.optional(),
  search: z.string().trim().max(120).optional(),
})

export const quoteQuerySchema = z
  .object({
    organizationId: objectIdSchema.optional(),
    vehicleId: objectIdSchema,
    rentalPeriod: z.enum(['daily', 'weekly', 'monthly', 'yearly', 'custom']).optional(),
    ...windowFields,
  })
  .superRefine((value, ctx) => {
    if (value.endsAt.getTime() <= value.startsAt.getTime()) {
      ctx.addIssue({ code: 'custom', message: 'Return must be after pickup', path: ['endsAt'] })
    }
  })

export const reasonBodySchema = z.object({
  reason: z.string().trim().min(3).max(500),
})

export const extendContractBodySchema = z
  .object({
    ...windowFields,
    /** D037 — explicit consent; invoices alone must never extend rental. */
    renewalConsent: z.boolean(),
    /** Billing basis for the extension window (defaults to contract.details.rentalPeriod). */
    rentalPeriod: z.enum(['daily', 'weekly', 'monthly', 'yearly', 'custom']).optional(),
    /** Required extension unit rate — not taken from the original contract rate. */
    unitAmount: moneySchema,
    /** Same VAT flags as contract create — add 5% on top. */
    addVat: z.boolean().optional(),
    /** Amounts already include VAT — extract net for charges, invoice re-applies 5%. */
    amountContainsVat: z.boolean().optional(),
    idempotencyKey: z.string().trim().min(8).max(80).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.endsAt.getTime() <= value.startsAt.getTime()) {
      ctx.addIssue({ code: 'custom', message: 'Return must be after pickup', path: ['endsAt'] })
    }
    if (!value.renewalConsent) {
      ctx.addIssue({
        code: 'custom',
        message: 'Renewal consent is required. A recurring invoice alone does not extend rental.',
        path: ['renewalConsent'],
      })
    }
  })

export const amendPricingBodySchema = z.object({
  unitAmount: moneySchema,
  reason: z.string().trim().min(3).max(500),
  effectiveAt: instantSchema,
  idempotencyKey: z.string().trim().min(8).max(80).optional(),
})

export const replaceVehicleBodySchema = z
  .object({
    vehicleId: objectIdSchema,
    occurredAt: instantSchema,
    reason: z.string().trim().min(3).max(500),
    notes: optionalText(2000),
    /** D037 — temporary keeps original vehicle held (reserved) for return. */
    replacementKind: z.enum(['temporary', 'permanent', 'TEMPORARY', 'PERMANENT']).optional(),
    /** New vehicle KM Out (also accepted as mileageKm for older clients). */
    mileageKm: z.coerce.number().int().min(0).max(5_000_000).optional(),
    newMileageKm: z.coerce.number().int().min(0).max(5_000_000).optional(),
    newFuelPercent: z.coerce.number().int().min(0).max(100).optional(),
    /** Previous vehicle recover / close-out. */
    previousMileageKm: z.coerce.number().int().min(0).max(5_000_000),
    previousFuelPercent: z.coerce.number().int().min(0).max(100),
    previousDamageNotes: optionalText(2000),
    previousOtherNotes: optionalText(2000),
    /** Optional one-off charge while closing the previous vehicle (legacy single). */
    otherChargeType: z.string().trim().min(1).max(80).optional(),
    otherChargeAmount: moneySchema.optional(),
    /** Optional multiple other charges; type may be a preset or free text. */
    otherCharges: z
      .array(
        z.object({
          type: z.string().trim().min(1).max(80),
          amount: moneySchema,
        }),
      )
      .max(20)
      .optional(),
    /**
     * Adjust the contract period rate (daily / weekly / monthly in details.dailyRate).
     * `additional` adds the amount to the rate; `discount` subtracts it.
     * Total impact = rate change × billing units (days / weeks / months).
     * Prefer `billingMethod` for new clients.
     */
    rateAdjustmentKind: z.enum(['additional', 'discount']).optional(),
    rateAdjustmentAmount: moneySchema.optional(),
    /**
     * Rental amount treatment for the swap:
     * - adjust_amount: split original rental across vehicles (no new rental charge)
     * - additional_amount: keep original + charge agreed extra
     * - recalculate: price previous days at old rate, remaining at replacement rate
     */
    billingMethod: z
      .enum(['adjust_amount', 'additional_amount', 'recalculate'])
      .optional()
      .default('adjust_amount'),
    additionalCalcType: z.enum(['fixed', 'daily', 'weekly', 'monthly']).optional(),
    /** Fixed additional amount, or period unit rate when additionalCalcType is rate-based. */
    additionalAmount: moneySchema.optional(),
    /** Replacement vehicle period unit rate (recalculate). Falls back to contract dailyRate. */
    replacementUnitRate: moneySchema.optional(),
    /** Temporary replacements: when the original vehicle is expected back. */
    expectedReturnAt: instantSchema.optional(),
    replacementBillingReason: optionalText(500),
    /** Operational status for the previous vehicle after the swap. */
    previousVehicleStatus: z
      .enum(['available', 'reserved', 'maintenance', 'inspection', 'out_of_service'])
      .optional(),
    idempotencyKey: z.string().trim().min(8).max(80).optional(),
  })
  .superRefine((value, ctx) => {
    const newKm = value.newMileageKm ?? value.mileageKm
    if (newKm == null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['newMileageKm'],
        message: 'Enter KM Out for the new vehicle.',
      })
    }
    if (value.newFuelPercent == null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['newFuelPercent'],
        message: 'Enter fuel level for the new vehicle.',
      })
    }
    const hasOtherType = Boolean(value.otherChargeType)
    const hasOtherAmount = value.otherChargeAmount != null && value.otherChargeAmount !== ''
    if (hasOtherType && !hasOtherAmount && !(value.otherCharges && value.otherCharges.length)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['otherChargeAmount'],
        message: 'Enter the other charge amount.',
      })
    }
    if (hasOtherAmount && !hasOtherType && !(value.otherCharges && value.otherCharges.length)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['otherChargeType'],
        message: 'Enter or choose the other charge type.',
      })
    }
    if (value.otherCharges) {
      value.otherCharges.forEach((row, index) => {
        if (!row.amount || row.amount === '') {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['otherCharges', index, 'amount'],
            message: 'Enter the other charge amount.',
          })
        }
      })
    }
    const hasKind = Boolean(value.rateAdjustmentKind)
    const hasAmount = value.rateAdjustmentAmount != null && value.rateAdjustmentAmount !== ''
    if (hasKind && !hasAmount) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['rateAdjustmentAmount'],
        message: 'Enter the adjustment amount for the selected option.',
      })
    }
    if (hasAmount && !hasKind) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['rateAdjustmentKind'],
        message: 'Choose Additional or Discount.',
      })
    }
    const billingMethod = value.billingMethod ?? 'adjust_amount'
    if (billingMethod === 'additional_amount') {
      const extra = value.additionalAmount ?? value.rateAdjustmentAmount
      if (!extra || extra === '' || extra === '0' || extra === '0.00') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['additionalAmount'],
          message: 'Enter the additional rental amount.',
        })
      }
    }
    if (
      String(value.replacementKind ?? '').toLowerCase() === 'temporary' &&
      value.expectedReturnAt &&
      value.expectedReturnAt.getTime() <= value.occurredAt.getTime()
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['expectedReturnAt'],
        message: 'Expected return must be after the replacement time.',
      })
    }
  })

const inspectionFields = {
  occurredAt: instantSchema,
  mileageKm: z.coerce.number().int().min(0).max(5_000_000),
  fuelPercent: z.coerce.number().int().min(0).max(100),
  condition: z.string().trim().min(2).max(500),
  notes: optionalText(2000),
  acknowledged: z.boolean(),
}

export const restoreOriginalVehicleBodySchema = z.object({
  occurredAt: instantSchema,
  originalMileageKm: z.coerce.number().int().min(0).max(5_000_000),
  originalFuelPercent: z.coerce.number().int().min(0).max(100),
  replacementMileageKm: z.coerce.number().int().min(0).max(5_000_000),
  replacementFuelPercent: z.coerce.number().int().min(0).max(100),
  replacementDamageNotes: optionalText(2000),
  replacementVehicleStatus: z
    .enum(['available', 'reserved', 'maintenance', 'inspection', 'out_of_service'])
    .optional(),
})

export const handoverBodySchema = z.object(inspectionFields)

export const returnBodySchema = z.object({
  ...inspectionFields,
  damageNotes: optionalText(2000),
})

export const termsBodySchema = z.object({
  content: z.string().trim().min(3).max(20000),
})

export const signatureBodySchema = z.object({
  signerName: z.string().trim().min(2).max(200),
  provider: z.string().trim().min(2).max(40).optional(),
})

export const signatureCallbackBodySchema = z.object({
  contractId: objectIdSchema,
  termsVersionId: objectIdSchema,
  signerName: z.string().trim().min(2).max(200),
  status: signatureInput,
  provider: z.string().trim().min(2).max(40),
  externalEventId: z.string().trim().min(1).max(120),
})

export const contractDocumentParamsSchema = z.object({
  id: objectIdSchema,
  documentId: objectIdSchema,
})

export const contractDamageParamsSchema = z.object({
  id: objectIdSchema,
  damageId: objectIdSchema,
})

export const contractAgreementHistoryParamsSchema = z.object({
  id: objectIdSchema,
  historyId: objectIdSchema,
})

export type ContractAgreementHistoryParams = z.infer<typeof contractAgreementHistoryParamsSchema>

export const uploadContractDocumentBodySchema = z.object({
  documentType: z.enum(Object.values(CONTRACT_DOCUMENT_TYPES)),
  filename: z.string().trim().min(1).max(255),
  mimeType: z.enum(ALLOWED_UPLOAD_MIME_TYPES),
  contentBase64: z.string().min(1).max(MAX_UPLOAD_BASE64_LENGTH),
})

export const createContractDamageBodySchema = z.object({
  direction: enumInput(Object.values(DAMAGE_DIRECTIONS)),
  partType: enumInput(Object.values(DAMAGE_PART_TYPES)),
  description: z.string().trim().min(1).max(2000),
  filename: z.string().trim().min(1).max(255),
  mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
  contentBase64: z.string().min(1).max(MAX_UPLOAD_BASE64_LENGTH),
})

export type CreateContractDamageBody = z.infer<typeof createContractDamageBodySchema>
export type ContractDamageParams = z.infer<typeof contractDamageParamsSchema>

const contractOcrSideSchema = z.object({
  filename: z.string().trim().min(1).max(255),
  mimeType: z.enum(ALLOWED_UPLOAD_MIME_TYPES),
  contentBase64: z.string().min(1).max(MAX_UPLOAD_BASE64_LENGTH),
})

/** Live/browse OCR preview. Identity needs front+back; driving licence back is optional. */
export const contractDocumentOcrBodySchema = z
  .object({
    documentTypeHint: enumInput([
      CUSTOMER_DOCUMENT_TYPES.PASSPORT,
      CUSTOMER_DOCUMENT_TYPES.EMIRATES_ID,
      CUSTOMER_DOCUMENT_TYPES.DRIVING_LICENSE,
    ] as const),
    front: contractOcrSideSchema,
    back: contractOcrSideSchema.optional(),
  })
  .superRefine((value, ctx) => {
    const needsBack =
      value.documentTypeHint === CUSTOMER_DOCUMENT_TYPES.PASSPORT ||
      value.documentTypeHint === CUSTOMER_DOCUMENT_TYPES.EMIRATES_ID
    if (needsBack && !value.back) {
      ctx.addIssue({
        code: 'custom',
        path: ['back'],
        message: 'Front and back images are required for passport / Emirates ID.',
      })
    }
  })

/** UAE vehicle licence (Mulkiya) — front required; back strongly recommended. */
export const mulkiyaOcrBodySchema = z.object({
  front: contractOcrSideSchema,
  back: contractOcrSideSchema.optional(),
})

/** UAE VAT registration certificate — single image. */
export const vatCertificateOcrBodySchema = z.object({
  image: contractOcrSideSchema,
})

/** Dubai / UAE commercial (trade) license — single image. */
export const tradeLicenseOcrBodySchema = z.object({
  image: contractOcrSideSchema,
})

/** D040 — patch independent closure dimensions (final statement is a separate POST). */
export const updateClosureBodySchema = z
  .object({
    operationalStatus: enumInput(Object.values(CLOSURE_OPERATIONAL_STATUSES)).optional(),
    financialStatus: enumInput(Object.values(CLOSURE_FINANCIAL_STATUSES)).optional(),
    depositStatus: enumInput(Object.values(CLOSURE_DEPOSIT_STATUSES)).optional(),
    readinessStatus: enumInput(Object.values(CLOSURE_READINESS_STATUSES)).optional(),
  })
  .refine(
    (body) =>
      Boolean(
        body.operationalStatus ||
          body.financialStatus ||
          body.depositStatus ||
          body.readinessStatus,
      ),
    { message: 'Provide at least one closure dimension to update.' },
  )

/** Drop blank / non-ObjectId values so the model cannot fail validation with placeholders. */
const optionalDraftObjectId = z.preprocess((value) => {
  if (value == null) return undefined
  const raw = String(value).trim()
  if (!raw || !/^[a-f\d]{24}$/i.test(raw)) return undefined
  return raw
}, objectIdSchema.optional())

const contractAssistantDraftSchema = z.object({
  type: z
    .enum(['b2c', 'b2b', 'lpo', 'borrow', 'old_contract', 'draft_b2c', 'draft_b2b', 'non_revenue'])
    .optional(),
  emirate: z
    .enum([
      'Abu Dhabi',
      'Ajman',
      'Dubai',
      'Fujairah',
      'Ras Al Khaimah',
      'Sharjah',
      'Umm Al Quwain',
    ])
    .optional(),
  customerId: optionalDraftObjectId,
  customerNumber: optionalText(40),
  customerName: optionalText(200),
  customerPhone: optionalText(40),
  customerEmail: optionalText(200),
  customerVerified: z.boolean().optional(),
  companyName: optionalText(200),
  billingAddress: optionalText(300),
  vatNumber: optionalText(40),
  creditLimitAmount: optionalText(20),
  vehicleId: optionalDraftObjectId,
  vehiclePlate: optionalText(40),
  vehicleName: optionalText(200),
  vehicleMake: optionalText(60),
  vehicleModel: optionalText(60),
  vehicleYear: optionalText(8),
  vehicleCategory: optionalText(60),
  vehicleColor: optionalText(40),
  vehicleTransmission: z.enum(['automatic', 'manual']).optional(),
  vehicleFuelType: z.enum(['petrol', 'diesel', 'hybrid', 'electric']).optional(),
  vehicleSeatingCapacity: optionalText(4),
  vehicleVerified: z.boolean().optional(),
  startsAt: z.string().trim().min(1).max(40).optional(),
  endsAt: z.string().trim().min(1).max(40).optional(),
  timezone: z.string().trim().min(1).max(80).optional(),
  dailyRate: optionalText(20),
  rentalPeriod: z.enum(['daily', 'weekly', 'monthly', 'yearly', 'custom']).optional(),
  vatMode: z.enum(['none', 'add', 'included']).optional(),
  discount: optionalText(20),
  discountConfirmed: z.boolean().optional(),
  driverName: optionalText(200),
  driverPhone: optionalText(40),
  hirerActingAsDriver: z.boolean().optional(),
  driverConfirmed: z.boolean().optional(),
  licenseNumber: optionalText(80),
  licenseIssuedOn: optionalText(20),
  licenseExpiresOn: optionalText(20),
  notes: optionalText(2000),
  createNewCustomer: z.boolean().optional(),
  createNewVehicle: z.boolean().optional(),
  identityDocumentType: z.enum(['emirates_id', 'passport']).optional(),
  identityNumber: optionalText(80),
  nationality: optionalText(60),
  dateOfBirth: optionalText(20),
  identityIssuedOn: optionalText(20),
  identityExpiresOn: optionalText(20),
  identityIssuePlace: optionalText(100),
  ocrPending: z
    .object({
      kind: z.enum(['identity', 'license']),
      detectedType: optionalText(40),
      fullName: optionalText(200),
      identityDocumentType: z.enum(['emirates_id', 'passport']).optional(),
      identityNumber: optionalText(80),
      nationality: optionalText(60),
      dateOfBirth: optionalText(20),
      identityIssuedOn: optionalText(20),
      identityExpiresOn: optionalText(20),
      identityIssuePlace: optionalText(100),
      licenseNumber: optionalText(80),
      licenseIssuedOn: optionalText(20),
      licenseExpiresOn: optionalText(20),
    })
    .optional(),
  ocrConfirmed: z.boolean().optional(),
  wantAddons: z.boolean().optional(),
  addonsConfirmed: z.boolean().optional(),
  selectedAddons: z
    .array(
      z.object({
        code: z.string().trim().min(1).max(40),
        name: z.string().trim().min(1).max(120),
        fee: optionalText(40),
        qty: optionalText(20),
      }),
    )
    .max(40)
    .optional(),
  advanceMethod: optionalText(40),
  advanceType: z.enum(['full', 'custom', 'none']).optional(),
  advanceAmount: optionalText(20),
  depositMethod: optionalText(40),
  depositAmount: optionalText(20),
  paymentConfirmed: z.boolean().optional(),
  staffDriverEmployeeId: optionalDraftObjectId,
  staffDriverName: optionalText(200),
})

export const contractAssistantTurnBodySchema = z.object({
  organizationId: objectIdSchema.optional(),
  locale: z.enum(['en', 'ar']).optional(),
  timezone: z.string().trim().min(1).max(80).optional(),
  messages: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().trim().min(1).max(4000),
      }),
    )
    .min(1)
    .max(40),
  draft: contractAssistantDraftSchema.optional(),
})

export const contractAssistantCreateBodySchema = z.object({
  organizationId: objectIdSchema.optional(),
  signerName: optionalText(200),
  action: z.enum(['draft', 'review']).optional(),
  draft: contractAssistantDraftSchema,
  createKey: z.string().trim().min(8).max(80),
})

export const abortContractCreateBodySchema = z
  .object({
    organizationId: objectIdSchema.optional(),
    createKey: z.string().trim().min(8).max(80).optional(),
    contractId: objectIdSchema.optional(),
  })
  .superRefine((value, ctx) => {
    if (!value.createKey && !value.contractId) {
      ctx.addIssue({ code: 'custom', message: 'Provide the create key or contract id to roll back.', path: ['createKey'] })
    }
  })

export type CreateContractBody = z.infer<typeof createContractBodySchema>
export type UpdateContractBody = z.infer<typeof updateContractBodySchema>
export type ListContractsQuery = z.infer<typeof listContractsQuerySchema>
export type ContractStatsQuery = z.infer<typeof contractStatsQuerySchema>
export type QuoteQuery = z.infer<typeof quoteQuerySchema>
export type ExtendContractBody = z.infer<typeof extendContractBodySchema>
export type AmendPricingBody = z.infer<typeof amendPricingBodySchema>
export type ReplaceVehicleBody = z.infer<typeof replaceVehicleBodySchema>
export type RestoreOriginalVehicleBody = z.infer<typeof restoreOriginalVehicleBodySchema>
export type HandoverBody = z.infer<typeof handoverBodySchema>
export type ReturnBody = z.infer<typeof returnBodySchema>
export type SignatureBody = z.infer<typeof signatureBodySchema>
export type SignatureCallbackBody = z.infer<typeof signatureCallbackBodySchema>
export type ContractDocumentParams = z.infer<typeof contractDocumentParamsSchema>
export type UploadContractDocumentBody = z.infer<typeof uploadContractDocumentBodySchema>
export type ContractDocumentOcrBody = z.infer<typeof contractDocumentOcrBodySchema>
export type MulkiyaOcrBody = z.infer<typeof mulkiyaOcrBodySchema>
export type VatCertificateOcrBody = z.infer<typeof vatCertificateOcrBodySchema>
export type TradeLicenseOcrBody = z.infer<typeof tradeLicenseOcrBodySchema>
export type UpdateClosureBody = z.infer<typeof updateClosureBodySchema>
export type ContractAssistantTurnBody = z.infer<typeof contractAssistantTurnBodySchema>
export type ContractAssistantCreateBody = z.infer<typeof contractAssistantCreateBodySchema>
export type AbortContractCreateBody = z.infer<typeof abortContractCreateBodySchema>
export type AbortContractCreateBody = z.infer<typeof abortContractCreateBodySchema>
