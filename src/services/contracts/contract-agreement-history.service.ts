import {
  findAgreementHistory,
  listAgreementHistory,
  type ContractAgreementHistoryRecord,
} from '../../repositories/contracts/contract-agreement-history.repository.js'
import type { AccessContext } from '../../types/access.js'
import { notFound } from '../../utils/httpErrors.js'
import { getStorage } from '../storage/index.js'
import { loadAccessibleContract } from './contract-access.js'

export type AgreementHistoryResource = {
  id: string
  reason: string
  originalFilename: string
  byteSize: number
  mimeType: string
  createdAt: string
}

export function toAgreementHistoryResource(
  row: ContractAgreementHistoryRecord,
): AgreementHistoryResource {
  return {
    id: row.id,
    reason: row.reason,
    originalFilename: row.originalFilename,
    byteSize: row.byteSize,
    mimeType: row.mimeType,
    createdAt: row.createdAt.toISOString(),
  }
}

export async function listAgreementHistoryForContract(
  ctx: AccessContext,
  contractId: string,
): Promise<AgreementHistoryResource[]> {
  const contract = await loadAccessibleContract(ctx, contractId)
  const rows = await listAgreementHistory(contract.id, contract.organizationId)
  return rows.map(toAgreementHistoryResource)
}

export async function downloadAgreementHistoryPdf(
  ctx: AccessContext,
  contractId: string,
  historyId: string,
): Promise<{ bytes: Buffer; filename: string; mimeType: string }> {
  const contract = await loadAccessibleContract(ctx, contractId)
  const row = await findAgreementHistory(contract.id, contract.organizationId, historyId)
  if (!row) throw notFound('Agreement history entry was not found.')
  const bytes = await getStorage().read(row.storageKey)
  return {
    bytes,
    filename: row.originalFilename,
    mimeType: row.mimeType || 'application/pdf',
  }
}
