import { DOC_STATUSES, INVOICE_LINE_SOURCES } from '../../constants/finance.js'
import {
  findFineById,
  findRecoveryByChargeId,
  findTollById,
  recordChargeStatusEvent,
  updateFine,
  updateToll,
} from '../../repositories/charges/charges.repository.js'
import { findInvoiceById, listInvoiceLines } from '../../repositories/finance/finance.repository.js'
import { normalizeMoney } from '../../utils/money.js'
import { recoveryCollectionStatus } from './charges-rules.js'

/**
 * Map posted recovery invoices onto fine/toll collection status.
 * Fully recovered only when invoice outstanding is zero and money was collected.
 */
export async function syncChargeRecoveryFromInvoice(invoiceId: string) {
  const invoice = await findInvoiceById(invoiceId)
  if (!invoice) return
  const lines = await listInvoiceLines(invoiceId)
  for (const line of lines) {
    if (line.sourceType !== INVOICE_LINE_SOURCES.CONTRACT_CHARGE || !line.sourceId) continue
    const recovery = await findRecoveryByChargeId(line.sourceId)
    if (!recovery) continue
    const sourceId = String(recovery.sourceId)
    const sourceKind = String(recovery.sourceKind)
    if (invoice.status === DOC_STATUSES.VOIDED) {
      await applySourceCollection(sourceKind, sourceId, {
        invoiceId: null,
        collectedAmount: '0.00',
        outstandingAmount: String(recovery.recoveryAmount),
        status: 'CHARGED',
      })
      continue
    }
    if (invoice.status !== DOC_STATUSES.POSTED) continue
    const collectedAmount = normalizeMoney(invoice.paidAmount)
    const outstandingAmount = normalizeMoney(invoice.outstandingAmount)
    await applySourceCollection(sourceKind, sourceId, {
      invoiceId: invoice.id,
      collectedAmount,
      outstandingAmount,
      status: recoveryCollectionStatus(collectedAmount, outstandingAmount),
    })
  }
}

async function applySourceCollection(
  sourceKind: string,
  sourceId: string,
  patch: {
    invoiceId?: string | null
    collectedAmount: string
    outstandingAmount: string
    status: string
  },
) {
  if (sourceKind === 'FINE') {
    const fine = await findFineById(sourceId)
    if (!fine || fine.status === 'CANCELLED' || fine.status === 'WAIVED') return
    if (fine.status === 'DISPUTED') {
      await updateFine(fine.id, {
        invoiceId: patch.invoiceId,
        collectedAmount: patch.collectedAmount,
        outstandingAmount: patch.outstandingAmount,
      })
      return
    }
    if (
      fine.status === patch.status &&
      fine.collectedAmount === patch.collectedAmount &&
      fine.outstandingAmount === patch.outstandingAmount
    ) {
      return
    }
    await updateFine(fine.id, {
      status: patch.status,
      invoiceId: patch.invoiceId,
      collectedAmount: patch.collectedAmount,
      outstandingAmount: patch.outstandingAmount,
    })
    if (fine.status !== patch.status) {
      await recordChargeStatusEvent({
        entityType: 'fine',
        entityId: fine.id,
        organizationId: fine.organizationId,
        branchId: fine.branchId,
        fromStatus: fine.status,
        toStatus: patch.status,
        reason: 'collection',
        actorUserId: fine.createdBy,
      })
    }
    return
  }
  if (sourceKind !== 'TOLL') return
  const toll = await findTollById(sourceId)
  if (!toll || toll.status === 'CANCELLED' || toll.status === 'WAIVED') return
  if (toll.status === 'DISPUTED') {
    await updateToll(toll.id, {
      invoiceId: patch.invoiceId,
      collectedAmount: patch.collectedAmount,
      outstandingAmount: patch.outstandingAmount,
    })
    return
  }
  if (
    toll.status === patch.status &&
    toll.collectedAmount === patch.collectedAmount &&
    toll.outstandingAmount === patch.outstandingAmount
  ) {
    return
  }
  await updateToll(toll.id, {
    status: patch.status,
    invoiceId: patch.invoiceId,
    collectedAmount: patch.collectedAmount,
    outstandingAmount: patch.outstandingAmount,
  })
  if (toll.status !== patch.status) {
    await recordChargeStatusEvent({
      entityType: 'toll',
      entityId: toll.id,
      organizationId: toll.organizationId,
      branchId: toll.branchId,
      fromStatus: toll.status,
      toStatus: patch.status,
      reason: 'collection',
      actorUserId: toll.createdBy,
    })
  }
}
