import React from 'react'
import { Document, Image, Page, StyleSheet, Text, View } from '@react-pdf/renderer'
import { LETTERHEAD_CONTENT_BOTTOM } from './apply-letterhead.js'
import {
  contentStyle,
  PDF_CONTENT_INSET,
  PdfHeader,
  pageStyle,
} from './document-shell.js'
import { ensurePdfFonts, pdfArabicFamily, pdfBold, pdfFontFamily } from './pdf-fonts.js'
import type { PdfBranding } from './pdf-branding.js'

ensurePdfFonts()

export type InvoicePdfLine = {
  description: string
  amount: string
  discount: string
  totalBeforeTax: string
  taxAmount: string
  balanceAfterTax: string
  taxRatePercent?: string
  taxCode?: string
  pricingMode?: string
}

export type InvoicePdfData = {
  trn?: string
  documentNumber?: string
  status: string
  paymentStatus?: string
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
  taxableAmount?: string
  taxAmount?: string
  vatRatePercent?: string
  vatTaxCode?: string
  securityDeposit: string
  invoiceAmount: string
  paidAmount: string
  balanceAmount: string
}

const FONT = pdfFontFamily()
const BOLD = pdfBold().fontFamily
const AR = pdfArabicFamily()
const boldStyle = { fontFamily: BOLD }
const arStyle = { fontFamily: AR }
const arBoldStyle = { fontFamily: AR }

