/** Module 11 — Double-entry accounting. Stored UPPERCASE; API uses lowercase via toPublicEnum. */

export const ACCOUNT_TYPES = {
  ASSET: 'ASSET',
  LIABILITY: 'LIABILITY',
  EQUITY: 'EQUITY',
  REVENUE: 'REVENUE',
  EXPENSE: 'EXPENSE',
} as const
export type AccountType = (typeof ACCOUNT_TYPES)[keyof typeof ACCOUNT_TYPES]

export const NORMAL_BALANCES = {
  DEBIT: 'DEBIT',
  CREDIT: 'CREDIT',
} as const
export type NormalBalance = (typeof NORMAL_BALANCES)[keyof typeof NORMAL_BALANCES]

export const ACCOUNT_TYPE_NORMAL_BALANCE: Record<AccountType, NormalBalance> = {
  [ACCOUNT_TYPES.ASSET]: NORMAL_BALANCES.DEBIT,
  [ACCOUNT_TYPES.EXPENSE]: NORMAL_BALANCES.DEBIT,
  [ACCOUNT_TYPES.LIABILITY]: NORMAL_BALANCES.CREDIT,
  [ACCOUNT_TYPES.EQUITY]: NORMAL_BALANCES.CREDIT,
  [ACCOUNT_TYPES.REVENUE]: NORMAL_BALANCES.CREDIT,
}

export const JOURNAL_TYPES = {
  GENERAL: 'GENERAL',
  SALES: 'SALES',
  PURCHASE: 'PURCHASE',
  RECEIPT: 'RECEIPT',
  PAYMENT: 'PAYMENT',
  BANK: 'BANK',
  ADJUSTMENT: 'ADJUSTMENT',
  OPENING_BALANCE: 'OPENING_BALANCE',
  REVERSAL: 'REVERSAL',
  SYSTEM: 'SYSTEM',
} as const
export type JournalType = (typeof JOURNAL_TYPES)[keyof typeof JOURNAL_TYPES]

export const JOURNAL_STATUSES = {
  DRAFT: 'DRAFT',
  PENDING_APPROVAL: 'PENDING_APPROVAL',
  POSTED: 'POSTED',
  REVERSED: 'REVERSED',
  CANCELLED: 'CANCELLED',
} as const
export type JournalStatus = (typeof JOURNAL_STATUSES)[keyof typeof JOURNAL_STATUSES]

export const PERIOD_STATUSES = {
  OPEN: 'OPEN',
  CLOSED: 'CLOSED',
  LOCKED: 'LOCKED',
} as const
export type PeriodStatus = (typeof PERIOD_STATUSES)[keyof typeof PERIOD_STATUSES]

/** D003 — sensitive journals above this debit total require approval before posting. */
export const JOURNAL_APPROVAL_THRESHOLD = '10000.00'

export const JOURNAL_APPROVAL_STATUSES = {
  PENDING: 'PENDING',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED',
} as const
export type JournalApprovalStatus =
  (typeof JOURNAL_APPROVAL_STATUSES)[keyof typeof JOURNAL_APPROVAL_STATUSES]

/** Journal types that always require approval (D003). */
export const SENSITIVE_JOURNAL_TYPES = [
  'ADJUSTMENT',
  'OPENING_BALANCE',
  'REVERSAL',
] as const

export const REVENUE_SCHEDULE_STATUSES = {
  DRAFT: 'DRAFT',
  ACTIVE: 'ACTIVE',
  COMPLETED: 'COMPLETED',
  CANCELLED: 'CANCELLED',
} as const
export type RevenueScheduleStatus =
  (typeof REVENUE_SCHEDULE_STATUSES)[keyof typeof REVENUE_SCHEDULE_STATUSES]

export const CLOSE_RUN_STATUSES = {
  DRAFT: 'DRAFT',
  IN_PROGRESS: 'IN_PROGRESS',
  PENDING_APPROVAL: 'PENDING_APPROVAL',
  APPROVED: 'APPROVED',
  COMPLETED: 'COMPLETED',
  CANCELLED: 'CANCELLED',
} as const
export type CloseRunStatus = (typeof CLOSE_RUN_STATUSES)[keyof typeof CLOSE_RUN_STATUSES]

