import {
  DEFAULT_CURRENCY,
  DEFAULT_TAX_RATE,
  EXPENSE_STATUSES,
} from '../../constants/procurement.js'
import { PERMISSIONS } from '../../constants/permissions.js'
import {
  allocateProcurementNumber,
  ensureDefaultExpenseCategories,
  insertExpense,
  listExpenseCategories,
  listExpenses,
  softDeleteExpense,
  updateExpenseRecord,
  upsertExpenseCategory,
  type ExpenseRecord,
} from '../../repositories/procurement/procurement.repository.js'
import { findVehicleById } from '../../repositories/vehicles/vehicle.repository.js'
import type { AccessContext, RequestMeta } from '../../types/access.js'
import { addMoney, normalizeMoney, percentOfMoney } from '../../utils/money.js'
import { conflict, invalidField, notFound } from '../../utils/httpErrors.js'
import { resolvePagination, toPaginated } from '../../utils/pagination.js'
import { linkOperationalDocumentToAccounting } from '../accounting/operational-accounting.service.js'
import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES, recordAuditEvent } from '../audit/audit.service.js'
import { assertPermission, hasBranchAccess } from '../authorization/authorization.service.js'
import {
  canAccessProcurementRecord,
  isOrganizationWide,
  loadAccessibleExpense,
  resolveProcurementOrganization,
} from './procurement-access.js'
import { toExpenseResource } from './procurement.mapper.js'
import { requireActiveVendor } from './vendor.service.js'

type CreateExpenseBody = {
  organizationId?: string
  legalEntityId: string
  branchId: string
  categoryCode: string
  categoryName?: string
  receiptNumber?: string
  vendorId?: string
  vehicleId?: string
  contractId?: string
  employeeUserId?: string
  expenseByEmployeeId?: string
  expenseByName?: string
  currency?: string
  expenseDate: Date
  expiresOn?: Date
  description: string
  amount: string
  taxRatePercent?: string
  addVat?: boolean
  amountContainsVat?: boolean
  addToVehiclePnL?: boolean
  paymentStatus?: string
  paymentType?: string
  emirate?: string
  notes?: string
  attachmentKey?: string
  attachmentDataUrl?: string
  additionalAttachmentKeys?: string[]
  additionalAttachmentDataUrls?: string[]
}

function categoryCodeFromLabel(value: string) {
  return value
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40)
}

/**
 * When Add VAT is on: keep entered amount as-is, VAT = amount × 5/105,
 * total = amount + VAT (unless amount already contains VAT).
 */
function calcExpense(
  amount: string,
  taxRatePercent: string,
  options?: { addVat?: boolean; amountContainsVat?: boolean },
) {
  const normalizedAmount = normalizeMoney(amount)
  const rate = normalizeMoney(taxRatePercent)
  const addVat = options?.addVat !== false && Number(rate) > 0
  if (!addVat) {
    return {
      amount: normalizedAmount,
      taxRatePercent: '0.00',
      taxAmount: '0.00',
      totalAmount: normalizedAmount,
    }
  }
  if (options?.amountContainsVat) {
    const taxAmount = percentOfMoney(normalizedAmount, '4.761904') // ≈ 5/105 of gross
    return {
      amount: normalizedAmount,
      taxRatePercent: rate,
      taxAmount,
      totalAmount: normalizedAmount,
    }
  }
  const taxAmount = percentOfMoney(normalizedAmount, '4.761904')
  return {
    amount: normalizedAmount,
    taxRatePercent: rate,
    taxAmount,
    totalAmount: addMoney(normalizedAmount, taxAmount),
  }
}

function toDetail(expense: ExpenseRecord) {
  return toExpenseResource(expense)
}

async function emitSavedAccountingEvents(
  ctx: AccessContext,
  expense: ExpenseRecord,
  meta: RequestMeta,
) {
  await linkOperationalDocumentToAccounting(
    ctx,
    {
      organizationId: expense.organizationId,
      legalEntityId: expense.legalEntityId,
      branchId: expense.branchId,
      sourceModule: 'procurement',
      sourceType: 'EXPENSE',
      sourceId: expense.id,
      eventType: 'expense.posted',
      entityType: 'expense',
      amount: expense.totalAmount,
      currency: expense.currency,
      description: `Expense ${expense.documentNumber ?? expense.id} (${expense.categoryCode})`,
      accountingDate: expense.expenseDate ?? expense.postedAt ?? new Date(),
      idempotencyKey: `expense.posted:${expense.id}`,
      vendorId: expense.vendorId,
      contractId: expense.contractId,
      useBank: String(expense.paymentType ?? '').toUpperCase() !== 'CASH',
      extraPayload: {
        documentNumber: expense.documentNumber,
        categoryCode: expense.categoryCode,
        vehicleId: expense.vehicleId,
        vehicleOwnershipType: expense.vehicleOwnershipType,
      },
    },
    meta,
  )
}

