import { z } from 'zod'
import {
  EMPLOYEE_ACCESS_MODULE_KEYS,
  isEmployeeAccessModuleKey,
} from '../constants/employee-access-modules.js'
import {
  EMPLOYEE_PAYMENT_FREQUENCIES,
  EMPLOYEE_SORT_FIELDS,
  EMPLOYMENT_STATUSES,
  EMPLOYMENT_TYPES,
  EMPLOYEE_CATEGORIES,
  HR_ADDRESS_TYPES,
  HR_DOCUMENT_TYPES,
  HR_ENTITY_STATUSES,
} from '../constants/hr.js'
import { ALLOWED_UPLOAD_MIME_TYPES, MAX_UPLOAD_BASE64_LENGTH } from '../constants/customers.js'
import { objectIdSchema, paginationQuerySchema } from './common.validation.js'
import { clearableText, enumInput, instantSchema, moneySchema, optionalText } from './vehicle.validation.js'

const moduleAccessSchema = z
  .array(
    z
      .string()
      .trim()
      .refine(isEmployeeAccessModuleKey, 'Unknown module access key'),
  )
  .max(EMPLOYEE_ACCESS_MODULE_KEYS.length)
  .optional()

const employmentStatusInput = enumInput(Object.values(EMPLOYMENT_STATUSES))
const employmentTypeInput = enumInput(Object.values(EMPLOYMENT_TYPES))
const employeeCategoryInput = enumInput(Object.values(EMPLOYEE_CATEGORIES))
const paymentFrequencyInput = enumInput(Object.values(EMPLOYEE_PAYMENT_FREQUENCIES))
const entityStatusInput = enumInput(Object.values(HR_ENTITY_STATUSES))
const documentTypeInput = enumInput(Object.values(HR_DOCUMENT_TYPES))
const addressTypeInput = enumInput(Object.values(HR_ADDRESS_TYPES))

const addressSchema = z.object({
  type: addressTypeInput,
  country: z.string().trim().length(2).optional(),
  city: optionalText(100),
  region: optionalText(100),
  line1: optionalText(200),
  line2: optionalText(200),
  postalCode: optionalText(32),
  isPrimary: z.boolean().optional(),
})

const emergencyContactSchema = z.object({
  name: z.string().trim().min(2).max(200),
  relationship: optionalText(100),
  phone: optionalText(40),
  email: z.email().optional().or(z.literal('')),
  isPrimary: z.boolean().optional(),
})

export const listEmployeesQuerySchema = paginationQuerySchema.extend({
  organizationId: objectIdSchema.optional(),
  legalEntityId: objectIdSchema.optional(),
  branchId: objectIdSchema.optional(),
  employeeCategory: employeeCategoryInput.optional(),
  departmentId: objectIdSchema.optional(),
  positionId: objectIdSchema.optional(),
  status: employmentStatusInput.optional(),
  employmentType: employmentTypeInput.optional(),
  jobTitle: z.string().trim().max(200).optional(),
  search: z.string().trim().max(200).optional(),
  hireFrom: instantSchema.optional(),
  hireTo: instantSchema.optional(),
  sort: z.enum(EMPLOYEE_SORT_FIELDS).optional(),
  order: z.enum(['asc', 'desc']).optional(),
})

export const employeeStatsQuerySchema = z.object({
  organizationId: objectIdSchema.optional(),
  branchId: objectIdSchema.optional(),
  search: z.string().trim().max(200).optional(),
})

