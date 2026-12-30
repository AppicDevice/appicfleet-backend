/**
 * Read-only tax-code mismatch report. Issued invoices and historical tax
 * submissions are never rewritten by this report.
 */
import { PERMISSIONS } from '../../constants/permissions.js'
import { DOC_STATUSES } from '../../constants/finance.js'
import {
  listCreditNoteLines,
  listCreditNotes,
  listDebitNoteLines,
  listDebitNotes,
  listInvoiceLines,
  listPostedInvoices,
} from '../../repositories/finance/finance.repository.js'
import { listTaxTransactionsBySource } from '../../repositories/tax/tax.repository.js'
import type { AccessContext } from '../../types/access.js'
import { assertPermission } from '../authorization/authorization.service.js'
import { resolveTaxOrganization } from './tax-access.js'
import { displayTaxCode, taxCodesDisagree } from './tax-engine-rules.js'

export type TaxCodeMismatchRow = {
  documentType: string
  documentId: string
  documentNumber?: string
  documentDate: string
  lineDescription?: string
  invoiceTaxCode: string
  invoiceTaxRatePercent?: string
  registerTaxCode?: string
  registerTaxRatePercent?: string
  issue: string
}

function uniqueCodes(values: Array<string | undefined>): string[] {
  return [...new Set(values.map((value) => displayTaxCode(value)))]
}

async function mismatchesForDocument(input: {
  organizationId: string
  documentType: string
  documentId: string
  documentNumber?: string
  documentDate: Date
  lines: Array<{ description?: string; taxCode?: string; taxRatePercent?: string }>
}): Promise<TaxCodeMismatchRow[]> {
  const snapshots = await listTaxTransactionsBySource(input.organizationId, input.documentType, input.documentId)
  const rows: TaxCodeMismatchRow[] = []
  const lineCodes = uniqueCodes(input.lines.map((line) => line.taxCode))
  const registerCodes = uniqueCodes(snapshots.map((row) => String(row.taxCode)))

  for (const line of input.lines) {
    if (!line.taxCode) {
      rows.push({
        documentType: input.documentType,
        documentId: input.documentId,
        documentNumber: input.documentNumber,
        documentDate: input.documentDate.toISOString(),
        lineDescription: line.description,
        invoiceTaxCode: 'UNCODED',
        invoiceTaxRatePercent: line.taxRatePercent,
        registerTaxCode: registerCodes.join(', ') || undefined,
        issue: 'Issued line is missing a stored tax code.',
      })
    }
  }

  if (snapshots.length === 0 && input.lines.length > 0) {
    rows.push({
      documentType: input.documentType,
      documentId: input.documentId,
      documentNumber: input.documentNumber,
      documentDate: input.documentDate.toISOString(),
      invoiceTaxCode: lineCodes.join(', '),
      registerTaxCode: undefined,
      issue: 'Issued document has no tax transaction snapshot.',
    })
  }

  for (const snapshot of snapshots) {
    const registerCode = displayTaxCode(String(snapshot.taxCode))
    const matchingLine = input.lines.find((line) => displayTaxCode(line.taxCode) === registerCode)
    if (!matchingLine && input.lines.some((line) => taxCodesDisagree(line.taxCode, registerCode))) {
      rows.push({
        documentType: input.documentType,
        documentId: input.documentId,
        documentNumber: input.documentNumber,
        documentDate: input.documentDate.toISOString(),
        invoiceTaxCode: lineCodes.join(', '),
        registerTaxCode: registerCode,
        registerTaxRatePercent: String(snapshot.taxRatePercent),
        issue: 'Invoice tax code does not match the tax transaction register.',
      })
    }
  }

  return rows
}

export async function getTaxCodeMismatchReport(
  ctx: AccessContext,
  query: { organizationId?: string; legalEntityId: string },
) {
  assertPermission(ctx, PERMISSIONS.TAX_VIEW_REPORTS)
  const organizationId = resolveTaxOrganization(ctx, query.organizationId)
  const invoices = await listPostedInvoices({
    organizationId,
    legalEntityIds: [query.legalEntityId],
    includeVoided: true,
  })
  const items: TaxCodeMismatchRow[] = []

  for (const invoice of invoices) {
    const lines = await listInvoiceLines(invoice.id)
    items.push(
      ...(await mismatchesForDocument({
        organizationId,
        documentType: 'INVOICE',
        documentId: invoice.id,
        documentNumber: invoice.documentNumber,
        documentDate: invoice.documentDate,
        lines: lines.map((line) => ({
          description: line.description,
          taxCode: line.taxCode,
          taxRatePercent: line.taxRatePercent,
        })),
      })),
    )
  }

  const credits = await listCreditNotes({
    organizationId,
    legalEntityIds: [query.legalEntityId],
    skip: 0,
    take: 10000,
    status: DOC_STATUSES.POSTED,
  })
  for (const note of credits.items) {
    const lines = await listCreditNoteLines(note.id)
    items.push(
      ...(await mismatchesForDocument({
        organizationId,
        documentType: 'CREDIT_NOTE',
        documentId: note.id,
        documentNumber: note.documentNumber,
        documentDate: note.documentDate,
        lines: lines.map((line) => ({
          description: String(line.description ?? ''),
          taxCode: line.taxCode ? String(line.taxCode) : undefined,
          taxRatePercent: line.taxRatePercent ? String(line.taxRatePercent) : undefined,
        })),
      })),
    )
  }

  const debits = await listDebitNotes({
    organizationId,
    legalEntityIds: [query.legalEntityId],
    skip: 0,
    take: 10000,
    status: DOC_STATUSES.POSTED,
  })
  for (const note of debits.items) {
    const lines = await listDebitNoteLines(note.id)
    items.push(
      ...(await mismatchesForDocument({
        organizationId,
        documentType: 'DEBIT_NOTE',
        documentId: note.id,
        documentNumber: note.documentNumber,
        documentDate: note.documentDate,
        lines: lines.map((line) => ({
          description: String(line.description ?? ''),
          taxCode: line.taxCode ? String(line.taxCode) : undefined,
          taxRatePercent: line.taxRatePercent ? String(line.taxRatePercent) : undefined,
        })),
      })),
    )
  }

  return {
    legalEntityId: query.legalEntityId,
    generatedAt: new Date().toISOString(),
    rewritten: false,
    note: 'Read-only comparison of stored document tax codes against issued tax transaction snapshots. Historical invoices and tax submissions are not altered.',
    items,
    count: items.length,
  }
}
