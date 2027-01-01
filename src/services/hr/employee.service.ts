import { normalizeEmployeeModuleAccess } from '../../constants/employee-access-modules.js'
import {
  EMPLOYEE_CATEGORIES,
  EMPLOYMENT_STATUSES,
  EMPLOYMENT_TYPES,
  HR_HISTORY_KINDS,
} from '../../constants/hr.js'
import { PERMISSIONS } from '../../constants/permissions.js'
import { USER_STATUSES } from '../../constants/roles.js'
import {
  findUserById,
  updatePasswordHash,
} from '../../repositories/users/user.repository.js'
import { revokeAllRefreshTokens } from '../../repositories/auth/refresh-token.repository.js'
import {
  countEmployeeStats,
  findEmployeeByUserId,
  findEmployeeByWorkEmail,
  insertDisciplinaryRecord,
  insertEmployee,
  insertHistory,
  insertSalaryRevision,
  listDirectReports,
  listDisciplinaryRecords,
  listEmployees,
  listHistory,
  listSalaryRevisions,
  softDeleteEmployee,
  updateEmployee,
  type EmployeeRecord,
} from '../../repositories/hr/hr.repository.js'
import { hashPassword } from '../../lib/password/index.js'
import type { AccessContext, RequestMeta } from '../../types/access.js'
import { conflict, invalidField, notFound } from '../../utils/httpErrors.js'
import { resolvePagination, toPaginated } from '../../utils/pagination.js'
import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES, recordAuditEvent } from '../audit/audit.service.js'
import {
  assertPermission,
  hasPermission,
} from '../authorization/authorization.service.js'
import { assertDepartmentAssignable } from './department.service.js'
import {
  assertEmployeeCategoryAssignable,
  loginRoleForEmployeeCategory,
  parseEmployeeCategory,
  syncEmployeeLoginAccess,
} from './employee-access.service.js'
import {
  assertBranchInOrg,
  assertLegalEntityInOrg,
  branchScopeForList,
  loadAccessibleEmployee,
  requireHrOrganization,
} from './hr-access.js'
import { assertValidManagerAssignment } from './hr-hierarchy.js'
import { toEmployeeResource, toHistoryResource } from './hr.mapper.js'
import {
  applyEmployeeOnboardingLinks,
  assertEmployeeOnboardingRefs,
} from './employee-onboarding.service.js'
import { assertPositionAssignable } from './position.service.js'
import {
  changeUser,
  createEmployeeLoginAccount,
  removeUser,
  rollbackEmployeeLoginAccount,
} from '../users/user.service.js'

const EMPLOYMENT_END_STATUSES = new Set<string>([
  EMPLOYMENT_STATUSES.TERMINATED,
  EMPLOYMENT_STATUSES.RESIGNED,
  EMPLOYMENT_STATUSES.RETIRED,
])

function canViewSensitive(ctx: AccessContext) {
  return hasPermission(ctx, PERMISSIONS.HR_EMPLOYEE_SENSITIVE_VIEW)
}

async function assertUniqueWorkEmail(
  organizationId: string,
  workEmail: string | null | undefined,
  excludeEmployeeId?: string,
) {
  const email = workEmail?.trim().toLowerCase()
  if (!email) return
  const existing = await findEmployeeByWorkEmail(organizationId, email, excludeEmployeeId)
  if (existing) throw conflict('An employee with this work email already exists.')
}

async function provisionEmployeeLogin(
  ctx: AccessContext,
  employee: EmployeeRecord,
  input: {
    email: string
    password: string
    category: EmployeeRecord['employeeCategory']
    moduleAccess: readonly string[]
  },
  meta: RequestMeta,
) {
  const account = await createEmployeeLoginAccount(
    ctx,
    {
      organizationId: employee.organizationId,
      legalEntityId: employee.legalEntityId,
      branchId: employee.branchId,
      name: [employee.firstName, employee.middleName, employee.lastName].filter(Boolean).join(' '),
      email: input.email,
      phone: employee.personalPhone,
      password: input.password,
      employeeId: employee.id,
      role: loginRoleForEmployeeCategory(input.category),
    },
    meta,
  )
  await syncEmployeeLoginAccess(ctx, {
    organizationId: employee.organizationId,
    employeeId: employee.id,
    userId: account.id,
    category: input.category,
    moduleAccess: input.moduleAccess,
  })
  const linked = await updateEmployee(employee.id, {
    userId: account.id,
    workEmail: input.email.trim().toLowerCase(),
    updatedBy: ctx.userId,
  })
  if (!linked) throw notFound('Employee was not found.')
  return { employee: linked, userId: account.id }
}

async function validateAssignments(
  ctx: AccessContext,
  organizationId: string,
  body: {
    legalEntityId?: string
    branchId?: string
    departmentId?: string | null
    positionId?: string | null
    managerEmployeeId?: string | null
    employeeId?: string
  },
) {
  if (body.legalEntityId) await assertLegalEntityInOrg(body.legalEntityId, organizationId)
  if (body.branchId) {
    const branch = await assertBranchInOrg(body.branchId, organizationId)
    if (body.legalEntityId && branch.legalEntityId !== body.legalEntityId) {
      throw invalidField('branchId', 'Branch does not belong to the selected legal entity.')
    }
  }
  if (body.departmentId) await assertDepartmentAssignable(body.departmentId, organizationId)
  if (body.positionId) await assertPositionAssignable(body.positionId, organizationId)
  if (body.managerEmployeeId && body.employeeId) {
    await assertValidManagerAssignment({
      organizationId,
      employeeId: body.employeeId,
      managerEmployeeId: body.managerEmployeeId,
    })
  } else if (body.managerEmployeeId) {
    await loadAccessibleEmployee(ctx, body.managerEmployeeId, organizationId)
  }
}

