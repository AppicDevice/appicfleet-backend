import {
  DEFAULT_CURRENCY,
  EXPENSE_PAYMENT_STATUSES,
  EXPENSE_STATUSES,
  MAINTENANCE_EXPENSE_CATEGORIES,
  VEHICLE_EXPENSE_CATEGORIES,
  WORK_ORDER_STATUSES,
} from '../../constants/procurement.js'
import { TAX_PRICING_MODES, TAX_SOURCE_TYPES } from '../../constants/tax.js'
import { DOC_STATUSES } from '../../constants/finance.js'
import { toPublicEnum } from '../../constants/vehicles.js'
import { PERMISSIONS } from '../../constants/permissions.js'
import {
  allocateProcurementNumber,
  ensureDefaultExpenseCategories,
  insertExpense,
  listExpenseCategories,
  listExpenses,
  listStatusEvents,
  recordStatusEvent,
  softDeleteExpense,
  updateExpenseRecord,
  upsertExpenseCategory,
  type ExpenseRecord,
} from '../../repositories/procurement/procurement.repository.js'
import { findVehicleById } from '../../repositories/vehicles/vehicle.repository.js'
import { Contract } from '../../models/contract.model.js'
import { Invoice } from '../../models/finance.model.js'
import { Expense, WorkOrder } from '../../models/procurement.model.js'
import { Fine } from '../../models/charges.model.js'
import { VehicleAssignment } from '../../models/vehicle-assignment.model.js'
import { FINE_STATUSES } from '../../constants/charges.js'
import type { AccessContext, RequestMeta } from '../../types/access.js'
import { addMoney, compareMoney, normalizeMoney, subtractMoney } from '../../utils/money.js'
import { conflict, invalidField, notFound } from '../../utils/httpErrors.js'
import { resolvePagination, toPaginated } from '../../utils/pagination.js'
import { linkOperationalDocumentToAccounting } from '../accounting/operational-accounting.service.js'
import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES, recordAuditEvent } from '../audit/audit.service.js'
import { assertPermission, hasBranchAccess } from '../authorization/authorization.service.js'
import { resolveApplicableTax } from '../tax/tax-engine.service.js'
import { calculateTaxLine } from '../tax/tax-calc.js'
import { isZeroTaxTreatment } from '../tax/tax-engine-rules.js'
import { recordTaxSnapshots } from '../tax/tax-transaction.service.js'
import {
  canAccessProcurementRecord,
  isOrganizationWide,
  loadAccessibleExpense,
  resolveProcurementOrganization,
} from './procurement-access.js'
import { toExpenseResource } from './procurement.mapper.js'
import { assertExpenseMutable, billPaymentStatus, canTransitionExpense } from './procurement-rules.js'
import { requireActiveVendor } from './vendor.service.js'

const VEHICLE_CATEGORY_SET = new Set<string>(VEHICLE_EXPENSE_CATEGORIES)
const MAINTENANCE_CATEGORY_SET = new Set<string>(MAINTENANCE_EXPENSE_CATEGORIES)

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
  taxCode?: string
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

function publicPaymentStatus(status?: string) {
  const value = String(status ?? EXPENSE_PAYMENT_STATUSES.UNPAID).toUpperCase()
  if (value === EXPENSE_PAYMENT_STATUSES.PENDING) return EXPENSE_PAYMENT_STATUSES.UNPAID
  return value
}

function intendedPaid(status?: string) {
  return String(status ?? '').toUpperCase() === EXPENSE_PAYMENT_STATUSES.PAID
}

/** Exclusive: VAT = rate% of net. Inclusive: extract VAT from gross. Uses the shared tax engine. */
function calcExpense(
  amount: string,
  taxRatePercent: string,
  options?: { amountContainsVat?: boolean },
) {
  const entered = normalizeMoney(amount)
  const line = calculateTaxLine({
    description: 'expense',
    quantity: 1,
    unitPrice: entered,
    taxRatePercent,
    pricingMode: options?.amountContainsVat ? TAX_PRICING_MODES.INCLUSIVE : TAX_PRICING_MODES.EXCLUSIVE,
  })
  return {
    amount: entered,
    taxableAmount: line.taxableAmount,
    taxRatePercent: line.taxRatePercent,
    taxAmount: line.taxAmount,
    totalAmount: line.lineTotal,
  }
}

