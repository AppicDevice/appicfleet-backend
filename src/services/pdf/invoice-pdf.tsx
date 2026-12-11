import React from 'react'
import { Text, View, StyleSheet } from '@react-pdf/renderer'
import { PdfShell } from './document-shell.js'
import type { PdfBranding } from './pdf-branding.js'

export type InvoicePdfLine = {
  description: string
  amount: string
  discount: string
  totalBeforeTax: string
  taxAmount: string
  balanceAfterTax: string
}

export type InvoicePdfData = {
  trn?: string
  documentNumber?: string
  status: string
  currency: string
  documentDate: string
  dueDate?: string
  rentalDays?: number
  rentalPeriodLabel?: string
  orderNumber?: string
  contractNumber?: string
  vehicleLabel?: string
  plate?: string
  customerName: string
  customerPhone?: string
  customerTrn?: string
  remarks?: string
  lines: InvoicePdfLine[]
  discountTotal: string
  securityDeposit: string
  invoiceAmount: string
  paidAmount: string
  balanceAmount: string
}

const colors = {
  ink: '#0f172a',
  muted: '#64748b',
  line: '#cbd5e1',
  navy: '#0f2744',
  row: '#ffffff',
  rowAlt: '#f8fafc',
  surface: '#eef2f7',
}

const s = StyleSheet.create({
  title: {
    fontSize: 16,
    fontFamily: 'Helvetica-Bold',
    color: colors.navy,
    marginBottom: 10,
    textAlign: 'center',
  },
  metaWrap: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 10,
  },
  metaCol: {
    flexGrow: 1,
    flexBasis: 0,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 4,
    overflow: 'hidden',
  },
  metaRow: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
    minHeight: 18,
  },
  metaRowLast: {
    borderBottomWidth: 0,
  },
  metaLabel: {
    width: '42%',
    fontSize: 8,
    color: colors.muted,
    backgroundColor: colors.surface,
    paddingVertical: 4,
    paddingHorizontal: 6,
    fontFamily: 'Helvetica-Bold',
  },
  metaValue: {
    width: '58%',
    fontSize: 8,
    color: colors.ink,
    paddingVertical: 4,
    paddingHorizontal: 6,
  },
  billTo: {
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 4,
    marginBottom: 10,
    overflow: 'hidden',
  },
  billToHeader: {
    backgroundColor: colors.navy,
    paddingVertical: 5,
    paddingHorizontal: 8,
  },
  billToHeaderText: {
    color: '#FFFFFF',
    fontSize: 9,
    fontFamily: 'Helvetica-Bold',
  },
  billToBody: {
    paddingVertical: 8,
    paddingHorizontal: 8,
    backgroundColor: colors.rowAlt,
  },
  billToName: {
    fontSize: 11,
    fontFamily: 'Helvetica-Bold',
    color: colors.ink,
    marginBottom: 3,
  },
  billToLine: {
    fontSize: 8,
    color: colors.ink,
    marginBottom: 2,
  },
  table: {
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 4,
    overflow: 'hidden',
    marginBottom: 10,
  },
  header: {
    flexDirection: 'row',
    backgroundColor: colors.navy,
  },
  headerCell: {
    color: '#FFFFFF',
    fontSize: 7,
    fontFamily: 'Helvetica-Bold',
    paddingVertical: 6,
    paddingHorizontal: 4,
    borderRightWidth: 1,
    borderRightColor: 'rgba(255,255,255,0.25)',
  },
  headerCellLast: {
    borderRightWidth: 0,
  },
  row: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
    backgroundColor: colors.row,
    minHeight: 18,
  },
  rowAlt: {
    backgroundColor: colors.rowAlt,
  },
  cell: {
    fontSize: 7.5,
    color: colors.ink,
    paddingVertical: 4,
    paddingHorizontal: 4,
    borderRightWidth: 1,
    borderRightColor: colors.line,
  },
  cellLast: {
    borderRightWidth: 0,
  },
  cellRight: {
    textAlign: 'right',
  },
  colDesc: { width: '28%' },
  colAmount: { width: '14%' },
  colDiscount: { width: '12%' },
  colBefore: { width: '16%' },
  colTax: { width: '15%' },
  colBalance: { width: '15%' },
  bottom: {
    flexDirection: 'row',
    gap: 10,
  },
  remarks: {
    flexGrow: 1.2,
    flexBasis: 0,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 4,
    minHeight: 88,
    overflow: 'hidden',
  },
  remarksHeader: {
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
    paddingVertical: 5,
    paddingHorizontal: 8,
  },
  remarksHeaderText: {
    fontSize: 8,
    fontFamily: 'Helvetica-Bold',
    color: colors.navy,
  },
  remarksBody: {
    padding: 8,
    fontSize: 8,
    color: colors.ink,
    lineHeight: 1.4,
  },
  summary: {
    flexGrow: 1,
    flexBasis: 0,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 4,
    overflow: 'hidden',
  },
  summaryRow: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
    minHeight: 20,
  },
  summaryRowLast: {
    borderBottomWidth: 0,
    backgroundColor: colors.navy,
  },
  summaryLabel: {
    width: '55%',
    fontSize: 8,
    color: colors.ink,
    paddingVertical: 5,
    paddingHorizontal: 8,
    backgroundColor: colors.surface,
    fontFamily: 'Helvetica-Bold',
  },
  summaryValue: {
    width: '45%',
    fontSize: 8,
    color: colors.ink,
    paddingVertical: 5,
    paddingHorizontal: 8,
    textAlign: 'right',
  },
  summaryLabelStrong: {
    width: '55%',
    fontSize: 9,
    color: '#FFFFFF',
    paddingVertical: 6,
    paddingHorizontal: 8,
    fontFamily: 'Helvetica-Bold',
  },
  summaryValueStrong: {
    width: '45%',
    fontSize: 9,
    color: '#FFFFFF',
    paddingVertical: 6,
    paddingHorizontal: 8,
    textAlign: 'right',
    fontFamily: 'Helvetica-Bold',
  },
  signatures: {
    flexDirection: 'row',
    marginTop: 18,
    gap: 12,
  },
  signBox: {
    flexGrow: 1,
    flexBasis: 0,
    borderTopWidth: 1,
    borderTopColor: colors.line,
    paddingTop: 6,
  },
  signLabel: {
    fontSize: 8,
    color: colors.muted,
    textAlign: 'center',
  },
})