export async function listEmployeeDirectory(
  ctx: AccessContext,
  query: {
    organizationId?: string
    legalEntityId?: string
    branchId?: string
    departmentId?: string
    positionId?: string
    employeeCategory?: string
    status?: string
    employmentType?: string
    jobTitle?: string
    search?: string
    hireFrom?: Date
    hireTo?: Date
    page?: number
    pageSize?: number
    sort?: string
    order?: 'asc' | 'desc'
  },
) {
  assertPermission(ctx, PERMISSIONS.HR_EMPLOYEE_VIEW)
  const organizationId = await requireHrOrganization(ctx, query.organizationId)
  const pagination = resolvePagination(query)
  let branchIds = branchScopeForList(ctx)
  if (branchIds && branchIds.length === 0) {
    return toPaginated([], pagination.page, pagination.limit, 0)
  }
  if (query.branchId) {
    if (branchIds && !branchIds.includes(query.branchId)) {
      return toPaginated([], pagination.page, pagination.limit, 0)
    }
    branchIds = [query.branchId]
  }
  const page = await listEmployees({
    organizationId,
    branchIds,
    legalEntityId: query.legalEntityId,
    departmentId: query.departmentId,
    positionId: query.positionId,
    employeeCategory: query.employeeCategory?.toUpperCase() as never,
    status: query.status?.toUpperCase() as never,
    employmentType: query.employmentType?.toUpperCase() as never,
    jobTitle: query.jobTitle,
    search: query.search,
    hireFrom: query.hireFrom,
    hireTo: query.hireTo,
    skip: pagination.skip,
    take: pagination.take,
    sort: query.sort,
    order: query.order,
  })
  const sensitive = canViewSensitive(ctx)
  return toPaginated(
    page.items.map((row) => toEmployeeResource(row, sensitive)),
    pagination.page,
    pagination.limit,
    page.total,
  )
}

export async function getEmployeeStats(
  ctx: AccessContext,
  query: { organizationId?: string; branchId?: string; search?: string },
) {
  assertPermission(ctx, PERMISSIONS.HR_EMPLOYEE_VIEW)
  const organizationId = await requireHrOrganization(ctx, query.organizationId)
  let branchIds = branchScopeForList(ctx)
  if (branchIds && branchIds.length === 0) {
    return { total: 0, active: 0, drivers: 0, staff: 0, admins: 0 }
  }
  if (query.branchId) {
    if (branchIds && !branchIds.includes(query.branchId)) {
      return { total: 0, active: 0, drivers: 0, staff: 0, admins: 0 }
    }
    branchIds = [query.branchId]
  }
  return countEmployeeStats({ organizationId, branchIds, search: query.search })
}

export async function getEmployee(ctx: AccessContext, id: string, organizationId?: string) {
  assertPermission(ctx, PERMISSIONS.HR_EMPLOYEE_VIEW)
  const employee = await loadAccessibleEmployee(ctx, id, organizationId)
  return toEmployeeResource(employee, canViewSensitive(ctx))
}

