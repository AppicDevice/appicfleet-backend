import { Router } from 'express'
import { PERMISSIONS } from '../constants/permissions.js'
import {
  accountBalanceHandler,
  cancelJournalHandler,
  closePeriodHandler,
  createAccountHandler,
  createJournalHandler,
  createPeriodHandler,
  createYearHandler,
  getAccountHandler,
  getJournalHandler,
  ledgerHandler,
  listAccountsHandler,
  listJournalsHandler,
  listMappingsHandler,
  listPeriodsHandler,
  listYearsHandler,
  overviewHandler,
} from '../controllers/accounting/accounting.controller.js'
import { accountingReconciliationHandler } from '../controllers/accounting/reconciliation.controller.js'
import {
  postJournalHandler,
  reopenPeriodHandler,
  reverseJournalHandler,
  seedChartHandler,
  sourcePostHandler,
  treeAccountsHandler,
  trialBalanceHandler,
  updateAccountHandler,
  updateJournalHandler,
  upsertMappingHandler,
} from '../controllers/accounting/accounting.controller.js'
import {
  architectureActionHandler,
  listArchitectureHandler,
} from '../controllers/accounting/architecture.controller.js'
import {
  chartActionHandler,
  listChartMappingsHandler,
  listChartOfAccountsHandler,
} from '../controllers/accounting/chart.controller.js'
import {
  approveJournalHandler,
  listApprovalsHandler,
  rejectJournalHandler,
  submitApprovalHandler,
} from '../controllers/accounting/approvals.controller.js'
import {
  createAccrualHandler,
  getAccrualHandler,
  listAccrualsHandler,
  previewAccrualHandler,
  recognizeAccrualHandler,
  revenueConceptsHandler,
} from '../controllers/accounting/accrual.controller.js'
import {
  addReconciliationHandler,
  approveCloseRunHandler,
  getCloseRunHandler,
  listCloseRunsHandler,
  startCloseRunHandler,
  submitCloseRunHandler,
  unlockPeriodHandler,
  updateChecklistHandler,
} from '../controllers/accounting/close.controller.js'
import {
  capitalizeAssetHandler,
  createAssetHandler,
  disposeAssetHandler,
  getAssetHandler,
  getAssetScheduleHandler,
  impairAssetHandler,
  listAssetsHandler,
  previewDepreciationHandler,
  revalueAssetHandler,
  runDepreciationHandler,
  transferAssetHandler,
  updateAssetHandler,
} from '../controllers/accounting/depreciation.controller.js'
import {
  activateAgreementHandler,
  createAgreementHandler,
  createInvestorHandler,
  settleInvestorHandler,
  getAgreementHandler,
  listAgreementsHandler,
  listInvestorsHandler,
  previewPaymentHandler,
  recordPaymentHandler,
} from '../controllers/accounting/financing.controller.js'
import {
  createOpeningBalanceHandler,
  createRecurringHandler,
  getRecurringHandler,
  listRecurringHandler,
  runDueRecurringHandler,
  runRecurringHandler,
  setRecurringStatusHandler,
} from '../controllers/accounting/control.controller.js'
import { authenticate, requirePermission } from '../middlewares/auth.middleware.js'
import { validate } from '../middlewares/validation.middleware.js'
import { idParamsSchema } from '../validations/common.validation.js'
import {
  architectureActionBodySchema,
  architectureActionParamsSchema,
  listArchitectureQuerySchema,
} from '../validations/accounting-architecture.validation.js'
import {
  chartActionBodySchema,
  chartActionParamsSchema,
  listChartQuerySchema,
} from '../validations/accounting-chart.validation.js'
import {
  createAccrualBodySchema,
  listAccrualsQuerySchema,
  recognizeAccrualBodySchema,
  revenueConceptsQuerySchema,
} from '../validations/accounting-accrual.validation.js'
import {
  closeChecklistBodySchema,
  closeReconciliationBodySchema,
  listCloseRunsQuerySchema,
  startCloseBodySchema,
  unlockPeriodBodySchema,
} from '../validations/accounting-close.validation.js'
import {
  capitalizeAssetBodySchema,
  createAssetBodySchema,
  disposeAssetBodySchema,
  impairAssetBodySchema,
  listAssetsQuerySchema,
  previewDepreciationQuerySchema,
  revalueAssetBodySchema,
  runDepreciationBodySchema,
  transferAssetBodySchema,
  updateAssetBodySchema,
} from '../validations/accounting-depreciation.validation.js'
import {
  createAgreementBodySchema,
  createInvestorBodySchema,
  listFinancingQuerySchema,
  previewPaymentQuerySchema,
  recordPaymentBodySchema,
  settleInvestorBodySchema,
} from '../validations/accounting-financing.validation.js'
import {
  createRecurringBodySchema,
  listRecurringQuerySchema,
  openingBalanceBodySchema,
  recurringStatusBodySchema,
  runDueRecurringQuerySchema,
  runRecurringBodySchema,
} from '../validations/accounting-control.validation.js'
import {
  createAccountBodySchema,
  createFiscalPeriodBodySchema,
  createFiscalYearBodySchema,
  createJournalBodySchema,
  ledgerQuerySchema,
  listAccountsQuerySchema,
  listJournalsQuerySchema,
  listMappingsQuerySchema,
  listPeriodsQuerySchema,
  mappingBodySchema,
  overviewQuerySchema,
  reconciliationQuerySchema,
  optionalReasonBodySchema,
  reasonBodySchema,
  seedChartBodySchema,
  sourcePostBodySchema,
  trialBalanceQuerySchema,
  updateAccountBodySchema,
  updateJournalBodySchema,
} from '../validations/accounting.validation.js'