function formatMoney(value?: string): string {
  const raw = (value ?? '0.00').replace(/,/g, '')
  const num = Number(raw)
  if (!Number.isFinite(num)) return value || '0.00'
  return num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

function Meta({
  label,
  value,
  last,
}: {
  label: string
  value?: string
  last?: boolean
}) {
  return (
    <View style={[s.metaRow, last ? s.metaRowLast : {}]}>
      <Text style={s.metaLabel}>{label}</Text>
      <Text style={s.metaValue}>{value?.trim() || '—'}</Text>
    </View>
  )
}

function SummaryRow({
  label,
  value,
  strong,
}: {
  label: string
  value: string
  strong?: boolean
}) {
  if (strong) {
    return (
      <View style={[s.summaryRow, s.summaryRowLast]}>
        <Text style={s.summaryLabelStrong}>{label}</Text>
        <Text style={s.summaryValueStrong}>{formatMoney(value)}</Text>
      </View>
    )
  }
  return (
    <View style={s.summaryRow}>
      <Text style={s.summaryLabel}>{label}</Text>
      <Text style={s.summaryValue}>{formatMoney(value)}</Text>
    </View>
  )
}

export function InvoicePdfDocument({
  branding,
  data,
}: {
  branding: PdfBranding
  data: InvoicePdfData
}) {
  return (
    <PdfShell branding={branding}>
      <Text style={s.title}>Tax Invoice</Text>

      <View style={s.metaWrap}>
        <View style={s.metaCol}>
          <Meta label="TRN" value={data.trn} />
          <Meta label="Invoice #" value={data.documentNumber || 'Draft'} />
          <Meta label="Invoice Date" value={data.documentDate} />
          <Meta label="Invoice Status" value={data.status} last />
        </View>
        <View style={s.metaCol}>
          <Meta label="Currency" value={data.currency} />
          <Meta
            label="Number of Days"
            value={
              data.rentalDays != null
                ? `${data.rentalDays} Day${data.rentalDays === 1 ? '' : 's'}${
                    data.rentalPeriodLabel ? ` (${data.rentalPeriodLabel})` : ''
                  }`
                : undefined
            }
          />
          <Meta label="Order" value={data.orderNumber || data.documentNumber} />
          <Meta label="Contract" value={data.contractNumber} last />
        </View>
      </View>

      <View style={s.billTo}>
        <View style={s.billToHeader}>
          <Text style={s.billToHeaderText}>Invoice To</Text>
        </View>
        <View style={s.billToBody}>
          <Text style={s.billToName}>{data.customerName || '—'}</Text>
          {data.customerPhone ? (
            <Text style={s.billToLine}>Contact No.: {data.customerPhone}</Text>
          ) : null}
          {data.customerTrn ? <Text style={s.billToLine}>TRN: {data.customerTrn}</Text> : null}
          {data.vehicleLabel ? (
            <Text style={s.billToLine}>Vehicle: {data.vehicleLabel}</Text>
          ) : null}
          {data.plate && !data.vehicleLabel?.includes(data.plate) ? (
            <Text style={s.billToLine}>Plate: {data.plate}</Text>
          ) : null}
        </View>
      </View>

      <View style={s.table}>
        <View style={s.header}>
          <Text style={[s.headerCell, s.colDesc]}>Description</Text>
          <Text style={[s.headerCell, s.colAmount, s.cellRight]}>Amount</Text>
          <Text style={[s.headerCell, s.colDiscount, s.cellRight]}>Discount</Text>
          <Text style={[s.headerCell, s.colBefore, s.cellRight]}>Total Before Tax</Text>
          <Text style={[s.headerCell, s.colTax, s.cellRight]}>Tax 5% Standard Rate</Text>
          <Text style={[s.headerCell, s.headerCellLast, s.colBalance, s.cellRight]}>
            Balance After Tax
          </Text>
        </View>
        {data.lines.length === 0 ? (
          <View style={s.row}>
            <Text style={[s.cell, s.cellLast, { width: '100%', color: colors.muted }]}>
              No invoice lines yet.
            </Text>
          </View>
        ) : (
          data.lines.map((line, index) => (
            <View key={`${line.description}-${index}`} style={[s.row, index % 2 === 1 ? s.rowAlt : {}]}>
              <Text style={[s.cell, s.colDesc]}>{line.description}</Text>
              <Text style={[s.cell, s.colAmount, s.cellRight]}>{formatMoney(line.amount)}</Text>
              <Text style={[s.cell, s.colDiscount, s.cellRight]}>{formatMoney(line.discount)}</Text>
              <Text style={[s.cell, s.colBefore, s.cellRight]}>{formatMoney(line.totalBeforeTax)}</Text>
              <Text style={[s.cell, s.colTax, s.cellRight]}>{formatMoney(line.taxAmount)}</Text>
              <Text style={[s.cell, s.cellLast, s.colBalance, s.cellRight]}>
                {formatMoney(line.balanceAfterTax)}
              </Text>
            </View>
          ))
        )}
      </View>

      <View style={s.bottom}>
        <View style={s.remarks}>
          <View style={s.remarksHeader}>
            <Text style={s.remarksHeaderText}>Remarks</Text>
          </View>
          <Text style={s.remarksBody}>{data.remarks?.trim() || '—'}</Text>
        </View>
        <View style={s.summary}>
          <SummaryRow label="Discount" value={data.discountTotal} />
          <SummaryRow label="Security Deposit" value={data.securityDeposit} />
          <SummaryRow label="Invoice Amount" value={data.invoiceAmount} />
          <SummaryRow label="Paid Amount" value={data.paidAmount} />
          <SummaryRow label="Balance" value={data.balanceAmount} strong />
        </View>
      </View>

      <View style={s.signatures}>
        <View style={s.signBox}>
          <Text style={s.signLabel}>Receiver Signature</Text>
        </View>
        <View style={s.signBox}>
          <Text style={s.signLabel}>Manager Signature</Text>
        </View>
        <View style={s.signBox}>
          <Text style={s.signLabel}>Account Signature</Text>
        </View>
      </View>
    </PdfShell>
  )
}