export async function createEmployee(
  ctx: AccessContext,
  body: {
    organizationId?: string
    legalEntityId: string
    branchId: string
    firstName: string
    middleName?: string
    lastName: string
    preferredName?: string
    dateOfBirth?: Date
    nationality?: string
    personalEmail?: string
    workEmail?: string
    personalPhone?: string
    workPhone?: string
    employeeCategory?: string
    address?: string
    drivingLicenseNumber?: string
    emiratesId?: string
    emiratesExpiryDate?: Date
    placeOfIssue?: string
    dateOfIssue?: Date
    dateOfExpiry?: Date
    bankName?: string
    accountName?: string
    iban?: string
    wpsPersonId?: string
    labourCardNumber?: string
    labourCardExpiryDate?: Date
    passportNumber?: string
    passportExpiryDate?: Date
    visaNumber?: string
    visaExpiryDate?: Date
    drivingLicenseExpiryDate?: Date
    costCenter?: string
    employmentContractNumber?: string
    contractExpiryDate?: Date
    paymentFrequency?: string
    basicSalary?: string
    allowanceAmount?: string
    compensationStructureId?: string
    compensationEffectiveDate?: Date
    workScheduleId?: string
    shiftDefinitionId?: string
    leavePolicyId?: string
    holidayCalendarKey?: string
    commissionPlanId?: string
    createLoginAccount?: boolean
    password?: string
    moduleAccess?: string[]
    employmentType?: string
    jobTitle?: string
    departmentId?: string
    positionId?: string
    managerEmployeeId?: string
    hireDate?: Date
    probationStartsAt?: Date
    probationEndsAt?: Date
    employmentStartsAt?: Date
    employmentEndsAt?: Date
    notes?: string
  },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.HR_EMPLOYEE_CREATE)
  const organizationId = await requireHrOrganization(ctx, body.organizationId)
  await validateAssignments(ctx, organizationId, body)
  await assertEmployeeOnboardingRefs(organizationId, body)

  if (
    body.dateOfBirth ||
    body.nationality ||
    body.address ||
    body.drivingLicenseNumber ||
    body.emiratesId ||
    body.emiratesExpiryDate ||
    body.placeOfIssue ||
    body.dateOfIssue ||
    body.dateOfExpiry ||
    body.bankName ||
    body.accountName ||
    body.iban ||
    body.wpsPersonId ||
    body.labourCardNumber ||
    body.labourCardExpiryDate ||
    body.passportNumber ||
    body.passportExpiryDate ||
    body.visaNumber ||
    body.visaExpiryDate ||
    body.drivingLicenseExpiryDate ||
    body.basicSalary ||
    body.allowanceAmount
  ) {
    assertPermission(ctx, PERMISSIONS.HR_EMPLOYEE_SENSITIVE_UPDATE)
  }

  const employeeCategory = parseEmployeeCategory(
    body.employeeCategory,
    EMPLOYEE_CATEGORIES.STAFF,
  )
  assertEmployeeCategoryAssignable(ctx, employeeCategory)
  const moduleAccess =
    employeeCategory === EMPLOYEE_CATEGORIES.ADMIN
      ? []
      : normalizeEmployeeModuleAccess(body.moduleAccess)

  if (body.createLoginAccount) assertPermission(ctx, PERMISSIONS.USERS_CREATE)
  if (body.createLoginAccount && (!body.workEmail?.trim() || !body.password)) {
    throw invalidField('workEmail', 'Email and password are required to create a login account.')
  }
  await assertUniqueWorkEmail(organizationId, body.workEmail)

  let employee = await insertEmployee({
    organizationId,
    legalEntityId: body.legalEntityId,
    branchId: body.branchId,
    firstName: body.firstName.trim(),
    middleName: body.middleName?.trim(),
    lastName: (body.lastName ?? '').trim(),
    preferredName: body.preferredName?.trim(),
    dateOfBirth: body.dateOfBirth,
    nationality: body.nationality?.trim(),
    personalEmail: body.personalEmail?.trim().toLowerCase(),
    workEmail: body.workEmail?.trim().toLowerCase(),
    personalPhone: body.personalPhone?.trim(),
    workPhone: body.workPhone?.trim(),
    employeeCategory,
    moduleAccess,
    address: body.address?.trim(),
    drivingLicenseNumber: body.drivingLicenseNumber?.trim(),
    emiratesId: body.emiratesId?.trim(),
    emiratesExpiryDate: body.emiratesExpiryDate,
    placeOfIssue: body.placeOfIssue?.trim(),
    dateOfIssue: body.dateOfIssue,
    dateOfExpiry: body.dateOfExpiry,
    bankName: body.bankName?.trim(),
    accountName: body.accountName?.trim(),
    iban: body.iban?.trim(),
    wpsPersonId: body.wpsPersonId?.trim(),
    labourCardNumber: body.labourCardNumber?.trim(),
    labourCardExpiryDate: body.labourCardExpiryDate,
    passportNumber: body.passportNumber?.trim(),
    passportExpiryDate: body.passportExpiryDate,
    visaNumber: body.visaNumber?.trim(),
    visaExpiryDate: body.visaExpiryDate,
    drivingLicenseExpiryDate: body.drivingLicenseExpiryDate ?? body.dateOfExpiry,
    costCenter: body.costCenter?.trim(),
    employmentContractNumber: body.employmentContractNumber?.trim(),
    contractExpiryDate: body.contractExpiryDate,
    paymentFrequency: body.paymentFrequency?.toUpperCase(),
    basicSalary: body.basicSalary,
    allowanceAmount: body.allowanceAmount,
    compensationStructureId: body.compensationStructureId,
    compensationEffectiveDate: body.compensationEffectiveDate,
    workScheduleId: body.workScheduleId,
    shiftDefinitionId: body.shiftDefinitionId,
    leavePolicyId: body.leavePolicyId,
    holidayCalendarKey: body.holidayCalendarKey?.trim(),
    commissionPlanId: body.commissionPlanId,
    status: body.probationEndsAt ? EMPLOYMENT_STATUSES.PROBATION : EMPLOYMENT_STATUSES.ACTIVE,
    employmentType: (body.employmentType?.toUpperCase() as never) ?? EMPLOYMENT_TYPES.FULL_TIME,
    jobTitle: body.jobTitle?.trim(),
    departmentId: body.departmentId,
    positionId: body.positionId,
    managerEmployeeId: body.managerEmployeeId,
    hireDate: body.hireDate,
    probationStartsAt: body.probationStartsAt,
    probationEndsAt: body.probationEndsAt,
    employmentStartsAt: body.employmentStartsAt ?? body.hireDate,
    employmentEndsAt: body.employmentEndsAt,
    notes: body.notes?.trim(),
    createdBy: ctx.userId,
  })

  let linkedUserId: string | undefined
  try {
    if (body.createLoginAccount) {
      const email = body.workEmail?.trim()
      const password = body.password
      if (!email || !password) {
        throw invalidField('workEmail', 'Email and password are required to create a login account.')
      }
      const provisioned = await provisionEmployeeLogin(
        ctx,
        employee,
        { email, password, category: employeeCategory, moduleAccess },
        meta,
      )
      linkedUserId = provisioned.userId
      employee = provisioned.employee
    }

    await applyEmployeeOnboardingLinks(ctx, employee, body, meta)

    if (body.basicSalary) {
      await recordSalaryChange(ctx, employee, {
        previousSalary: undefined,
        newSalary: body.basicSalary,
        previousAllowance: undefined,
        newAllowance: body.allowanceAmount,
        effectiveAt: body.compensationEffectiveDate ?? body.employmentStartsAt ?? body.hireDate ?? new Date(),
        reason: 'Initial salary',
      })
    }

    await insertHistory({
      organizationId,
      employeeId: employee.id,
      kind: HR_HISTORY_KINDS.STATUS,
      previousValue: null,
      newValue: employee.status,
      effectiveAt: body.hireDate ?? new Date(),
      reason: 'Employee created',
      changedBy: ctx.userId,
    })

    await recordAuditEvent({
      action: AUDIT_ACTIONS.HR_EMPLOYEE_CREATE,
      entityType: AUDIT_ENTITY_TYPES.EMPLOYEE,
      entityId: employee.id,
      actorUserId: ctx.userId,
      organizationId,
      branchId: employee.branchId,
      metadata: { employeeNumber: employee.employeeNumber, userId: linkedUserId },
      meta,
    })
  } catch (error) {
    const cleanupOperations: Promise<unknown>[] = [
      softDeleteEmployee(employee.id, organizationId, ctx.userId).then((deleted) => {
        if (!deleted) throw notFound('Employee rollback could not find the new employee.')
      }),
    ]
    if (linkedUserId) {
      cleanupOperations.push(
        rollbackEmployeeLoginAccount(ctx, linkedUserId, employee.id, meta),
      )
    }
    const cleanupResults = await Promise.allSettled(cleanupOperations)
    const cleanupErrors = cleanupResults.flatMap((result) =>
      result.status === 'rejected' ? [result.reason] : [],
    )
    if (cleanupErrors.length) {
      throw new AggregateError(
        [error, ...cleanupErrors],
        'Employee creation failed and rollback was incomplete.',
      )
    }
    throw error
  }

  return toEmployeeResource(employee, canViewSensitive(ctx))
}

