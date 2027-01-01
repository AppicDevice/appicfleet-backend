import { PERMISSIONS } from '../../constants/permissions.js'
import { toPublicEnum } from '../../constants/vehicles.js'
import {
  findInvoiceById,
  findPaymentById,
  listAllocationsByPayment,
  listReceipts,
} from '../../repositories/finance/finance.repository.js'
import type { AccessContext } from '../../types/access.js'
import { addMoney } from '../../utils/money.js'
import { notFound } from '../../utils/httpErrors.js'
import { resolvePagination, toPaginated } from '../../utils/pagination.js'
import { assertPermission, hasBranchAccess } from '../authorization/authorization.service.js'
import { DOC_STATUSES, type DocStatus } from '../../constants/finance.js'
import {
  isOrganizationWide,
  loadAccessibleReceipt,
  resolveFinanceOrganization,
} from './finance-access.js'
import { toReceiptResource } from './finance.mapper.js'

function idOf(value: unknown): string {
  if (value && typeof value === 'object' && 'toString' in value) return String(value)
  return String(value ?? '')
}

type ListQuery = {
  organizationId?: string
  search?: string
  status?: string
  branchId?: string
  customerId?: string
  paymentId?: string
  issuedFrom?: Date
  issuedTo?: Date
  order?: 'asc' | 'desc'
  page?: number
  pageSize?: number
  limit?: number
}

export async function listReceiptDirectory(ctx: AccessContext, query: ListQuery) {
  assertPermission(ctx, PERMISSIONS.RECEIPT_VIEW)
  const organizationId = resolveFinanceOrganization(ctx, query.organizationId)
  if (query.branchId && !hasBranchAccess(ctx, query.branchId, organizationId)) {
    throw notFound('Branch was not found.')
  }
  const orgWide = isOrganizationWide(ctx)
  const pagination = resolvePagination(query)
  const page = await listReceipts({
    organizationId,
    branchIds: orgWide ? undefined : [...ctx.branchIds],
    legalEntityIds: !orgWide && ctx.legalEntityIds.length > 0 ? [...ctx.legalEntityIds] : undefined,
    skip: pagination.skip,
    take: pagination.take,
    search: query.search,
    status: query.status ? (query.status.toUpperCase() as DocStatus) : undefined,
    branchId: query.branchId,
    customerId: query.customerId,
    paymentId: query.paymentId,
    issuedFrom: query.issuedFrom,
    issuedTo: query.issuedTo,
    order: query.order ?? 'desc',
  })
  void DOC_STATUSES
  return toPaginated(page.items.map(toReceiptResource), pagination.page, pagination.limit, page.total)
}

export async function getReceipt(ctx: AccessContext, id: string) {
  assertPermission(ctx, PERMISSIONS.RECEIPT_VIEW)
  const receipt = await loadAccessibleReceipt(ctx, id)
  const payment = await findPaymentById(receipt.paymentId)
  const allocations = payment ? await listAllocationsByPayment(payment.id) : []
  const allocationRows = await Promise.all(
    allocations.map(async (row) => {
      const invoice = await findInvoiceById(idOf(row.invoiceId))
      return {
        id: idOf(row._id),
        invoiceId: idOf(row.invoiceId),
        invoiceNumber: invoice?.documentNumber,
        amount: String(row.amount ?? '0.00'),
        remainingBalance: invoice?.outstandingAmount,
        createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : undefined,
      }
    }),
  )
  let remainingBalance = payment?.unallocatedAmount ?? '0.00'
  for (const row of allocationRows) {
    remainingBalance = addMoney(remainingBalance, row.remainingBalance ?? '0.00')
  }
  return {
    ...toReceiptResource(receipt),
    paymentNumber: payment?.paymentNumber,
    paymentDate: payment?.paymentDate.toISOString(),
    paymentStatus: payment ? toPublicEnum(payment.status) : undefined,
    allocatedAmount: payment?.allocatedAmount,
    unallocatedAmount: payment?.unallocatedAmount,
    remainingBalance,
    externalReference: payment?.externalReference,
    allocations: allocationRows,
  }
}
