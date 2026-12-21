import { DOC_STATUSES, INVOICE_LINE_SOURCES } from '../../constants/finance.js'
import { findRecoveryBySource } from '../../repositories/charges/charges.repository.js'
import { findInvoiceById, findInvoiceLineBySource } from '../../repositories/finance/finance.repository.js'
import type { AccessContext, RequestMeta } from '../../types/access.js'
import type { FineRecord } from '../../repositories/charges/charges.repository.js'

/**
 * If a recovered fine was already invoiced, request a credit through the central engine.
 * Uninvoiced recoveries stay as operational corrections and never create a credit note.
 */
export async function requestFineWaiverCredit(
  ctx: AccessContext,
  fine: FineRecord,
  reason: string,
  meta: RequestMeta,
) {
  const recovery = await findRecoveryBySource(fine.organizationId, 'FINE', fine.id)
  const chargeId = recovery?.contractChargeId ? String(recovery.contractChargeId) : undefined
  if (!chargeId) return { requested: false, skippedReason: 'not_recovered' }
  const line = await findInvoiceLineBySource(fine.organizationId, INVOICE_LINE_SOURCES.CONTRACT_CHARGE, chargeId)
  if (!line) return { requested: false, skippedReason: 'not_invoiced' }
  const invoice = await findInvoiceById(line.invoiceId)
  if (!invoice || invoice.status !== DOC_STATUSES.POSTED) {
    return { requested: false, skippedReason: 'invoice_not_posted' }
  }
  const { requestOperationalCredit } = await import('../finance/financial-adjustment.service.js')
  return requestOperationalCredit({
    ctx,
    meta,
    invoiceId: invoice.id,
    amount: line.lineTotal,
    reason: reason.trim() || `Fine cancellation ${fine.id}`,
    sourceModule: 'CHARGES',
    sourceType: 'TRAFFIC_FINE',
    sourceId: fine.id,
    contractId: fine.contractId,
    vehicleId: fine.vehicleId,
    originalInvoiceLineId: line.id,
  })
}
