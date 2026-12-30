/**
 * Authoritative tax engine for Appic Fleet financial documents.
 * Classification is resolved from legal-entity configuration, tax codes, effective
 * rates and the document date, then stored as an immutable issued snapshot.
 */
import { DOC_STATUSES } from '../../constants/finance.js'
import {
  TAX_PRICING_MODES,
  TAX_TREATMENTS,
  type TaxPricingMode,
  type TaxTreatment,
} from '../../constants/tax.js'
import {
  findInvoiceById,
  listInvoiceLines,
  type InvoiceLineRecord,
} from '../../repositories/finance/finance.repository.js'
import {
  findActiveTaxRate,
  findTaxCodeByCode,
  findTaxCodeById,
  findTaxConfiguration,
  listTaxTransactionsBySource,
} from '../../repositories/tax/tax.repository.js'
import { invalidField } from '../../utils/httpErrors.js'
import { normalizeMoney } from '../../utils/money.js'
import type { InvoiceLineInput } from '../finance/invoice-calc.js'
import {
  asTaxTreatment,
  defaultPricingMode,
  issuedSnapshotFromLine,
  normalizeTaxCode,
  taxRuleVersionOf,
  taxTotalsAreConsistent,
  type IssuedTaxSnapshot,
} from './tax-engine-rules.js'

export type ResolvedTaxTreatment = {
  taxCode: string
  taxCodeId: string
  taxCodeName: string
  taxDescription: string
  taxTreatment: TaxTreatment
  taxRatePercent: string
  pricingMode: TaxPricingMode
  taxRuleVersion: string
}

export type StampTaxContext = {
  organizationId: string
  legalEntityId: string
  at: Date
  vatApplicable?: boolean
  pricingMode?: TaxPricingMode | string
  transactionType?: string
}

type TaxCodeRow = {
  id: string
  organizationId: unknown
  legalEntityId?: unknown
  code: string
  name: string
  description?: string
  treatment: string
  isActive?: boolean
}

function orgId(value: unknown): string {
  return String(value)
}

async function loadTaxCode(organizationId: string, taxCode?: string, taxCodeId?: string): Promise<TaxCodeRow> {
  const row = taxCodeId
    ? ((await findTaxCodeById(taxCodeId)) as TaxCodeRow | null)
    : taxCode
      ? ((await findTaxCodeByCode(organizationId, taxCode)) as TaxCodeRow | null)
      : null
  if (!row || orgId(row.organizationId) !== organizationId) {
    throw invalidField(
      'taxCode',
      'Tax classification is missing or unknown. Seed tax codes, set a default tax code for this legal entity, or select a tax code on each line before issuing the document.',
    )
  }
  if (row.isActive === false) {
    throw invalidField('taxCode', `Tax code ${row.code} is inactive. Choose an active configured tax code.`)
  }
  return row
}

function isOutOfScopeCode(row: TaxCodeRow): boolean {
  return (
    String(row.code).toUpperCase() === 'OUT_OF_SCOPE' ||
    String(row.treatment).toUpperCase() === TAX_TREATMENTS.OUT_OF_SCOPE
  )
}

async function loadDefaultVatTaxCode(
  organizationId: string,
  config: { defaultTaxCodeId?: unknown } | null,
): Promise<TaxCodeRow> {
  if (config?.defaultTaxCodeId) {
    const configured = await loadTaxCode(organizationId, undefined, String(config.defaultTaxCodeId))
    if (!isOutOfScopeCode(configured)) return configured
  }
  const standard = (await findTaxCodeByCode(organizationId, 'STANDARD')) as TaxCodeRow | null
  if (standard) return loadTaxCode(organizationId, 'STANDARD')
  throw invalidField(
    'taxCode',
    'Tax classification is missing. Set a default tax code on the legal entity tax configuration, seed the STANDARD tax code, or select a tax code on each line.',
  )
}