export async function updateEmployeeProfile(
  ctx: AccessContext,
  id: string,
  body: Record<string, unknown>,
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.HR_EMPLOYEE_UPDATE)
  const existing = await loadAccessibleEmployee(ctx, id)
  const sensitiveKeys = [
    'dateOfBirth',
    'nationality',
    'address',
    'drivingLicenseNumber',
    'emiratesId',
    'emiratesExpiryDate',
    'placeOfIssue',
    'dateOfIssue',
    'dateOfExpiry',
    'bankName',
    'accountName',
    'iban',
    'wpsPersonId',
    'labourCardNumber',
    'labourCardExpiryDate',
    'passportNumber',
    'passportExpiryDate',
    'visaNumber',
    'visaExpiryDate',
    'drivingLicenseExpiryDate',
    'basicSalary',
    'allowanceAmount',
    'addresses',
    'emergencyContacts',
  ]
  if (sensitiveKeys.some((key) => body[key] !== undefined)) {
    assertPermission(ctx, PERMISSIONS.HR_EMPLOYEE_SENSITIVE_UPDATE)
  }

  if (body.createLoginAccount) {
    if (existing.userId) {
      throw conflict('This employee already has a login account.')
    }
    assertPermission(ctx, PERMISSIONS.USERS_CREATE)
  }
  if (body.password !== undefined && !existing.userId && !body.createLoginAccount) {
    throw invalidField('password', 'Link a login account before setting its password.')
  }
  if (body.workEmail !== undefined) {
    await assertUniqueWorkEmail(
      existing.organizationId,
      body.workEmail === null ? null : String(body.workEmail),
      existing.id,
    )
  }
  const accountPatch: { email?: string; name?: string; phone?: string | null } = {}
  if (existing.userId) {
    if (body.workEmail === null) {
      throw invalidField('workEmail', 'A linked login account must have an email address.')
    }
    if (body.workEmail !== undefined) {
      const email = String(body.workEmail).trim().toLowerCase()
      if (email !== (existing.workEmail ?? '').toLowerCase()) accountPatch.email = email
    }
    if (
      body.firstName !== undefined ||
      body.middleName !== undefined ||
      body.lastName !== undefined
    ) {
      const name = [
        body.firstName ?? existing.firstName,
        body.middleName === null ? '' : body.middleName ?? existing.middleName ?? '',
        body.lastName ?? existing.lastName,
      ]
        .map(String)
        .filter(Boolean)
        .join(' ')
      const existingName = [existing.firstName, existing.middleName, existing.lastName]
        .filter(Boolean)
        .join(' ')
      if (name !== existingName) accountPatch.name = name
    }
    if (body.personalPhone !== undefined) {
      const phone = body.personalPhone === null ? null : String(body.personalPhone).trim()
      if (phone !== (existing.personalPhone ?? null)) accountPatch.phone = phone
    }
    if (Object.keys(accountPatch).length || body.password !== undefined) {
      if (accountPatch.email !== undefined || body.password !== undefined) {
        assertPermission(ctx, PERMISSIONS.USERS_UPDATE)
      }
      if (Object.keys(accountPatch).length) {
        await changeUser(ctx, existing.userId, accountPatch, meta)
      }
      if (body.password !== undefined) {
        await updatePasswordHash(existing.userId, await hashPassword(String(body.password)))
        await revokeAllRefreshTokens(existing.userId)
        await recordAuditEvent({
          action: AUDIT_ACTIONS.AUTH_PASSWORD_CHANGE,
          entityType: AUDIT_ENTITY_TYPES.USER,
          entityId: existing.userId,
          actorUserId: ctx.userId,
          organizationId: existing.organizationId,
          metadata: { changedBy: 'employee_profile' },
          meta,
        })
      }
    }
  } else if (body.password !== undefined && !body.createLoginAccount) {
    throw invalidField('password', 'This employee does not have a login account.')
  }

  await validateAssignments(ctx, existing.organizationId, {
    legalEntityId: (body.legalEntityId as string | undefined) ?? existing.legalEntityId,
    branchId: (body.branchId as string | undefined) ?? existing.branchId,
    departmentId: body.departmentId as string | null | undefined,
    positionId: body.positionId as string | null | undefined,
    managerEmployeeId: body.managerEmployeeId as string | null | undefined,
    employeeId: existing.id,
  })
  await assertEmployeeOnboardingRefs(existing.organizationId, {
    leavePolicyId: body.leavePolicyId as string | null | undefined,
    commissionPlanId: body.commissionPlanId as string | null | undefined,
  })

  const nextCategory = body.employeeCategory
    ? parseEmployeeCategory(String(body.employeeCategory), existing.employeeCategory)
    : existing.employeeCategory
  assertEmployeeCategoryAssignable(ctx, nextCategory, existing.employeeCategory)

  const nextModuleAccess =
    body.moduleAccess !== undefined
      ? nextCategory === EMPLOYEE_CATEGORIES.ADMIN
        ? []
        : normalizeEmployeeModuleAccess(body.moduleAccess as string[])
      : nextCategory === EMPLOYEE_CATEGORIES.ADMIN
        ? []
        : normalizeEmployeeModuleAccess(existing.moduleAccess)

  const previousManager = existing.managerEmployeeId
  const salaryChanging =
    (body.basicSalary !== undefined && String(body.basicSalary ?? '') !== String(existing.basicSalary ?? '')) ||
    (body.allowanceAmount !== undefined &&
      String(body.allowanceAmount ?? '') !== String(existing.allowanceAmount ?? ''))
  if (salaryChanging) {
    if (body.basicSalary === null || body.basicSalary === '') {
      throw invalidField('basicSalary', 'A salary revision requires a new basic salary.')
    }
    await recordSalaryChange(ctx, existing, {
      previousSalary: existing.basicSalary,
      newSalary: String(body.basicSalary ?? existing.basicSalary ?? ''),
      previousAllowance: existing.allowanceAmount,
      newAllowance:
        body.allowanceAmount === undefined ? existing.allowanceAmount : String(body.allowanceAmount ?? ''),
      effectiveAt:
        (body.compensationEffectiveDate as Date | undefined) ?? new Date(),
      reason: (body.reason as string | undefined)?.trim() || 'Salary revision',
    })
  }
  const updated = await updateEmployee(existing.id, {
    firstName: body.firstName as string | undefined,
    middleName: body.middleName as string | null | undefined,
    lastName: body.lastName as string | undefined,
    preferredName: body.preferredName as string | null | undefined,
    dateOfBirth: body.dateOfBirth as Date | null | undefined,
    nationality: body.nationality
      ? String(body.nationality).trim()
      : (body.nationality as null | undefined),
    personalEmail: body.personalEmail as string | null | undefined,
    workEmail:
      body.workEmail === null
        ? null
        : body.workEmail !== undefined
          ? String(body.workEmail).trim().toLowerCase()
          : undefined,
    personalPhone: body.personalPhone as string | null | undefined,
    workPhone: body.workPhone as string | null | undefined,
    employeeCategory: body.employeeCategory ? nextCategory : undefined,
    moduleAccess:
      body.moduleAccess !== undefined || nextCategory === EMPLOYEE_CATEGORIES.ADMIN
        ? nextModuleAccess
        : undefined,
    address: body.address as string | null | undefined,
    drivingLicenseNumber: body.drivingLicenseNumber as string | null | undefined,
    emiratesId: body.emiratesId as string | null | undefined,
    emiratesExpiryDate: body.emiratesExpiryDate as Date | null | undefined,
    placeOfIssue: body.placeOfIssue as string | null | undefined,
    dateOfIssue: body.dateOfIssue as Date | null | undefined,
    dateOfExpiry: body.dateOfExpiry as Date | null | undefined,
    bankName: body.bankName as string | null | undefined,
    accountName: body.accountName as string | null | undefined,
    iban: body.iban as string | null | undefined,
    wpsPersonId: body.wpsPersonId as string | null | undefined,
    labourCardNumber: body.labourCardNumber as string | null | undefined,
    labourCardExpiryDate: body.labourCardExpiryDate as Date | null | undefined,
    passportNumber: body.passportNumber as string | null | undefined,
    passportExpiryDate: body.passportExpiryDate as Date | null | undefined,
    visaNumber: body.visaNumber as string | null | undefined,
    visaExpiryDate: body.visaExpiryDate as Date | null | undefined,
    drivingLicenseExpiryDate: (body.drivingLicenseExpiryDate ?? body.dateOfExpiry) as
      | Date
      | null
      | undefined,
    costCenter: body.costCenter as string | null | undefined,
    employmentContractNumber: body.employmentContractNumber as string | null | undefined,
    contractExpiryDate: body.contractExpiryDate as Date | null | undefined,
    paymentFrequency: body.paymentFrequency
      ? String(body.paymentFrequency).toUpperCase()
      : (body.paymentFrequency as null | undefined),
    basicSalary: body.basicSalary as string | null | undefined,
    allowanceAmount: body.allowanceAmount as string | null | undefined,
    compensationStructureId: body.compensationStructureId as string | null | undefined,
    compensationEffectiveDate: body.compensationEffectiveDate as Date | null | undefined,
    workScheduleId: body.workScheduleId as string | null | undefined,
    shiftDefinitionId: body.shiftDefinitionId as string | null | undefined,
    leavePolicyId: body.leavePolicyId as string | null | undefined,
    holidayCalendarKey: body.holidayCalendarKey as string | null | undefined,
    commissionPlanId: body.commissionPlanId as string | null | undefined,
    employmentType: body.employmentType
      ? (String(body.employmentType).toUpperCase() as never)
      : undefined,
    jobTitle: body.jobTitle as string | null | undefined,
    departmentId: body.departmentId as string | null | undefined,
    positionId: body.positionId as string | null | undefined,
    managerEmployeeId: body.managerEmployeeId as string | null | undefined,
    hireDate: body.hireDate as Date | null | undefined,
    probationStartsAt: body.probationStartsAt as Date | null | undefined,
    probationEndsAt: body.probationEndsAt as Date | null | undefined,
    employmentStartsAt: body.employmentStartsAt as Date | null | undefined,
    employmentEndsAt: body.employmentEndsAt as Date | null | undefined,
    notes: body.notes as string | null | undefined,
    addresses: body.addresses as never,
    emergencyContacts: body.emergencyContacts as never,
    updatedBy: ctx.userId,
  })

  if (
    existing.userId &&
    (body.moduleAccess !== undefined ||
      body.employeeCategory !== undefined ||
      nextCategory !== existing.employeeCategory)
  ) {
    await syncEmployeeLoginAccess(ctx, {
      organizationId: existing.organizationId,
      employeeId: existing.id,
      userId: existing.userId,
      category: nextCategory,
      moduleAccess: nextModuleAccess,
    })
  }

  if (
    body.managerEmployeeId !== undefined &&
    previousManager !== (updated?.managerEmployeeId ?? undefined)
  ) {
    await insertHistory({
      organizationId: existing.organizationId,
      employeeId: existing.id,
      kind: HR_HISTORY_KINDS.MANAGER,
      previousValue: previousManager ?? null,
      newValue: updated?.managerEmployeeId ?? null,
      effectiveAt: new Date(),
      reason: (body.reason as string | undefined) ?? undefined,
      changedBy: ctx.userId,
    })
    await recordAuditEvent({
      action: AUDIT_ACTIONS.HR_EMPLOYEE_MANAGER_CHANGE,
      entityType: AUDIT_ENTITY_TYPES.EMPLOYEE,
      entityId: existing.id,
      actorUserId: ctx.userId,
      organizationId: existing.organizationId,
      metadata: { previousManager, nextManager: updated?.managerEmployeeId ?? null },
      meta,
    })
  }

  if (body.departmentId !== undefined && existing.departmentId !== updated?.departmentId) {
    await insertHistory({
      organizationId: existing.organizationId,
      employeeId: existing.id,
      kind: HR_HISTORY_KINDS.DEPARTMENT,
      previousValue: existing.departmentId ?? null,
      newValue: updated?.departmentId ?? null,
      effectiveAt: new Date(),
      changedBy: ctx.userId,
    })
  }
  if (body.positionId !== undefined && existing.positionId !== updated?.positionId) {
    await insertHistory({
      organizationId: existing.organizationId,
      employeeId: existing.id,
      kind: HR_HISTORY_KINDS.POSITION,
      previousValue: existing.positionId ?? null,
      newValue: updated?.positionId ?? null,
      effectiveAt: new Date(),
      changedBy: ctx.userId,
    })
  }

  await recordAuditEvent({
    action: AUDIT_ACTIONS.HR_EMPLOYEE_UPDATE,
    entityType: AUDIT_ENTITY_TYPES.EMPLOYEE,
    entityId: existing.id,
    actorUserId: ctx.userId,
    organizationId: existing.organizationId,
    metadata: { fields: Object.keys(body) },
    meta,
  })

  if (!updated) throw notFound('Employee was not found.')

  let profile = updated
  if (body.createLoginAccount) {
    const email = (profile.workEmail ?? '').trim()
    const password = body.password ? String(body.password) : ''
    if (!email || !password) {
      throw invalidField('workEmail', 'Email and password are required to create a login account.')
    }
    const provisioned = await provisionEmployeeLogin(
      ctx,
      profile,
      {
        email,
        password,
        category: profile.employeeCategory,
        moduleAccess: profile.moduleAccess,
      },
      meta,
    )
    profile = provisioned.employee
  }

  await applyEmployeeOnboardingLinks(
    ctx,
    profile,
    {
      hireDate: (body.hireDate as Date | undefined) ?? profile.hireDate,
      employmentStartsAt:
        (body.employmentStartsAt as Date | undefined) ?? profile.employmentStartsAt,
      basicSalary: (body.basicSalary as string | undefined) ?? undefined,
      allowanceAmount: (body.allowanceAmount as string | undefined) ?? undefined,
      compensationStructureId:
        (body.compensationStructureId as string | undefined) ?? undefined,
      compensationEffectiveDate:
        (body.compensationEffectiveDate as Date | undefined) ?? undefined,
      commissionPlanId: (body.commissionPlanId as string | undefined) ?? undefined,
      workScheduleId: (body.workScheduleId as string | undefined) ?? undefined,
      shiftDefinitionId: (body.shiftDefinitionId as string | undefined) ?? undefined,
    },
    meta,
    existing,
  )
  return toEmployeeResource(profile, canViewSensitive(ctx))
}

