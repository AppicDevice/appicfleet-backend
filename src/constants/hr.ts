/**
 * Module 16 — HR & Employee Management.
 * Employees are business records, not login Users. Linking to a User is optional.
 */

export const EMPLOYMENT_STATUSES = {
  PROBATION: 'PROBATION',
  CONFIRMED: 'CONFIRMED',
  ACTIVE: 'ACTIVE',
  ON_LEAVE: 'ON_LEAVE',
  SUSPENDED: 'SUSPENDED',
  TERMINATED: 'TERMINATED',
  RESIGNED: 'RESIGNED',
  RETIRED: 'RETIRED',
} as const
export type EmploymentStatus = (typeof EMPLOYMENT_STATUSES)[keyof typeof EMPLOYMENT_STATUSES]

export const WORKING_EMPLOYMENT_STATUSES = [
  EMPLOYMENT_STATUSES.PROBATION,
  EMPLOYMENT_STATUSES.CONFIRMED,
  EMPLOYMENT_STATUSES.ACTIVE,
] as const

export const EMPLOYMENT_TYPES = {
  FULL_TIME: 'FULL_TIME',
  PART_TIME: 'PART_TIME',
  CONTRACT: 'CONTRACT',
  TEMPORARY: 'TEMPORARY',
  INTERN: 'INTERN',
} as const
export type EmploymentType = (typeof EMPLOYMENT_TYPES)[keyof typeof EMPLOYMENT_TYPES]

export const EMPLOYEE_CATEGORIES = {
  DRIVER: 'DRIVER',
  STAFF: 'STAFF',
  ADMIN: 'ADMIN',
} as const
export type EmployeeCategory = (typeof EMPLOYEE_CATEGORIES)[keyof typeof EMPLOYEE_CATEGORIES]

export const HR_ENTITY_STATUSES = {
  ACTIVE: 'ACTIVE',
  INACTIVE: 'INACTIVE',
} as const
export type HrEntityStatus = (typeof HR_ENTITY_STATUSES)[keyof typeof HR_ENTITY_STATUSES]

export const HR_DOCUMENT_TYPES = {
  PASSPORT: 'PASSPORT',
  EMIRATES_ID: 'EMIRATES_ID',
  VISA: 'VISA',
  LABOUR_PERMIT: 'LABOUR_PERMIT',
  DRIVING_LICENSE: 'DRIVING_LICENSE',
  EMPLOYMENT_CONTRACT: 'EMPLOYMENT_CONTRACT',
  INSURANCE: 'INSURANCE',
  QUALIFICATION: 'QUALIFICATION',
  OTHER: 'OTHER',
  SIGNATURE: 'SIGNATURE',
} as const
export type HrDocumentType = (typeof HR_DOCUMENT_TYPES)[keyof typeof HR_DOCUMENT_TYPES]

export const HR_DOCUMENT_STATUSES = {
  VALID: 'VALID',
  EXPIRING_SOON: 'EXPIRING_SOON',
  EXPIRED: 'EXPIRED',
  ARCHIVED: 'ARCHIVED',
} as const
export type HrDocumentStatus = (typeof HR_DOCUMENT_STATUSES)[keyof typeof HR_DOCUMENT_STATUSES]

export const HR_ADDRESS_TYPES = {
  HOME: 'HOME',
  WORK: 'WORK',
  OTHER: 'OTHER',
} as const
export type HrAddressType = (typeof HR_ADDRESS_TYPES)[keyof typeof HR_ADDRESS_TYPES]

export const HR_HISTORY_KINDS = {
  STATUS: 'STATUS',
  POSITION: 'POSITION',
  DEPARTMENT: 'DEPARTMENT',
  BRANCH: 'BRANCH',
  LEGAL_ENTITY: 'LEGAL_ENTITY',
  MANAGER: 'MANAGER',
  TRANSFER: 'TRANSFER',
  USER_LINK: 'USER_LINK',
  USER_UNLINK: 'USER_UNLINK',
  SALARY: 'SALARY',
  PROMOTION: 'PROMOTION',
  CONFIRMATION: 'CONFIRMATION',
} as const

export const HR_IDENTITY_DOCUMENT_TYPES = [
  'PASSPORT',
  'EMIRATES_ID',
  'VISA',
  'LABOUR_PERMIT',
  'DRIVING_LICENSE',
  'EMPLOYMENT_CONTRACT',
] as const
export type HrHistoryKind = (typeof HR_HISTORY_KINDS)[keyof typeof HR_HISTORY_KINDS]

export const EMPLOYEE_PAYMENT_FREQUENCIES = {
  MONTHLY: 'MONTHLY',
  WEEKLY: 'WEEKLY',
  BIWEEKLY: 'BIWEEKLY',
  OTHER: 'OTHER',
} as const
export type EmployeePaymentFrequency =
  (typeof EMPLOYEE_PAYMENT_FREQUENCIES)[keyof typeof EMPLOYEE_PAYMENT_FREQUENCIES]

export const EMPLOYEE_SORT_FIELDS = [
  'employeeNumber',
  'lastName',
  'firstName',
  'hireDate',
  'status',
  'createdAt',
] as const
export type EmployeeSortField = (typeof EMPLOYEE_SORT_FIELDS)[number]

/** Days before expiry when a document becomes EXPIRING_SOON (configurable via env later). */
export const HR_DOCUMENT_EXPIRY_WARNING_DAYS = Number(
  process.env.HR_DOCUMENT_EXPIRY_WARNING_DAYS ?? 30,
)

/** Sensitive employee fields require `hr.employee.sensitive.view`. */
export const EMPLOYEE_SENSITIVE_FIELDS = [
  'dateOfBirth',
  'nationality',
  'personalEmail',
  'personalPhone',
  'address',
  'drivingLicenseNumber',
  'emiratesId',
  'emiratesExpiryDate',
  'placeOfIssue',
  'dateOfIssue',
  'dateOfExpiry',
  'emergencyContacts',
  'addresses',
  'labourCardNumber',
  'labourCardExpiryDate',
  'passportNumber',
  'passportExpiryDate',
  'visaNumber',
  'visaExpiryDate',
  'drivingLicenseExpiryDate',
  'basicSalary',
  'allowanceAmount',
  'bankName',
  'accountName',
  'iban',
  'wpsPersonId',
] as const