export const RECONCILIATION_TYPES = {
  BANK: 'BANK',
  ACCOUNTS_RECEIVABLE: 'ACCOUNTS_RECEIVABLE',
  ACCOUNTS_PAYABLE: 'ACCOUNTS_PAYABLE',
  SUBLEDGER: 'SUBLEDGER',
} as const
export type ReconciliationType =
  (typeof RECONCILIATION_TYPES)[keyof typeof RECONCILIATION_TYPES]

export const RECONCILIATION_STATUSES = {
  OPEN: 'OPEN',
  MATCHED: 'MATCHED',
  VARIANCE: 'VARIANCE',
} as const

export const CLOSE_CHECKLIST_CODES = [
  'BANK_RECONCILED',
  'AR_RECONCILED',
  'AP_RECONCILED',
  'TRIAL_BALANCE_BALANCED',
  'ACCRUALS_POSTED',
] as const

/** D005 — depreciation methods (no fixed 1824-day denominator). */
export const DEPRECIATION_METHODS = {
  STRAIGHT_LINE: 'STRAIGHT_LINE',
  DECLINING_BALANCE: 'DECLINING_BALANCE',
} as const
export type DepreciationMethod = (typeof DEPRECIATION_METHODS)[keyof typeof DEPRECIATION_METHODS]

export const FIXED_ASSET_STATUSES = {
  DRAFT: 'DRAFT',
  ACTIVE: 'ACTIVE',
  FULLY_DEPRECIATED: 'FULLY_DEPRECIATED',
  DISPOSED: 'DISPOSED',
} as const
export type FixedAssetStatus = (typeof FIXED_ASSET_STATUSES)[keyof typeof FIXED_ASSET_STATUSES]

export const DEPRECIATION_RUN_STATUSES = {
  POSTED: 'POSTED',
  CANCELLED: 'CANCELLED',
} as const

/** D006 — ownership / financing agreement kinds. */
export const FINANCE_AGREEMENT_TYPES = {
  OWNED: 'OWNED',
  BORROWED: 'BORROWED',
  FINANCED: 'FINANCED',
  LEASED: 'LEASED',
  INVESTOR: 'INVESTOR',
} as const
export type FinanceAgreementType =
  (typeof FINANCE_AGREEMENT_TYPES)[keyof typeof FINANCE_AGREEMENT_TYPES]

export const FINANCE_AGREEMENT_STATUSES = {
  DRAFT: 'DRAFT',
  ACTIVE: 'ACTIVE',
  CLOSED: 'CLOSED',
  CANCELLED: 'CANCELLED',
} as const
export type FinanceAgreementStatus =
  (typeof FINANCE_AGREEMENT_STATUSES)[keyof typeof FINANCE_AGREEMENT_STATUSES]

export const INVESTOR_INTEREST_STATUSES = {
  ACTIVE: 'ACTIVE',
  CLOSED: 'CLOSED',
} as const

/** D001 — one ledger per legal entity. */
export const LEDGER_STATUSES = {
  ACTIVE: 'ACTIVE',
  INACTIVE: 'INACTIVE',
  ARCHIVED: 'ARCHIVED',
} as const
export type LedgerStatus = (typeof LEDGER_STATUSES)[keyof typeof LEDGER_STATUSES]

export const ARCHITECTURE_ACTIONS = {
  PROVISION: 'provision',
  UPDATE: 'update',
  SET_BRANCH_DIMENSION: 'set-branch-dimension',
  VALIDATE_SCOPE: 'validate-scope',
} as const
export type ArchitectureAction =
  (typeof ARCHITECTURE_ACTIONS)[keyof typeof ARCHITECTURE_ACTIONS]

/** D002 — account lifecycle for hybrid COA. */
export const ACCOUNT_STATUSES = {
  ACTIVE: 'ACTIVE',
  ARCHIVED: 'ARCHIVED',
} as const
export type AccountStatus = (typeof ACCOUNT_STATUSES)[keyof typeof ACCOUNT_STATUSES]

/** D002 — allowlisted chart-of-accounts commands. */
export const CHART_ACTIONS = {
  CREATE_CUSTOM: 'create-custom',
  UPDATE: 'update',
  ARCHIVE: 'archive',
  RESTORE: 'restore',
  SEED: 'seed',
  UPSERT_MAPPING: 'upsert-mapping',
} as const
export type ChartAction = (typeof CHART_ACTIONS)[keyof typeof CHART_ACTIONS]