export const accountingRouter = Router()
accountingRouter.use(authenticate)

/** D001 — Accounting architecture (entity ledgers + branch dimensions). */
accountingRouter.get(
  '/architecture',
  requirePermission(PERMISSIONS.ACCOUNTING_VIEW),
  validate({ query: listArchitectureQuerySchema }),
  listArchitectureHandler,
)
/** Action handlers assert manage/view permissions themselves (D001 allowlisted commands). */
accountingRouter.post(
  '/architecture/actions/:action',
  requirePermission(PERMISSIONS.ACCOUNTING_VIEW),
  validate({ params: architectureActionParamsSchema, body: architectureActionBodySchema }),
  architectureActionHandler,
)

accountingRouter.get('/overview', requirePermission(PERMISSIONS.ACCOUNTING_VIEW), validate({ query: overviewQuerySchema }), overviewHandler)
accountingRouter.get(
  '/reconciliation',
  requirePermission(PERMISSIONS.ACCOUNTING_VIEW),
  validate({ query: reconciliationQuerySchema }),
  accountingReconciliationHandler,
)

/** D002 — Chart of accounts (hybrid system/custom + effective mapping). */
accountingRouter.get(
  '/chart-of-accounts',
  requirePermission(PERMISSIONS.ACCOUNTING_VIEW),
  validate({ query: listChartQuerySchema }),
  listChartOfAccountsHandler,
)
accountingRouter.get(
  '/chart-of-accounts/mappings',
  requirePermission(PERMISSIONS.ACCOUNTING_VIEW),
  listChartMappingsHandler,
)
/** Action handlers assert manage permissions themselves (D002 allowlisted commands). */
accountingRouter.post(
  '/chart-of-accounts/actions/:action',
  requirePermission(PERMISSIONS.ACCOUNTING_VIEW),
  validate({ params: chartActionParamsSchema, body: chartActionBodySchema }),
  chartActionHandler,
)

accountingRouter.get('/accounts', requirePermission(PERMISSIONS.ACCOUNTING_VIEW), validate({ query: listAccountsQuerySchema }), listAccountsHandler)
accountingRouter.get('/accounts/tree', requirePermission(PERMISSIONS.ACCOUNTING_VIEW), treeAccountsHandler)
accountingRouter.post('/accounts', requirePermission(PERMISSIONS.ACCOUNTING_MANAGE_ACCOUNTS), validate({ body: createAccountBodySchema }), createAccountHandler)
accountingRouter.post('/accounts/seed', requirePermission(PERMISSIONS.ACCOUNTING_MANAGE_ACCOUNTS), validate({ body: seedChartBodySchema }), seedChartHandler)
accountingRouter.get('/accounts/:id', requirePermission(PERMISSIONS.ACCOUNTING_VIEW), validate({ params: idParamsSchema }), getAccountHandler)
accountingRouter.patch('/accounts/:id', requirePermission(PERMISSIONS.ACCOUNTING_MANAGE_ACCOUNTS), validate({ params: idParamsSchema, body: updateAccountBodySchema }), updateAccountHandler)
accountingRouter.get('/accounts/:id/balance', requirePermission(PERMISSIONS.ACCOUNTING_VIEW_LEDGER), validate({ params: idParamsSchema }), accountBalanceHandler)