const colors = {
  navy: '#1A3B61',
  navyDeep: '#0F2A48',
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
    paddingHorizontal: 3,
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
    paddingHorizontal: 3,
    fontSize: 7,
    fontFamily: FONT,
    color: colors.black,
    lineHeight: 1.25,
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
  emptyText: {
    fontSize: 7.5,
    fontFamily: FONT,
    color: colors.muted,
    paddingVertical: 8,
    paddingHorizontal: 6,
  },
  bottom: {
    flexDirection: 'row',
    marginBottom: 4,
  },
  remarksBody: {
    paddingVertical: 6,
    paddingHorizontal: 6,
    minHeight: 72,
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
    fontSize: 7.5,
    ...boldStyle,
    color: colors.navy,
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
    fontSize: 8,
    ...boldStyle,
    color: colors.white,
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
  const raw = (value ?? '0.00').replace(/,/g, '').trim()
  const negative = raw.startsWith('-')
  const unsigned = negative ? raw.slice(1) : raw
  if (!/^\d+(\.\d+)?$/.test(unsigned)) return value || '0.00'
  const [whole = '0', fraction = ''] = unsigned.split('.')
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return `${negative ? '-' : ''}${grouped}.${(fraction + '00').slice(0, 2)}`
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
  style,
}: {
  en: string
  ar: string
  children: React.ReactNode
  style?: object
}) {
  return (
    <View style={[s.section, style ?? {}]}>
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

function invoicePageStyle(branding: PdfBranding) {
  const base = pageStyle(branding)
  return Array.isArray(base) ? [...base, s.pageExtras] : [base, s.pageExtras]
}

function SignatureTrio({ branding }: { branding: PdfBranding }) {
  const bottom = branding.reserveLetterheadSpace
    ? LETTERHEAD_CONTENT_BOTTOM + 8
    : 28
  const blocks = [
    { en: 'Receiver signature', ar: 'توقيع المستلم' },
    { en: 'Manager signature', ar: 'توقيع المدير' },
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

export function InvoicePdfPage({
  branding,
  data,
  titleEn = 'Tax Invoice',
  titleAr = 'فاتورة ضريبية',
  paidStampSrc,
}: {
  branding: PdfBranding
  data: InvoicePdfData
  titleEn?: string
  titleAr?: string
  paidStampSrc?: string
}) {
  const currency = data.currency || 'AED'
  const daysLabel =
    data.rentalDays != null
      ? `${data.rentalDays} day${data.rentalDays === 1 ? '' : 's'}${
          data.rentalPeriodLabel ? ` (${data.rentalPeriodLabel})` : ''
        }`
      : ''

  return (
    <Page size="A4" style={invoicePageStyle(branding)} wrap>
        <PdfHeader branding={branding} />
        <View style={contentStyle(branding)}>
          <View style={s.titleRow}>
            <Text style={s.titleEn}>{titleEn}</Text>
            <Text style={s.titleAr}>{titleAr}</Text>
          </View>
          <View style={s.metaRow}>
            <Text style={s.metaText}>
              {display(data.documentNumber) || 'Draft'} · {display(data.documentDate) || '—'} ·{' '}
              {currency}
            </Text>
            <Text style={s.metaText}>{display(data.status) || '—'}</Text>
          </View>

          <View style={s.twinRow}>
            <View style={s.half}>
              <SectionHead en="Invoice Details" ar="بيانات الفاتورة" />
              <View style={s.fieldGrid}>
                <FieldCell en="TRN" ar="الرقم الضريبي" value={data.trn} />
                <FieldCell
                  en="Invoice no."
                  ar="رقم الفاتورة"
                  value={data.documentNumber || 'Draft'}
                />
                <FieldCell en="Invoice date" ar="تاريخ الفاتورة" value={data.documentDate} />
                <FieldCell en="Due date" ar="تاريخ الاستحقاق" value={data.dueDate} />
                <FieldCell en="Status" ar="الحالة" value={data.status} />
                <FieldCell en="Payment" ar="الدفع" value={data.paymentStatus} />
                <FieldCell en="Currency" ar="العملة" value={currency} lastRow />
              </View>
            </View>
            <View style={s.halfGap} />
            <View style={s.half}>
              <SectionHead en="Rental Reference" ar="مرجع الإيجار" />
              <View style={s.fieldGrid}>
                <FieldCell en="Contract" ar="العقد" value={data.contractNumber} />
                <FieldCell
                  en="Order"
                  ar="الطلب"
                  value={data.orderNumber || data.documentNumber}
                />
                <FieldCell en="Rental period" ar="فترة الإيجار" value={daysLabel} />
                <FieldCell en="Vehicle" ar="المركبة" value={data.vehicleLabel} />
                <FieldCell en="Plate no." ar="رقم اللوحة" value={data.plate} lastRow />
              </View>
            </View>
          </View>

          <Section en="Invoice To" ar="فاتورة إلى">
            <View style={s.fieldGrid}>
              <FieldCell en="Customer" ar="العميل" value={data.customerName} />
              <FieldCell en="Contact no." ar="رقم التواصل" value={data.customerPhone} />
              <FieldCell en="Customer TRN" ar="الرقم الضريبي" value={data.customerTrn} lastRow />
            </View>
          </Section>

          <Section en="Invoice Lines" ar="بنود الفاتورة">
            <View style={s.tableHead}>
              <View style={[s.tableHeadCell, s.colDesc]}>
                <Text style={s.tableHeadEn}>Description</Text>
                <Text style={s.tableHeadAr}>الوصف</Text>
              </View>
              <View style={[s.tableHeadCell, s.colAmount]}>
                <Text style={[s.tableHeadEn, s.cellRight]}>Amount</Text>
                <Text style={[s.tableHeadAr, s.cellRight]}>المبلغ</Text>
              </View>
              <View style={[s.tableHeadCell, s.colDiscount]}>
                <Text style={[s.tableHeadEn, s.cellRight]}>Discount</Text>
                <Text style={[s.tableHeadAr, s.cellRight]}>الخصم</Text>
              </View>
              <View style={[s.tableHeadCell, s.colBefore]}>
                <Text style={[s.tableHeadEn, s.cellRight]}>Before tax</Text>
                <Text style={[s.tableHeadAr, s.cellRight]}>قبل الضريبة</Text>
              </View>
              <View style={[s.tableHeadCell, s.colTax]}>
                <Text style={[s.tableHeadEn, s.cellRight]}>
                  Tax{data.vatTaxCode ? ` ${data.vatTaxCode}` : ''}{data.vatRatePercent ? ` ${data.vatRatePercent}%` : ''}
                </Text>
                <Text style={[s.tableHeadAr, s.cellRight]}>الضريبة</Text>
              </View>
              <View style={[s.tableHeadCell, s.colBalance]}>
                <Text style={[s.tableHeadEn, s.cellRight]}>After tax</Text>
                <Text style={[s.tableHeadAr, s.cellRight]}>بعد الضريبة</Text>
              </View>
            </View>
            {data.lines.length === 0 ? (
              <View
                style={{
                  flexDirection: 'row',
                  justifyContent: 'space-between',
                  paddingVertical: 8,
                  paddingHorizontal: 6,
                }}
              >
                <Text style={[s.emptyText, { paddingVertical: 0, paddingHorizontal: 0 }]}>
                  No invoice lines yet
                </Text>
                <Text
                  style={[
                    s.emptyText,
                    { paddingVertical: 0, paddingHorizontal: 0, ...arStyle },
                  ]}
                >
                  لا توجد بنود فاتورة
                </Text>
              </View>
            ) : (
              data.lines.map((line, index) => (
                <View
                  key={`${line.description}-${index}`}
                  style={[s.tableRow, index % 2 === 1 ? s.tableRowAlt : {}]}
                >
                  <Text style={[s.tableCell, s.colDesc]}>{line.description}</Text>
                  <Text style={[s.tableCell, s.colAmount, s.cellRight]}>
                    {formatMoney(line.amount)}
                  </Text>
                  <Text style={[s.tableCell, s.colDiscount, s.cellRight]}>
                    {formatMoney(line.discount)}
                  </Text>
                  <Text style={[s.tableCell, s.colBefore, s.cellRight]}>
                    {formatMoney(line.totalBeforeTax)}
                  </Text>
                  <Text style={[s.tableCell, s.colTax, s.cellRight]}>
                    {formatMoney(line.taxAmount)}
                  </Text>
                  <Text style={[s.tableCell, s.colBalance, s.cellRight]}>
                    {formatMoney(line.balanceAfterTax)}
                  </Text>
                </View>
              ))
            )}
          </Section>

          <View style={s.bottom}>
            <View style={[s.section, { flex: 1.15, marginBottom: 0, marginRight: 5 }]}>
              <SectionHead en="Remarks" ar="ملاحظات" />
              <View style={s.remarksBody}>
                <Text style={s.remarksText}>{display(data.remarks) || '—'}</Text>
              </View>
            </View>
            <View style={[s.section, { flex: 1, marginBottom: 0 }]}>
              <SectionHead en={`Summary (${currency})`} ar={`الملخص (${currency})`} />
              <SummaryRow
                labelEn="Discount"
                labelAr="الخصم"
                value={moneyWithCurrency(currency, data.discountTotal)}
              />
              <SummaryRow
                labelEn="Taxable amount"
                labelAr="المبلغ الخاضع للضريبة"
                value={moneyWithCurrency(currency, data.taxableAmount)}
              />
              <SummaryRow
                labelEn={`VAT${data.vatTaxCode ? ` ${data.vatTaxCode}` : ''}${data.vatRatePercent ? ` ${data.vatRatePercent}%` : ''}`}
                labelAr="ضريبة القيمة المضافة"
                value={moneyWithCurrency(currency, data.taxAmount)}
              />
              <SummaryRow
                labelEn="Invoice amount"
                labelAr="مبلغ الفاتورة"
                value={moneyWithCurrency(currency, data.invoiceAmount)}
              />
              <SummaryRow
                labelEn="Paid amount"
                labelAr="المبلغ المدفوع"
                value={moneyWithCurrency(currency, data.paidAmount)}
              />
              <SummaryRow
                labelEn="Payment status"
                labelAr="حالة الدفع"
                value={data.paymentStatus || '—'}
              />
              <SummaryRow
                labelEn="Outstanding"
                labelAr="الرصيد"
                value={moneyWithCurrency(currency, data.balanceAmount)}
                strong
              />
            </View>
          </View>
          {paidStampSrc ? (
            <View style={{ marginTop: 10, alignItems: 'flex-end' }}>
              <Image src={paidStampSrc} style={{ width: 118, height: 118, objectFit: 'contain' }} />
            </View>
          ) : null}
        </View>
        <SignatureTrio branding={branding} />
      </Page>
  )
}

export function InvoicePdfDocument({
  branding,
  data,
  titleEn = 'Tax Invoice',
  titleAr = 'فاتورة ضريبية',
  paidStampSrc,
}: {
  branding: PdfBranding
  data: InvoicePdfData
  titleEn?: string
  titleAr?: string
  paidStampSrc?: string
}) {
  return (
    <Document>
      <InvoicePdfPage
        branding={branding}
        data={data}
        titleEn={titleEn}
        titleAr={titleAr}
        paidStampSrc={paidStampSrc}
      />
    </Document>
  )
}