export async function changeEmployeeStatus(
  ctx: AccessContext,
  id: string,
  body: { status: string; effectiveAt?: Date; reason?: string },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.HR_EMPLOYEE_STATUS_MANAGE)
  const existing = await loadAccessibleEmployee(ctx, id)
  const next = body.status.toUpperCase()
  if (!Object.values(EMPLOYMENT_STATUSES).includes(next as never)) {
    throw invalidField('status', 'Invalid employment status.')
  }

  if (EMPLOYMENT_END_STATUSES.has(next) && existing.userId) {
    const linkedUser = await findUserById(existing.userId)
    if (linkedUser && linkedUser.organizationId !== existing.organizationId) {
      throw conflict('Linked login account belongs to another organization.')
    }
    if (linkedUser && linkedUser.status !== USER_STATUSES.INACTIVE) {
      await changeUser(ctx, linkedUser.id, { status: USER_STATUSES.INACTIVE }, meta)
    } else if (linkedUser) {
      await revokeAllRefreshTokens(linkedUser.id)
    }
  }

  if (existing.status === next) return toEmployeeResource(existing, canViewSensitive(ctx))

  const updated = await updateEmployee(existing.id, {
    status: next as never,
    employmentEndsAt: EMPLOYMENT_END_STATUSES.has(next) ? body.effectiveAt ?? new Date() : undefined,
    updatedBy: ctx.userId,
  })
  await insertHistory({
    organizationId: existing.organizationId,
    employeeId: existing.id,
    kind:
      next === EMPLOYMENT_STATUSES.CONFIRMED
        ? HR_HISTORY_KINDS.CONFIRMATION
        : HR_HISTORY_KINDS.STATUS,
    previousValue: existing.status,
    newValue: next,
    effectiveAt: body.effectiveAt ?? new Date(),
    reason: body.reason,
    changedBy: ctx.userId,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.HR_EMPLOYEE_STATUS_CHANGE,
    entityType: AUDIT_ENTITY_TYPES.EMPLOYEE,
    entityId: existing.id,
    actorUserId: ctx.userId,
    organizationId: existing.organizationId,
    metadata: { previous: existing.status, next, reason: body.reason },
    meta,
  })
  return toEmployeeResource(updated!, canViewSensitive(ctx))
}

