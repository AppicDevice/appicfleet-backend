import {
  EINVOICE_ENVIRONMENTS,
  EINVOICE_PROVIDERS,
  TAX_ADJUSTMENT_SOURCE_TYPES,
  TAX_ADVISER_NOTE,
  TAX_PRICING_MODES,
  TAX_PURCHASE_SOURCE_TYPES,
  TAX_SALES_SOURCE_TYPES,
  TAX_SOURCE_TYPES,
  VAT_REGISTRATION_STATUSES,
} from '../../constants/tax.js'
import { PERMISSIONS } from '../../constants/permissions.js'
import {
  countEInvoicesByStatus,
  findActiveTaxRate,
  findTaxCodeById,
  findTaxConfiguration,
  insertTaxRate,
  listTaxPeriods,
  listTaxTransactions,
  upsertTaxConfiguration,
} from '../../repositories/tax/tax.repository.js'
import { invalidField } from '../../utils/httpErrors.js'
import {
  inspectContractTaxReadiness,
  resolveApplicableTax,
  taxConfigurationFailure,
} from './tax-engine.service.js'
import type { AccessContext } from '../../types/access.js'
import type { RequestMeta } from '../../types/http.js'
import { addMoney, normalizeMoney, subtractMoney } from '../../utils/money.js'
import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES, recordAuditEvent } from '../audit/audit.service.js'
import { assertPermission, hasPermission } from '../authorization/authorization.service.js'
import { resolveTaxOrganization } from './tax-access.js'
import { toTaxConfigurationResource, toTaxPeriodResource } from './tax.mapper.js'

export async function getTaxConfiguration(ctx: AccessContext, legalEntityId: string, organizationId?: string) {
  assertPermission(ctx, PERMISSIONS.TAX_VIEW)
  const orgId = resolveTaxOrganization(ctx, organizationId)
  const row = await findTaxConfiguration(orgId, legalEntityId)
  const readiness = await inspectContractTaxReadiness({ organizationId: orgId, legalEntityId })
  if (!row) {
    return {
      organizationId: orgId,
      legalEntityId,
      vatRegistrationStatus: 'not_registered',
      defaultPricingMode: 'exclusive',
      einvoicingEnabled: false,
      einvoiceEnvironment: 'sandbox',
      vatRatePercent: readiness.vatRatePercent,
      readiness,
    }
  }
  return {
    ...toTaxConfigurationResource(row),
    vatRatePercent: readiness.vatRatePercent,
    readiness,
  }
}

export async function getApplicableContractTax(
  ctx: AccessContext,
  query: {
    organizationId?: string
    legalEntityId: string
    vatApplicable?: boolean
    taxCode?: string
    at?: Date
  },
) {
  if (
    !hasPermission(ctx, PERMISSIONS.TAX_VIEW) &&
    !hasPermission(ctx, PERMISSIONS.CONTRACT_CREATE) &&
    !hasPermission(ctx, PERMISSIONS.CONTRACT_UPDATE) &&
    !hasPermission(ctx, PERMISSIONS.EXPENSE_CREATE) &&
    !hasPermission(ctx, PERMISSIONS.EXPENSE_EDIT) &&
    !hasPermission(ctx, PERMISSIONS.VENDOR_BILL_CREATE)
  ) {
    assertPermission(ctx, PERMISSIONS.TAX_VIEW)
  }
  const organizationId = resolveTaxOrganization(ctx, query.organizationId)
  const vatApplicable = query.vatApplicable !== false
  const at = query.at ?? new Date()
  try {
    const resolved = await resolveApplicableTax({
      organizationId,
      legalEntityId: query.legalEntityId,
      at,
      vatApplicable,
      taxCode: query.taxCode,
      transactionType: 'CONTRACT',
    })
    return {
      ready: true,
      vatApplicable,
      taxCode: resolved.taxCode,
      taxRatePercent: resolved.taxRatePercent,
      pricingMode: resolved.pricingMode.toLowerCase(),
      taxTreatment: resolved.taxTreatment.toLowerCase(),
    }
  } catch (error) {
    const failure = taxConfigurationFailure(error)
    return {
      ready: false,
      vatApplicable,
      taxRatePercent: vatApplicable ? undefined : '0.00',
      message: failure.message,
    }
  }
}