export async function resolveApplicableTax(input: {
  organizationId: string
  legalEntityId: string
  at: Date
  taxCode?: string
  taxCodeId?: string
  pricingMode?: TaxPricingMode | string
  vatApplicable?: boolean
  transactionType?: string
}): Promise<ResolvedTaxTreatment> {
  const config = await findTaxConfiguration(input.organizationId, input.legalEntityId)
  // Contract / document VAT follows the VAT flag. Legal-entity registration is not used to apply VAT.
  const vatApplicable = input.vatApplicable ?? true
  const requestedCode = normalizeTaxCode(input.taxCode)

  let codeRow: TaxCodeRow
  if (!vatApplicable) {
    codeRow = await loadTaxCode(input.organizationId, 'OUT_OF_SCOPE')
  } else if (requestedCode || input.taxCodeId) {
    const requested = await loadTaxCode(input.organizationId, requestedCode, input.taxCodeId)
    codeRow = isOutOfScopeCode(requested)
      ? await loadDefaultVatTaxCode(input.organizationId, config)
      : requested
  } else {
    codeRow = await loadDefaultVatTaxCode(input.organizationId, config)
  }

  if (codeRow.legalEntityId && String(codeRow.legalEntityId) !== input.legalEntityId) {
    throw invalidField('taxCode', `Tax code ${codeRow.code} is not configured for this legal entity.`)
  }

  const rate = await findActiveTaxRate(input.organizationId, codeRow.id, input.at)
  if (!rate) {
    throw invalidField(
      'taxRatePercent',
      `No effective tax rate is configured for ${codeRow.code} on ${input.at.toISOString().slice(0, 10)}.`,
    )
  }

  const treatment = asTaxTreatment(String(codeRow.treatment)) ?? TAX_TREATMENTS.STANDARD_RATED
  const pricingMode = defaultPricingMode(
    input.pricingMode ?? (config?.defaultPricingMode ? String(config.defaultPricingMode) : TAX_PRICING_MODES.EXCLUSIVE),
  )
  const rateId = String((rate as { id: string }).id)
  const effectiveFrom = (rate as { effectiveFrom: Date }).effectiveFrom

  return {
    taxCode: String(codeRow.code).toUpperCase(),
    taxCodeId: codeRow.id,
    taxCodeName: String(codeRow.name),
    taxDescription: String(codeRow.description ?? codeRow.name),
    taxTreatment: treatment,
    taxRatePercent: normalizeMoney(String((rate as { ratePercent: string }).ratePercent)),
    pricingMode,
    taxRuleVersion: taxRuleVersionOf(codeRow.id, rateId, effectiveFrom),
  }
}

export async function stampDocumentTaxLines(
  context: StampTaxContext,
  lines: InvoiceLineInput[],
): Promise<InvoiceLineInput[]> {
  const stamped: InvoiceLineInput[] = []
  for (const line of lines) {
    const resolved = await resolveApplicableTax({
      organizationId: context.organizationId,
      legalEntityId: context.legalEntityId,
      at: context.at,
      taxCode: line.taxCode,
      taxCodeId: line.taxCodeId,
      pricingMode: line.pricingMode ?? context.pricingMode,
      vatApplicable: context.vatApplicable,
      transactionType: context.transactionType,
    })
    stamped.push({
      ...line,
      taxCode: resolved.taxCode,
      taxCodeId: resolved.taxCodeId,
      taxCodeName: resolved.taxCodeName,
      taxDescription: resolved.taxDescription,
      taxTreatment: resolved.taxTreatment,
      taxRatePercent: resolved.taxRatePercent,
      pricingMode: line.pricingMode ?? resolved.pricingMode,
      taxRuleVersion: resolved.taxRuleVersion,
    })
  }
  return stamped
}

export function assertIssuedTaxDocument(input: {
  taxableAmount: string
  taxAmount: string
  totalAmount: string
  lines: Array<{
    taxCode?: string
    taxTreatment?: string
    taxRatePercent: string
    taxableAmount: string
    taxAmount: string
    lineTotal: string
    pricingMode?: string
  }>
}) {
  if (!taxTotalsAreConsistent(input.taxableAmount, input.taxAmount, input.totalAmount)) {
    throw invalidField('totalAmount', 'Invoice taxable amount plus VAT must equal the invoice total.')
  }
  for (const line of input.lines) {
    try {
      issuedSnapshotFromLine(line)
    } catch (error) {
      throw invalidField(
        'taxCode',
        error instanceof Error
          ? error.message
          : 'Tax classification is missing. Select a configured tax code before issuing this document.',
      )
    }
    if (!taxTotalsAreConsistent(line.taxableAmount, line.taxAmount, line.lineTotal)) {
      throw invalidField('lines', 'Each line taxable amount plus VAT must equal the line total.')
    }
  }
}