export async function transferEmployee(
  ctx: AccessContext,
  id: string,
  body: {
    legalEntityId: string
    branchId: string
    departmentId?: string | null
    positionId?: string | null
    managerEmployeeId?: string | null
    effectiveAt?: Date
    reason?: string
  },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.HR_EMPLOYEE_TRANSFER_MANAGE)
  const existing = await loadAccessibleEmployee(ctx, id)
  await validateAssignments(ctx, existing.organizationId, {
    ...body,
    employeeId: existing.id,
  })

  const updated = await updateEmployee(existing.id, {
    legalEntityId: body.legalEntityId,
    branchId: body.branchId,
    departmentId: body.departmentId,
    positionId: body.positionId,
    managerEmployeeId: body.managerEmployeeId,
    updatedBy: ctx.userId,
  })

  await insertHistory({
    organizationId: existing.organizationId,
    employeeId: existing.id,
    kind: HR_HISTORY_KINDS.TRANSFER,
    previousValue: {
      legalEntityId: existing.legalEntityId,
      branchId: existing.branchId,
      departmentId: existing.departmentId ?? null,
      positionId: existing.positionId ?? null,
    },
    newValue: {
      legalEntityId: body.legalEntityId,
      branchId: body.branchId,
      departmentId: body.departmentId ?? null,
      positionId: body.positionId ?? null,
    },
    effectiveAt: body.effectiveAt ?? new Date(),
    reason: body.reason,
    changedBy: ctx.userId,
  })

  await recordAuditEvent({
    action: AUDIT_ACTIONS.HR_EMPLOYEE_TRANSFER,
    entityType: AUDIT_ENTITY_TYPES.EMPLOYEE,
    entityId: existing.id,
    actorUserId: ctx.userId,
    organizationId: existing.organizationId,
    branchId: body.branchId,
    metadata: {
      previousBranchId: existing.branchId,
      nextBranchId: body.branchId,
      reason: body.reason,
    },
    meta,
  })

  return toEmployeeResource(updated!, canViewSensitive(ctx))
}

export async function linkEmployeeUser(
  ctx: AccessContext,
  id: string,
  userId: string,
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.HR_EMPLOYEE_UPDATE)
  assertPermission(ctx, PERMISSIONS.USERS_UPDATE)
  const existing = await loadAccessibleEmployee(ctx, id)
  if (existing.userId) throw conflict('Employee is already linked to a user account.')
  const user = await findUserById(userId)
  if (!user || !user.organizationId || user.organizationId !== existing.organizationId) {
    throw invalidField('userId', 'User was not found in this organization.')
  }
  const other = await findEmployeeByUserId(existing.organizationId, userId)
  if (other) throw conflict('This user is already linked to another employee.')
  await assertUniqueWorkEmail(existing.organizationId, user.email, existing.id)

  const updated = await updateEmployee(existing.id, {
    userId,
    workEmail: existing.workEmail ?? user.email,
    updatedBy: ctx.userId,
  })
  if (!updated) throw notFound('Employee was not found.')
  await syncEmployeeLoginAccess(ctx, {
    organizationId: existing.organizationId,
    employeeId: existing.id,
    userId,
    category: updated.employeeCategory,
    moduleAccess: updated.moduleAccess,
  })
  await insertHistory({
    organizationId: existing.organizationId,
    employeeId: existing.id,
    kind: HR_HISTORY_KINDS.USER_LINK,
    previousValue: null,
    newValue: userId,
    effectiveAt: new Date(),
    changedBy: ctx.userId,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.HR_EMPLOYEE_USER_LINK,
    entityType: AUDIT_ENTITY_TYPES.EMPLOYEE,
    entityId: existing.id,
    actorUserId: ctx.userId,
    organizationId: existing.organizationId,
    metadata: { userId },
    meta,
  })
  return toEmployeeResource(updated!, canViewSensitive(ctx))
}

