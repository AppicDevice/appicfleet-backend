import type { Types } from 'mongoose'
import {
  ACCOUNT_STATUSES,
  ACCOUNT_TYPES,
  CLOSE_CHECKLIST_CODES,
  CLOSE_RUN_STATUSES,
  DEFAULT_CHART_SEED,
  DEFAULT_CURRENCY,
  DEPRECIATION_METHODS,
  FIXED_ASSET_CATEGORIES,
  FIXED_ASSET_HISTORY_ACTIONS,
  FINANCE_AGREEMENT_STATUSES,
  FINANCE_AGREEMENT_TYPES,
  FINANCE_INTEREST_METHODS,
  FINANCE_PAYMENT_FREQUENCIES,
  FIXED_ASSET_STATUSES,
  INVESTOR_INTEREST_STATUSES,
  JOURNAL_STATUSES,
  JOURNAL_TYPES,
  LEDGER_STATUSES,
  PERIOD_STATUSES,
  RECONCILIATION_STATUSES,
  RECONCILIATION_TYPES,
  REVENUE_SCHEDULE_STATUSES,
  SOURCE_MODULES,
} from '../constants/accounting.js'
import { ENTITY_STATUSES } from '../constants/roles.js'
import {
  DEFAULT_TAX_CODE_SEEDS,
  TAX_PERIOD_STATUSES,
  TAX_PRICING_MODES,
  TAX_SOURCE_TYPES,
  TAX_TREATMENTS,
} from '../constants/tax.js'
import { logger } from '../lib/logger/index.js'
import {
  AccountMapping,
  AccountingLedger,
  CloseRun,
  FinanceAgreement,
  FiscalPeriod,
  FiscalYear,
  FixedAsset,
  GlAccount,
  InvestorInterest,
  JournalApproval,
  JournalEntry,
  JournalLine,
  LedgerBranchDimension,
  PeriodReconciliation,
  RevenueSchedule,
} from '../models/accounting.model.js'
import { Branch } from '../models/branch.model.js'
import { Invoice } from '../models/finance.model.js'
import { LegalEntity } from '../models/legal-entity.model.js'
import { Organization } from '../models/organization.model.js'
import { TaxCode, TaxPeriod, TaxRate, TaxTransaction } from '../models/tax.model.js'
import { User } from '../models/user.model.js'
import { normalBalanceForType } from '../services/accounting/accounting-rules.js'

type Id = Types.ObjectId

function normalBalance(type: string) {
  return normalBalanceForType(type as (typeof ACCOUNT_TYPES)[keyof typeof ACCOUNT_TYPES])
}

/**
 * Idempotent accounting demo dataset for D001–D010 (local/dev only).
 * Safe to re-run: looks up by unique keys before insert.
 */
