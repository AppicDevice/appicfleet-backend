import type { ContractRecord } from '../../repositories/contracts/contract.repository.js'
import type { AccessContext, RequestMeta } from '../../types/access.js'
import { AGREEMENT_HISTORY_REASON_REPLACED } from './build-contract-pdf-data.js'
import { generateContractPdfDocument } from './operational-documents.service.js'

/**
 * After a vehicle replacement: creates a separate dual-vehicle PDF
 * (GENERATED_REPLACEMENT) without changing the rental agreement PDF,
 * and appends a `vehicle_replaced` row to agreement history.
 */
export async function generateReplacementAgreementPdf(
  ctx: AccessContext,
  contract: ContractRecord,
  meta: RequestMeta,
) {
  return generateContractPdfDocument(ctx, contract, meta, {
    reason: AGREEMENT_HISTORY_REASON_REPLACED,
    asReplacementDocument: true,
  })
}
