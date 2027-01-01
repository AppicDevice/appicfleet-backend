import { getRequestMeta } from '../../helpers/requestMeta.js'
import { sendSuccess } from '../../helpers/response.js'
import { requireAccess } from '../../middlewares/auth.middleware.js'
import { getValidated } from '../../middlewares/validation.middleware.js'
import {
  clearBankCheque,
  createAndPostBankTransfer,
  createBankAccount,
  createBankCheque,
  getBankAccount,
  getBankAccountStats,
  getBankCheque,
  getBankStatement,
  getBankTransfer,
  autoMatchBankStatement,
  createBankCharge,
  ignoreStatementLine,
  importBankStatement,
  listBankAccountDirectory,
  listBankTransactionDirectory,
  listChequeDirectory,
  listStatementDirectory,
  listTransferDirectory,
  matchStatementLine,
  reconcileBankStatement,
  updateBankAccountRecord,
  voidBankCheque,
} from '../../services/banking/banking.service.js'
import type { ValidatedRequest } from '../../types/http.js'
import { asyncHandler } from '../../utils/asyncHandler.js'
import type { CustomerIdParams } from '../../validations/customer.validation.js'
import type {
  CreateBankAccountBody,
  CreateBankChargeBody,
  CreateBankChequeBody,
  CreateBankTransferBody,
  IgnoreStatementLineBody,
  ImportBankStatementBody,
  MatchStatementLineBody,
  UpdateBankAccountBody,
} from '../../validations/banking.validation.js'

export const listBankAccountsHandler = asyncHandler(async (req, res) => {
  const { query } = getValidated<ValidatedRequest<unknown, Record<string, unknown>>>(req)
  sendSuccess(res, 'Bank accounts loaded successfully.', await listBankAccountDirectory(requireAccess(req), query))
})

export const getBankAccountStatsHandler = asyncHandler(async (req, res) => {
  const { query } = getValidated<ValidatedRequest<unknown, { organizationId?: string }>>(req)
  sendSuccess(res, 'Bank account stats loaded successfully.', await getBankAccountStats(requireAccess(req), query.organizationId))
})

export const getBankAccountHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, CustomerIdParams>>(req)
  sendSuccess(res, 'Bank account loaded successfully.', await getBankAccount(requireAccess(req), params.id))
})

export const createBankAccountHandler = asyncHandler(async (req, res) => {
  const { body } = getValidated<ValidatedRequest<CreateBankAccountBody>>(req)
  sendSuccess(res, 'Bank account created successfully.', await createBankAccount(requireAccess(req), body, getRequestMeta(req)), 201)
})

export const updateBankAccountHandler = asyncHandler(async (req, res) => {
  const { params, body } = getValidated<ValidatedRequest<UpdateBankAccountBody, unknown, CustomerIdParams>>(req)
  sendSuccess(res, 'Bank account updated successfully.', await updateBankAccountRecord(requireAccess(req), params.id, body, getRequestMeta(req)))
})

export const listBankStatementsHandler = asyncHandler(async (req, res) => {
  const { query } = getValidated<ValidatedRequest<unknown, Record<string, unknown>>>(req)
  sendSuccess(res, 'Bank statements loaded successfully.', await listStatementDirectory(requireAccess(req), query))
})

export const getBankStatementHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, CustomerIdParams>>(req)
  sendSuccess(res, 'Bank statement loaded successfully.', await getBankStatement(requireAccess(req), params.id))
})

export const importBankStatementHandler = asyncHandler(async (req, res) => {
  const { body } = getValidated<ValidatedRequest<ImportBankStatementBody>>(req)
  sendSuccess(res, 'Bank statement imported successfully.', await importBankStatement(requireAccess(req), body, getRequestMeta(req)), 201)
})

export const matchStatementLineHandler = asyncHandler(async (req, res) => {
  const { params, body } = getValidated<ValidatedRequest<MatchStatementLineBody, unknown, CustomerIdParams>>(req)
  sendSuccess(res, 'Statement line matched successfully.', await matchStatementLine(requireAccess(req), params.id, body, getRequestMeta(req)))
})

export const autoMatchBankStatementHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, CustomerIdParams>>(req)
  sendSuccess(res, 'Statement lines auto-matched successfully.', await autoMatchBankStatement(requireAccess(req), params.id, getRequestMeta(req)))
})

export const ignoreStatementLineHandler = asyncHandler(async (req, res) => {
  const { params, body } = getValidated<ValidatedRequest<IgnoreStatementLineBody, unknown, CustomerIdParams>>(req)
  sendSuccess(res, 'Statement line ignored successfully.', await ignoreStatementLine(requireAccess(req), params.id, body, getRequestMeta(req)))
})

export const listBankTransactionsHandler = asyncHandler(async (req, res) => {
  const { query } = getValidated<ValidatedRequest<unknown, { bankAccountId: string; organizationId?: string }>>(req)
  sendSuccess(res, 'Bank transactions loaded successfully.', await listBankTransactionDirectory(requireAccess(req), query))
})

export const createBankChargeHandler = asyncHandler(async (req, res) => {
  const { body } = getValidated<ValidatedRequest<CreateBankChargeBody>>(req)
  sendSuccess(res, 'Bank charge posted successfully.', await createBankCharge(requireAccess(req), body, getRequestMeta(req)), 201)
})

export const reconcileBankStatementHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, CustomerIdParams>>(req)
  sendSuccess(res, 'Bank statement reconciled successfully.', await reconcileBankStatement(requireAccess(req), params.id, getRequestMeta(req)))
})

export const listBankTransfersHandler = asyncHandler(async (req, res) => {
  const { query } = getValidated<ValidatedRequest<unknown, Record<string, unknown>>>(req)
  sendSuccess(res, 'Bank transfers loaded successfully.', await listTransferDirectory(requireAccess(req), query))
})

export const getBankTransferHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, CustomerIdParams>>(req)
  sendSuccess(res, 'Bank transfer loaded successfully.', await getBankTransfer(requireAccess(req), params.id))
})

export const createBankTransferHandler = asyncHandler(async (req, res) => {
  const { body } = getValidated<ValidatedRequest<CreateBankTransferBody>>(req)
  sendSuccess(
    res,
    'Bank transfer posted successfully.',
    await createAndPostBankTransfer(requireAccess(req), body, getRequestMeta(req)),
    201,
  )
})

export const listBankChequesHandler = asyncHandler(async (req, res) => {
  const { query } = getValidated<ValidatedRequest<unknown, Record<string, unknown>>>(req)
  sendSuccess(res, 'Bank cheques loaded successfully.', await listChequeDirectory(requireAccess(req), query))
})

export const getBankChequeHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, CustomerIdParams>>(req)
  sendSuccess(res, 'Bank cheque loaded successfully.', await getBankCheque(requireAccess(req), params.id))
})

export const createBankChequeHandler = asyncHandler(async (req, res) => {
  const { body } = getValidated<ValidatedRequest<CreateBankChequeBody>>(req)
  sendSuccess(res, 'Bank cheque created successfully.', await createBankCheque(requireAccess(req), body, getRequestMeta(req)), 201)
})

export const clearBankChequeHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, CustomerIdParams>>(req)
  sendSuccess(res, 'Bank cheque cleared successfully.', await clearBankCheque(requireAccess(req), params.id, getRequestMeta(req)))
})

export const voidBankChequeHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, CustomerIdParams>>(req)
  sendSuccess(res, 'Bank cheque voided successfully.', await voidBankCheque(requireAccess(req), params.id, getRequestMeta(req)))
})
