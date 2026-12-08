import type { BankAccountRecord, BankStatementRecord, BankTransferRecord, BankChequeRecord } from '../../repositories/banking/banking.repository.js'
import {
  findBankAccountById,
  findBankChequeById,
  findBankStatementById,
  findBankTransferById,
} from '../../repositories/banking/banking.repository.js'
import type { AccessContext } from '../../types/access.js'
import { notFound } from '../../utils/httpErrors.js'
import { hasBranchAccess, hasOrganizationAccess } from '../authorization/authorization.service.js'
import {
  hasVehicleLegalEntityScope,
  isOrganizationWide,
  resolveVehicleOrganization,
} from '../vehicles/vehicle-access.js'

export { isOrganizationWide }

export function resolveBankingOrganization(ctx: AccessContext, requested?: string): string {
  return resolveVehicleOrganization(ctx, requested)
}

type Scoped = {
  organizationId: string
  branchId: string
  legalEntityId: string
}

export function canAccessBankingRecord(ctx: AccessContext, record: Scoped): boolean {
  return (
    hasOrganizationAccess(ctx, record.organizationId) &&
    hasBranchAccess(ctx, record.branchId, record.organizationId) &&
    hasVehicleLegalEntityScope(ctx, record.legalEntityId, record.organizationId)
  )
}

export async function loadAccessibleBankAccount(ctx: AccessContext, id: string): Promise<BankAccountRecord> {
  const account = await findBankAccountById(id)
  if (!account || !canAccessBankingRecord(ctx, account)) throw notFound('Bank account was not found.')
  return account
}

export async function loadAccessibleBankStatement(ctx: AccessContext, id: string): Promise<BankStatementRecord> {
  const statement = await findBankStatementById(id)
  if (!statement || !canAccessBankingRecord(ctx, statement)) throw notFound('Bank statement was not found.')
  return statement
}

export async function loadAccessibleBankTransfer(ctx: AccessContext, id: string): Promise<BankTransferRecord> {
  const transfer = await findBankTransferById(id)
  if (!transfer || !canAccessBankingRecord(ctx, transfer)) throw notFound('Bank transfer was not found.')
  return transfer
}

export async function loadAccessibleBankCheque(ctx: AccessContext, id: string): Promise<BankChequeRecord> {
  const cheque = await findBankChequeById(id)
  if (!cheque || !canAccessBankingRecord(ctx, cheque)) throw notFound('Bank cheque was not found.')
  return cheque
}