async function resolveExpenseTax(input: {
  organizationId: string
  legalEntityId: string
  at: Date
  taxCode?: string
  taxRatePercent?: string
  addVat?: boolean
  amountContainsVat?: boolean
}) {
  const requested = (input.taxCode || (input.addVat === false ? 'EXEMPT' : 'STANDARD')).toUpperCase()
  const pricingMode = input.amountContainsVat ? TAX_PRICING_MODES.INCLUSIVE : TAX_PRICING_MODES.EXCLUSIVE
  const resolved = await resolveApplicableTax({
    organizationId: input.organizationId,
    legalEntityId: input.legalEntityId,
    at: input.at,
    taxCode: requested,
    pricingMode,
    vatApplicable: requested !== 'OUT_OF_SCOPE',
    transactionType: 'EXPENSE',
  })
  const rate = isZeroTaxTreatment(resolved.taxTreatment) ? '0.00' : resolved.taxRatePercent
  return {
    taxCode: resolved.taxCode,
    taxTreatment: resolved.taxTreatment,
    taxRatePercent: rate,
    pricingMode,
  }
}

function moneyFields(
  money: ReturnType<typeof calcExpense>,
  paymentStatus: string,
) {
  const paid = intendedPaid(paymentStatus)
  return {
    ...money,
    paymentStatus: publicPaymentStatus(paymentStatus),
    paidAmount: paid ? money.totalAmount : '0.00',
    outstandingAmount: paid ? '0.00' : money.totalAmount,
  }
}

async function toDetail(expense: ExpenseRecord) {
  const history = await listStatusEvents('expense', expense.id)
  return {
    ...toExpenseResource(expense),
    history: history.map((row) => ({
      id: String((row as { _id: { toString(): string } })._id),
      fromStatus: row.fromStatus ? toPublicEnum(String(row.fromStatus)) : undefined,
      toStatus: toPublicEnum(String(row.toStatus)),
      reason: row.reason ? String(row.reason) : undefined,
      createdAt: row.createdAt ? new Date(row.createdAt as Date).toISOString() : undefined,
    })),
  }
}

async function emitPostedAccounting(ctx: AccessContext, expense: ExpenseRecord, meta: RequestMeta) {
  const paidNow = intendedPaid(expense.paymentStatus)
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
      paymentMethod: expense.paymentType,
      taxAmount: expense.taxAmount,
      taxableAmount: expense.taxableAmount || subtractMoney(expense.totalAmount, expense.taxAmount, true),
      expenseCategory: expense.categoryCode,
      paymentStatus: paidNow ? 'PAID' : 'UNPAID',
      unpaid: !paidNow,
      extraPayload: {
        documentNumber: expense.documentNumber,
        categoryCode: expense.categoryCode,
        paymentStatus: expense.paymentStatus,
        vehicleId: expense.vehicleId,
        vehicleOwnershipType: expense.vehicleOwnershipType,
      },
    },
    meta,
  )
}

async function emitPaymentAccounting(
  ctx: AccessContext,
  expense: ExpenseRecord,
  amount: string,
  paymentType: string | undefined,
  paidAmountAfter: string,
  meta: RequestMeta,
) {
  await linkOperationalDocumentToAccounting(
    ctx,
    {
      organizationId: expense.organizationId,
      legalEntityId: expense.legalEntityId,
      branchId: expense.branchId,
      sourceModule: 'procurement',
      sourceType: 'EXPENSE_PAYMENT',
      sourceId: expense.id,
      eventType: 'expense.paid',
      entityType: 'expense',
      amount,
      currency: expense.currency,
      description: `Expense payment ${expense.documentNumber ?? expense.id}`,
      accountingDate: new Date(),
      idempotencyKey: `expense.paid:${expense.id}:${paidAmountAfter}`,
      vendorId: expense.vendorId,
      useBank: String(paymentType ?? expense.paymentType ?? '').toUpperCase() !== 'CASH',
      paymentMethod: paymentType ?? expense.paymentType,
    },
    meta,
  )
}

async function resolveVehicle(ctx: AccessContext, vehicleId?: string) {
  if (!vehicleId) return {}
  const vehicle = await findVehicleById(vehicleId)
  if (!vehicle || !canAccessProcurementRecord(ctx, vehicle)) throw notFound('Vehicle was not found.')
  return {
    vehicleId: vehicle.id,
    vehiclePlate: vehicle.plateNumber,
    vehicleOwnershipType: vehicle.ownershipType,
  }
}