accountingRouter.get('/journals', requirePermission(PERMISSIONS.ACCOUNTING_VIEW), validate({ query: listJournalsQuerySchema }), listJournalsHandler)
accountingRouter.post('/journals', requirePermission(PERMISSIONS.ACCOUNTING_CREATE), validate({ body: createJournalBodySchema }), createJournalHandler)
accountingRouter.get('/journals/:id', requirePermission(PERMISSIONS.ACCOUNTING_VIEW), validate({ params: idParamsSchema }), getJournalHandler)
accountingRouter.patch('/journals/:id', requirePermission(PERMISSIONS.ACCOUNTING_EDIT), validate({ params: idParamsSchema, body: updateJournalBodySchema }), updateJournalHandler)
accountingRouter.post('/journals/:id/post', requirePermission(PERMISSIONS.ACCOUNTING_POST), validate({ params: idParamsSchema }), postJournalHandler)
accountingRouter.post('/journals/:id/reverse', requirePermission(PERMISSIONS.ACCOUNTING_REVERSE), validate({ params: idParamsSchema, body: reasonBodySchema }), reverseJournalHandler)
accountingRouter.post('/journals/:id/cancel', requirePermission(PERMISSIONS.ACCOUNTING_EDIT), validate({ params: idParamsSchema, body: reasonBodySchema }), cancelJournalHandler)
/** D003 — journal approvals */
accountingRouter.get('/approvals', requirePermission(PERMISSIONS.ACCOUNTING_VIEW), listApprovalsHandler)
accountingRouter.post('/journals/:id/submit-approval', requirePermission(PERMISSIONS.ACCOUNTING_POST), validate({ params: idParamsSchema, body: optionalReasonBodySchema }), submitApprovalHandler)
accountingRouter.post('/journals/:id/approve', requirePermission(PERMISSIONS.ACCOUNTING_APPROVE), validate({ params: idParamsSchema, body: optionalReasonBodySchema }), approveJournalHandler)
accountingRouter.post('/journals/:id/reject', requirePermission(PERMISSIONS.ACCOUNTING_APPROVE), validate({ params: idParamsSchema, body: reasonBodySchema }), rejectJournalHandler)

accountingRouter.get('/fiscal-years', requirePermission(PERMISSIONS.ACCOUNTING_VIEW), validate({ query: listPeriodsQuerySchema }), listYearsHandler)
accountingRouter.post('/fiscal-years', requirePermission(PERMISSIONS.ACCOUNTING_CREATE), validate({ body: createFiscalYearBodySchema }), createYearHandler)
accountingRouter.get('/fiscal-periods', requirePermission(PERMISSIONS.ACCOUNTING_VIEW), validate({ query: listPeriodsQuerySchema }), listPeriodsHandler)
accountingRouter.post('/fiscal-periods', requirePermission(PERMISSIONS.ACCOUNTING_CREATE), validate({ body: createFiscalPeriodBodySchema }), createPeriodHandler)
accountingRouter.post('/fiscal-periods/:id/close', requirePermission(PERMISSIONS.ACCOUNTING_CLOSE_PERIOD), validate({ params: idParamsSchema, body: reasonBodySchema }), closePeriodHandler)
accountingRouter.post('/fiscal-periods/:id/reopen', requirePermission(PERMISSIONS.ACCOUNTING_REOPEN_PERIOD), validate({ params: idParamsSchema, body: reasonBodySchema }), reopenPeriodHandler)
accountingRouter.post('/fiscal-periods/:id/unlock', requirePermission(PERMISSIONS.ACCOUNTING_REOPEN_PERIOD), validate({ params: idParamsSchema, body: unlockPeriodBodySchema }), unlockPeriodHandler)

/** D004 — accrual revenue */
accountingRouter.get('/accruals', requirePermission(PERMISSIONS.ACCOUNTING_VIEW), validate({ query: listAccrualsQuerySchema }), listAccrualsHandler)
accountingRouter.get('/accruals/concepts', requirePermission(PERMISSIONS.ACCOUNTING_VIEW), validate({ query: revenueConceptsQuerySchema }), revenueConceptsHandler)
accountingRouter.post('/accruals', requirePermission(PERMISSIONS.ACCOUNTING_MANAGE_ACCRUALS), validate({ body: createAccrualBodySchema }), createAccrualHandler)
accountingRouter.get('/accruals/:id', requirePermission(PERMISSIONS.ACCOUNTING_VIEW), validate({ params: idParamsSchema }), getAccrualHandler)
accountingRouter.get('/accruals/:id/preview', requirePermission(PERMISSIONS.ACCOUNTING_VIEW), validate({ params: idParamsSchema }), previewAccrualHandler)
accountingRouter.post('/accruals/:id/recognize', requirePermission(PERMISSIONS.ACCOUNTING_MANAGE_ACCRUALS), validate({ params: idParamsSchema, body: recognizeAccrualBodySchema }), recognizeAccrualHandler)