export async function listExpenseCategoryDirectory(ctx: AccessContext, organizationId?: string) {
  assertPermission(ctx, PERMISSIONS.EXPENSE_VIEW)
  const orgId = resolveProcurementOrganization(ctx, organizationId)
  await ensureDefaultExpenseCategories(orgId)
  const rows = await listExpenseCategories(orgId)
  return rows.map((row) => ({
    id: String((row as { _id: { toString(): string } })._id),
    code: String((row as { code: string }).code),
    name: String((row as { name: string }).name),
  }))
}

export async function createExpenseCategory(
  ctx: AccessContext,
  body: { organizationId?: string; name: string; code?: string },
) {
  assertPermission(ctx, PERMISSIONS.EXPENSE_CREATE)
  const orgId = resolveProcurementOrganization(ctx, body.organizationId)
  const name = body.name.trim()
  const code = (body.code?.trim() || categoryCodeFromLabel(name)).toUpperCase()
  if (!code) throw invalidField('name', 'Enter a valid expense type.')
  return upsertExpenseCategory({ organizationId: orgId, code, name })
}

export async function listExpenseDirectory(ctx: AccessContext, query: Record<string, unknown>) {
  assertPermission(ctx, PERMISSIONS.EXPENSE_VIEW)
  const organizationId = resolveProcurementOrganization(ctx, query.organizationId as string | undefined)
  if (query.branchId && !hasBranchAccess(ctx, String(query.branchId), organizationId)) {
    throw notFound('Branch was not found.')
  }
  const orgWide = isOrganizationWide(ctx)
  const pagination = resolvePagination(query)
  const page = await listExpenses({
    organizationId,
    branchIds: orgWide ? undefined : [...ctx.branchIds],
    legalEntityIds: !orgWide && ctx.legalEntityIds.length > 0 ? [...ctx.legalEntityIds] : undefined,
    skip: pagination.skip,
    take: pagination.take,
    search: query.search as string | undefined,
    categoryCode: query.categoryCode ? String(query.categoryCode).toUpperCase() : undefined,
    vendorId: query.vendorId as string | undefined,
    vehicleId: query.vehicleId as string | undefined,
    contractId: query.contractId as string | undefined,
    branchId: query.branchId as string | undefined,
    expenseFrom: query.expenseFrom as Date | undefined,
    expenseTo: query.expenseTo as Date | undefined,
    sort: (query.sort as 'createdAt') ?? 'createdAt',
    order: (query.order as 'asc' | 'desc') ?? 'desc',
  })
  return toPaginated(page.items.map(toExpenseResource), pagination.page, pagination.limit, page.total)
}

export async function getExpense(ctx: AccessContext, id: string) {
  assertPermission(ctx, PERMISSIONS.EXPENSE_VIEW)
  return toDetail(await loadAccessibleExpense(ctx, id))
}