export async function updateTaxConfiguration(
  ctx: AccessContext,
  body: {
    organizationId?: string
    legalEntityId: string
    vatRegistrationStatus?: string
    vatRegistrationNumber?: string
    registeredName?: string
    registeredAddress?: string
    vatEffectiveDate?: Date
    defaultTaxCodeId?: string
    defaultPricingMode?: string
    vatRatePercent?: string
    einvoicingEnabled?: boolean
    einvoiceProvider?: string
    einvoiceEnvironment?: string
  },
  meta: RequestMeta,
) {
  if (
    !hasPermission(ctx, PERMISSIONS.EINVOICE_MANAGE_SETTINGS) &&
    !hasPermission(ctx, PERMISSIONS.TAX_MANAGE_CODES)
  ) {
    assertPermission(ctx, PERMISSIONS.EINVOICE_MANAGE_SETTINGS)
  }
  const organizationId = resolveTaxOrganization(ctx, body.organizationId)
  if (body.defaultTaxCodeId) {
    const code = await findTaxCodeById(body.defaultTaxCodeId)
    if (!code || String(code.organizationId) !== organizationId) {
      throw invalidField('defaultTaxCodeId', 'Choose a tax code that belongs to this organization.')
    }
  }
  const updated = await upsertTaxConfiguration(organizationId, body.legalEntityId, {
    vatRegistrationStatus: (body.vatRegistrationStatus ?? VAT_REGISTRATION_STATUSES.NOT_REGISTERED).toUpperCase(),
    vatRegistrationNumber: body.vatRegistrationNumber,
    registeredName: body.registeredName,
    registeredAddress: body.registeredAddress,
    vatEffectiveDate: body.vatEffectiveDate,
    defaultTaxCodeId: body.defaultTaxCodeId,
    defaultPricingMode: (body.defaultPricingMode ?? TAX_PRICING_MODES.EXCLUSIVE).toUpperCase(),
    einvoicingEnabled: body.einvoicingEnabled ?? false,
    einvoiceProvider: body.einvoiceProvider
      ? body.einvoiceProvider.toUpperCase()
      : EINVOICE_PROVIDERS.SANDBOX,
    einvoiceEnvironment: (body.einvoiceEnvironment ?? EINVOICE_ENVIRONMENTS.SANDBOX).toUpperCase(),
    updatedBy: ctx.userId,
  })
  if (body.vatRatePercent && body.defaultTaxCodeId) {
    const desiredPercent = normalizeMoney(body.vatRatePercent)
    const current = await findActiveTaxRate(organizationId, body.defaultTaxCodeId, new Date())
    const currentPercent = current
      ? normalizeMoney(String((current as { ratePercent: string }).ratePercent))
      : undefined
    if (!current || currentPercent !== desiredPercent) {
      await insertTaxRate({
        organizationId,
        taxCodeId: body.defaultTaxCodeId,
        ratePercent: desiredPercent,
        // First rate must cover contract start dates; later changes apply from now.
        effectiveFrom: current ? new Date() : new Date('2020-01-01T00:00:00.000Z'),
        createdBy: ctx.userId,
      })
    }
  }
  await recordAuditEvent({
    action: AUDIT_ACTIONS.TAX_CONFIG_UPDATE,
    entityType: AUDIT_ENTITY_TYPES.TAX_CONFIGURATION,
    entityId: updated?.id,
    actorUserId: ctx.userId,
    organizationId,
    meta,
    metadata: { legalEntityId: body.legalEntityId, vatRatePercent: body.vatRatePercent },
  })
  const readiness = await inspectContractTaxReadiness({
    organizationId,
    legalEntityId: body.legalEntityId,
  })
  return { ...toTaxConfigurationResource(updated!), vatRatePercent: readiness.vatRatePercent, readiness }
}

export async function getTaxOverview(ctx: AccessContext, query: { organizationId?: string; legalEntityId?: string }) {
  assertPermission(ctx, PERMISSIONS.TAX_VIEW)
  const organizationId = resolveTaxOrganization(ctx, query.organizationId)
  const periodFilter: Record<string, unknown> = { organizationId, status: 'OPEN' }
  if (query.legalEntityId) periodFilter.legalEntityId = query.legalEntityId
  const periods = await listTaxPeriods(periodFilter)
  const currentPeriod = periods[0] ? toTaxPeriodResource(periods[0]) : null

  const txFilter: Record<string, unknown> = { organizationId }
  if (query.legalEntityId) txFilter.legalEntityId = query.legalEntityId
  if (currentPeriod) txFilter.taxPeriodId = currentPeriod.id
  const tx = await listTaxTransactions(txFilter, 0, 5000)

  let taxableSales = '0.00'
  let outputVat = '0.00'
  let inputVat = '0.00'
  let adjustments = '0.00'
  for (const row of tx.items) {
    const source = String(row.sourceType)
    const taxAmount = normalizeMoney(String(row.taxAmount))
    const taxableAmount = normalizeMoney(String(row.taxableAmount))
    if (source === TAX_SOURCE_TYPES.CREDIT_NOTE) {
      adjustments = addMoney(adjustments, taxAmount)
      outputVat = subtractMoney(outputVat, taxAmount, true)
      continue
    }
    if (source === TAX_SOURCE_TYPES.SUPPLIER_CREDIT_NOTE) {
      adjustments = addMoney(adjustments, taxAmount)
      inputVat = subtractMoney(inputVat, taxAmount, true)
      continue
    }
    if ((TAX_PURCHASE_SOURCE_TYPES as readonly string[]).includes(source)) {
      inputVat = addMoney(inputVat, taxAmount)
      continue
    }
    taxableSales = addMoney(taxableSales, taxableAmount)
    outputVat = addMoney(outputVat, taxAmount)
  }
  const netVat = subtractMoney(outputVat, inputVat, true)

  const einvoiceStatusCounts = await countEInvoicesByStatus(organizationId, query.legalEntityId)
  return {
    currentPeriod,
    taxableSales,
    outputVat,
    inputVat,
    netVat,
    netVatPosition: Number(netVat) >= 0 ? 'payable' : 'recoverable',
    adjustments,
    transactionCount: tx.total,
    openIssues: 0,
    einvoiceStatusCounts,
    note: TAX_ADVISER_NOTE,
  }
}