export const createEmployeeBodySchema = z.object({
  organizationId: objectIdSchema.optional(),
  legalEntityId: objectIdSchema,
  branchId: objectIdSchema,
  firstName: z.string().trim().min(1).max(100),
  middleName: optionalText(100),
  /** Optional: UI may store the full display name in firstName only. */
  lastName: z.string().trim().max(100).default(''),
  preferredName: optionalText(100),
  dateOfBirth: instantSchema.optional(),
  nationality: optionalText(60),
  personalEmail: z.email().optional(),
  workEmail: z.email().optional(),
  personalPhone: optionalText(40),
  workPhone: optionalText(40),
  employeeCategory: employeeCategoryInput.optional(),
  address: optionalText(200),
  drivingLicenseNumber: optionalText(100),
  emiratesId: optionalText(100),
  emiratesExpiryDate: instantSchema.optional(),
  placeOfIssue: optionalText(200),
  dateOfIssue: instantSchema.optional(),
    dateOfExpiry: instantSchema.optional(),
    bankName: optionalText(120),
    accountName: optionalText(200),
    iban: optionalText(64),
    wpsPersonId: optionalText(64),
    labourCardNumber: optionalText(64),
    labourCardExpiryDate: instantSchema.optional(),
    passportNumber: optionalText(100),
    passportExpiryDate: instantSchema.optional(),
    visaNumber: optionalText(100),
    visaExpiryDate: instantSchema.optional(),
    drivingLicenseExpiryDate: instantSchema.optional(),
    costCenter: optionalText(64),
    employmentContractNumber: optionalText(64),
    contractExpiryDate: instantSchema.optional(),
    paymentFrequency: paymentFrequencyInput.optional(),
    basicSalary: moneySchema.optional(),
    allowanceAmount: moneySchema.optional(),
    compensationStructureId: objectIdSchema.optional(),
    compensationEffectiveDate: instantSchema.optional(),
    workScheduleId: objectIdSchema.optional(),
    shiftDefinitionId: objectIdSchema.optional(),
    leavePolicyId: objectIdSchema.optional(),
    holidayCalendarKey: optionalText(64),
    commissionPlanId: objectIdSchema.optional(),
    createLoginAccount: z.boolean().optional(),
  password: z
    .string()
    .min(10, 'Password must be at least 10 characters')
    .max(128, 'Password must be 128 characters or fewer')
    .regex(/[A-Z]/, 'Password must include an uppercase letter')
    .regex(/[a-z]/, 'Password must include a lowercase letter')
    .regex(/[0-9]/, 'Password must include a digit')
    .optional(),
  moduleAccess: moduleAccessSchema,
  employmentType: employmentTypeInput.optional(),
  jobTitle: optionalText(200),
  departmentId: objectIdSchema.optional(),
  positionId: objectIdSchema.optional(),
  managerEmployeeId: objectIdSchema.optional(),
  hireDate: instantSchema.optional(),
  probationStartsAt: instantSchema.optional(),
  probationEndsAt: instantSchema.optional(),
  employmentStartsAt: instantSchema.optional(),
  employmentEndsAt: instantSchema.optional(),
  notes: optionalText(4000),
}).superRefine((value, context) => {
  if (value.createLoginAccount && (!value.workEmail || !value.password)) {
    context.addIssue({
      code: 'custom',
      message: 'Email and password are required to create a login account',
      path: ['workEmail'],
    })
  }
  if (!value.createLoginAccount && value.password) {
    context.addIssue({
      code: 'custom',
      message: 'A login account must be requested to set a password',
      path: ['password'],
    })
  }
})

export const updateEmployeeBodySchema = z
  .object({
    firstName: z.string().trim().min(1).max(100).optional(),
    middleName: clearableText(100),
    lastName: z.string().trim().max(100).optional(),
    preferredName: clearableText(100),
    employeeCategory: employeeCategoryInput.optional(),
    dateOfBirth: instantSchema.nullable().optional(),
    nationality: clearableText(60),
    personalEmail: z.email().nullable().optional(),
    workEmail: z.email().nullable().optional(),
    personalPhone: clearableText(40),
    workPhone: clearableText(40),
    address: clearableText(200),
    drivingLicenseNumber: clearableText(100),
    emiratesId: clearableText(100),
    emiratesExpiryDate: instantSchema.nullable().optional(),
    placeOfIssue: clearableText(200),
    dateOfIssue: instantSchema.nullable().optional(),
    dateOfExpiry: instantSchema.nullable().optional(),
    bankName: clearableText(120),
    accountName: clearableText(200),
    iban: clearableText(64),
    wpsPersonId: clearableText(64),
    labourCardNumber: clearableText(64),
    labourCardExpiryDate: instantSchema.nullable().optional(),
    passportNumber: clearableText(100),
    passportExpiryDate: instantSchema.nullable().optional(),
    visaNumber: clearableText(100),
    visaExpiryDate: instantSchema.nullable().optional(),
    drivingLicenseExpiryDate: instantSchema.nullable().optional(),
    costCenter: clearableText(64),
    employmentContractNumber: clearableText(64),
    contractExpiryDate: instantSchema.nullable().optional(),
    paymentFrequency: paymentFrequencyInput.nullable().optional(),
    basicSalary: moneySchema.nullable().optional(),
    allowanceAmount: moneySchema.nullable().optional(),
    compensationStructureId: objectIdSchema.nullable().optional(),
    compensationEffectiveDate: instantSchema.nullable().optional(),
    workScheduleId: objectIdSchema.nullable().optional(),
    shiftDefinitionId: objectIdSchema.nullable().optional(),
    leavePolicyId: objectIdSchema.nullable().optional(),
    holidayCalendarKey: clearableText(64),
    commissionPlanId: objectIdSchema.nullable().optional(),
    createLoginAccount: z.boolean().optional(),
    password: z
      .string()
      .min(10, 'Password must be at least 10 characters')
      .max(128, 'Password must be 128 characters or fewer')
      .regex(/[A-Z]/, 'Password must include an uppercase letter')
      .regex(/[a-z]/, 'Password must include a lowercase letter')
      .regex(/[0-9]/, 'Password must include a digit')
      .optional(),
    moduleAccess: moduleAccessSchema,
    employmentType: employmentTypeInput.optional(),
    jobTitle: clearableText(200),
    departmentId: objectIdSchema.nullable().optional(),
    positionId: objectIdSchema.nullable().optional(),
    managerEmployeeId: objectIdSchema.nullable().optional(),
    hireDate: instantSchema.nullable().optional(),
    probationStartsAt: instantSchema.nullable().optional(),
    probationEndsAt: instantSchema.nullable().optional(),
    employmentStartsAt: instantSchema.nullable().optional(),
    employmentEndsAt: instantSchema.nullable().optional(),
    notes: clearableText(4000),
    addresses: z.array(addressSchema).max(10).optional(),
    emergencyContacts: z.array(emergencyContactSchema).max(10).optional(),
    reason: optionalText(1000),
  })
  .refine((value) => Object.values(value).some((item) => item !== undefined), {
    message: 'Provide at least one field',
  })
  .superRefine((value, context) => {
    if (value.createLoginAccount && !value.password) {
      context.addIssue({
        code: 'custom',
        message: 'A password is required to create a login account',
        path: ['password'],
      })
    }
  })