/** Save creates a final expense (no submit/approve workflow). */
export async function createExpenseDraft(ctx: AccessContext, body: CreateExpenseBody, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.EXPENSE_CREATE)
  const organizationId = resolveProcurementOrganization(ctx, body.organizationId)
  if (!hasBranchAccess(ctx, body.branchId, organizationId)) throw notFound('Branch was not found.')
  await ensureDefaultExpenseCategories(organizationId)
  const categoryLabel = (body.categoryName || body.categoryCode).trim()
  const categoryCode = categoryCodeFromLabel(body.categoryCode) || categoryCodeFromLabel(categoryLabel)
  if (!categoryCode) throw invalidField('categoryCode', 'Select or enter an expense type.')
  const category = await upsertExpenseCategory({
    organizationId,
    code: categoryCode,
    name: categoryLabel || categoryCode,
  })

  let vendorId: string | undefined
  let vendorName: string | undefined
  if (body.vendorId) {
    const vendor = await requireActiveVendor(ctx, body.vendorId)
    vendorId = vendor.id
    vendorName = vendor.name
  }

  let vehicleId: string | undefined
  let vehiclePlate: string | undefined
  let vehicleOwnershipType: string | undefined
  if (body.vehicleId) {
    const vehicle = await findVehicleById(body.vehicleId)
    if (!vehicle || !canAccessProcurementRecord(ctx, vehicle)) throw notFound('Vehicle was not found.')
    vehicleId = vehicle.id
    vehiclePlate = vehicle.plateNumber
    vehicleOwnershipType = vehicle.ownershipType
  }

  const money = calcExpense(body.amount, body.taxRatePercent ?? DEFAULT_TAX_RATE, {
    addVat: body.addVat,
    amountContainsVat: body.amountContainsVat,
  })
  const now = new Date()
  const documentNumber = await allocateProcurementNumber(organizationId, 'expense')
  const expense = await insertExpense({
    organizationId,
    legalEntityId: body.legalEntityId,
    branchId: body.branchId,
    documentNumber,
    receiptNumber: body.receiptNumber?.trim() || undefined,
    categoryCode: category.code,
    categoryName: category.name,
    vendorId,
    vendorName,
    vehicleId,
    vehiclePlate,
    vehicleOwnershipType,
    contractId: body.contractId,
    employeeUserId: body.employeeUserId,
    expenseByEmployeeId: body.expenseByEmployeeId,
    expenseByName: body.expenseByName?.trim() || undefined,
    currency: (body.currency ?? DEFAULT_CURRENCY).toUpperCase(),
    expenseDate: body.expenseDate,
    expiresOn: body.expiresOn,
    description: body.description.trim(),
    status: EXPENSE_STATUSES.POSTED,
    paymentStatus: body.paymentStatus?.toUpperCase(),
    paymentType: body.paymentType?.toUpperCase(),
    addVat: Boolean(body.addVat),
    amountContainsVat: Boolean(body.amountContainsVat),
    addToVehiclePnL: Boolean(body.addToVehiclePnL),
    emirate: body.emirate?.trim() || undefined,
    ...money,
    notes: body.notes,
    attachmentKey: body.attachmentKey?.trim() || undefined,
    attachmentDataUrl: body.attachmentDataUrl?.trim() || undefined,
    additionalAttachmentKeys: body.additionalAttachmentKeys ?? [],
    additionalAttachmentDataUrls: body.additionalAttachmentDataUrls ?? [],
    createdBy: ctx.userId,
    postedBy: ctx.userId,
    postedAt: now,
  })
  await emitSavedAccountingEvents(ctx, expense, meta)
  await recordAuditEvent({
    action: AUDIT_ACTIONS.EXPENSE_CREATE,
    entityType: AUDIT_ENTITY_TYPES.EXPENSE,
    entityId: expense.id,
    actorUserId: ctx.userId,
    organizationId: expense.organizationId,
    branchId: expense.branchId,
    metadata: { categoryCode: category.code, totalAmount: expense.totalAmount, documentNumber },
    meta,
  })
  return toDetail(expense)
}