export async function getVatReport(ctx: AccessContext, query: { organizationId?: string; legalEntityId: string; taxPeriodId?: string }) {
  assertPermission(ctx, PERMISSIONS.TAX_VIEW_REPORTS)
  const organizationId = resolveTaxOrganization(ctx, query.organizationId)
  const filter: Record<string, unknown> = { organizationId, legalEntityId: query.legalEntityId }
  if (query.taxPeriodId) filter.taxPeriodId = query.taxPeriodId
  const page = await listTaxTransactions(filter, 0, 10000)
  const grouped = new Map<
    string,
    { taxCode: string; taxTreatment: string; sourceType: string; taxableAmount: string; taxAmount: string; grossAmount: string; count: number }
  >()
  for (const row of page.items) {
    const taxCode = String(row.taxCode)
    const taxTreatment = String(row.taxTreatment)
    const sourceType = String(row.sourceType)
    const key = `${taxCode}|${taxTreatment}|${sourceType}`
    const current = grouped.get(key) ?? {
      taxCode,
      taxTreatment,
      sourceType,
      taxableAmount: '0.00',
      taxAmount: '0.00',
      grossAmount: '0.00',
      count: 0,
    }
    grouped.set(key, {
      ...current,
      taxableAmount: addMoney(current.taxableAmount, normalizeMoney(String(row.taxableAmount))),
      taxAmount: addMoney(current.taxAmount, normalizeMoney(String(row.taxAmount))),
      grossAmount: addMoney(current.grossAmount, normalizeMoney(String(row.grossAmount))),
      count: current.count + 1,
    })
  }
  const salesRegister: typeof page.items = []
  const purchaseRegister: typeof page.items = []
  const adjustments: typeof page.items = []
  let outputVat = '0.00'
  let inputVat = '0.00'
  for (const row of page.items) {
    const source = String(row.sourceType)
    const taxAmount = normalizeMoney(String(row.taxAmount))
    if ((TAX_ADJUSTMENT_SOURCE_TYPES as readonly string[]).includes(source)) adjustments.push(row)
    if ((TAX_SALES_SOURCE_TYPES as readonly string[]).includes(source)) {
      salesRegister.push(row)
      outputVat =
        source === TAX_SOURCE_TYPES.CREDIT_NOTE
          ? subtractMoney(outputVat, taxAmount, true)
          : addMoney(outputVat, taxAmount)
      continue
    }
    if ((TAX_PURCHASE_SOURCE_TYPES as readonly string[]).includes(source)) {
      purchaseRegister.push(row)
      inputVat =
        source === TAX_SOURCE_TYPES.SUPPLIER_CREDIT_NOTE
          ? subtractMoney(inputVat, taxAmount, true)
          : addMoney(inputVat, taxAmount)
    }
  }
  const netVat = subtractMoney(outputVat, inputVat, true)
  const mapRow = (row: (typeof page.items)[number]) => ({
    documentNumber: row.documentNumber ? String(row.documentNumber) : undefined,
    transactionDate: row.transactionDate,
    sourceType: String(row.sourceType),
    taxCode: String(row.taxCode),
    taxTreatment: String(row.taxTreatment),
    taxableAmount: String(row.taxableAmount),
    taxAmount: String(row.taxAmount),
    grossAmount: String(row.grossAmount),
    customerDisplayName: row.customerDisplayName ? String(row.customerDisplayName) : undefined,
  })
  return {
    legalEntityId: query.legalEntityId,
    taxPeriodId: query.taxPeriodId,
    outputVat,
    inputVat,
    netVat,
    netVatPosition: Number(netVat) >= 0 ? 'payable' : 'recoverable',
    periodSummary: {
      outputVat,
      inputVat,
      netVat,
      salesCount: salesRegister.length,
      purchaseCount: purchaseRegister.length,
      adjustmentCount: adjustments.length,
    },
    salesRegister: salesRegister.map(mapRow),
    purchaseRegister: purchaseRegister.map(mapRow),
    adjustments: adjustments.map(mapRow),
    rows: [...grouped.values()],
    note: TAX_ADVISER_NOTE,
  }
}
