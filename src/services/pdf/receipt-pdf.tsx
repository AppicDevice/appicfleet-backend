import React from 'react'
import { Document, Page, StyleSheet, Text, View } from '@react-pdf/renderer'
import { LETTERHEAD_CONTENT_BOTTOM } from './apply-letterhead.js'
import { contentStyle, PDF_CONTENT_INSET, PdfHeader, pageStyle } from './document-shell.js'
import { ensurePdfFonts, pdfArabicFamily, pdfBold, pdfFontFamily } from './pdf-fonts.js'
import type { PdfBranding } from './pdf-branding.js'

ensurePdfFonts()

export type ReceiptPdfAllocation = {
  invoiceNumber: string
  amount: string
}

export type ReceiptPdfData = {
  organizationTrn?: string
  receiptNumber: string
  status: string
  currency: string
  issuedAt: string
  customerName: string
  customerPhone?: string
  customerTrn?: string
  paymentNumber?: string
  paymentDate?: string
  methodEn: string
  methodAr: string
  externalReference?: string
  notes?: string
  amount: string
  amountInWords: string
  allocatedAmount: string
  unallocatedAmount: string
  allocations: ReceiptPdfAllocation[]
}

const FONT = pdfFontFamily()
const BOLD = pdfBold().fontFamily
const AR = pdfArabicFamily()
const boldStyle = { fontFamily: BOLD }
const arStyle = { fontFamily: AR }
const arBoldStyle = { fontFamily: AR }

const colors = {
  navy: '#1A3B61',
  ink: '#1A3B61',
  muted: '#5A6F86',
  label: '#6B7C90',
  line: '#D1DCE8',
  lineSoft: '#E4ECF4',
  wash: '#EEF4FA',
  washAlt: '#F5F8FC',
  white: '#FFFFFF',
  black: '#0B1220',
}