export async function updateExpense(ctx: AccessContext, id: string, body: Partial<CreateExpenseBody>, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.EXPENSE_EDIT)
  const existing = await loadAccessibleExpense(ctx, id)
  const patch: Record<string, unknown> = {}
  if (body.categoryCode || body.categoryName) {
    const label = (body.categoryName || body.categoryCode || existing.categoryName || existing.categoryCode).trim()
    const code = categoryCodeFromLabel(body.categoryCode || label)
    const category = await upsertExpenseCategory({
      organizationId: existing.organizationId,
      code,
      name: label || code,
    })
    patch.categoryCode = category.code
    patch.categoryName = category.name
  }
  if (body.receiptNumber !== undefined) patch.receiptNumber = body.receiptNumber?.trim() || undefined
  if (body.description !== undefined) patch.description = body.description.trim()
  if (body.expenseDate) patch.expenseDate = body.expenseDate
  if (body.expiresOn !== undefined) patch.expiresOn = body.expiresOn
  if (body.notes !== undefined) patch.notes = body.notes
  if (body.attachmentKey !== undefined) {
    patch.attachmentKey = body.attachmentKey?.trim() || undefined
  }
  if (body.attachmentDataUrl !== undefined) {
    patch.attachmentDataUrl = body.attachmentDataUrl?.trim() || undefined
  }
  if (body.additionalAttachmentKeys !== undefined) {
    patch.additionalAttachmentKeys = body.additionalAttachmentKeys
  }
  if (body.additionalAttachmentDataUrls !== undefined) {
    patch.additionalAttachmentDataUrls = body.additionalAttachmentDataUrls
  }
  if (body.currency) patch.currency = body.currency.toUpperCase()
  if (body.contractId !== undefined) patch.contractId = body.contractId
  if (body.employeeUserId !== undefined) patch.employeeUserId = body.employeeUserId
  if (body.expenseByEmployeeId !== undefined) patch.expenseByEmployeeId = body.expenseByEmployeeId
  if (body.expenseByName !== undefined) patch.expenseByName = body.expenseByName?.trim() || undefined
  if (body.paymentStatus !== undefined) patch.paymentStatus = body.paymentStatus?.toUpperCase()
  if (body.paymentType !== undefined) patch.paymentType = body.paymentType?.toUpperCase()
  if (body.addVat !== undefined) patch.addVat = body.addVat
  if (body.amountContainsVat !== undefined) patch.amountContainsVat = body.amountContainsVat
  if (body.addToVehiclePnL !== undefined) patch.addToVehiclePnL = body.addToVehiclePnL
  if (body.emirate !== undefined) patch.emirate = body.emirate?.trim() || undefined
  if (body.vendorId) {
    const vendor = await requireActiveVendor(ctx, body.vendorId)
    patch.vendorId = vendor.id
    patch.vendorName = vendor.name
  }
  if (body.vehicleId) {
    const vehicle = await findVehicleById(body.vehicleId)
    if (!vehicle || !canAccessProcurementRecord(ctx, vehicle)) throw notFound('Vehicle was not found.')
    patch.vehicleId = vehicle.id
    patch.vehiclePlate = vehicle.plateNumber
    patch.vehicleOwnershipType = vehicle.ownershipType
  }
  if (body.amount || body.taxRatePercent || body.addVat !== undefined || body.amountContainsVat !== undefined) {
    Object.assign(
      patch,
      calcExpense(body.amount ?? existing.amount, body.taxRatePercent ?? existing.taxRatePercent, {
        addVat: body.addVat ?? existing.addVat,
        amountContainsVat: body.amountContainsVat ?? existing.amountContainsVat,
      }),
    )
  }
  if (!existing.documentNumber) {
    patch.documentNumber = await allocateProcurementNumber(existing.organizationId, 'expense')
  }
  if (existing.status !== EXPENSE_STATUSES.POSTED && existing.status !== EXPENSE_STATUSES.CANCELLED) {
    patch.status = EXPENSE_STATUSES.POSTED
    patch.postedBy = ctx.userId
    patch.postedAt = new Date()
  }
  const updated = await updateExpenseRecord(existing.id, patch)
  if (!updated) throw conflict('Expense could not be updated.')
  await recordAuditEvent({
    action: AUDIT_ACTIONS.EXPENSE_UPDATE,
    entityType: AUDIT_ENTITY_TYPES.EXPENSE,
    entityId: updated.id,
    actorUserId: ctx.userId,
    organizationId: updated.organizationId,
    branchId: updated.branchId,
    metadata: { fields: Object.keys(patch) },
    meta,
  })
  return toDetail(updated)
}

export async function deleteExpense(ctx: AccessContext, id: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.EXPENSE_DELETE)
  const existing = await loadAccessibleExpense(ctx, id)
  const deleted = await softDeleteExpense(existing.id, existing.organizationId, ctx.userId)
  if (!deleted) throw conflict('Expense could not be deleted.')
  await recordAuditEvent({
    action: AUDIT_ACTIONS.EXPENSE_DELETE,
    entityType: AUDIT_ENTITY_TYPES.EXPENSE,
    entityId: deleted.id,
    actorUserId: ctx.userId,
    organizationId: deleted.organizationId,
    branchId: deleted.branchId,
    metadata: { softDelete: true, documentNumber: deleted.documentNumber },
    meta,
  })
  return { id: deleted.id }
}