export const changeStatusBodySchema = z.object({
  status: employmentStatusInput,
  effectiveAt: instantSchema.optional(),
  reason: optionalText(1000),
})

export const transferBodySchema = z.object({
  legalEntityId: objectIdSchema,
  branchId: objectIdSchema,
  departmentId: objectIdSchema.nullable().optional(),
  positionId: objectIdSchema.nullable().optional(),
  managerEmployeeId: objectIdSchema.nullable().optional(),
  effectiveAt: instantSchema.optional(),
  reason: optionalText(1000),
})

export const linkUserBodySchema = z.object({
  userId: objectIdSchema,
})

export const salaryRevisionBodySchema = z.object({
  newSalary: moneySchema,
  newAllowance: moneySchema.optional(),
  effectiveAt: instantSchema,
  reason: z.string().trim().min(1).max(1000),
})

export const promoteBodySchema = z.object({
  positionId: objectIdSchema,
  jobTitle: optionalText(200),
  effectiveAt: instantSchema.optional(),
  reason: optionalText(1000),
})

export const disciplinaryBodySchema = z.object({
  incidentOn: instantSchema,
  category: z.string().trim().min(1).max(80),
  summary: z.string().trim().min(1).max(2000),
  actionTaken: optionalText(1000),
})

export const createDepartmentBodySchema = z.object({
  organizationId: objectIdSchema.optional(),
  legalEntityId: objectIdSchema,
  branchId: objectIdSchema.optional(),
  name: z.string().trim().min(2).max(200),
  code: z.string().trim().min(2).max(40),
  description: optionalText(2000),
  managerEmployeeId: objectIdSchema.optional(),
})

export const updateDepartmentBodySchema = z
  .object({
    name: z.string().trim().min(2).max(200).optional(),
    description: clearableText(2000),
    branchId: objectIdSchema.nullable().optional(),
    managerEmployeeId: objectIdSchema.nullable().optional(),
    status: entityStatusInput.optional(),
  })
  .refine((value) => Object.values(value).some((item) => item !== undefined), {
    message: 'Provide at least one field',
  })

export const listDepartmentsQuerySchema = paginationQuerySchema.extend({
  organizationId: objectIdSchema.optional(),
  legalEntityId: objectIdSchema.optional(),
  status: entityStatusInput.optional(),
})

export const createPositionBodySchema = z.object({
  organizationId: objectIdSchema.optional(),
  legalEntityId: objectIdSchema,
  departmentId: objectIdSchema.optional(),
  name: z.string().trim().min(2).max(200),
  code: z.string().trim().min(2).max(40),
  description: optionalText(2000),
})

export const updatePositionBodySchema = z
  .object({
    name: z.string().trim().min(2).max(200).optional(),
    description: clearableText(2000),
    departmentId: objectIdSchema.nullable().optional(),
    status: entityStatusInput.optional(),
  })
  .refine((value) => Object.values(value).some((item) => item !== undefined), {
    message: 'Provide at least one field',
  })

export const listPositionsQuerySchema = paginationQuerySchema.extend({
  organizationId: objectIdSchema.optional(),
  legalEntityId: objectIdSchema.optional(),
  departmentId: objectIdSchema.optional(),
  status: entityStatusInput.optional(),
})

export const uploadHrDocumentBodySchema = z.object({
  documentType: documentTypeInput,
  documentNumber: optionalText(100),
  issuedOn: instantSchema.optional(),
  expiresOn: instantSchema.optional(),
  issuingAuthority: optionalText(200),
  notes: optionalText(2000),
  filename: z.string().trim().min(1).max(255),
  mimeType: z.enum(ALLOWED_UPLOAD_MIME_TYPES),
  contentBase64: z
    .string()
    .min(1)
    .max(MAX_UPLOAD_BASE64_LENGTH, 'The file is too large (5 MB maximum)'),
})

export const documentParamsSchema = z.object({
  id: objectIdSchema,
  documentId: objectIdSchema,
})

export const listExpiryQuerySchema = paginationQuerySchema.extend({
  organizationId: objectIdSchema.optional(),
  days: z.coerce.number().int().positive().max(365).optional(),
})

export const hrSummaryQuerySchema = z.object({
  organizationId: objectIdSchema.optional(),
})

export { objectIdSchema }