const s = StyleSheet.create({
  pageExtras: {
    fontFamily: FONT,
    color: colors.black,
    lineHeight: 1.25,
  },
  titleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-end',
    marginBottom: 2,
  },
  titleEn: {
    fontSize: 13,
    ...boldStyle,
    color: colors.navy,
    lineHeight: 1.2,
  },
  titleAr: {
    fontSize: 13,
    ...arBoldStyle,
    color: colors.navy,
    textAlign: 'right',
    lineHeight: 1.2,
  },
  metaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderBottomWidth: 0.6,
    borderBottomColor: colors.line,
    paddingBottom: 3,
    marginBottom: 5,
  },
  metaText: {
    fontSize: 7,
    fontFamily: FONT,
    color: colors.muted,
    lineHeight: 1.25,
  },
  section: {
    borderWidth: 0.6,
    borderColor: colors.line,
    marginBottom: 5,
  },
  sectionHead: {
    backgroundColor: colors.navy,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 3,
    paddingHorizontal: 6,
  },
  sectionHeadText: {
    fontSize: 7.5,
    ...boldStyle,
    color: colors.white,
    lineHeight: 1.2,
  },
  sectionHeadAr: {
    fontSize: 7.5,
    ...arBoldStyle,
    color: colors.white,
    textAlign: 'right',
    lineHeight: 1.2,
  },
  twinRow: {
    flexDirection: 'row',
    marginBottom: 5,
  },
  half: {
    flex: 1,
    borderWidth: 0.6,
    borderColor: colors.line,
  },
  halfGap: {
    width: 5,
  },
  fieldGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  fieldCell: {
    width: '50%',
    borderBottomWidth: 0.5,
    borderBottomColor: colors.lineSoft,
    borderRightWidth: 0.5,
    borderRightColor: colors.lineSoft,
    paddingVertical: 3,
    paddingHorizontal: 5,
    minHeight: 22,
  },
  fieldCellLastRow: {
    borderBottomWidth: 0,
  },
  biLabelRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 4,
    marginBottom: 1,
  },
  fieldLabelEn: {
    fontSize: 6,
    fontFamily: FONT,
    color: colors.label,
    lineHeight: 1.15,
  },
  fieldLabelAr: {
    fontSize: 6,
    ...arStyle,
    color: colors.label,
    textAlign: 'right',
    lineHeight: 1.15,
  },
  fieldValue: {
    fontSize: 8,
    fontFamily: FONT,
    color: colors.black,
    lineHeight: 1.25,
  },
  tableHead: {
    flexDirection: 'row',
    backgroundColor: colors.wash,
    borderBottomWidth: 0.5,
    borderBottomColor: colors.line,
  },
  tableHeadCell: {
    paddingVertical: 4,
    paddingHorizontal: 6,
    justifyContent: 'center',
  },
  tableHeadEn: {
    fontSize: 6.5,
    ...boldStyle,
    color: colors.navy,
    lineHeight: 1.15,
  },
  tableHeadAr: {
    fontSize: 6,
    ...arStyle,
    color: colors.muted,
    lineHeight: 1.15,
  },
  tableRow: {
    flexDirection: 'row',
    borderBottomWidth: 0.5,
    borderBottomColor: colors.lineSoft,
    minHeight: 16,
    alignItems: 'stretch',
  },
  tableRowAlt: {
    backgroundColor: colors.washAlt,
  },
  tableCell: {
    paddingVertical: 4,
    paddingHorizontal: 6,
    fontSize: 7.5,
    fontFamily: FONT,
    color: colors.black,
    lineHeight: 1.25,
  },
  cellRight: {
    textAlign: 'right',
  },
  colInvoice: { width: '70%' },
  colAmount: { width: '30%' },
  emptyText: {
    fontSize: 7.5,
    fontFamily: FONT,
    color: colors.muted,
    paddingVertical: 8,
    paddingHorizontal: 6,
  },
  wordsBody: {
    paddingVertical: 6,
    paddingHorizontal: 6,
  },
  wordsText: {
    fontSize: 8,
    fontFamily: FONT,
    color: colors.black,
    lineHeight: 1.35,
  },
  bottom: {
    flexDirection: 'row',
    marginBottom: 4,
  },
  remarksBody: {
    paddingVertical: 6,
    paddingHorizontal: 6,
    minHeight: 64,
  },
  remarksText: {
    fontSize: 7.5,
    fontFamily: FONT,
    color: colors.black,
    lineHeight: 1.35,
  },
  summaryRow: {
    flexDirection: 'row',
    borderBottomWidth: 0.5,
    borderBottomColor: colors.lineSoft,
    minHeight: 18,
  },
  summaryRowLast: {
    borderBottomWidth: 0,
    backgroundColor: colors.navy,
  },
  summaryLabel: {
    width: '55%',
    paddingVertical: 4,
    paddingHorizontal: 6,
    backgroundColor: colors.wash,
  },
  summaryValue: {
    width: '45%',
    fontSize: 7.5,
    fontFamily: FONT,
    color: colors.black,
    paddingVertical: 4,
    paddingHorizontal: 6,
    textAlign: 'right',
  },
  summaryLabelStrong: {
    width: '55%',
    paddingVertical: 5,
    paddingHorizontal: 6,
  },
  summaryValueStrong: {
    width: '45%',
    fontSize: 8,
    ...boldStyle,
    color: colors.white,
    paddingVertical: 5,
    paddingHorizontal: 6,
    textAlign: 'right',
  },
  signatureRow: {
    position: 'absolute',
    left: PDF_CONTENT_INSET,
    right: PDF_CONTENT_INSET,
    flexDirection: 'row',
    gap: 10,
  },
  signatureBlock: {
    flex: 1,
    alignItems: 'center',
  },
  signatureLine: {
    width: '100%',
    borderBottomWidth: 0.7,
    borderBottomColor: colors.line,
    marginBottom: 4,
    height: 18,
  },
  signatureLabelEn: {
    fontSize: 6.5,
    fontFamily: FONT,
    color: colors.muted,
    textAlign: 'center',
    lineHeight: 1.2,
  },
  signatureLabelAr: {
    fontSize: 6.5,
    ...arStyle,
    color: colors.muted,
    textAlign: 'center',
    lineHeight: 1.2,
  },
})

function display(value?: string) {
  const trimmed = value?.trim()
  return trimmed && trimmed !== '—' ? trimmed : ''
}

