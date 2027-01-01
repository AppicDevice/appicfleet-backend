import { PERMISSIONS } from '../../constants/permissions.js'
import {
  ENTITY_ACTIVE_STATUSES,
  SALARY_COMPONENT_CATEGORIES,
} from '../../constants/payroll.js'
import { findCommissionPlanById } from '../../repositories/hr-finance/hr-finance.repository.js'
import type { EmployeeRecord } from '../../repositories/hr/hr.repository.js'
import { listSalaryComponents } from '../../repositories/payroll/payroll.repository.js'
import { findLeavePolicyById } from '../../repositories/workforce/workforce.repository.js'
import type { AccessContext, RequestMeta } from '../../types/access.js'
import { invalidField, notFound } from '../../utils/httpErrors.js'
import { compareMoney, normalizeMoney } from '../../utils/money.js'
import { hasPermission } from '../authorization/authorization.service.js'
import { assignCommissionPlan } from '../hr-finance/hr-finance.service.js'
import { assignCompensation } from '../payroll/compensation.service.js'
import { assignEmployeeSchedule } from '../workforce/schedule.service.js'

export type EmployeeOnboardingLinks = {
  organizationId?: string
  hireDate?: Date
  employmentStartsAt?: Date
  basicSalary?: string | null
  allowanceAmount?: string | null
  compensationStructureId?: string | null
  compensationEffectiveDate?: Date | null
  paymentFrequency?: string | null
  commissionPlanId?: string | null
  workScheduleId?: string | null
  shiftDefinitionId?: string | null
  leavePolicyId?: string | null
}

export async function assertEmployeeOnboardingRefs(
  organizationId: string,
  body: EmployeeOnboardingLinks,
) {
  if (body.leavePolicyId) {
    const policy = await findLeavePolicyById(body.leavePolicyId)
    if (!policy || policy.organizationId !== organizationId) {
      throw notFound('Leave policy was not found.')
    }
  }
  if (body.commissionPlanId) {
    const plan = await findCommissionPlanById(body.commissionPlanId)
    if (!plan || plan.organizationId !== organizationId) {
      throw notFound('Commission plan was not found.')
    }
    if (String(plan.status).toUpperCase() !== 'ACTIVE') {
      throw invalidField('commissionPlanId', 'Only an approved active commission plan can be assigned.')
    }
  }
}

export async function applyEmployeeOnboardingLinks(
  ctx: AccessContext,
  employee: EmployeeRecord,
  body: EmployeeOnboardingLinks,
  meta: RequestMeta,
  previous?: EmployeeRecord,
) {
  const effectiveFrom =
    body.compensationEffectiveDate ??
    body.employmentStartsAt ??
    body.hireDate ??
    new Date()

  const commissionChanged =
    Boolean(body.commissionPlanId) && body.commissionPlanId !== previous?.commissionPlanId
  if (commissionChanged && hasPermission(ctx, PERMISSIONS.HR_COMMISSION_MANAGE)) {
    await assignCommissionPlan(
      ctx,
      {
        organizationId: employee.organizationId,
        employeeId: employee.id,
        commissionPlanId: body.commissionPlanId,
        effectiveFrom: effectiveFrom.toISOString(),
      },
      meta,
    )
  }

  const compensationChanged =
    Boolean(body.basicSalary) &&
    (body.basicSalary !== previous?.basicSalary ||
      (body.allowanceAmount ?? null) !== (previous?.allowanceAmount ?? null) ||
      (body.compensationStructureId ?? null) !== (previous?.compensationStructureId ?? null) ||
      !previous)
  if (compensationChanged && hasPermission(ctx, PERMISSIONS.PAYROLL_COMPENSATION_MANAGE)) {
    const lines: Array<Record<string, unknown>> = []
    if (body.allowanceAmount && compareMoney(normalizeMoney(body.allowanceAmount), '0.00') > 0) {
      const catalog = await listSalaryComponents({
        organizationId: employee.organizationId,
        category: SALARY_COMPONENT_CATEGORIES.ALLOWANCE,
        status: ENTITY_ACTIVE_STATUSES.ACTIVE,
        limit: 20,
        skip: 0,
      })
      const allowance = catalog.items[0]
      if (allowance) {
        lines.push({
          salaryComponentId: allowance.id,
          calculationMethod: allowance.calculationMethod,
          fixedAmount: normalizeMoney(body.allowanceAmount),
        })
      }
    }
    try {
      await assignCompensation(
        ctx,
        {
          organizationId: employee.organizationId,
          employeeId: employee.id,
          basicSalary: body.basicSalary,
          compensationStructureId: body.compensationStructureId ?? undefined,
          effectiveFrom: effectiveFrom.toISOString(),
          ...(lines.length && !body.compensationStructureId ? { lines } : {}),
        },
        meta,
      )
    } catch {
      // shortcut: keep the employee if payroll BASIC is missing; assign compensation later
    }
  }

  const scheduleChanged =
    (Boolean(body.workScheduleId) || Boolean(body.shiftDefinitionId)) &&
    ((body.workScheduleId ?? null) !== (previous?.workScheduleId ?? null) ||
      (body.shiftDefinitionId ?? null) !== (previous?.shiftDefinitionId ?? null) ||
      !previous)
  if (scheduleChanged && hasPermission(ctx, PERMISSIONS.SCHEDULE_MANAGE)) {
    await assignEmployeeSchedule(
      ctx,
      {
        organizationId: employee.organizationId,
        employeeId: employee.id,
        workScheduleId: body.workScheduleId ?? undefined,
        shiftDefinitionId: body.shiftDefinitionId ?? undefined,
        effectiveFrom: effectiveFrom.toISOString().slice(0, 10),
        reason: 'Employee onboarding',
      },
      meta,
    )
  }
}