export async function unlinkEmployeeUser(ctx: AccessContext, id: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.HR_EMPLOYEE_UPDATE)
  const existing = await loadAccessibleEmployee(ctx, id)
  if (!existing.userId) return toEmployeeResource(existing, canViewSensitive(ctx))
  const previous = existing.userId
  const updated = await updateEmployee(existing.id, { userId: null, updatedBy: ctx.userId })
  await insertHistory({
    organizationId: existing.organizationId,
    employeeId: existing.id,
    kind: HR_HISTORY_KINDS.USER_UNLINK,
    previousValue: previous,
    newValue: null,
    effectiveAt: new Date(),
    changedBy: ctx.userId,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.HR_EMPLOYEE_USER_UNLINK,
    entityType: AUDIT_ENTITY_TYPES.EMPLOYEE,
    entityId: existing.id,
    actorUserId: ctx.userId,
    organizationId: existing.organizationId,
    metadata: { userId: previous },
    meta,
  })
  return toEmployeeResource(updated!, canViewSensitive(ctx))
}

export async function getEmployeeHistory(
  ctx: AccessContext,
  id: string,
  query: { page?: number; pageSize?: number } = {},
) {
  assertPermission(ctx, PERMISSIONS.HR_EMPLOYEE_VIEW)
  const employee = await loadAccessibleEmployee(ctx, id)
  const pagination = resolvePagination(query ?? {})
  const page = await listHistory({
    organizationId: employee.organizationId,
    employeeId: employee.id,
    skip: pagination.skip,
    take: pagination.take,
  })
  const sensitive = canViewSensitive(ctx)
  return toPaginated(
    page.items.map((row) => {
      const resource = toHistoryResource(row)
      if (sensitive || row.kind !== HR_HISTORY_KINDS.SALARY) return resource
      return { ...resource, previousValue: '[REDACTED]', newValue: '[REDACTED]' }
    }),
    pagination.page,
    pagination.limit,
    page.total,
  )
}

async function recordSalaryChange(
  ctx: AccessContext,
  employee: EmployeeRecord,
  input: {
    previousSalary?: string
    newSalary: string
    previousAllowance?: string
    newAllowance?: string
    effectiveAt: Date
    reason: string
  },
) {
  if (!input.newSalary) throw invalidField('basicSalary', 'A valid basic salary is required.')
  const now = new Date()
  await insertSalaryRevision({
    organizationId: employee.organizationId,
    employeeId: employee.id,
    previousSalary: input.previousSalary,
    newSalary: input.newSalary,
    previousAllowance: input.previousAllowance,
    newAllowance: input.newAllowance,
    effectiveAt: input.effectiveAt,
    reason: input.reason,
    approvedBy: ctx.userId,
    approvedAt: now,
    changedBy: ctx.userId,
  })
  await insertHistory({
    organizationId: employee.organizationId,
    employeeId: employee.id,
    kind: HR_HISTORY_KINDS.SALARY,
    previousValue: input.previousSalary ?? null,
    newValue: input.newSalary,
    effectiveAt: input.effectiveAt,
    reason: input.reason,
    changedBy: ctx.userId,
  })
}

export async function reviseEmployeeSalary(
  ctx: AccessContext,
  id: string,
  body: {
    newSalary: string
    newAllowance?: string
    effectiveAt: Date
    reason: string
  },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.HR_EMPLOYEE_SENSITIVE_UPDATE)
  const existing = await loadAccessibleEmployee(ctx, id)
  if (!body.reason?.trim()) throw invalidField('reason', 'A salary revision requires a reason.')
  await recordSalaryChange(ctx, existing, {
    previousSalary: existing.basicSalary,
    newSalary: body.newSalary,
    previousAllowance: existing.allowanceAmount,
    newAllowance: body.newAllowance ?? existing.allowanceAmount,
    effectiveAt: body.effectiveAt,
    reason: body.reason.trim(),
  })
  const updated = await updateEmployee(existing.id, {
    basicSalary: body.newSalary,
    allowanceAmount: body.newAllowance ?? existing.allowanceAmount,
    compensationEffectiveDate: body.effectiveAt,
    updatedBy: ctx.userId,
  })
  await applyEmployeeOnboardingLinks(
    ctx,
    updated ?? existing,
    {
      basicSalary: body.newSalary,
      allowanceAmount: body.newAllowance ?? existing.allowanceAmount,
      compensationEffectiveDate: body.effectiveAt,
    },
    meta,
    existing,
  )
  await recordAuditEvent({
    action: AUDIT_ACTIONS.HR_EMPLOYEE_UPDATE,
    entityType: AUDIT_ENTITY_TYPES.EMPLOYEE,
    entityId: existing.id,
    actorUserId: ctx.userId,
    organizationId: existing.organizationId,
    metadata: { salaryRevision: true, previous: existing.basicSalary ?? null, next: body.newSalary },
    meta,
  })
  return toEmployeeResource(updated ?? existing, canViewSensitive(ctx))
}

export async function listEmployeeSalaryHistory(
  ctx: AccessContext,
  id: string,
  query: { page?: number; pageSize?: number } = {},
) {
  assertPermission(ctx, PERMISSIONS.HR_EMPLOYEE_SENSITIVE_VIEW)
  const employee = await loadAccessibleEmployee(ctx, id)
  const pagination = resolvePagination(query ?? {})
  const page = await listSalaryRevisions({
    organizationId: employee.organizationId,
    employeeId: employee.id,
    skip: pagination.skip,
    take: pagination.take,
  })
  return toPaginated(
    page.items.map((row) => ({
      id: row.id,
      employeeId: row.employeeId,
      previousSalary: row.previousSalary ?? null,
      newSalary: row.newSalary,
      previousAllowance: row.previousAllowance ?? null,
      newAllowance: row.newAllowance ?? null,
      effectiveAt: row.effectiveAt.toISOString(),
      reason: row.reason,
      approvedBy: row.approvedBy,
      approvedAt: row.approvedAt.toISOString(),
      changedBy: row.changedBy,
      createdAt: row.createdAt.toISOString(),
    })),
    pagination.page,
    pagination.limit,
    page.total,
  )
}