/** D005 — depreciation */
accountingRouter.get('/assets', requirePermission(PERMISSIONS.ACCOUNTING_VIEW), validate({ query: listAssetsQuerySchema }), listAssetsHandler)
accountingRouter.post('/assets', requirePermission(PERMISSIONS.ACCOUNTING_MANAGE_ASSETS), validate({ body: createAssetBodySchema }), createAssetHandler)
accountingRouter.get('/assets/:id', requirePermission(PERMISSIONS.ACCOUNTING_VIEW), validate({ params: idParamsSchema }), getAssetHandler)
accountingRouter.patch('/assets/:id', requirePermission(PERMISSIONS.ACCOUNTING_MANAGE_ASSETS), validate({ params: idParamsSchema, body: updateAssetBodySchema }), updateAssetHandler)
accountingRouter.post('/assets/:id/capitalize', requirePermission(PERMISSIONS.ACCOUNTING_MANAGE_ASSETS), validate({ params: idParamsSchema, body: capitalizeAssetBodySchema }), capitalizeAssetHandler)
accountingRouter.get('/assets/:id/schedule', requirePermission(PERMISSIONS.ACCOUNTING_VIEW), validate({ params: idParamsSchema }), getAssetScheduleHandler)
accountingRouter.get('/assets/:id/depreciation/preview', requirePermission(PERMISSIONS.ACCOUNTING_VIEW), validate({ params: idParamsSchema, query: previewDepreciationQuerySchema }), previewDepreciationHandler)
accountingRouter.post('/assets/:id/depreciation/run', requirePermission(PERMISSIONS.ACCOUNTING_MANAGE_ASSETS), validate({ params: idParamsSchema, body: runDepreciationBodySchema }), runDepreciationHandler)
accountingRouter.post('/assets/:id/dispose', requirePermission(PERMISSIONS.ACCOUNTING_MANAGE_ASSETS), validate({ params: idParamsSchema, body: disposeAssetBodySchema }), disposeAssetHandler)
accountingRouter.post('/assets/:id/transfer', requirePermission(PERMISSIONS.ACCOUNTING_MANAGE_ASSETS), validate({ params: idParamsSchema, body: transferAssetBodySchema }), transferAssetHandler)
accountingRouter.post('/assets/:id/revalue', requirePermission(PERMISSIONS.ACCOUNTING_MANAGE_ASSETS), validate({ params: idParamsSchema, body: revalueAssetBodySchema }), revalueAssetHandler)
accountingRouter.post('/assets/:id/impair', requirePermission(PERMISSIONS.ACCOUNTING_MANAGE_ASSETS), validate({ params: idParamsSchema, body: impairAssetBodySchema }), impairAssetHandler)

/** D006 — ownership and financing */
accountingRouter.get('/financing/agreements', requirePermission(PERMISSIONS.ACCOUNTING_VIEW), validate({ query: listFinancingQuerySchema }), listAgreementsHandler)
accountingRouter.post('/financing/agreements', requirePermission(PERMISSIONS.ACCOUNTING_MANAGE_FINANCING), validate({ body: createAgreementBodySchema }), createAgreementHandler)
accountingRouter.get('/financing/agreements/:id', requirePermission(PERMISSIONS.ACCOUNTING_VIEW), validate({ params: idParamsSchema }), getAgreementHandler)
accountingRouter.post('/financing/agreements/:id/activate', requirePermission(PERMISSIONS.ACCOUNTING_MANAGE_FINANCING), validate({ params: idParamsSchema }), activateAgreementHandler)
accountingRouter.get('/financing/agreements/:id/payments/preview', requirePermission(PERMISSIONS.ACCOUNTING_VIEW), validate({ params: idParamsSchema, query: previewPaymentQuerySchema }), previewPaymentHandler)
accountingRouter.post('/financing/agreements/:id/payments', requirePermission(PERMISSIONS.ACCOUNTING_MANAGE_FINANCING), validate({ params: idParamsSchema, body: recordPaymentBodySchema }), recordPaymentHandler)
accountingRouter.get('/financing/investors', requirePermission(PERMISSIONS.ACCOUNTING_VIEW), validate({ query: listFinancingQuerySchema }), listInvestorsHandler)
accountingRouter.post('/financing/investors', requirePermission(PERMISSIONS.ACCOUNTING_MANAGE_FINANCING), validate({ body: createInvestorBodySchema }), createInvestorHandler)
accountingRouter.post('/financing/investors/:id/settle', requirePermission(PERMISSIONS.ACCOUNTING_MANAGE_FINANCING), validate({ params: idParamsSchema, body: settleInvestorBodySchema }), settleInvestorHandler)