/** Configurable system account roles — never hard-code account ObjectIds in business logic. */
export const ACCOUNT_ROLES = {
  CASH: 'CASH',
  BANK: 'BANK',
  ACCOUNTS_RECEIVABLE: 'ACCOUNTS_RECEIVABLE',
  ACCOUNTS_PAYABLE: 'ACCOUNTS_PAYABLE',
  RENTAL_REVENUE: 'RENTAL_REVENUE',
  RENTAL_EXPENSE: 'RENTAL_EXPENSE',
  CUSTOMER_DEPOSITS: 'CUSTOMER_DEPOSITS',
  REFUND_LIABILITY: 'REFUND_LIABILITY',
  FINE_RECOVERY_RECEIVABLE: 'FINE_RECOVERY_RECEIVABLE',
  FINE_RECOVERY_REVENUE: 'FINE_RECOVERY_REVENUE',
  TOLL_RECOVERY_RECEIVABLE: 'TOLL_RECOVERY_RECEIVABLE',
  TOLL_RECOVERY_REVENUE: 'TOLL_RECOVERY_REVENUE',
  SUSPENSE: 'SUSPENSE',
  SALARY_EXPENSE: 'SALARY_EXPENSE',
  REIMBURSEMENT_EXPENSE: 'REIMBURSEMENT_EXPENSE',
  EMPLOYER_CONTRIBUTION_EXPENSE: 'EMPLOYER_CONTRIBUTION_EXPENSE',
  PAYROLL_PAYABLE: 'PAYROLL_PAYABLE',
  PAYROLL_DEDUCTIONS_PAYABLE: 'PAYROLL_DEDUCTIONS_PAYABLE',
  EMPLOYER_CONTRIBUTION_PAYABLE: 'EMPLOYER_CONTRIBUTION_PAYABLE',
  /** D005 */
  VEHICLE_ASSET: 'VEHICLE_ASSET',
  ACCUMULATED_DEPRECIATION: 'ACCUMULATED_DEPRECIATION',
  DEPRECIATION_EXPENSE: 'DEPRECIATION_EXPENSE',
  /** D006 */
  FINANCE_LIABILITY: 'FINANCE_LIABILITY',
  INTEREST_EXPENSE: 'INTEREST_EXPENSE',
  /** D041 — equity offset for opening-balance journals. */
  OPENING_EQUITY: 'OPENING_EQUITY',
  /** Output VAT payable — used when the legal entity has mapped the role. */
  OUTPUT_VAT: 'OUTPUT_VAT',
  /** Recoverable input VAT — used when the legal entity has mapped the role. */
  INPUT_VAT: 'INPUT_VAT',
  OTHER_REVENUE: 'OTHER_REVENUE',
  CARD_CLEARING: 'CARD_CLEARING',
  ONLINE_PAYMENT_CLEARING: 'ONLINE_PAYMENT_CLEARING',
  CHEQUES_RECEIVABLE: 'CHEQUES_RECEIVABLE',
} as const
export type AccountRole = (typeof ACCOUNT_ROLES)[keyof typeof ACCOUNT_ROLES]

/** D041 — recurring journal template lifecycle. */
export const RECURRING_JOURNAL_STATUSES = {
  ACTIVE: 'ACTIVE',
  PAUSED: 'PAUSED',
  CANCELLED: 'CANCELLED',
} as const
export type RecurringJournalStatus =
  (typeof RECURRING_JOURNAL_STATUSES)[keyof typeof RECURRING_JOURNAL_STATUSES]

export const RECURRING_JOURNAL_FREQUENCIES = {
  MONTHLY: 'MONTHLY',
  PERIOD_END: 'PERIOD_END',
} as const
export type RecurringJournalFrequency =
  (typeof RECURRING_JOURNAL_FREQUENCIES)[keyof typeof RECURRING_JOURNAL_FREQUENCIES]

export const SOURCE_MODULES = {
  MANUAL: 'MANUAL',
  FINANCE: 'FINANCE',
  PROCUREMENT: 'PROCUREMENT',
  CHARGES: 'CHARGES',
  ACCOUNTING: 'ACCOUNTING',
  PAYROLL: 'PAYROLL',
} as const

export const DEFAULT_CURRENCY = 'AED'

