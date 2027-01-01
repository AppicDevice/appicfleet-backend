import { PAYROLL_FORMULA_STATUSES } from '../../constants/payroll.js'
import { PERMISSIONS } from '../../constants/permissions.js'
import {
  findPayrollFormula,
  upsertPayrollFormula,
} from '../../repositories/payroll/payroll.repository.js'
import type { AccessContext, RequestMeta } from '../../types/access.js'
import { conflict, invalidField } from '../../utils/httpErrors.js'
import { isMoneyString, normalizeMoney } from '../../utils/money.js'
import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES, recordAuditEvent } from '../audit/audit.service.js'
import { assertPermission } from '../authorization/authorization.service.js'
import { requirePayrollOrganization } from './payroll-access.js'

function mapFormula(row: NonNullable<Awaited<ReturnType<typeof findPayrollFormula>>> | Record<string, unknown>) {
  return {
    ...row,
    status: String(row.status ?? PAYROLL_FORMULA_STATUSES.DRAFT).toLowerCase(),
  }
}

export async function getPayrollFormulaService(ctx: AccessContext, organizationId?: string) {
  assertPermission(ctx, PERMISSIONS.PAYROLL_VIEW)
  const orgId = await requirePayrollOrganization(ctx, organizationId)
  const row =
    (await findPayrollFormula(orgId)) ?? {
      organizationId: orgId,
      unpaidLeaveDivisor: '30',
      dailyRateBasis: 'BASIC',
      eosSalaryBasis: 'BASIC',
      status: PAYROLL_FORMULA_STATUSES.DRAFT,
    }
  return mapFormula(row)
}

export async function savePayrollFormulaService(
  ctx: AccessContext,
  body: Record<string, unknown>,
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.PAYROLL_COMPENSATION_MANAGE)
  const organizationId = await requirePayrollOrganization(ctx, body.organizationId as string | undefined)
  const unpaidLeaveDivisor = String(body.unpaidLeaveDivisor ?? '30').trim()
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(unpaidLeaveDivisor) || Number(unpaidLeaveDivisor) <= 0) {
    throw invalidField('unpaidLeaveDivisor', 'Enter a positive day divisor.')
  }
  const patch: Record<string, unknown> = {
    unpaidLeaveDivisor,
    dailyRateBasis: String(body.dailyRateBasis ?? 'BASIC').toUpperCase() === 'GROSS' ? 'GROSS' : 'BASIC',
    eosSalaryBasis: String(body.eosSalaryBasis ?? 'BASIC').toUpperCase() === 'GROSS' ? 'GROSS' : 'BASIC',
    status: PAYROLL_FORMULA_STATUSES.DRAFT,
    hrApprovedBy: null,
    hrApprovedAt: null,
    legalApprovedBy: null,
    legalApprovedAt: null,
    financeApprovedBy: null,
    financeApprovedAt: null,
    approvedBy: null,
    approvedAt: null,
    updatedBy: ctx.userId,
  }
  if (body.eosDaysPerYear !== undefined && String(body.eosDaysPerYear).trim()) {
    if (!isMoneyString(String(body.eosDaysPerYear))) {
      throw invalidField('eosDaysPerYear', 'Enter end-of-service days per year.')
    }
    patch.eosDaysPerYear = normalizeMoney(String(body.eosDaysPerYear))
  }
  if (body.eosMaxDays !== undefined && String(body.eosMaxDays).trim()) {
    if (!isMoneyString(String(body.eosMaxDays))) {
      throw invalidField('eosMaxDays', 'Enter a maximum end-of-service day cap.')
    }
    patch.eosMaxDays = normalizeMoney(String(body.eosMaxDays))
  }
  await upsertPayrollFormula(organizationId, patch)
  await recordAuditEvent({
    action: AUDIT_ACTIONS.PAYROLL_COMPENSATION_CHANGED,
    entityType: AUDIT_ENTITY_TYPES.SALARY_COMPONENT,
    entityId: organizationId,
    actorUserId: ctx.userId,
    organizationId,
    metadata: { formula: true },
    meta,
  })
  const saved = await findPayrollFormula(organizationId)
  return mapFormula(saved ?? { organizationId, status: PAYROLL_FORMULA_STATUSES.DRAFT })
}

async function stampFormulaApproval(
  ctx: AccessContext,
  organizationId: string | undefined,
  stage: 'hr' | 'legal' | 'finance',
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.PAYROLL_APPROVE)
  const orgId = await requirePayrollOrganization(ctx, organizationId)
  const existing = await findPayrollFormula(orgId)
  if (!existing) throw conflict('Save payroll formulas before approval.')
  const now = new Date()
  const patch: Record<string, unknown> = { updatedBy: ctx.userId }
  if (stage === 'hr') {
    patch.hrApprovedBy = ctx.userId
    patch.hrApprovedAt = now
  } else if (stage === 'legal') {
    patch.legalApprovedBy = ctx.userId
    patch.legalApprovedAt = now
  } else {
    patch.financeApprovedBy = ctx.userId
    patch.financeApprovedAt = now
  }
  const hr = stage === 'hr' || Boolean(existing.hrApprovedAt)
  const legal = stage === 'legal' || Boolean(existing.legalApprovedAt)
  const finance = stage === 'finance' || Boolean(existing.financeApprovedAt)
  if (hr && legal && finance) {
    patch.status = PAYROLL_FORMULA_STATUSES.APPROVED
    patch.approvedBy = ctx.userId
    patch.approvedAt = now
  }
  await upsertPayrollFormula(orgId, patch)
  await recordAuditEvent({
    action: AUDIT_ACTIONS.PAYROLL_COMPENSATION_CHANGED,
    entityType: AUDIT_ENTITY_TYPES.SALARY_COMPONENT,
    entityId: orgId,
    actorUserId: ctx.userId,
    organizationId: orgId,
    metadata: { formulaApproved: stage, complete: hr && legal && finance },
    meta,
  })
  const saved = await findPayrollFormula(orgId)
  return mapFormula(saved ?? { organizationId: orgId, status: PAYROLL_FORMULA_STATUSES.DRAFT })
}

export async function approvePayrollFormulaHrService(
  ctx: AccessContext,
  organizationId: string | undefined,
  meta: RequestMeta,
) {
  return stampFormulaApproval(ctx, organizationId, 'hr', meta)
}

export async function approvePayrollFormulaLegalService(
  ctx: AccessContext,
  organizationId: string | undefined,
  meta: RequestMeta,
) {
  return stampFormulaApproval(ctx, organizationId, 'legal', meta)
}

export async function approvePayrollFormulaService(
  ctx: AccessContext,
  organizationId: string | undefined,
  meta: RequestMeta,
) {
  return stampFormulaApproval(ctx, organizationId, 'finance', meta)
}