export async function promoteEmployee(
  ctx: AccessContext,
  id: string,
  body: { positionId: string; jobTitle?: string; effectiveAt?: Date; reason?: string },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.HR_EMPLOYEE_UPDATE)
  const existing = await loadAccessibleEmployee(ctx, id)
  await validateAssignments(ctx, existing.organizationId, {
    legalEntityId: existing.legalEntityId,
    branchId: existing.branchId,
    positionId: body.positionId,
    employeeId: existing.id,
  })
  const updated = await updateEmployee(existing.id, {
    positionId: body.positionId,
    jobTitle: body.jobTitle?.trim() || existing.jobTitle,
    updatedBy: ctx.userId,
  })
  await insertHistory({
    organizationId: existing.organizationId,
    employeeId: existing.id,
    kind: HR_HISTORY_KINDS.PROMOTION,
    previousValue: { positionId: existing.positionId ?? null, jobTitle: existing.jobTitle ?? null },
    newValue: { positionId: body.positionId, jobTitle: body.jobTitle ?? existing.jobTitle ?? null },
    effectiveAt: body.effectiveAt ?? new Date(),
    reason: body.reason,
    changedBy: ctx.userId,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.HR_EMPLOYEE_UPDATE,
    entityType: AUDIT_ENTITY_TYPES.EMPLOYEE,
    entityId: existing.id,
    actorUserId: ctx.userId,
    organizationId: existing.organizationId,
    metadata: { promotion: true, positionId: body.positionId },
    meta,
  })
  return toEmployeeResource(updated!, canViewSensitive(ctx))
}

export async function listEmployeeDisciplinary(
  ctx: AccessContext,
  id: string,
  query: { page?: number; pageSize?: number } = {},
) {
  assertPermission(ctx, PERMISSIONS.HR_EMPLOYEE_SENSITIVE_VIEW)
  const employee = await loadAccessibleEmployee(ctx, id)
  const pagination = resolvePagination(query ?? {})
  const page = await listDisciplinaryRecords({
    organizationId: employee.organizationId,
    employeeId: employee.id,
    skip: pagination.skip,
    take: pagination.take,
  })
  return toPaginated(
    page.items.map((row) => ({
      id: row.id,
      employeeId: row.employeeId,
      incidentOn: row.incidentOn.toISOString().slice(0, 10),
      category: row.category,
      summary: row.summary,
      actionTaken: row.actionTaken ?? null,
      createdBy: row.createdBy,
      createdAt: row.createdAt.toISOString(),
    })),
    pagination.page,
    pagination.limit,
    page.total,
  )
}

export async function createEmployeeDisciplinary(
  ctx: AccessContext,
  id: string,
  body: { incidentOn: Date; category: string; summary: string; actionTaken?: string },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.HR_EMPLOYEE_SENSITIVE_UPDATE)
  const employee = await loadAccessibleEmployee(ctx, id)
  const row = await insertDisciplinaryRecord({
    organizationId: employee.organizationId,
    employeeId: employee.id,
    incidentOn: body.incidentOn,
    category: body.category.trim(),
    summary: body.summary.trim(),
    actionTaken: body.actionTaken?.trim(),
    createdBy: ctx.userId,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.HR_EMPLOYEE_UPDATE,
    entityType: AUDIT_ENTITY_TYPES.EMPLOYEE,
    entityId: employee.id,
    actorUserId: ctx.userId,
    organizationId: employee.organizationId,
    metadata: { disciplinaryRecordId: row.id },
    meta,
  })
  return {
    id: row.id,
    employeeId: row.employeeId,
    incidentOn: row.incidentOn.toISOString().slice(0, 10),
    category: row.category,
    summary: row.summary,
    actionTaken: row.actionTaken ?? null,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
  }
}

export async function getDirectReports(ctx: AccessContext, id: string) {
  assertPermission(ctx, PERMISSIONS.HR_EMPLOYEE_VIEW)
  const employee = await loadAccessibleEmployee(ctx, id)
  const items = await listDirectReports(employee.organizationId, employee.id)
  const sensitive = canViewSensitive(ctx)
  return { items: items.map((row) => toEmployeeResource(row, sensitive)) }
}

export async function deactivateEmployee(ctx: AccessContext, id: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.HR_EMPLOYEE_DELETE)
  return changeEmployeeStatus(
    ctx,
    id,
    { status: EMPLOYMENT_STATUSES.TERMINATED, reason: 'Deactivated via HR' },
    meta,
  )
}

export async function deleteEmployee(ctx: AccessContext, id: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.HR_EMPLOYEE_DELETE)
  const employee = await loadAccessibleEmployee(ctx, id)
  if (employee.userId) {
    assertPermission(ctx, PERMISSIONS.USERS_DEACTIVATE)
    const user = await findUserById(employee.userId)
    if (user) await removeUser(ctx, employee.userId, meta)
  }

  const deleted = await softDeleteEmployee(employee.id, employee.organizationId, ctx.userId)
  if (!deleted) throw notFound('Employee was not found.')
  await insertHistory({
    organizationId: employee.organizationId,
    employeeId: employee.id,
    kind: HR_HISTORY_KINDS.STATUS,
    previousValue: employee.status,
    newValue: EMPLOYMENT_STATUSES.TERMINATED,
    effectiveAt: new Date(),
    reason: 'Employee deleted',
    changedBy: ctx.userId,
  })
  await recordAuditEvent({
    action: AUDIT_ACTIONS.HR_EMPLOYEE_DELETE,
    entityType: AUDIT_ENTITY_TYPES.EMPLOYEE,
    entityId: employee.id,
    actorUserId: ctx.userId,
    organizationId: employee.organizationId,
    branchId: employee.branchId,
    metadata: { userId: employee.userId ?? null },
    meta,
  })
  return toEmployeeResource(deleted, canViewSensitive(ctx))
}

export type { EmployeeRecord }