export const ACCOUNT_SORT_FIELDS = ['code', 'name', 'accountType', 'createdAt'] as const
export const JOURNAL_SORT_FIELDS = ['journalNumber', 'accountingDate', 'createdAt', 'status'] as const
export const PERIOD_SORT_FIELDS = ['startDate', 'endDate', 'createdAt'] as const

/** Default starter chart (seeded on demand; codes are configurable, not hard-coded IDs). */
export const DEFAULT_CHART_SEED: ReadonlyArray<{
  code: string
  name: string
  accountType: AccountType
  role?: AccountRole
  parentCode?: string
}> = [
  { code: '1000', name: 'Assets', accountType: ACCOUNT_TYPES.ASSET },
  { code: '1100', name: 'Cash', accountType: ACCOUNT_TYPES.ASSET, parentCode: '1000', role: ACCOUNT_ROLES.CASH },
  { code: '1110', name: 'Bank', accountType: ACCOUNT_TYPES.ASSET, parentCode: '1000', role: ACCOUNT_ROLES.BANK },
  {
    code: '1120',
    name: 'Card Clearing',
    accountType: ACCOUNT_TYPES.ASSET,
    parentCode: '1000',
    role: ACCOUNT_ROLES.CARD_CLEARING,
  },
  {
    code: '1130',
    name: 'Online Payment Clearing',
    accountType: ACCOUNT_TYPES.ASSET,
    parentCode: '1000',
    role: ACCOUNT_ROLES.ONLINE_PAYMENT_CLEARING,
  },
  {
    code: '1140',
    name: 'Cheques Receivable',
    accountType: ACCOUNT_TYPES.ASSET,
    parentCode: '1000',
    role: ACCOUNT_ROLES.CHEQUES_RECEIVABLE,
  },
  {
    code: '1200',
    name: 'Accounts Receivable',
    accountType: ACCOUNT_TYPES.ASSET,
    parentCode: '1000',
    role: ACCOUNT_ROLES.ACCOUNTS_RECEIVABLE,
  },
  {
    code: '1250',
    name: 'Fine Recovery Receivable',
    accountType: ACCOUNT_TYPES.ASSET,
    parentCode: '1000',
    role: ACCOUNT_ROLES.FINE_RECOVERY_RECEIVABLE,
  },
  {
    code: '1270',
    name: 'Input VAT Recoverable',
    accountType: ACCOUNT_TYPES.ASSET,
    parentCode: '1000',
    role: ACCOUNT_ROLES.INPUT_VAT,
  },
  {
    code: '1260',
    name: 'Toll Recovery Receivable',
    accountType: ACCOUNT_TYPES.ASSET,
    parentCode: '1000',
    role: ACCOUNT_ROLES.TOLL_RECOVERY_RECEIVABLE,
  },
  {
    code: '1500',
    name: 'Vehicles',
    accountType: ACCOUNT_TYPES.ASSET,
    parentCode: '1000',
    role: ACCOUNT_ROLES.VEHICLE_ASSET,
  },
  {
    code: '1510',
    name: 'Accumulated Depreciation',
    accountType: ACCOUNT_TYPES.ASSET,
    parentCode: '1000',
    role: ACCOUNT_ROLES.ACCUMULATED_DEPRECIATION,
  },
  { code: '2000', name: 'Liabilities', accountType: ACCOUNT_TYPES.LIABILITY },
  {
    code: '2100',
    name: 'Accounts Payable',
    accountType: ACCOUNT_TYPES.LIABILITY,
    parentCode: '2000',
    role: ACCOUNT_ROLES.ACCOUNTS_PAYABLE,
  },
  {
    code: '2150',
    name: 'Output VAT Payable',
    accountType: ACCOUNT_TYPES.LIABILITY,
    parentCode: '2000',
    role: ACCOUNT_ROLES.OUTPUT_VAT,
  },
  {
    code: '2200',
    name: 'Customer Deposits',
    accountType: ACCOUNT_TYPES.LIABILITY,
    parentCode: '2000',
    role: ACCOUNT_ROLES.CUSTOMER_DEPOSITS,
  },
  {
    code: '2300',
    name: 'Refund Liability',
    accountType: ACCOUNT_TYPES.LIABILITY,
    parentCode: '2000',
    role: ACCOUNT_ROLES.REFUND_LIABILITY,
  },
  { code: '3000', name: 'Equity', accountType: ACCOUNT_TYPES.EQUITY },
  {
    code: '3100',
    name: 'Opening Balance Equity',
    accountType: ACCOUNT_TYPES.EQUITY,
    parentCode: '3000',
    role: ACCOUNT_ROLES.OPENING_EQUITY,
  },
  { code: '4000', name: 'Revenue', accountType: ACCOUNT_TYPES.REVENUE },
  {
    code: '4100',
    name: 'Rental Revenue',
    accountType: ACCOUNT_TYPES.REVENUE,
    parentCode: '4000',
    role: ACCOUNT_ROLES.RENTAL_REVENUE,
  },
  {
    code: '4200',
    name: 'Fine Recovery Revenue',
    accountType: ACCOUNT_TYPES.REVENUE,
    parentCode: '4000',
    role: ACCOUNT_ROLES.FINE_RECOVERY_REVENUE,
  },
  {
    code: '4300',
    name: 'Toll Recovery Revenue',
    accountType: ACCOUNT_TYPES.REVENUE,
    parentCode: '4000',
    role: ACCOUNT_ROLES.TOLL_RECOVERY_REVENUE,
  },
  {
    code: '4400',
    name: 'Other Revenue',
    accountType: ACCOUNT_TYPES.REVENUE,
    parentCode: '4000',
    role: ACCOUNT_ROLES.OTHER_REVENUE,
  },
  { code: '5000', name: 'Expenses', accountType: ACCOUNT_TYPES.EXPENSE },
  {
    code: '5100',
    name: 'Rental Expense',
    accountType: ACCOUNT_TYPES.EXPENSE,
    parentCode: '5000',
    role: ACCOUNT_ROLES.RENTAL_EXPENSE,
  },
  {
    code: '5200',
    name: 'Salary Expense',
    accountType: ACCOUNT_TYPES.EXPENSE,
    parentCode: '5000',
    role: ACCOUNT_ROLES.SALARY_EXPENSE,
  },
  {
    code: '5210',
    name: 'Employer Contribution Expense',
    accountType: ACCOUNT_TYPES.EXPENSE,
    parentCode: '5000',
    role: ACCOUNT_ROLES.EMPLOYER_CONTRIBUTION_EXPENSE,
  },
  {
    code: '5220',
    name: 'Employee Reimbursement Expense',
    accountType: ACCOUNT_TYPES.EXPENSE,
    parentCode: '5000',
    role: ACCOUNT_ROLES.REIMBURSEMENT_EXPENSE,
  },
  {
    code: '2400',
    name: 'Payroll Payable',
    accountType: ACCOUNT_TYPES.LIABILITY,
    parentCode: '2000',
    role: ACCOUNT_ROLES.PAYROLL_PAYABLE,
  },
  {
    code: '2410',
    name: 'Payroll Deductions Payable',
    accountType: ACCOUNT_TYPES.LIABILITY,
    parentCode: '2000',
    role: ACCOUNT_ROLES.PAYROLL_DEDUCTIONS_PAYABLE,
  },
  {
    code: '2420',
    name: 'Employer Contribution Payable',
    accountType: ACCOUNT_TYPES.LIABILITY,
    parentCode: '2000',
    role: ACCOUNT_ROLES.EMPLOYER_CONTRIBUTION_PAYABLE,
  },
  {
    code: '2500',
    name: 'Vehicle Finance Liability',
    accountType: ACCOUNT_TYPES.LIABILITY,
    parentCode: '2000',
    role: ACCOUNT_ROLES.FINANCE_LIABILITY,
  },
  {
    code: '5300',
    name: 'Depreciation Expense',
    accountType: ACCOUNT_TYPES.EXPENSE,
    parentCode: '5000',
    role: ACCOUNT_ROLES.DEPRECIATION_EXPENSE,
  },
  {
    code: '5400',
    name: 'Interest Expense',
    accountType: ACCOUNT_TYPES.EXPENSE,
    parentCode: '5000',
    role: ACCOUNT_ROLES.INTEREST_EXPENSE,
  },
  {
    code: '9900',
    name: 'Suspense',
    accountType: ACCOUNT_TYPES.ASSET,
    role: ACCOUNT_ROLES.SUSPENSE,
  },
]
