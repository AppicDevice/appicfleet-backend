import { Router } from 'express'
import { PERMISSIONS } from '../constants/permissions.js'
import {
  clearBankChequeHandler,
  createBankAccountHandler,
  createBankChequeHandler,
  createBankTransferHandler,
  getBankAccountHandler,
  getBankAccountStatsHandler,
  getBankChequeHandler,
  getBankStatementHandler,
  getBankTransferHandler,
  autoMatchBankStatementHandler,
  createBankChargeHandler,
  ignoreStatementLineHandler,
  importBankStatementHandler,
  listBankAccountsHandler,
  listBankChequesHandler,
  listBankStatementsHandler,
  listBankTransactionsHandler,
  listBankTransfersHandler,
  matchStatementLineHandler,
  reconcileBankStatementHandler,
  updateBankAccountHandler,
  voidBankChequeHandler,
} from '../controllers/banking/banking.controller.js'
import { authenticate, requirePermission } from '../middlewares/auth.middleware.js'
import { validate } from '../middlewares/validation.middleware.js'
import { idParamsSchema } from '../validations/common.validation.js'
import {
  createBankAccountBodySchema,
  createBankChargeBodySchema,
  createBankChequeBodySchema,
  createBankTransferBodySchema,
  ignoreStatementLineBodySchema,
  importBankStatementBodySchema,
  listBankAccountsQuerySchema,
  listBankChequesQuerySchema,
  listBankStatementsQuerySchema,
  listBankTransactionsQuerySchema,
  listBankTransfersQuerySchema,
  matchStatementLineBodySchema,
  updateBankAccountBodySchema,
} from '../validations/banking.validation.js'

export const bankingRouter = Router()

bankingRouter.use(authenticate)

bankingRouter.get('/accounts', requirePermission(PERMISSIONS.BANKING_VIEW), validate({ query: listBankAccountsQuerySchema }), listBankAccountsHandler)
bankingRouter.get('/accounts/stats', requirePermission(PERMISSIONS.BANKING_VIEW), validate({ query: listBankAccountsQuerySchema }), getBankAccountStatsHandler)
bankingRouter.post('/accounts', requirePermission(PERMISSIONS.BANKING_MANAGE), validate({ body: createBankAccountBodySchema }), createBankAccountHandler)
bankingRouter.get('/accounts/:id', requirePermission(PERMISSIONS.BANKING_VIEW), validate({ params: idParamsSchema }), getBankAccountHandler)
bankingRouter.get('/transactions', requirePermission(PERMISSIONS.BANKING_VIEW), validate({ query: listBankTransactionsQuerySchema }), listBankTransactionsHandler)
bankingRouter.post('/charges', requirePermission(PERMISSIONS.BANKING_MANAGE), validate({ body: createBankChargeBodySchema }), createBankChargeHandler)
bankingRouter.patch(
  '/accounts/:id',
  requirePermission(PERMISSIONS.BANKING_MANAGE),
  validate({ params: idParamsSchema, body: updateBankAccountBodySchema }),
  updateBankAccountHandler,
)

bankingRouter.get('/statements', requirePermission(PERMISSIONS.BANKING_VIEW), validate({ query: listBankStatementsQuerySchema }), listBankStatementsHandler)
bankingRouter.post(
  '/statements',
  requirePermission(PERMISSIONS.BANKING_RECONCILE),
  validate({ body: importBankStatementBodySchema }),
  importBankStatementHandler,
)
bankingRouter.get('/statements/:id', requirePermission(PERMISSIONS.BANKING_VIEW), validate({ params: idParamsSchema }), getBankStatementHandler)
bankingRouter.post(
  '/statements/:id/match',
  requirePermission(PERMISSIONS.BANKING_RECONCILE),
  validate({ params: idParamsSchema, body: matchStatementLineBodySchema }),
  matchStatementLineHandler,
)
bankingRouter.post(
  '/statements/:id/auto-match',
  requirePermission(PERMISSIONS.BANKING_RECONCILE),
  validate({ params: idParamsSchema }),
  autoMatchBankStatementHandler,
)
bankingRouter.post(
  '/statements/:id/ignore',
  requirePermission(PERMISSIONS.BANKING_RECONCILE),
  validate({ params: idParamsSchema, body: ignoreStatementLineBodySchema }),
  ignoreStatementLineHandler,
)
bankingRouter.post(
  '/statements/:id/reconcile',
  requirePermission(PERMISSIONS.BANKING_RECONCILE),
  validate({ params: idParamsSchema }),
  reconcileBankStatementHandler,
)

bankingRouter.get('/transfers', requirePermission(PERMISSIONS.BANKING_VIEW), validate({ query: listBankTransfersQuerySchema }), listBankTransfersHandler)
bankingRouter.post(
  '/transfers',
  requirePermission(PERMISSIONS.BANKING_TRANSFER),
  validate({ body: createBankTransferBodySchema }),
  createBankTransferHandler,
)
bankingRouter.get('/transfers/:id', requirePermission(PERMISSIONS.BANKING_VIEW), validate({ params: idParamsSchema }), getBankTransferHandler)

bankingRouter.get('/cheques', requirePermission(PERMISSIONS.BANKING_VIEW), validate({ query: listBankChequesQuerySchema }), listBankChequesHandler)
bankingRouter.post('/cheques', requirePermission(PERMISSIONS.BANKING_MANAGE), validate({ body: createBankChequeBodySchema }), createBankChequeHandler)
bankingRouter.get('/cheques/:id', requirePermission(PERMISSIONS.BANKING_VIEW), validate({ params: idParamsSchema }), getBankChequeHandler)
bankingRouter.post('/cheques/:id/clear', requirePermission(PERMISSIONS.BANKING_MANAGE), validate({ params: idParamsSchema }), clearBankChequeHandler)
bankingRouter.post('/cheques/:id/void', requirePermission(PERMISSIONS.BANKING_MANAGE), validate({ params: idParamsSchema }), voidBankChequeHandler)
