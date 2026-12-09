import {
  employeeModuleAccessRoleCode,
  normalizeEmployeeModuleAccess,
  resolveEmployeeModulePermissions,
  type EmployeeAccessModuleKey,
} from '../../constants/employee-access-modules.js'
import { EMPLOYEE_CATEGORIES, type EmployeeCategory } from '../../constants/hr.js'
import { ROLES } from '../../constants/roles.js'
import {
  createRole,
  findRoleByOrganizationAndCode,
  updateCustomRolePermissions,
} from '../../repositories/roles/role.repository.js'
import {
  findUserById,
  updateUserAccess,
  updateUserRoles,
} from '../../repositories/users/user.repository.js'
import type { AccessContext } from '../../types/access.js'
import { forbiddenError, invalidField } from '../../utils/httpErrors.js'
import {
  assertCanAssignRole,
  assertCanGrantPermissions,
  assertCanManageRole,
  isPlatformOperator,
} from '../authorization/authorization.service.js'

/** Only platform operators (super admin) may create or change Admin employee accounts. */
export function assertEmployeeCategoryAssignable(
  ctx: AccessContext,
  nextCategory: EmployeeCategory,
  previousCategory?: EmployeeCategory,
): void {
  if (nextCategory === previousCategory) return
  if (
    (nextCategory === EMPLOYEE_CATEGORIES.ADMIN ||
      previousCategory === EMPLOYEE_CATEGORIES.ADMIN) &&
    !isPlatformOperator(ctx)
  ) {
    throw forbiddenError('Only a super admin can create or change Admin employee accounts.')
  }
}

export function parseEmployeeCategory(value: string | undefined, fallback: EmployeeCategory): EmployeeCategory {
  if (!value) return fallback
  const normalized = value.trim().toUpperCase()
  if (
    normalized === EMPLOYEE_CATEGORIES.DRIVER ||
    normalized === EMPLOYEE_CATEGORIES.STAFF ||
    normalized === EMPLOYEE_CATEGORIES.ADMIN
  ) {
    return normalized
  }
  throw invalidField('employeeCategory', 'Employee type must be driver, staff, or admin.')
}

export function loginRoleForEmployeeCategory(category: EmployeeCategory) {
  return category === EMPLOYEE_CATEGORIES.ADMIN ? ROLES.ADMIN : ROLES.USER
}

/**
 * Upserts the per-employee custom role that carries selected module permissions,
 * then attaches it to the linked login account (staff/driver only).
 */
export async function syncEmployeeLoginAccess(
  ctx: AccessContext,
  input: {
    organizationId: string
    employeeId: string
    userId: string
    category: EmployeeCategory
    moduleAccess: readonly string[]
  },
): Promise<EmployeeAccessModuleKey[]> {
  const user = await findUserById(input.userId)
  if (!user) throw invalidField('userId', 'Linked login account was not found.')
  assertCanManageRole(ctx, user.role)

  const modules =
    input.category === EMPLOYEE_CATEGORIES.ADMIN
      ? []
      : normalizeEmployeeModuleAccess(input.moduleAccess)
  const targetRole = loginRoleForEmployeeCategory(input.category)
  assertCanAssignRole(ctx, targetRole)

  const roleCode = employeeModuleAccessRoleCode(input.employeeId)
  const existingRole = await findRoleByOrganizationAndCode(input.organizationId, roleCode)
  let moduleRoleId: string | undefined

  if (input.category === EMPLOYEE_CATEGORIES.ADMIN) {
    // Org admins use the system ADMIN role; drop any prior employee module pack.
    const remainingRoleIds = user.roleIds.filter((id) => id !== existingRole?.id)
    await updateUserRoles(input.userId, { role: ROLES.ADMIN, roleIds: remainingRoleIds })
    if (!user.accessAllBranches) {
      await updateUserAccess(input.userId, {
        branchIds: user.branchIds,
        legalEntityIds: user.legalEntityIds,
        accessAllBranches: true,
      })
    }
    if (existingRole) {
      await updateCustomRolePermissions(existingRole.id, [])
    }
    return []
  }

  const permissionKeys = resolveEmployeeModulePermissions(modules)
  const previousKeys = existingRole?.permissionKeys ?? []
  const addedKeys = permissionKeys.filter((key) => !previousKeys.includes(key))
  assertCanGrantPermissions(ctx, addedKeys)

  if (existingRole) {
    const updated = await updateCustomRolePermissions(existingRole.id, permissionKeys)
    moduleRoleId = updated?.id ?? existingRole.id
  } else if (permissionKeys.length > 0) {
    const created = await createRole({
      organizationId: input.organizationId,
      code: roleCode,
      name: 'Employee module access',
      description: `Module visibility for employee ${input.employeeId}`,
      permissionKeys,
    })
    moduleRoleId = created.id
  }

  const nextRoleIds = [
    ...user.roleIds.filter((id) => id !== existingRole?.id && id !== moduleRoleId),
    ...(moduleRoleId ? [moduleRoleId] : []),
  ]

  await updateUserRoles(input.userId, { role: ROLES.USER, roleIds: nextRoleIds })
  if (user.accessAllBranches) {
    await updateUserAccess(input.userId, {
      branchIds: user.branchIds,
      legalEntityIds: user.legalEntityIds,
      accessAllBranches: false,
    })
  }

  return modules
}