function formatMoney(value?: string): string {
  const raw = (value ?? '0.00').replace(/,/g, '')
  const num = Number(raw)
  if (!Number.isFinite(num)) return value || '0.00'
  return num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

function moneyWithCurrency(currency: string | undefined, value?: string) {
  return `${currency || 'AED'} ${formatMoney(value)}`
}

function BiLabel({ en, ar }: { en: string; ar: string }) {
  return (
    <View style={s.biLabelRow}>
      <Text style={s.fieldLabelEn}>{en}</Text>
      <Text style={s.fieldLabelAr}>{ar}</Text>
    </View>
  )
}

function FieldCell({
  en,
  ar,
  value,
  lastRow = false,
}: {
  en: string
  ar: string
  value?: string
  lastRow?: boolean
}) {
  return (
    <View style={[s.fieldCell, lastRow ? s.fieldCellLastRow : {}]}>
      <BiLabel en={en} ar={ar} />
      <Text style={s.fieldValue}>{display(value) || ' '}</Text>
    </View>
  )
}

function SectionHead({ en, ar }: { en: string; ar: string }) {
  return (
    <View style={s.sectionHead}>
      <Text style={s.sectionHeadText}>{en}</Text>
      <Text style={s.sectionHeadAr}>{ar}</Text>
    </View>
  )
}

function Section({
  en,
  ar,
  children,
}: {
  en: string
  ar: string
  children: React.ReactNode
}) {
  return (
    <View style={s.section}>
      <SectionHead en={en} ar={ar} />
      {children}
    </View>
  )
}

function SummaryRow({
  labelEn,
  labelAr,
  value,
  strong,
}: {
  labelEn: string
  labelAr: string
  value: string
  strong?: boolean
}) {
  if (strong) {
    return (
      <View style={[s.summaryRow, s.summaryRowLast]}>
        <View style={s.summaryLabelStrong}>
          <Text style={{ color: colors.white, fontSize: 8, ...boldStyle }}>{labelEn}</Text>
          <Text style={{ color: colors.white, fontSize: 6.5, ...arStyle }}>{labelAr}</Text>
        </View>
        <Text style={s.summaryValueStrong}>{value}</Text>
      </View>
    )
  }
  return (
    <View style={s.summaryRow}>
      <View style={s.summaryLabel}>
        <Text style={{ fontSize: 7.5, ...boldStyle, color: colors.navy }}>{labelEn}</Text>
        <Text style={{ fontSize: 6, ...arStyle, color: colors.muted }}>{labelAr}</Text>
      </View>
      <Text style={s.summaryValue}>{value}</Text>
    </View>
  )
}

function receiptPageStyle(branding: PdfBranding) {
  const base = pageStyle(branding)
  return Array.isArray(base) ? [...base, s.pageExtras] : [base, s.pageExtras]
}

function SignatureTrio({ branding }: { branding: PdfBranding }) {
  const bottom = branding.reserveLetterheadSpace ? LETTERHEAD_CONTENT_BOTTOM + 8 : 28
  const blocks = [
    { en: 'Payer signature', ar: 'توقيع الدافع' },
    { en: 'Received by', ar: 'استلم بواسطة' },
    { en: 'Accounts signature', ar: 'توقيع الحسابات' },
  ]
  return (
    <View style={[s.signatureRow, { bottom }]} fixed>
      {blocks.map((block) => (
        <View key={block.en} style={s.signatureBlock}>
          <View style={s.signatureLine} />
          <Text style={s.signatureLabelEn}>{block.en}</Text>
          <Text style={s.signatureLabelAr}>{block.ar}</Text>
        </View>
      ))}
    </View>
  )
}

export function ReceiptPdfDocument({ branding, data }: { branding: PdfBranding; data: ReceiptPdfData }) {
  const currency = data.currency || 'AED'

  return (
    <Document>
      <Page size="A4" style={receiptPageStyle(branding)} wrap={false}>
        <PdfHeader branding={branding} />
        <View style={contentStyle(branding)}>
          <View style={s.titleRow}>
            <Text style={s.titleEn}>Payment Receipt</Text>
            <Text style={s.titleAr}>إيصال دفع</Text>
          </View>
          <View style={s.metaRow}>
            <Text style={s.metaText}>
              {display(data.receiptNumber) || '—'} · {display(data.issuedAt) || '—'} · {currency}
            </Text>
            <Text style={s.metaText}>{display(data.status) || '—'}</Text>
          </View>

          <View style={s.twinRow}>
            <View style={s.half}>
              <SectionHead en="Receipt Details" ar="بيانات الإيصال" />
              <View style={s.fieldGrid}>
                <FieldCell en="TRN" ar="الرقم الضريبي" value={data.organizationTrn} />
                <FieldCell en="Receipt no." ar="رقم الإيصال" value={data.receiptNumber} />
                <FieldCell en="Issued on" ar="تاريخ الإصدار" value={data.issuedAt} />
                <FieldCell en="Status" ar="الحالة" value={data.status} />
                <FieldCell en="Currency" ar="العملة" value={currency} lastRow />
              </View>
            </View>
            <View style={s.halfGap} />
            <View style={s.half}>
              <SectionHead en="Payment Reference" ar="مرجع الدفعة" />
              <View style={s.fieldGrid}>
                <FieldCell en="Payment no." ar="رقم الدفعة" value={data.paymentNumber} />
                <FieldCell en="Payment date" ar="تاريخ الدفع" value={data.paymentDate} />
                <FieldCell en="Method" ar="طريقة الدفع" value={data.methodEn} />
                <FieldCell en="Reference" ar="المرجع" value={data.externalReference} lastRow />
              </View>
            </View>
          </View>

          <Section en="Received From" ar="استلم من">
            <View style={s.fieldGrid}>
              <FieldCell en="Customer" ar="العميل" value={data.customerName} />
              <FieldCell en="Contact no." ar="رقم التواصل" value={data.customerPhone} />
              <FieldCell en="Customer TRN" ar="الرقم الضريبي" value={data.customerTrn} lastRow />
            </View>
          </Section>

          <Section en="Amount Received" ar="المبلغ المستلم">
            <View style={s.wordsBody}>
              <Text style={s.wordsText}>{moneyWithCurrency(currency, data.amount)}</Text>
              <Text style={[s.wordsText, { marginTop: 3, color: colors.muted }]}>{data.amountInWords}</Text>
            </View>
          </Section>

          <Section en="Applied To Invoices" ar="مطبق على الفواتير">
            <View style={s.tableHead}>
              <View style={[s.tableHeadCell, s.colInvoice]}>
                <Text style={s.tableHeadEn}>Invoice</Text>
                <Text style={s.tableHeadAr}>الفاتورة</Text>
              </View>
              <View style={[s.tableHeadCell, s.colAmount]}>
                <Text style={[s.tableHeadEn, s.cellRight]}>Amount</Text>
                <Text style={[s.tableHeadAr, s.cellRight]}>المبلغ</Text>
              </View>
            </View>
            {data.allocations.length === 0 ? (
              <View
                style={{
                  flexDirection: 'row',
                  justifyContent: 'space-between',
                  paddingVertical: 8,
                  paddingHorizontal: 6,
                }}
              >
                <Text style={[s.emptyText, { paddingVertical: 0, paddingHorizontal: 0 }]}>
                  This payment is not allocated to an invoice yet
                </Text>
                <Text style={[s.emptyText, { paddingVertical: 0, paddingHorizontal: 0, ...arStyle }]}>
                  لم يتم تخصيص هذه الدفعة لفاتورة بعد
                </Text>
              </View>
            ) : (
              data.allocations.map((row, index) => (
                <View key={`${row.invoiceNumber}-${index}`} style={[s.tableRow, index % 2 === 1 ? s.tableRowAlt : {}]}>
                  <Text style={[s.tableCell, s.colInvoice]}>{row.invoiceNumber}</Text>
                  <Text style={[s.tableCell, s.colAmount, s.cellRight]}>{formatMoney(row.amount)}</Text>
                </View>
              ))
            )}
          </Section>

          <View style={s.bottom}>
            <View style={[s.section, { flex: 1.15, marginBottom: 0, marginRight: 5 }]}>
              <SectionHead en="Remarks" ar="ملاحظات" />
              <View style={s.remarksBody}>
                <Text style={s.remarksText}>{display(data.notes) || '—'}</Text>
              </View>
            </View>
            <View style={[s.section, { flex: 1, marginBottom: 0 }]}>
              <SectionHead en={`Summary (${currency})`} ar={`الملخص (${currency})`} />
              <SummaryRow
                labelEn="Allocated"
                labelAr="المخصص"
                value={moneyWithCurrency(currency, data.allocatedAmount)}
              />
              <SummaryRow
                labelEn="Unallocated"
                labelAr="غير المخصص"
                value={moneyWithCurrency(currency, data.unallocatedAmount)}
              />
              <SummaryRow
                labelEn="Amount received"
                labelAr="المبلغ المستلم"
                value={moneyWithCurrency(currency, data.amount)}
                strong
              />
            </View>
          </View>
        </View>
        <SignatureTrio branding={branding} />
      </Page>
    </Document>
  )
}