function requireVehicleForCategory(categoryCode: string, vehicleId?: string) {
  if (VEHICLE_CATEGORY_SET.has(categoryCode) && !vehicleId) {
    throw invalidField('vehicleId', 'Select the vehicle this expense belongs to.')
  }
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
    status: query.status ? (String(query.status).toUpperCase() as ExpenseRecord['status']) : undefined,
    paymentStatus: query.paymentStatus ? String(query.paymentStatus).toUpperCase() : undefined,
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

  requireVehicleForCategory(category.code, body.vehicleId)
  const vehicle = await resolveVehicle(ctx, body.vehicleId)
  const tax = await resolveExpenseTax({
    organizationId,
    legalEntityId: body.legalEntityId,
    at: body.expenseDate,
    taxCode: body.taxCode,
    taxRatePercent: body.taxRatePercent,
    addVat: body.addVat,
    amountContainsVat: body.amountContainsVat,
  })
  const money = calcExpense(body.amount, tax.taxRatePercent, {
    amountContainsVat: Boolean(body.amountContainsVat) && compareMoney(tax.taxRatePercent, '0.00') > 0,
  })
  const paymentStatus = publicPaymentStatus(body.paymentStatus)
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
    ...vehicle,
    contractId: body.contractId,
    employeeUserId: body.employeeUserId,
    expenseByEmployeeId: body.expenseByEmployeeId,
    expenseByName: body.expenseByName?.trim() || undefined,
    currency: (body.currency ?? DEFAULT_CURRENCY).toUpperCase(),
    expenseDate: body.expenseDate,
    expiresOn: body.expiresOn,
    description: body.description.trim(),
    status: EXPENSE_STATUSES.DRAFT,
    paymentType: body.paymentType?.toUpperCase(),
    addVat: compareMoney(tax.taxRatePercent, '0.00') > 0,
    amountContainsVat: Boolean(body.amountContainsVat),
    addToVehiclePnL: Boolean(body.addToVehiclePnL || vehicle.vehicleId),
    emirate: body.emirate?.trim() || undefined,
    taxCode: tax.taxCode,
    taxTreatment: tax.taxTreatment,
    ...moneyFields(money, paymentStatus),
    postedAsPaid: false,
    notes: body.notes,
    attachmentKey: body.attachmentKey?.trim() || undefined,
    attachmentDataUrl: body.attachmentDataUrl?.trim() || undefined,
    additionalAttachmentKeys: body.additionalAttachmentKeys ?? [],
    additionalAttachmentDataUrls: body.additionalAttachmentDataUrls ?? [],
    createdBy: ctx.userId,
  })
  await recordStatusEvent({
    entityType: 'expense',
    entityId: expense.id,
    organizationId: expense.organizationId,
    branchId: expense.branchId,
    toStatus: EXPENSE_STATUSES.DRAFT,
    reason: 'created',
    actorUserId: ctx.userId,
  })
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
  try {
    assertExpenseMutable(existing.status)
  } catch (error) {
    throw conflict(error instanceof Error ? error.message : 'This expense cannot be edited.')
  }
  const patch: Record<string, unknown> = {}
  if (existing.status === EXPENSE_STATUSES.REJECTED) {
    patch.status = EXPENSE_STATUSES.DRAFT
    patch.rejectionReason = ''
  }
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
  if (body.attachmentKey !== undefined) patch.attachmentKey = body.attachmentKey?.trim() || undefined
  if (body.attachmentDataUrl !== undefined) patch.attachmentDataUrl = body.attachmentDataUrl?.trim() || undefined
  if (body.additionalAttachmentKeys !== undefined) patch.additionalAttachmentKeys = body.additionalAttachmentKeys
  if (body.additionalAttachmentDataUrls !== undefined) {
    patch.additionalAttachmentDataUrls = body.additionalAttachmentDataUrls
  }
  if (body.currency) patch.currency = body.currency.toUpperCase()
  if (body.contractId !== undefined) patch.contractId = body.contractId
  if (body.employeeUserId !== undefined) patch.employeeUserId = body.employeeUserId
  if (body.expenseByEmployeeId !== undefined) patch.expenseByEmployeeId = body.expenseByEmployeeId
  if (body.expenseByName !== undefined) patch.expenseByName = body.expenseByName?.trim() || undefined
  if (body.paymentStatus !== undefined) patch.paymentStatus = publicPaymentStatus(body.paymentStatus)
  if (body.paymentType !== undefined) patch.paymentType = body.paymentType?.toUpperCase()
  if (body.amountContainsVat !== undefined) patch.amountContainsVat = body.amountContainsVat
  if (body.addToVehiclePnL !== undefined) patch.addToVehiclePnL = body.addToVehiclePnL
  if (body.emirate !== undefined) patch.emirate = body.emirate?.trim() || undefined
  if (body.taxCode !== undefined) patch.taxCode = body.taxCode?.toUpperCase()
  if (body.vendorId) {
    const vendor = await requireActiveVendor(ctx, body.vendorId)
    patch.vendorId = vendor.id
    patch.vendorName = vendor.name
  }
  if (body.vehicleId !== undefined) {
    Object.assign(patch, body.vehicleId ? await resolveVehicle(ctx, body.vehicleId) : { vehicleId: undefined })
  }
  const nextCategory = String(patch.categoryCode ?? existing.categoryCode)
  const nextVehicleId = (patch.vehicleId as string | undefined) ?? existing.vehicleId
  requireVehicleForCategory(nextCategory, nextVehicleId)
  if (
    body.amount ||
    body.taxRatePercent ||
    body.taxCode !== undefined ||
    body.addVat !== undefined ||
    body.amountContainsVat !== undefined
  ) {
    const tax = await resolveExpenseTax({
      organizationId: existing.organizationId,
      legalEntityId: existing.legalEntityId,
      at: (body.expenseDate ?? existing.expenseDate) as Date,
      taxCode: (body.taxCode ?? existing.taxCode) as string | undefined,
      taxRatePercent: body.taxRatePercent ?? existing.taxRatePercent,
      addVat: body.addVat ?? existing.addVat,
      amountContainsVat: body.amountContainsVat ?? existing.amountContainsVat,
    })
    const money = calcExpense(body.amount ?? existing.amount, tax.taxRatePercent, {
      amountContainsVat:
        Boolean(body.amountContainsVat ?? existing.amountContainsVat) &&
        compareMoney(tax.taxRatePercent, '0.00') > 0,
    })
    Object.assign(patch, moneyFields(money, String(patch.paymentStatus ?? existing.paymentStatus)), {
      taxCode: tax.taxCode,
      taxTreatment: tax.taxTreatment,
      addVat: compareMoney(tax.taxRatePercent, '0.00') > 0,
    })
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

async function moveExpense(
  ctx: AccessContext,
  id: string,
  toStatus: ExpenseRecord['status'],
  permission: (typeof PERMISSIONS)[keyof typeof PERMISSIONS],
  patch: Record<string, unknown>,
  reason: string,
  auditAction: string,
  meta: RequestMeta,
) {
  assertPermission(ctx, permission)
  const existing = await loadAccessibleExpense(ctx, id)
  if (!canTransitionExpense(existing.status, toStatus)) {
    throw invalidField(
      'status',
      `An expense cannot move from ${toPublicEnum(existing.status)} to ${toPublicEnum(toStatus)}`,
    )
  }
  const updated = await updateExpenseRecord(existing.id, { ...patch, status: toStatus })
  if (!updated) throw conflict('Expense could not be updated.')
  await recordStatusEvent({
    entityType: 'expense',
    entityId: updated.id,
    organizationId: updated.organizationId,
    branchId: updated.branchId,
    fromStatus: existing.status,
    toStatus,
    reason,
    actorUserId: ctx.userId,
  })
  await recordAuditEvent({
    action: auditAction,
    entityType: AUDIT_ENTITY_TYPES.EXPENSE,
    entityId: updated.id,
    actorUserId: ctx.userId,
    organizationId: updated.organizationId,
    branchId: updated.branchId,
    metadata: { fromStatus: existing.status, toStatus, reason },
    meta,
  })
  return updated
}

export async function submitExpense(ctx: AccessContext, id: string, meta: RequestMeta) {
  const submitted = await moveExpense(
    ctx,
    id,
    EXPENSE_STATUSES.SUBMITTED,
    PERMISSIONS.EXPENSE_SUBMIT,
    { submittedBy: ctx.userId, submittedAt: new Date() },
    'submitted',
    AUDIT_ACTIONS.EXPENSE_SUBMIT,
    meta,
  )
  return toDetail(submitted)
}

export async function approveExpense(ctx: AccessContext, id: string, meta: RequestMeta) {
  const approved = await moveExpense(
    ctx,
    id,
    EXPENSE_STATUSES.APPROVED,
    PERMISSIONS.EXPENSE_APPROVE,
    { approvedBy: ctx.userId, approvedAt: new Date() },
    'approved',
    AUDIT_ACTIONS.EXPENSE_APPROVE,
    meta,
  )
  return toDetail(approved)
}

export async function rejectExpense(ctx: AccessContext, id: string, reason: string, meta: RequestMeta) {
  const rejected = await moveExpense(
    ctx,
    id,
    EXPENSE_STATUSES.REJECTED,
    PERMISSIONS.EXPENSE_APPROVE,
    { rejectedBy: ctx.userId, rejectedAt: new Date(), rejectionReason: reason },
    reason,
    AUDIT_ACTIONS.EXPENSE_CANCEL,
    meta,
  )
  return toDetail(rejected)
}

export async function postExpense(ctx: AccessContext, id: string, meta: RequestMeta) {
  const existing = await loadAccessibleExpense(ctx, id)
  const paidNow = intendedPaid(existing.paymentStatus)
  const posted = await moveExpense(
    ctx,
    id,
    EXPENSE_STATUSES.POSTED,
    PERMISSIONS.EXPENSE_POST,
    {
      postedBy: ctx.userId,
      postedAt: new Date(),
      postedAsPaid: paidNow,
      paidAmount: paidNow ? existing.totalAmount : '0.00',
      outstandingAmount: paidNow ? '0.00' : existing.totalAmount,
      paymentStatus: paidNow ? EXPENSE_PAYMENT_STATUSES.PAID : EXPENSE_PAYMENT_STATUSES.UNPAID,
    },
    'posted',
    AUDIT_ACTIONS.EXPENSE_POST,
    meta,
  )
  await emitPostedAccounting(ctx, posted, meta)
  const taxCode = posted.taxCode || (posted.addVat ? 'STANDARD' : 'EXEMPT')
  const taxTreatment =
    posted.taxTreatment ||
    (taxCode === 'ZERO_RATED' ? 'ZERO_RATED' : taxCode === 'EXEMPT' ? 'EXEMPT' : taxCode === 'OUT_OF_SCOPE' ? 'OUT_OF_SCOPE' : 'STANDARD_RATED')
  await recordTaxSnapshots({
    organizationId: posted.organizationId,
    legalEntityId: posted.legalEntityId,
    branchId: posted.branchId,
    sourceType: TAX_SOURCE_TYPES.EXPENSE,
    sourceId: posted.id,
    documentNumber: posted.documentNumber,
    customerDisplayName: posted.vendorName,
    transactionDate: posted.expenseDate ?? posted.postedAt ?? new Date(),
    currency: posted.currency,
    actorUserId: ctx.userId,
    lines: [
      {
        taxCode,
        taxTreatment,
        taxRatePercent: posted.taxRatePercent ?? '0.00',
        taxableAmount: posted.taxableAmount || subtractMoney(posted.totalAmount, posted.taxAmount, true),
        taxAmount: posted.taxAmount,
        grossAmount: posted.totalAmount,
        pricingMode: posted.amountContainsVat ? TAX_PRICING_MODES.INCLUSIVE : TAX_PRICING_MODES.EXCLUSIVE,
      },
    ],
  })
  return toDetail(posted)
}

export async function payExpense(
  ctx: AccessContext,
  id: string,
  body: { amount: string; paymentType?: string },
  meta: RequestMeta,
) {
  assertPermission(ctx, PERMISSIONS.EXPENSE_POST)
  const existing = await loadAccessibleExpense(ctx, id)
  if (existing.status !== EXPENSE_STATUSES.POSTED) {
    throw conflict('Only posted expenses can be paid.')
  }
  if (existing.postedAsPaid) throw conflict('This expense was already paid when it was posted.')
  const outstanding = existing.outstandingAmount || existing.totalAmount
  const amount = normalizeMoney(body.amount)
  if (compareMoney(amount, '0.00') <= 0) throw invalidField('amount', 'Enter a payment amount.')
  if (compareMoney(amount, outstanding) > 0) {
    throw invalidField('amount', 'Payment cannot exceed the outstanding amount.')
  }
  const paidAmount = addMoney(existing.paidAmount || '0.00', amount)
  const outstandingAmount = subtractMoney(existing.totalAmount, paidAmount)
  const paymentStatus = billPaymentStatus(existing.totalAmount, paidAmount)
  const updated = await updateExpenseRecord(existing.id, {
    paidAmount,
    outstandingAmount,
    paymentStatus,
    paymentType: body.paymentType?.toUpperCase() || existing.paymentType,
  })
  if (!updated) throw conflict('Expense payment could not be saved.')
  await emitPaymentAccounting(ctx, updated, amount, body.paymentType, paidAmount, meta)
  await recordAuditEvent({
    action: AUDIT_ACTIONS.EXPENSE_UPDATE,
    entityType: AUDIT_ENTITY_TYPES.EXPENSE,
    entityId: updated.id,
    actorUserId: ctx.userId,
    organizationId: updated.organizationId,
    branchId: updated.branchId,
    metadata: { payment: amount, paymentStatus },
    meta,
  })
  return toDetail(updated)
}

export async function deleteExpense(ctx: AccessContext, id: string, meta: RequestMeta) {
  assertPermission(ctx, PERMISSIONS.EXPENSE_DELETE)
  const existing = await loadAccessibleExpense(ctx, id)
  if (existing.status === EXPENSE_STATUSES.POSTED) {
    throw conflict('Posted expenses cannot be deleted.')
  }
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

export async function getVehicleExpenseSummary(ctx: AccessContext, vehicleId: string) {
  assertPermission(ctx, PERMISSIONS.EXPENSE_VIEW)
  const vehicle = await findVehicleById(vehicleId)
  if (!vehicle || !canAccessProcurementRecord(ctx, vehicle)) throw notFound('Vehicle was not found.')

  const rows = await Expense.find({
    organizationId: vehicle.organizationId,
    vehicleId: vehicle.id,
    deletedAt: null,
    status: EXPENSE_STATUSES.POSTED,
  }).lean()

  let total = '0.00'
  let fuel = '0.00'
  let maintenance = '0.00'
  let insurance = '0.00'
  let repairs = '0.00'
  const postedWorkOrderIds = new Set<string>()
  const byCategory = new Map<string, string>()
  const byMonth = new Map<string, string>()
  for (const row of rows) {
    const amount = normalizeMoney(String(row.totalAmount ?? '0.00'))
    total = addMoney(total, amount)
    const category = String(row.categoryCode ?? 'OTHER')
    byCategory.set(category, addMoney(byCategory.get(category) ?? '0.00', amount))
    if (category === 'FUEL') fuel = addMoney(fuel, amount)
    if (category === 'INSURANCE') insurance = addMoney(insurance, amount)
    if (category === 'REPAIRS') repairs = addMoney(repairs, amount)
    if (MAINTENANCE_CATEGORY_SET.has(category)) maintenance = addMoney(maintenance, amount)
    if (row.workOrderId) postedWorkOrderIds.add(String(row.workOrderId))
    const date = row.expenseDate as Date
    const month = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`
    byMonth.set(month, addMoney(byMonth.get(month) ?? '0.00', amount))
  }

  const workOrders = await WorkOrder.find({
    organizationId: vehicle.organizationId,
    vehicleId: vehicle.id,
    status: WORK_ORDER_STATUSES.COMPLETED,
  })
    .select('_id actualCost estimatedCost')
    .lean()
  let workOrderCost = '0.00'
  for (const row of workOrders) {
    if (postedWorkOrderIds.has(String(row._id))) continue
    workOrderCost = addMoney(workOrderCost, normalizeMoney(String(row.actualCost ?? row.estimatedCost ?? '0.00')))
  }

  const fines = await Fine.find({
    organizationId: vehicle.organizationId,
    vehicleId: vehicle.id,
    status: { $nin: [FINE_STATUSES.WAIVED, FINE_STATUSES.CANCELLED] },
  })
    .select('amount status collectedAmount')
    .lean()
  let fineCost = '0.00'
  for (const row of fines) {
    const amount = normalizeMoney(String(row.amount ?? '0.00'))
    if (row.status === FINE_STATUSES.RECOVERED || row.status === FINE_STATUSES.FULLY_RECOVERED) continue
    const collected = normalizeMoney(String(row.collectedAmount ?? '0.00'))
    fineCost = addMoney(fineCost, subtractMoney(amount, collected, true))
  }

  const vehicleAssignments = await VehicleAssignment.find({
    organizationId: vehicle.organizationId,
    vehicleId: vehicle.id,
    contractId: { $ne: null },
  })
    .select('contractId startsAt endsAt returnAt closedAt assignmentType')
    .lean()
  const contractIds = [
    ...new Set(
      vehicleAssignments
        .filter((row) => row.assignmentType !== 'HOLD')
        .map((row) => String(row.contractId)),
    ),
  ]
  let revenue = '0.00'
  if (contractIds.length > 0) {
    const [allAssignments, invoices] = await Promise.all([
      VehicleAssignment.find({
        organizationId: vehicle.organizationId,
        contractId: { $in: contractIds },
      })
        .select('contractId vehicleId startsAt endsAt returnAt closedAt assignmentType')
        .lean(),
      Invoice.find({
        organizationId: vehicle.organizationId,
        contractId: { $in: contractIds },
        status: DOC_STATUSES.POSTED,
      })
        .select('contractId totalAmount')
        .lean(),
    ])
    const duration = (row: { startsAt: Date; endsAt: Date; returnAt?: Date; closedAt?: Date }) => {
      const end = row.returnAt ?? row.closedAt ?? row.endsAt
      return Math.max(0, new Date(end).getTime() - new Date(row.startsAt).getTime())
    }
    const invoicesByContract = new Map<string, string>()
    for (const invoice of invoices) {
      const key = String(invoice.contractId)
      invoicesByContract.set(
        key,
        addMoney(invoicesByContract.get(key) ?? '0.00', normalizeMoney(String(invoice.totalAmount ?? '0.00'))),
      )
    }
    for (const contractId of contractIds) {
      const contractAssignments = allAssignments.filter(
        (row) => String(row.contractId) === contractId && row.assignmentType !== 'HOLD',
      )
      const totalMs = contractAssignments.reduce((sum, row) => sum + duration(row), 0)
      const vehicleMs = contractAssignments
        .filter((row) => String(row.vehicleId) === vehicle.id)
        .reduce((sum, row) => sum + duration(row), 0)
      const billed = invoicesByContract.get(contractId) ?? '0.00'
      if (totalMs <= 0) continue
      const share = (Number(billed) * vehicleMs) / totalMs
      revenue = addMoney(revenue, normalizeMoney(share.toFixed(2)))
    }
  } else {
    const contracts = await Contract.find({
      organizationId: vehicle.organizationId,
      currentVehicleId: vehicle.id,
      deletedAt: null,
    })
      .select('_id')
      .lean()
    if (contracts.length > 0) {
      const invoices = await Invoice.find({
        organizationId: vehicle.organizationId,
        contractId: { $in: contracts.map((row) => row._id) },
        status: DOC_STATUSES.POSTED,
      })
        .select('totalAmount')
        .lean()
      revenue = invoices.reduce((sum, row) => addMoney(sum, normalizeMoney(String(row.totalAmount ?? '0.00'))), '0.00')
    }
  }

  const costs = addMoney(addMoney(total, workOrderCost), fineCost)
  const mileageKm = Number(vehicle.mileageKm ?? 0)
  const costPerKm = mileageKm > 0 ? (Number(costs) / mileageKm).toFixed(4) : null

  return {
    vehicleId: vehicle.id,
    plateNumber: vehicle.plateNumber,
    totalExpenses: costs,
    fuelCost: fuel,
    maintenanceCost: addMoney(maintenance, workOrderCost),
    insuranceCost: insurance,
    repairCost: repairs,
    fineCost,
    workOrderCost,
    byCategory: [...byCategory.entries()].map(([categoryCode, amount]) => ({ categoryCode, amount })),
    byMonth: [...byMonth.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([month, amount]) => ({ month, amount })),
    mileageKm,
    costPerKm,
    revenue,
    profitability: subtractMoney(revenue, costs, true),
  }
}