export function snapshotsFromIssuedLines(
  lines: Array<{
    taxCode?: string
    taxCodeId?: string
    taxCodeName?: string
    taxDescription?: string
    taxTreatment?: string
    taxRatePercent: string
    pricingMode?: string
    taxableAmount: string
    taxAmount: string
    lineTotal: string
    taxRuleVersion?: string
  }>,
): IssuedTaxSnapshot[] {
  return lines.map((line) => {
    try {
      return issuedSnapshotFromLine(line)
    } catch (error) {
      throw invalidField(
        'taxCode',
        error instanceof Error
          ? error.message
          : 'Tax classification is missing. Do not issue a document with an uncoded tax line.',
      )
    }
  })
}

async function issuedSnapshotsForSource(organizationId: string, sourceType: string, sourceId: string) {
  return listTaxTransactionsBySource(organizationId, sourceType, sourceId)
}

function matchIssuedSnapshot(
  line: { taxCode?: string; taxRatePercent: string },
  snapshots: Array<Record<string, unknown>>,
): Record<string, unknown> | undefined {
  const code = normalizeTaxCode(line.taxCode)
  if (code) {
    const exact = snapshots.find((row) => String(row.taxCode).toUpperCase() === code)
    if (exact) return exact
  }
  const rate = normalizeMoney(line.taxRatePercent)
  const byRate = snapshots.filter((row) => normalizeMoney(String(row.taxRatePercent)) === rate)
  if (byRate.length === 1) return byRate[0]
  if (snapshots.length === 1) return snapshots[0]
  return undefined
}

/** Read-only projection so posted views use the issued snapshot without rewriting history. */
export async function projectIssuedInvoiceLines(
  organizationId: string,
  invoiceId: string,
  status: string,
  lines: InvoiceLineRecord[],
): Promise<InvoiceLineRecord[]> {
  if (status !== DOC_STATUSES.POSTED && status !== DOC_STATUSES.VOIDED) return lines
  if (lines.every((line) => normalizeTaxCode(line.taxCode))) return lines
  const snapshots = await issuedSnapshotsForSource(organizationId, 'INVOICE', invoiceId)
  if (!snapshots.length) return lines
  return lines.map((line) => {
    if (normalizeTaxCode(line.taxCode)) return line
    const snapshot = matchIssuedSnapshot(line, snapshots)
    if (!snapshot) return line
    return {
      ...line,
      taxCode: String(snapshot.taxCode),
      taxCodeId: snapshot.taxCodeId ? String(snapshot.taxCodeId) : line.taxCodeId,
      taxTreatment: snapshot.taxTreatment ? String(snapshot.taxTreatment) : line.taxTreatment,
      pricingMode: snapshot.pricingMode ? String(snapshot.pricingMode) : line.pricingMode,
    }
  })
}

export async function sourceTaxForInvoiceLine(invoiceId: string, line: InvoiceLineRecord) {
  if (normalizeTaxCode(line.taxCode) && line.taxTreatment) {
    return {
      taxCode: line.taxCode,
      taxCodeId: line.taxCodeId,
      taxCodeName: line.taxCodeName,
      taxDescription: line.taxDescription,
      taxTreatment: line.taxTreatment,
      taxRatePercent: line.taxRatePercent,
      pricingMode: line.pricingMode,
      taxRuleVersion: line.taxRuleVersion,
    }
  }
  const invoice = await findInvoiceById(invoiceId)
  if (!invoice) {
    throw invalidField('invoiceId', 'Original invoice was not found.')
  }
  const snapshots = await issuedSnapshotsForSource(invoice.organizationId, 'INVOICE', invoice.id)
  const snapshot = matchIssuedSnapshot(line, snapshots)
  if (!snapshot) {
    throw invalidField(
      'taxCode',
      'The original invoice line is missing a tax classification. Review the tax-code mismatch report before issuing a correction.',
    )
  }
  return {
    taxCode: String(snapshot.taxCode),
    taxCodeId: snapshot.taxCodeId ? String(snapshot.taxCodeId) : undefined,
    taxTreatment: String(snapshot.taxTreatment),
    taxRatePercent: String(snapshot.taxRatePercent),
    pricingMode: snapshot.pricingMode ? String(snapshot.pricingMode) : line.pricingMode,
  }
}

export async function loadProjectedInvoiceLines(invoice: {
  id: string
  organizationId: string
  status: string
}) {
  const lines = await listInvoiceLines(invoice.id)
  return projectIssuedInvoiceLines(invoice.organizationId, invoice.id, invoice.status, lines)
}