/** D010 — financial close */
accountingRouter.get('/close-runs', requirePermission(PERMISSIONS.ACCOUNTING_VIEW), validate({ query: listCloseRunsQuerySchema }), listCloseRunsHandler)
accountingRouter.post('/close-runs', requirePermission(PERMISSIONS.ACCOUNTING_MANAGE_CLOSE), validate({ body: startCloseBodySchema }), startCloseRunHandler)
accountingRouter.get('/close-runs/:id', requirePermission(PERMISSIONS.ACCOUNTING_VIEW), validate({ params: idParamsSchema }), getCloseRunHandler)
accountingRouter.post('/close-runs/:id/checklist', requirePermission(PERMISSIONS.ACCOUNTING_MANAGE_CLOSE), validate({ params: idParamsSchema, body: closeChecklistBodySchema }), updateChecklistHandler)
accountingRouter.post('/close-runs/:id/reconciliations', requirePermission(PERMISSIONS.ACCOUNTING_MANAGE_CLOSE), validate({ params: idParamsSchema, body: closeReconciliationBodySchema }), addReconciliationHandler)
accountingRouter.post('/close-runs/:id/submit', requirePermission(PERMISSIONS.ACCOUNTING_MANAGE_CLOSE), validate({ params: idParamsSchema }), submitCloseRunHandler)
accountingRouter.post('/close-runs/:id/approve', requirePermission(PERMISSIONS.ACCOUNTING_MANAGE_CLOSE), validate({ params: idParamsSchema }), approveCloseRunHandler)

/** D041 — Accounting control (opening balances + recurring journals; unique source on post). */
accountingRouter.post(
  '/opening-balances',
  requirePermission(PERMISSIONS.ACCOUNTING_ADJUST),
  validate({ body: openingBalanceBodySchema }),
  createOpeningBalanceHandler,
)
accountingRouter.get(
  '/recurring-journals',
  requirePermission(PERMISSIONS.ACCOUNTING_VIEW),
  validate({ query: listRecurringQuerySchema }),
  listRecurringHandler,
)
accountingRouter.post(
  '/recurring-journals',
  requirePermission(PERMISSIONS.ACCOUNTING_CREATE),
  validate({ body: createRecurringBodySchema }),
  createRecurringHandler,
)
accountingRouter.post(
  '/recurring-journals/run-due',
  requirePermission(PERMISSIONS.ACCOUNTING_CREATE),
  validate({ query: runDueRecurringQuerySchema }),
  runDueRecurringHandler,
)
accountingRouter.get(
  '/recurring-journals/:id',
  requirePermission(PERMISSIONS.ACCOUNTING_VIEW),
  validate({ params: idParamsSchema }),
  getRecurringHandler,
)
accountingRouter.post(
  '/recurring-journals/:id/status',
  requirePermission(PERMISSIONS.ACCOUNTING_EDIT),
  validate({ params: idParamsSchema, body: recurringStatusBodySchema }),
  setRecurringStatusHandler,
)
accountingRouter.post(
  '/recurring-journals/:id/run',
  requirePermission(PERMISSIONS.ACCOUNTING_CREATE),
  validate({ params: idParamsSchema, body: runRecurringBodySchema }),
  runRecurringHandler,
)

accountingRouter.get('/ledger', requirePermission(PERMISSIONS.ACCOUNTING_VIEW_LEDGER), validate({ query: ledgerQuerySchema }), ledgerHandler)
accountingRouter.get('/trial-balance', requirePermission(PERMISSIONS.ACCOUNTING_VIEW_TRIAL_BALANCE), validate({ query: trialBalanceQuerySchema }), trialBalanceHandler)

accountingRouter.get('/mappings', requirePermission(PERMISSIONS.ACCOUNTING_VIEW), validate({ query: listMappingsQuerySchema }), listMappingsHandler)
accountingRouter.put('/mappings', requirePermission(PERMISSIONS.ACCOUNTING_MANAGE_ACCOUNTS), validate({ body: mappingBodySchema }), upsertMappingHandler)

accountingRouter.post('/source-postings', requirePermission(PERMISSIONS.ACCOUNTING_POST), validate({ body: sourcePostBodySchema }), sourcePostHandler)