export async function seedAccountingDemoData(): Promise<void> {
  const org = await Organization.findOne({ code: 'ORG-A' }).lean()
  if (!org) {
    logger.warn('Accounting demo seed skipped: ORG-A not found')
    return
  }
  const organizationId = org._id as Id
  const entity = await LegalEntity.findOne({ organizationId }).lean()
  if (!entity) {
    logger.warn('Accounting demo seed skipped: no legal entity on ORG-A')
    return
  }
  const legalEntityId = entity._id as Id
  const branch = await Branch.findOne({ organizationId, legalEntityId, status: ENTITY_STATUSES.ACTIVE }).lean()
  if (!branch) {
    logger.warn('Accounting demo seed skipped: no active branch on ORG-A')
    return
  }
  const branchId = branch._id as Id
  const actor =
    (await User.findOne({ email: /admin|super\.admin/i, organizationId }).lean()) ||
    (await User.findOne({ organizationId }).lean())
  if (!actor) {
    logger.warn('Accounting demo seed skipped: no user on ORG-A')
    return
  }
  const actorId = actor._id as Id

  // D001 — ledger + branch dimensions
  let ledger = await AccountingLedger.findOne({ organizationId, legalEntityId }).lean()
  if (!ledger) {
    ledger = (
      await AccountingLedger.create({
        organizationId,
        legalEntityId,
        code: 'LED-DEMO',
        name: `${entity.displayName || entity.legalName} Ledger`,
        baseCurrency: entity.defaultCurrency || DEFAULT_CURRENCY,
        status: LEDGER_STATUSES.ACTIVE,
        branchDimensionEnabled: true,
        consolidationEnabled: true,
        version: 1,
        createdBy: actorId,
      })
    ).toObject()
  }
  const ledgerId = ledger._id as Id
  await LedgerBranchDimension.findOneAndUpdate(
    { ledgerId, branchId },
    {
      $setOnInsert: {
        organizationId,
        ledgerId,
        legalEntityId,
        branchId,
        isActive: true,
        includeInConsolidation: true,
        createdBy: actorId,
      },
    },
    { upsert: true },
  )

  // D002 — chart + mappings
  const parentCodes = new Set(
    DEFAULT_CHART_SEED.map((row) => row.parentCode).filter((code): code is string => Boolean(code)),
  )
  const codeToId = new Map<string, Id>()
  for (const seed of DEFAULT_CHART_SEED) {
    let account = await GlAccount.findOne({ organizationId, code: seed.code }).lean()
    if (!account) {
      const parentId = seed.parentCode ? codeToId.get(seed.parentCode) : undefined
      const isHeader = parentCodes.has(seed.code) || !seed.role
      account = (
        await GlAccount.create({
          organizationId,
          legalEntityId,
          code: seed.code,
          name: seed.name,
          accountType: seed.accountType,
          normalBalance: normalBalance(seed.accountType),
          parentAccountId: parentId,
          isSystem: Boolean(seed.role),
          systemRole: seed.role ?? null,
          isPostable: !isHeader || Boolean(seed.role),
          status: ACCOUNT_STATUSES.ACTIVE,
          isActive: true,
          version: 1,
          createdBy: actorId,
        })
      ).toObject()
    }
    codeToId.set(seed.code, account._id as Id)
    if (seed.role) {
      await AccountMapping.findOneAndUpdate(
        {
          organizationId,
          legalEntityId,
          role: seed.role,
          effectiveTo: null,
        },
        {
          $setOnInsert: {
            organizationId,
            legalEntityId,
            role: seed.role,
            accountId: account._id,
            effectiveFrom: new Date(),
            effectiveTo: null,
            version: 1,
            updatedBy: actorId,
          },
        },
        { upsert: true },
      )
    }
  }
  for (const seed of DEFAULT_CHART_SEED) {
    if (!seed.parentCode) continue
    const parentId = codeToId.get(seed.parentCode)
    if (parentId) {
      await GlAccount.updateOne({ _id: parentId }, { $set: { isPostable: false } })
    }
  }

  // Fiscal year + open period
  const now = new Date()
  const yearName = `FY ${now.getUTCFullYear()}`
  const yearStart = new Date(Date.UTC(now.getUTCFullYear(), 0, 1))
  const yearEnd = new Date(Date.UTC(now.getUTCFullYear(), 11, 31, 23, 59, 59))
  let year = await FiscalYear.findOne({ organizationId, legalEntityId, name: yearName }).lean()
  if (!year) {
    year = (
      await FiscalYear.create({
        organizationId,
        legalEntityId,
        name: yearName,
        startDate: yearStart,
        endDate: yearEnd,
        status: PERIOD_STATUSES.OPEN,
        createdBy: actorId,
      })
    ).toObject()
  }
  let period = await FiscalPeriod.findOne({
    organizationId,
    legalEntityId,
    fiscalYearId: year._id,
    periodNumber: 1,
  }).lean()
  if (!period) {
    period = (
      await FiscalPeriod.create({
        organizationId,
        legalEntityId,
        fiscalYearId: year._id,
        name: `${yearName} P1`,
        periodNumber: 1,
        startDate: yearStart,
        endDate: yearEnd,
        status: PERIOD_STATUSES.OPEN,
        createdBy: actorId,
      })
    ).toObject()
  }

  const cashId = codeToId.get('1100')
  const revenueId = codeToId.get('4100')
  const suspenseId = codeToId.get('9900')
  if (!cashId || !revenueId || !suspenseId) {
    logger.warn('Accounting demo seed incomplete: missing seeded GL accounts')
    return
  }

  async function ensureJournal(input: {
    key: string
    description: string
    status: string
    debit: string
    debitAccountId: Id
    debitCode: string
    debitName: string
    creditAccountId: Id
    requiresApproval?: boolean
  }) {
    const existing = await JournalEntry.findOne({
      organizationId,
      sourceIdempotencyKey: input.key,
    }).lean()
    if (existing) return existing
    const journal = await JournalEntry.create({
      organizationId,
      legalEntityId,
      branchId,
      journalNumber: input.status === JOURNAL_STATUSES.POSTED ? `JE-DEMO-${input.key.slice(-6)}` : undefined,
      journalType: JOURNAL_TYPES.GENERAL,
      accountingDate: now,
      postingDate: input.status === JOURNAL_STATUSES.POSTED ? now : undefined,
      description: input.description,
      sourceModule: SOURCE_MODULES.MANUAL,
      sourceIdempotencyKey: input.key,
      fiscalPeriodId: period!._id,
      status: input.status,
      currency: DEFAULT_CURRENCY,
      totalDebit: input.debit,
      totalCredit: input.debit,
      requiresApproval: Boolean(input.requiresApproval),
      postedAt: input.status === JOURNAL_STATUSES.POSTED ? now : undefined,
      postedBy: input.status === JOURNAL_STATUSES.POSTED ? actorId : undefined,
      createdBy: actorId,
    })
    await JournalLine.create([
      {
        organizationId,
        journalId: journal._id,
        lineNumber: 1,
        accountId: input.debitAccountId,
        accountCode: input.debitCode,
        accountName: input.debitName,
        debit: input.debit,
        credit: '0.00',
        branchId,
      },
      {
        organizationId,
        journalId: journal._id,
        lineNumber: 2,
        accountId: input.creditAccountId,
        accountCode: '4100',
        accountName: 'Rental Revenue',
        debit: '0.00',
        credit: input.debit,
        branchId,
      },
    ])
    return journal.toObject()
  }

  // D003 — ordinary posted + sensitive pending approval
  await ensureJournal({
    key: `demo:ordinary:${String(organizationId)}`,
    description: 'Demo ordinary rental receipt',
    status: JOURNAL_STATUSES.POSTED,
    debit: '500.00',
    debitAccountId: cashId,
    debitCode: '1100',
    debitName: 'Cash',
    creditAccountId: revenueId,
  })
  const sensitive = await ensureJournal({
    key: `demo:sensitive:${String(organizationId)}`,
    description: 'Demo large journal requiring approval (>= 10000)',
    status: JOURNAL_STATUSES.PENDING_APPROVAL,
    debit: '12000.00',
    debitAccountId: suspenseId,
    debitCode: '9900',
    debitName: 'Suspense',
    creditAccountId: revenueId,
    requiresApproval: true,
  })
  await JournalApproval.findOneAndUpdate(
    { journalId: sensitive._id },
    {
      $setOnInsert: {
        organizationId,
        legalEntityId,
        branchId,
        journalId: sensitive._id,
        status: 'PENDING',
        reason: 'Demo seed sensitive journal',
        requestedBy: actorId,
      },
    },
    { upsert: true },
  )

  // Module 05 — 30-day rental, AED 3,000, daily revenue AED 100.
  await RevenueSchedule.findOneAndUpdate(
    {
      organizationId,
      legalEntityId,
      description: 'QA rental 3000 AED / 30 days',
    },
    {
      $setOnInsert: {
        organizationId,
        legalEntityId,
        branchId,
        description: 'QA rental 3000 AED / 30 days',
        currency: DEFAULT_CURRENCY,
        totalAmount: '3000.00',
        recognizedAmount: '0.00',
        startDate: new Date(Date.UTC(2027, 0, 1)),
        endDate: new Date(Date.UTC(2027, 0, 30)),
        totalDays: 30,
        recognitionPolicy: 'STRAIGHT_LINE',
        status: REVENUE_SCHEDULE_STATUSES.ACTIVE,
        createdBy: actorId,
      },
    },
    { upsert: true },
  )
  await RevenueSchedule.findOneAndUpdate(
    {
      organizationId,
      legalEntityId,
      description: 'QA future rental 3000 AED / 30 days',
    },
    {
      $setOnInsert: {
        organizationId,
        legalEntityId,
        branchId,
        description: 'QA future rental 3000 AED / 30 days',
        currency: DEFAULT_CURRENCY,
        totalAmount: '3000.00',
        recognizedAmount: '0.00',
        startDate: new Date(Date.UTC(2027, 1, 1)),
        endDate: new Date(Date.UTC(2027, 2, 2)),
        totalDays: 30,
        recognitionPolicy: 'STRAIGHT_LINE',
        status: REVENUE_SCHEDULE_STATUSES.ACTIVE,
        createdBy: actorId,
      },
    },
    { upsert: true },
  )

  // D004 — accrual schedule 2500 / 30 days
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 30))
  await RevenueSchedule.findOneAndUpdate(
    {
      organizationId,
      legalEntityId,
      description: 'Demo rental accrual 2500 AED / 30 days',
    },
    {
      $setOnInsert: {
        organizationId,
        legalEntityId,
        branchId,
        description: 'Demo rental accrual 2500 AED / 30 days',
        currency: DEFAULT_CURRENCY,
        totalAmount: '2500.00',
        recognizedAmount: '0.00',
        startDate: start,
        endDate: end,
        totalDays: 30,
        status: REVENUE_SCHEDULE_STATUSES.ACTIVE,
        createdBy: actorId,
      },
    },
    { upsert: true },
  )

  // D005 — fixed asset near residual floor
  await FixedAsset.findOneAndUpdate(
    { organizationId, assetNumber: 'FA-DEMO-001' },
    {
      $setOnInsert: {
        organizationId,
        legalEntityId,
        branchId,
        assetNumber: 'FA-DEMO-001',
        name: 'Demo fleet vehicle asset',
        method: DEPRECIATION_METHODS.STRAIGHT_LINE,
        cost: '60000.00',
        residualValue: '6000.00',
        usefulLifeMonths: 60,
        availableForUseDate: yearStart,
        accumulatedDepreciation: '0.00',
        currency: DEFAULT_CURRENCY,
        status: FIXED_ASSET_STATUSES.ACTIVE,
        createdBy: actorId,
      },
    },
    { upsert: true },
  )

  // Module 03 — fresh dummy asset for acquisition, capitalization and monthly depreciation.
  const qaPurchaseDate = new Date(Date.UTC(2026, 11, 1))
  await FixedAsset.findOneAndUpdate(
    { organizationId, assetNumber: 'FA-QA-001' },
    {
      $setOnInsert: {
        organizationId,
        legalEntityId,
        branchId,
        assetNumber: 'FA-QA-001',
        name: 'QA dummy office equipment',
        category: FIXED_ASSET_CATEGORIES.EQUIPMENT,
        purchaseDate: qaPurchaseDate,
        supplierName: 'QA Supplier LLC',
        purchaseInvoice: 'PINV-QA-001',
        acquisitionCost: '60000.00',
        recoverableVat: '0.00',
        capitalizedCost: '60000.00',
        location: 'Head office',
        method: DEPRECIATION_METHODS.STRAIGHT_LINE,
        cost: '60000.00',
        residualValue: '6000.00',
        usefulLifeMonths: 60,
        availableForUseDate: qaPurchaseDate,
        accumulatedDepreciation: '0.00',
        accumulatedImpairment: '0.00',
        currency: DEFAULT_CURRENCY,
        status: FIXED_ASSET_STATUSES.DRAFT,
        history: [
          {
            at: qaPurchaseDate,
            action: FIXED_ASSET_HISTORY_ACTIONS.ACQUIRED,
            actorUserId: actorId,
            detail: { acquisitionCost: '60000.00', residualValue: '6000.00', usefulLifeMonths: 60 },
          },
        ],
        createdBy: actorId,
      },
    },
    { upsert: true },
  )

  // D006 — financed agreement + investor interest
  await FinanceAgreement.findOneAndUpdate(
    { organizationId, agreementNumber: 'FIN-DEMO-001' },
    {
      $setOnInsert: {
        organizationId,
        legalEntityId,
        branchId,
        agreementNumber: 'FIN-DEMO-001',
        agreementType: FINANCE_AGREEMENT_TYPES.FINANCED,
        legalOwnerName: 'Demo Finance House',
        counterpartyName: 'ORG-A Fleet Ops',
        principal: '50000.00',
        remainingPrincipal: '50000.00',
        interestRatePercent: '1.00',
        installmentCount: 48,
        currency: DEFAULT_CURRENCY,
        startsOn: yearStart,
        status: FINANCE_AGREEMENT_STATUSES.ACTIVE,
        createdBy: actorId,
      },
    },
    { upsert: true },
  )

  // Module 04 — dummy reducing-balance loan: 40000 at 6% for 48 months.
  const qaFinanceStart = new Date(Date.UTC(2026, 11, 1))
  await FinanceAgreement.findOneAndUpdate(
    { organizationId, agreementNumber: 'FIN-QA-001' },
    {
      $setOnInsert: {
        organizationId,
        legalEntityId,
        branchId,
        agreementNumber: 'FIN-QA-001',
        agreementType: FINANCE_AGREEMENT_TYPES.FINANCED,
        legalOwnerName: 'QA Finance House',
        counterpartyName: 'QA Finance House',
        principal: '40000.00',
        remainingPrincipal: '40000.00',
        interestRatePercent: '6.00',
        installmentCount: 48,
        currency: DEFAULT_CURRENCY,
        startsOn: qaFinanceStart,
        firstInstallmentDate: qaFinanceStart,
        durationMonths: 48,
        paymentFrequency: FINANCE_PAYMENT_FREQUENCIES.MONTHLY,
        downPayment: '0.00',
        fees: '0.00',
        balloonPayment: '0.00',
        interestMethod: FINANCE_INTEREST_METHODS.REDUCING_BALANCE,
        agreementReference: 'FIN-QA-001',
        status: FINANCE_AGREEMENT_STATUSES.DRAFT,
        createdBy: actorId,
      },
    },
    { upsert: true },
  )
  await InvestorInterest.findOneAndUpdate(
    { organizationId, investorName: 'Demo Investor', investorReference: 'INV-DEMO-001' },
    {
      $setOnInsert: {
        organizationId,
        legalEntityId,
        branchId,
        investorName: 'Demo Investor',
        investorReference: 'INV-DEMO-001',
        sharePercent: '25.00',
        status: INVESTOR_INTEREST_STATUSES.ACTIVE,
        createdBy: actorId,
      },
    },
    { upsert: true },
  )

  // D009 — tax codes + immutable tax snapshot (tax_transactions)
  for (const seed of DEFAULT_TAX_CODE_SEEDS) {
    let code = await TaxCode.findOne({ organizationId, code: seed.code }).lean()
    if (!code) {
      code = (
        await TaxCode.create({
          organizationId,
          legalEntityId,
          code: seed.code,
          name: seed.name,
          treatment: seed.treatment,
          isActive: true,
          isSystem: true,
          createdBy: actorId,
        })
      ).toObject()
      await TaxRate.create({
        organizationId,
        taxCodeId: code._id,
        ratePercent: seed.ratePercent,
        effectiveFrom: yearStart,
        createdBy: actorId,
      })
    }
  }
  const standardCode = await TaxCode.findOne({ organizationId, code: 'STANDARD' }).lean()
  let taxPeriod = await TaxPeriod.findOne({
    organizationId,
    legalEntityId,
    taxYear: now.getUTCFullYear(),
    periodNumber: 1,
  }).lean()
  if (!taxPeriod) {
    taxPeriod = (
      await TaxPeriod.create({
        organizationId,
        legalEntityId,
        taxYear: now.getUTCFullYear(),
        name: `VAT ${now.getUTCFullYear()} Q1`,
        periodNumber: 1,
        startDate: yearStart,
        endDate: yearEnd,
        status: TAX_PERIOD_STATUSES.OPEN,
        createdBy: actorId,
      })
    ).toObject()
  }
  const invoice = await Invoice.findOne({ organizationId, documentNumber: 'INV-DEV-001' }).lean()
  if (standardCode && invoice) {
    await TaxTransaction.findOneAndUpdate(
      { organizationId, idempotencyKey: `demo:tax:${String(invoice._id)}` },
      {
        $setOnInsert: {
          organizationId,
          legalEntityId,
          branchId,
          sourceType: TAX_SOURCE_TYPES.INVOICE,
          sourceId: invoice._id,
          documentNumber: invoice.documentNumber,
          customerId: invoice.customerId,
          customerDisplayName: invoice.customerDisplayName,
          transactionDate: invoice.documentDate ?? now,
          taxCodeId: standardCode._id,
          taxCode: standardCode.code,
          taxRatePercent: '5.00',
          taxTreatment: TAX_TREATMENTS.STANDARD_RATED,
          taxableAmount: invoice.taxableAmount ?? '1000.00',
          taxAmount: invoice.taxAmount ?? '50.00',
          grossAmount: invoice.totalAmount ?? '1050.00',
          currency: invoice.currency ?? DEFAULT_CURRENCY,
          taxPeriodId: taxPeriod!._id,
          pricingMode: TAX_PRICING_MODES.EXCLUSIVE,
          idempotencyKey: `demo:tax:${String(invoice._id)}`,
          createdBy: actorId,
        },
      },
      { upsert: true },
    )
  }

  // D010 — close run with matched bank recon + completed checklist
  let closeRun = await CloseRun.findOne({
    organizationId,
    fiscalPeriodId: period._id,
    notes: 'Demo close run',
  }).lean()
  if (!closeRun) {
    closeRun = (
      await CloseRun.create({
        organizationId,
        legalEntityId,
        fiscalPeriodId: period._id,
        status: CLOSE_RUN_STATUSES.IN_PROGRESS,
        checklist: CLOSE_CHECKLIST_CODES.map((code) => ({
          code,
          label: code.replaceAll('_', ' '),
          done: true,
          notes: 'Demo checked',
        })),
        notes: 'Demo close run',
        createdBy: actorId,
      })
    ).toObject()
    await PeriodReconciliation.create({
      organizationId,
      closeRunId: closeRun._id,
      fiscalPeriodId: period._id,
      type: RECONCILIATION_TYPES.BANK,
      label: 'Demo bank reconciliation',
      expectedBalance: '500.00',
      actualBalance: '500.00',
      variance: '0.00',
      status: RECONCILIATION_STATUSES.MATCHED,
      notes: 'Matched demo balance',
      createdBy: actorId,
    })
  }

  logger.info('Accounting demo data ready (D001–D010)', {
    organizationCode: 'ORG-A',
    legalEntityId: String(legalEntityId),
    branchId: String(branchId),
  })
}
