import { PERMISSIONS, type Permission } from './permissions.js'

export type EmployeeAccessModuleDefinition = {
  key: string
  permissionKeys: readonly Permission[]
}

/**
 * Modules that can be granted to staff/driver login accounts from the Employee form.
 * Each key maps to the view permissions needed for that area to appear in navigation.
 */
export const EMPLOYEE_ACCESS_MODULES: readonly EmployeeAccessModuleDefinition[] = [
  {
    key: 'fleet',
    permissionKeys: [PERMISSIONS.VEHICLE_VIEW],
  },
  {
    key: 'customers',
    permissionKeys: [PERMISSIONS.CUSTOMER_VIEW],
  },
  {
    key: 'bookings',
    permissionKeys: [PERMISSIONS.BOOKING_VIEW, PERMISSIONS.BOOKING_VIEW_CALENDAR],
  },
  {
    key: 'crm',
    permissionKeys: [PERMISSIONS.CRM_LEAD_VIEW],
  },
  {
    key: 'contracts',
    permissionKeys: [PERMISSIONS.CONTRACT_VIEW],
  },
  {
    key: 'finance',
    permissionKeys: [
      PERMISSIONS.INVOICE_VIEW,
      PERMISSIONS.PAYMENT_VIEW,
      PERMISSIONS.RECEIPT_VIEW,
      PERMISSIONS.CREDIT_NOTE_VIEW,
      PERMISSIONS.DEBIT_NOTE_VIEW,
      PERMISSIONS.DEPOSIT_VIEW,
      PERMISSIONS.EXPENSE_VIEW,
      PERMISSIONS.BANKING_VIEW,
    ],
  },
  {
    key: 'accounting',
    permissionKeys: [PERMISSIONS.ACCOUNTING_VIEW],
  },
  {
    key: 'procurement',
    permissionKeys: [
      PERMISSIONS.VENDOR_VIEW,
      PERMISSIONS.LPO_VIEW,
      PERMISSIONS.VENDOR_BILL_VIEW,
      PERMISSIONS.SERVICE_VIEW,
      PERMISSIONS.SERVICE_REMINDER_VIEW,
    ],
  },
  {
    key: 'charges',
    permissionKeys: [
      PERMISSIONS.FINE_VIEW,
      PERMISSIONS.TOLL_VIEW,
      PERMISSIONS.REFUND_VIEW,
      PERMISSIONS.FINE_IMPORT_VIEW,
    ],
  },
  {
    key: 'compliance',
    permissionKeys: [
      PERMISSIONS.TAX_VIEW,
      PERMISSIONS.TAX_VIEW_REPORTS,
      PERMISSIONS.EINVOICE_VIEW,
    ],
  },
  {
    key: 'hr',
    permissionKeys: [
      PERMISSIONS.HR_EMPLOYEE_VIEW,
      PERMISSIONS.HR_DEPARTMENT_VIEW,
      PERMISSIONS.HR_POSITION_VIEW,
      PERMISSIONS.HR_EMPLOYEE_DOCUMENT_VIEW,
    ],
  },
  {
    key: 'payroll',
    permissionKeys: [
      PERMISSIONS.PAYROLL_VIEW,
      PERMISSIONS.PAYROLL_COMPENSATION_VIEW,
      PERMISSIONS.PAYROLL_PAYSLIP_VIEW,
      PERMISSIONS.PAYROLL_PAYMENT_VIEW,
    ],
  },
  {
    key: 'workforce',
    permissionKeys: [
      PERMISSIONS.ATTENDANCE_VIEW,
      PERMISSIONS.SCHEDULE_VIEW,
      PERMISSIONS.SHIFT_VIEW,
      PERMISSIONS.LEAVE_VIEW,
      PERMISSIONS.HOLIDAY_VIEW,
      PERMISSIONS.OVERTIME_VIEW,
    ],
  },
  {
    key: 'recruitment',
    permissionKeys: [
      PERMISSIONS.RECRUITMENT_VIEW,
      PERMISSIONS.REQUISITION_VIEW,
      PERMISSIONS.CANDIDATE_VIEW,
      PERMISSIONS.APPLICATION_VIEW,
      PERMISSIONS.INTERVIEW_VIEW,
      PERMISSIONS.OFFER_VIEW,
      PERMISSIONS.ONBOARDING_VIEW,
    ],
  },
  {
    key: 'performance',
    permissionKeys: [
      PERMISSIONS.PERFORMANCE_CYCLE_VIEW,
      PERMISSIONS.PERFORMANCE_REVIEW_VIEW_SELF,
      PERMISSIONS.PERFORMANCE_GOAL_VIEW,
      PERMISSIONS.PERFORMANCE_ANALYTICS_VIEW,
    ],
  },
  {
    key: 'reports',
    permissionKeys: [
      PERMISSIONS.REPORTS_VIEW,
      PERMISSIONS.REPORTS_OPERATIONAL,
      PERMISSIONS.REPORTS_FINANCIAL,
    ],
  },
  {
    key: 'investors',
    permissionKeys: [PERMISSIONS.INVESTORS_VIEW],
  },
  {
    key: 'users',
    permissionKeys: [PERMISSIONS.USERS_VIEW],
  },
  {
    key: 'configuration',
    permissionKeys: [
      PERMISSIONS.CONFIG_VIEW,
      PERMISSIONS.ROLES_VIEW,
      PERMISSIONS.FORMS_VIEW,
      PERMISSIONS.WORKFLOWS_VIEW,
      PERMISSIONS.ADDONS_VIEW,
      PERMISSIONS.BRANCHES_VIEW,
      PERMISSIONS.LEGAL_ENTITIES_VIEW,
    ],
  },
]

export type EmployeeAccessModuleKey = (typeof EMPLOYEE_ACCESS_MODULES)[number]['key']

const MODULE_BY_KEY = new Map(EMPLOYEE_ACCESS_MODULES.map((module) => [module.key, module]))

export const EMPLOYEE_ACCESS_MODULE_KEYS: readonly string[] = EMPLOYEE_ACCESS_MODULES.map(
  (module) => module.key,
)

export function isEmployeeAccessModuleKey(value: string): value is EmployeeAccessModuleKey {
  return MODULE_BY_KEY.has(value)
}

/** Deduplicate and keep only known module keys, preserving catalog order. */
export function normalizeEmployeeModuleAccess(
  values: readonly string[] | null | undefined,
): EmployeeAccessModuleKey[] {
  if (!values?.length) return []
  const selected = new Set(values.filter(isEmployeeAccessModuleKey))
  return EMPLOYEE_ACCESS_MODULE_KEYS.filter((key) => selected.has(key))
}

/** Expand selected module keys into the permission set granted to the login account. */
export function resolveEmployeeModulePermissions(
  moduleKeys: readonly string[],
): Permission[] {
  const permissions = new Set<Permission>()
  for (const key of normalizeEmployeeModuleAccess(moduleKeys)) {
    const module = MODULE_BY_KEY.get(key)
    if (!module) continue
    for (const permission of module.permissionKeys) permissions.add(permission)
  }
  return [...permissions]
}

export function employeeModuleAccessRoleCode(employeeId: string): string {
  return `EMP_MOD_${employeeId}`.toUpperCase()
}
