import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import React from 'react'
import { Circle, Document, Image, Page, Rect, StyleSheet, Svg, Text, View } from '@react-pdf/renderer'
import {
  normalizeDamageDirection,
  normalizeDamagePartKey,
  PDF_DAMAGE_HOTSPOTS,
  PDF_DAMAGE_VIEWBOX,
  type PdfDamagePartKey,
} from './damage-hotspots.js'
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

const FONT = pdfFontFamily()
const BOLD = pdfBold().fontFamily
const AR = pdfArabicFamily()
const boldStyle = { fontFamily: BOLD }
const arStyle = { fontFamily: AR }
const arBoldStyle = { fontFamily: AR }

/** Bundled under backend/assets so production dist/ can still find it (tsc does not copy PNGs). */
function resolveCarMapPath(): string | undefined {
  const moduleDir = path.dirname(fileURLToPath(import.meta.url))
  const candidates = [
    // src/services/pdf or dist/services/pdf → backend/assets
    path.resolve(moduleDir, '../../../assets/car-map.png'),
    path.join(process.cwd(), 'assets', 'car-map.png'),
    path.join(process.cwd(), 'backend', 'assets', 'car-map.png'),
    // Legacy location used by local tsx (src/assets)
    path.resolve(moduleDir, '../../assets/car-map.png'),
    path.join(process.cwd(), 'src', 'assets', 'car-map.png'),
  ]
  return candidates.find((candidate) => {
    try {
      return fs.existsSync(candidate)
    } catch {
      return false
    }
  })
}

const carMapPath = resolveCarMapPath()
const carMapSrc = carMapPath
  ? `data:image/png;base64,${fs.readFileSync(carMapPath).toString('base64')}`
  : undefined

if (!carMapSrc) {
  console.warn(
    '[contract-pdf] car-map.png not found; vehicle diagram will show as unavailable. Ship backend/assets/car-map.png with the deploy.',
  )
}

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
  black: '#111827',
  damageMark: 'rgba(220, 38, 38, 0.48)',
  signatureLine: '#94A3B8',
}

const s = StyleSheet.create({
  pageExtras: {
    fontSize: 8,
    fontFamily: FONT,
    color: colors.black,
    lineHeight: 1.25,
  },
  // —— Page chrome ——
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
  subtitle: {
    fontSize: 7,
    fontFamily: FONT,
    color: colors.muted,
    marginBottom: 5,
    lineHeight: 1.25,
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
  noticeBox: {
    borderWidth: 0.6,
    borderColor: colors.line,
    backgroundColor: colors.wash,
    paddingVertical: 4,
    paddingHorizontal: 6,
    marginBottom: 5,
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 6,
  },
  noticeEn: {
    flex: 1,
    fontSize: 6.5,
    fontFamily: FONT,
    color: colors.muted,
    lineHeight: 1.3,
  },
  noticeAr: {
    flex: 1,
    fontSize: 6.5,
    ...arStyle,
    color: colors.muted,
    textAlign: 'right',
    lineHeight: 1.3,
  },
  // —— Section shell ——
  section: {
    borderWidth: 0.6,
    borderColor: colors.line,
    marginBottom: 4,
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
    gap: 4,
    marginBottom: 4,
  },
  half: {
    flex: 1,
    borderWidth: 0.6,
    borderColor: colors.line,
  },
  // —— Fields ——
  fieldGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  fieldCell: {
    width: '50%',
    borderBottomWidth: 0.4,
    borderBottomColor: colors.lineSoft,
    borderRightWidth: 0.4,
    borderRightColor: colors.lineSoft,
    paddingVertical: 2.5,
    paddingHorizontal: 4,
    minHeight: 18,
  },
  fieldCellFull: {
    width: '100%',
    borderBottomWidth: 0.4,
    borderBottomColor: colors.lineSoft,
    paddingVertical: 2.5,
    paddingHorizontal: 4,
    minHeight: 18,
  },
  fieldCellLastRow: {
    borderBottomWidth: 0,
  },
  biLabelRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 0.5,
  },
  fieldLabelEn: {
    fontSize: 6,
    fontFamily: FONT,
    color: colors.label,
    lineHeight: 1.2,
  },
  fieldLabelAr: {
    fontSize: 6,
    ...arStyle,
    color: colors.label,
    textAlign: 'right',
    lineHeight: 1.2,
  },
  fieldValue: {
    fontSize: 8,
    ...boldStyle,
    color: colors.black,
    lineHeight: 1.2,
  },
  /** Nested Arabic run inside fieldValue — Helvetica has no Arabic glyphs. */
  fieldValueAr: {
    fontSize: 8,
    fontFamily: AR,
    color: colors.black,
    lineHeight: 1.2,
  },
  // —— Table ——
  tableHead: {
    flexDirection: 'row',
    backgroundColor: colors.wash,
    borderBottomWidth: 0.4,
    borderBottomColor: colors.line,
  },
  tableHeadCell: {
    paddingVertical: 2,
    paddingHorizontal: 3,
  },
  tableHeadEn: {
    fontSize: 6,
    ...boldStyle,
    color: colors.navy,
    lineHeight: 1.2,
  },
  tableHeadAr: {
    fontSize: 6,
    ...arStyle,
    color: colors.muted,
    textAlign: 'right',
    lineHeight: 1.2,
  },
  tableRow: {
    flexDirection: 'row',
    borderBottomWidth: 0.4,
    borderBottomColor: colors.lineSoft,
    minHeight: 14,
  },
  tableRowAlt: {
    backgroundColor: colors.washAlt,
  },
  tableCell: {
    paddingVertical: 2,
    paddingHorizontal: 3,
    fontSize: 7,
    fontFamily: FONT,
    color: colors.black,
    lineHeight: 1.2,
  },
  disclaimer: {
    backgroundColor: colors.wash,
    paddingVertical: 2.5,
    paddingHorizontal: 5,
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 4,
  },
  disclaimerText: {
    flex: 1,
    fontSize: 6,
    fontFamily: FONT,
    color: colors.muted,
    lineHeight: 1.25,
  },
  disclaimerAr: {
    flex: 1,
    fontSize: 6,
    ...arStyle,
    color: colors.muted,
    textAlign: 'right',
    lineHeight: 1.25,
  },
  // —— Charges ——
  chargeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 2.5,
    paddingHorizontal: 5,
    borderBottomWidth: 0.4,
    borderBottomColor: colors.lineSoft,
  },
  chargeLabel: {
    flex: 1,
    paddingRight: 6,
  },
  chargeLabelEn: {
    fontSize: 7,
    fontFamily: FONT,
    color: colors.ink,
    lineHeight: 1.2,
  },
  chargeLabelAr: {
    fontSize: 6,
    ...arStyle,
    color: colors.muted,
    lineHeight: 1.15,
  },
  chargeValue: {
    fontSize: 7.5,
    ...boldStyle,
    color: colors.black,
    width: 78,
    textAlign: 'right',
    lineHeight: 1.2,
  },
  chargeGrand: {
    backgroundColor: colors.navy,
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 3.5,
    paddingHorizontal: 5,
  },
  chargeGrandLabel: {
    flex: 1,
    paddingRight: 6,
  },
  chargeGrandText: {
    fontSize: 7.5,
    ...boldStyle,
    color: colors.white,
    lineHeight: 1.2,
  },
  chargeGrandTextAr: {
    fontSize: 6,
    ...arBoldStyle,
    color: colors.white,
    lineHeight: 1.15,
  },
  chargeGrandValue: {
    fontSize: 8,
    ...boldStyle,
    color: colors.white,
    width: 78,
    textAlign: 'right',
    lineHeight: 1.2,
  },
  // —— Terms preview (page 1) ——
  termsPreviewBody: {
    paddingVertical: 3,
    paddingHorizontal: 5,
  },
  termsPreviewItem: {
    marginBottom: 2,
  },
  termsPreviewEn: {
    fontSize: 6,
    fontFamily: FONT,
    color: colors.black,
    lineHeight: 1.25,
  },
  termsPreviewAr: {
    fontSize: 5.5,
    ...arStyle,
    color: colors.muted,
    textAlign: 'right',
    lineHeight: 1.2,
  },
  // —— Signatures (pinned just above page footer) ——
  signatureRow: {
    position: 'absolute',
    left: PDF_CONTENT_INSET,
    right: PDF_CONTENT_INSET,
    flexDirection: 'row',
    gap: 12,
  },
  signatureBlock: {
    flex: 1,
    alignItems: 'center',
  },
  signatureLine: {
    width: '100%',
    borderBottomWidth: 0.6,
    borderBottomColor: colors.signatureLine,
    height: 14,
    marginBottom: 2,
  },
  signatureImage: {
    width: 64,
    height: 16,
    objectFit: 'contain',
    marginBottom: 1,
  },
  signatureLabelEn: {
    fontSize: 7,
    ...boldStyle,
    color: colors.navy,
    textAlign: 'center',
    lineHeight: 1.15,
  },
  signatureLabelAr: {
    fontSize: 6,
    ...arStyle,
    color: colors.muted,
    textAlign: 'center',
    marginTop: 0.5,
    lineHeight: 1.1,
  },
  // —— Inspection page ——
  inspectTwin: {
    flexDirection: 'row',
  },
  inspectCol: {
    flex: 1,
    borderRightWidth: 0.5,
    borderRightColor: colors.line,
  },
  inspectColLast: {
    borderRightWidth: 0,
  },
  inspectMetaGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  inspectMetaCell: {
    width: '50%',
    borderBottomWidth: 0.5,
    borderBottomColor: colors.lineSoft,
    borderRightWidth: 0.5,
    borderRightColor: colors.lineSoft,
    paddingVertical: 3,
    paddingHorizontal: 5,
    minHeight: 20,
  },
  mapWrap: {
    alignItems: 'center',
    paddingVertical: 6,
    paddingHorizontal: 4,
    backgroundColor: colors.washAlt,
  },
  notesBox: {
    marginHorizontal: 5,
    marginBottom: 5,
    borderWidth: 0.5,
    borderColor: colors.line,
    backgroundColor: colors.white,
    padding: 5,
    minHeight: 28,
  },
  notesLabel: {
    fontSize: 6,
    color: colors.label,
    marginBottom: 4,
  },
  notesLine: {
    borderBottomWidth: 0.4,
    borderBottomColor: colors.lineSoft,
    height: 10,
    marginBottom: 2,
  },
  legendBar: {
    backgroundColor: colors.wash,
    paddingVertical: 3,
    paddingHorizontal: 6,
    flexDirection: 'row',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 4,
  },
  legendItem: {
    fontSize: 7,
    fontFamily: FONT,
    color: colors.muted,
    lineHeight: 1.35,
  },
  checklistHead: {
    flexDirection: 'row',
    backgroundColor: colors.wash,
    borderBottomWidth: 0.5,
    borderBottomColor: colors.line,
  },
  checklistHeadCell: {
    paddingVertical: 3,
    paddingHorizontal: 4,
    justifyContent: 'center',
  },
  checklistRow: {
    flexDirection: 'row',
    borderBottomWidth: 0.5,
    borderBottomColor: colors.lineSoft,
    minHeight: 18,
    alignItems: 'stretch',
  },
  checklistCell: {
    paddingVertical: 4,
    paddingHorizontal: 4,
    fontSize: 7.5,
    fontFamily: FONT,
    color: colors.black,
    lineHeight: 1.3,
  },
  checklistItemCell: {
    width: '38%',
    paddingVertical: 4,
    paddingHorizontal: 5,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 4,
  },
  checklistItemEn: {
    flex: 1,
    fontSize: 7.5,
    ...boldStyle,
    color: colors.navy,
    lineHeight: 1.3,
  },
  checklistItemAr: {
    flexShrink: 1,
    maxWidth: '48%',
    fontSize: 7,
    ...arStyle,
    color: colors.muted,
    textAlign: 'right',
    lineHeight: 1.3,
  },
  checklistStatusCell: {
    width: '16%',
    paddingVertical: 4,
    paddingHorizontal: 3,
    fontSize: 7.5,
    fontFamily: FONT,
    color: colors.black,
    textAlign: 'center',
    lineHeight: 1.3,
  },
  checklistRemarksCell: {
    width: '30%',
    paddingVertical: 4,
    paddingHorizontal: 4,
    fontSize: 7,
    fontFamily: FONT,
    color: colors.black,
    lineHeight: 1.3,
  },
  // —— Terms page ——
  termsColHead: {
    backgroundColor: colors.navy,
    flexDirection: 'row',
    paddingVertical: 5,
    paddingHorizontal: 8,
  },
  termsColHeadText: {
    flex: 1,
    fontSize: 8,
    ...boldStyle,
    color: colors.white,
    lineHeight: 1.35,
  },
  termsColHeadAr: {
    flex: 1,
    fontSize: 8,
    ...arBoldStyle,
    color: colors.white,
    textAlign: 'right',
    lineHeight: 1.35,
  },
  termsClauseRow: {
    flexDirection: 'row',
    borderBottomWidth: 0.5,
    borderBottomColor: colors.line,
    borderLeftWidth: 0.75,
    borderRightWidth: 0.75,
    borderColor: colors.line,
  },
  termsClauseCell: {
    flex: 1,
    paddingVertical: 6,
    paddingHorizontal: 7,
  },
  termsClauseCellBorder: {
    borderRightWidth: 0.5,
    borderRightColor: colors.line,
  },
  termsClauseTitle: {
    fontSize: 8,
    ...boldStyle,
    color: colors.navy,
    marginBottom: 2,
    lineHeight: 1.35,
  },
  termsClauseTitleAr: {
    fontSize: 8,
    ...arBoldStyle,
    color: colors.navy,
    textAlign: 'right',
    marginBottom: 2,
    lineHeight: 1.35,
  },
  termsClauseBody: {
    fontSize: 7,
    fontFamily: FONT,
    color: colors.black,
    lineHeight: 1.45,
  },
  termsClauseBodyAr: {
    fontSize: 7,
    ...arStyle,
    color: colors.black,
    textAlign: 'right',
    lineHeight: 1.45,
  },
  // —— Attachments ——
  attachmentGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    padding: 6,
    gap: 6,
  },
  attachmentCard: {
    width: '48.5%',
    borderWidth: 0.5,
    borderColor: colors.line,
    padding: 5,
  },
  attachmentLabel: {
    fontSize: 8,
    ...boldStyle,
    color: colors.navy,
    marginBottom: 4,
    lineHeight: 1.35,
  },
  attachmentImage: {
    width: '100%',
    height: 160,
    objectFit: 'contain',
    backgroundColor: colors.washAlt,
  },
  emptyText: {
    fontSize: 8,
    fontFamily: FONT,
    color: colors.muted,
    padding: 6,
    lineHeight: 1.3,
  },
})

export type ContractPdfCharge = {
  kind: string
  unitAmount?: string
  totalAmount: string
  taxAmount?: string
  currency: string
  quantityDays?: number
  rateType?: string
  periodStart?: string
  periodEnd?: string
}

export type ContractPdfChargesSummary = {
  currency?: string
  netAmount?: string
  taxAmount?: string
  grandTotal?: string
  advanceReceived?: string
  deposit?: string
  paidTotal?: string
  balanceDue?: string
}

export type ContractPdfDamage = {
  direction: string
  directionKey?: string
  partType: string
  partKey?: string
  description: string
}

export type ContractPdfAttachment = {
  label: string
  imageSrc: string
}

export type ContractPdfParty = {
  name?: string
  nationality?: string
  dateOfBirth?: string
  identityNumber?: string
  identityExpiresOn?: string
  identityIssuedOn?: string
  phone?: string
  email?: string
  address?: string
  type?: string
  customerNumber?: string
  companyName?: string
  identityType?: string
  licenseNumber?: string
  licenseExpiresOn?: string
  vatNumber?: string
  alternatePhone?: string
}

export type ContractPdfAdditionalDriver = {
  name?: string
  phone?: string
  licenseNumber?: string
  licenseIssuePlace?: string
  licenseIssuedOn?: string
  licenseExpiresOn?: string
}

export type ContractPdfDriver = {
  name?: string
  nationality?: string
  dateOfBirth?: string
  licenseNumber?: string
  licenseIssuePlace?: string
  licenseIssuedOn?: string
  licenseExpiresOn?: string
  phone?: string
  /** When true, primary driver is the hirer (same person). */
  hirerActingAsDriver?: boolean
  additionalDriverSelected?: boolean
  additionalName?: string
  additionalPhone?: string
  additionalLicense?: string
  additionalLicenseExpiresOn?: string
  additionalDrivers?: ContractPdfAdditionalDriver[]
  staffDriverName?: string
  authorizedContactName?: string
}

export type ContractPdfVehicle = {
  label?: string
  plate?: string
  vin?: string
  make?: string
  model?: string
  year?: string
  color?: string
  category?: string
  transmission?: string
  fuelType?: string
  mileageKm?: string
  mulkiyaNumber?: string
  kmLimit?: string
  fuelPercent?: string
  outDate?: string
  outTime?: string
  kmOut?: string
  givenBy?: string
  inDate?: string
  inTime?: string
  kmIn?: string
  fuelIn?: string
  receivedBy?: string
}

export type ContractPdfVehicleSection = {
  title: string
  titleEn?: string
  titleAr?: string
  vehicle: ContractPdfVehicle
  damages?: ContractPdfDamage[]
}

export type ContractPdfData = {
  contractNumber: string
  status: string
  type: string
  startsAt: string
  endsAt: string
  currency?: string
  dailyRate?: string
  notes?: string
  hirer: ContractPdfParty
  driver: ContractPdfDriver
  vehicle: ContractPdfVehicle
  vehicleSections?: ContractPdfVehicleSection[]
  charges?: ContractPdfCharge[]
  chargesSummary?: ContractPdfChargesSummary
  damages?: ContractPdfDamage[]
  attachments?: ContractPdfAttachment[]
  hirerSignatureSrc?: string
  /** When true, page 1 omits rental charges (replacement PDFs). */
  hideChargesAndTerms?: boolean
  /** Replacement agreement uses the same shell with dual-vehicle content. */
  isReplacementDocument?: boolean
}

const BASIC_TERMS = [
  {
    en: '1. Only listed, eligible drivers may operate the vehicle.',
    ar: '١. يُسمح فقط للسائقين المدرجين والمؤهلين بقيادة المركبة.',
  },
  {
    en: '2. The hirer is responsible for tolls, fines, and fuel top-up.',
    ar: '٢. يتحمل المستأجر رسوم الطرق والغرامات وتعبئة الوقود.',
  },
  {
    en: '3. Insurance excess and damage rules apply as configured.',
    ar: '٣. تُطبق قواعد تحمل التأمين والأضرار حسب الإعدادات.',
  },
  {
    en: '4. Late return fees apply after the scheduled due time.',
    ar: '٤. تُفرض رسوم التأخير بعد الموعد المحدد للإرجاع.',
  },
  {
    en: '5. Full terms continue on the following pages.',
    ar: '٥. تُستكمل الشروط الكاملة في الصفحات التالية.',
  },
] as const

const FULL_TERMS = [
  {
    titleEn: '1. Driver eligibility & authorization',
    bodyEn:
      'Only drivers named on this agreement who hold a valid licence may drive. The hirer remains responsible for all authorized and unauthorized use during the rental period.',
    titleAr: '١. أهلية السائق والتفويض',
    bodyAr:
      'يُسمح بالقيادة فقط للسائقين المدرجين في هذا العقد والحاصلين على رخصة سارية. يبقى المستأجر مسؤولاً عن كل استخدام مصرح أو غير مصرح خلال فترة الإيجار.',
  },
  {
    titleEn: '2. Rental period & extensions',
    bodyEn:
      'The rental starts and ends at the times stated. Extensions require prior approval and may attract additional charges at the prevailing rate.',
    titleAr: '٢. فترة الإيجار والتمديد',
    bodyAr:
      'تبدأ فترة الإيجار وتنتهي في الأوقات المحددة. يتطلب التمديد موافقة مسبقة وقد تُفرض رسوم إضافية بالأسعار السارية.',
  },
  {
    titleEn: '3. Charges, deposits & payment',
    bodyEn:
      'All rental charges, deposits, and optional services are due as shown. Unpaid balances may be recovered from the deposit or charged to the payment method on file.',
    titleAr: '٣. الرسوم والودائع والدفع',
    bodyAr:
      'تستحق جميع رسوم الإيجار والودائع والخدمات الاختيارية كما هو موضح. يمكن استرداد الأرصدة غير المدفوعة من الوديعة أو تحميلها على وسيلة الدفع المسجلة.',
  },
  {
    titleEn: '4. Mileage, fuel, tolls & violations',
    bodyEn:
      'Excess mileage, fuel shortfalls, tolls, and traffic violations are charged to the hirer. Evidence of charges may be provided after the rental ends.',
    titleAr: '٤. المسافة والوقود ورسوم الطرق والمخالفات',
    bodyAr:
      'تُحمّل على المستأجر المسافة الزائدة ونقص الوقود ورسوم الطرق والمخالفات المرورية. قد تُقدَّم أدلة الرسوم بعد انتهاء الإيجار.',
  },
  {
    titleEn: '5. Insurance, accidents & damage',
    bodyEn:
      'Standard cover applies subject to excess. Accidents must be reported immediately. The hirer is liable for damage outside cover or caused by misuse.',
    titleAr: '٥. التأمين والحوادث والأضرار',
    bodyAr:
      'يسري التأمين الأساسي مع التحمل المحدد. يجب الإبلاغ عن الحوادث فوراً. يتحمل المستأجر الأضرار خارج التغطية أو الناتجة عن سوء الاستخدام.',
  },
  {
    titleEn: '6. Permitted vehicle use',
    bodyEn:
      'The vehicle may only be used for lawful purposes within permitted territory. Off-road use, racing, sub-hire, and carrying hazardous goods are prohibited.',
    titleAr: '٦. الاستخدام المسموح للمركبة',
    bodyAr:
      'يُسمح باستخدام المركبة للأغراض المشروعة ضمن النطاق المسموح فقط. يُحظر الاستخدام خارج الطرق والسباق وإعادة التأجير ونقل المواد الخطرة.',
  },
  {
    titleEn: '7. Return, condition & late charges',
    bodyEn:
      'Return the vehicle on time with the agreed fuel level and all accessories. Late returns and condition differences may incur additional fees.',
    titleAr: '٧. الإرجاع والحالة ورسوم التأخير',
    bodyAr:
      'أعد المركبة في الموعد بمستوى الوقود المتفق عليه وجميع الملحقات. قد تُفرض رسوم إضافية على التأخير واختلاف الحالة.',
  },
  {
    titleEn: '8. Post-rental settlement & disputes',
    bodyEn:
      'Final settlement may include post-rental adjustments for damage, tolls, or fines. Disputes should be raised promptly with supporting evidence.',
    titleAr: '٨. التسوية بعد الإيجار والنزاعات',
    bodyAr:
      'قد تشمل التسوية النهائية تعديلات بعد الإيجار للأضرار أو الرسوم أو الغرامات. يُفضَّل رفع النزاعات سريعاً مع الأدلة الداعمة.',
  },
] as const

const CHECKLIST_ITEMS: Array<{
  en: string
  ar: string
  parts: PdfDamagePartKey[]
}> = [
  {
    en: 'Body & paint',
    ar: 'الهيكل والطلاء',
    parts: [
      'front_bumper',
      'rear_bumper',
      'bonnet',
      'boot',
      'roof',
      'door_fl',
      'door_fr',
      'door_rl',
      'door_rr',
      'wing_fl',
      'wing_fr',
      'wing_rl',
      'wing_rr',
    ],
  },
  {
    en: 'Tyres & rims',
    ar: 'الإطارات والجنوط',
    parts: ['cap_fl', 'cap_fr', 'cap_rl', 'cap_rr'],
  },
  {
    en: 'Glass & lights',
    ar: 'الزجاج والأنوار',
    parts: [
      'windscreen_front',
      'windscreen_rear',
      'headlight_l',
      'headlight_r',
      'taillight_l',
      'taillight_r',
    ],
  },
  {
    en: 'Interior & cleanliness',
    ar: 'المقصورة والنظافة',
    parts: ['spare_kit'],
  },
  {
    en: 'Keys, documents & accessories',
    ar: 'المفاتيح والوثائق والملحقات',
    parts: [],
  },
]

function display(value?: string) {
  const trimmed = value?.trim()
  return trimmed && trimmed !== '—' ? trimmed : ''
}

function moneyLabel(currency: string | undefined, amount: string | undefined) {
  const value = display(amount)
  if (!value) return ''
  return currency ? `${currency} ${value}` : value
}

function joinParts(...parts: Array<string | undefined>) {
  return parts.map(display).filter(Boolean).join(' · ')
}

function BiLabel({ en, ar }: { en: string; ar: string }) {
  return (
    <View style={s.biLabelRow}>
      <Text style={s.fieldLabelEn}>{en}</Text>
      <Text style={s.fieldLabelAr}>{ar}</Text>
    </View>
  )
}

const ARABIC_SCRIPT = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]+/g

/** Render mixed EN/AR field values with the correct font per run (fixes نعم → E9F). */
function FieldValueText({ value }: { value?: string }) {
  const text = display(value) || ' '
  if (!/[\u0600-\u06FF]/.test(text)) {
    return <Text style={s.fieldValue}>{text}</Text>
  }
  const parts: Array<{ text: string; arabic: boolean }> = []
  let last = 0
  for (const match of text.matchAll(ARABIC_SCRIPT)) {
    const start = match.index ?? 0
    if (start > last) parts.push({ text: text.slice(last, start), arabic: false })
    parts.push({ text: match[0]!, arabic: true })
    last = start + match[0]!.length
  }
  if (last < text.length) parts.push({ text: text.slice(last), arabic: false })
  return (
    <Text style={s.fieldValue}>
      {parts.map((part, index) =>
        part.arabic ? (
          <Text key={index} style={s.fieldValueAr}>
            {part.text}
          </Text>
        ) : (
          <Text key={index}>{part.text}</Text>
        ),
      )}
    </Text>
  )
}

function FieldCell({
  en,
  ar,
  value,
  full = false,
  lastRow = false,
}: {
  en: string
  ar: string
  value?: string
  full?: boolean
  lastRow?: boolean
}) {
  return (
    <View
      style={[
        full ? s.fieldCellFull : s.fieldCell,
        lastRow ? s.fieldCellLastRow : {},
      ]}
    >
      <BiLabel en={en} ar={ar} />
      <FieldValueText value={value} />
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

function contractPageStyle(branding: PdfBranding) {
  const base = pageStyle(branding)
  return Array.isArray(base) ? [...base, s.pageExtras] : [base, s.pageExtras]
}

function SignatureTrio({
  branding,
  left,
  middle,
  right,
  hirerSignatureSrc,
}: {
  branding: PdfBranding
  left: { en: string; ar: string }
  middle: { en: string; ar: string }
  right: { en: string; ar: string }
  hirerSignatureSrc?: string
}) {
  const blocks = [left, middle, right]
  // Page edge: signatures just above letterhead contacts.
  const bottom = branding.reserveLetterheadSpace
    ? LETTERHEAD_CONTENT_BOTTOM + 8
    : 28
  return (
    <View style={[s.signatureRow, { bottom }]} fixed>
      {blocks.map((block, index) => (
        <View key={block.en} style={s.signatureBlock}>
          {index === 0 && hirerSignatureSrc ? (
            <Image src={hirerSignatureSrc} style={s.signatureImage} />
          ) : (
            <View style={s.signatureLine} />
          )}
          <Text style={s.signatureLabelEn}>{block.en}</Text>
          <Text style={s.signatureLabelAr}>{block.ar}</Text>
        </View>
      ))}
    </View>
  )
}

function chargeAmount(
  charges: ContractPdfCharge[],
  match: (kind: string) => boolean,
): string | undefined {
  const hit = charges.find((c) => match(c.kind.toLowerCase()))
  return hit ? `${hit.currency} ${hit.totalAmount}` : undefined
}

function vehicleMakeModel(vehicle: ContractPdfVehicle) {
  return joinParts(vehicle.make, vehicle.model) || display(vehicle.label)
}

function vehicleTypeYear(vehicle: ContractPdfVehicle) {
  return joinParts(vehicle.category, vehicle.year)
}

function VehicleDetailsFields({
  vehicle,
  data,
  deposit,
  currency,
}: {
  vehicle: ContractPdfVehicle
  data: ContractPdfData
  deposit?: string
  currency: string
}) {
  return (
    <View style={s.fieldGrid}>
      <FieldCell en="Make / model" ar="الشركة / الطراز" value={vehicleMakeModel(vehicle)} />
      <FieldCell en="Type / year" ar="النوع / السنة" value={vehicleTypeYear(vehicle)} />
      <FieldCell en="Plate no." ar="رقم اللوحة" value={vehicle.plate} />
      <FieldCell en="Colour" ar="اللون" value={vehicle.color} />
      <FieldCell en="Rental basis" ar="أساس الإيجار" value={data.type} />
      <FieldCell en="KM allowance" ar="بدل الكيلومترات" value={vehicle.kmLimit} />
      <FieldCell
        en="Excess mileage"
        ar="المسافة الزائدة"
        value={display(data.dailyRate) ? `${currency} / extra km` : ''}
      />
      <FieldCell
        en="Insurance excess"
        ar="تحمل التأمين"
        value={display(deposit) ? deposit : ''}
        lastRow
      />
    </View>
  )
}

function ContractDetailsPage({
  branding,
  data,
}: {
  branding: PdfBranding
  data: ContractPdfData
}) {
  const { hirer, driver } = data
  const charges = data.charges ?? []
  const summary = data.chargesSummary
  const currency = summary?.currency || data.currency || 'AED'
  const isReplacement = Boolean(data.isReplacementDocument)
  const showChargesAndTerms = !data.hideChargesAndTerms
  const vehicleSections = data.vehicleSections ?? []
  const replacedSection = isReplacement ? vehicleSections[0] : undefined
  const currentSection = isReplacement ? vehicleSections[1] ?? vehicleSections[0] : undefined
  const pageVehicle = currentSection?.vehicle ?? data.vehicle
  const replacedVehicle = replacedSection?.vehicle
  const additionalDriverRows =
    driver.additionalDrivers && driver.additionalDrivers.length
      ? driver.additionalDrivers
      : driver.additionalDriverSelected || display(driver.additionalName)
        ? [
            {
              name: driver.additionalName,
              phone: driver.additionalPhone,
              licenseNumber: driver.additionalLicense,
              licenseIssuePlace: driver.licenseIssuePlace,
              licenseIssuedOn: driver.licenseIssuedOn,
              licenseExpiresOn: driver.additionalLicenseExpiresOn,
            },
          ]
        : []
  const hasAdditional = additionalDriverRows.length > 0
  // Follow the contract checkbox only. Do not treat a filled staff-driver
  // label as “hirer is not driving” (staff can be set without chauffeur mode).
  const actingAsDriver = driver.hirerActingAsDriver !== false

  const startWhen = joinParts(pageVehicle.outDate || data.startsAt, pageVehicle.outTime)
  const endWhen = joinParts(pageVehicle.inDate || data.endsAt, pageVehicle.inTime)
  const fuelOut = display(pageVehicle.fuelPercent) ? `${display(pageVehicle.fuelPercent)}%` : ''

  const baseRental =
    chargeAmount(charges, (k) => k.includes('rental') || k.includes('base') || k.includes('lease')) ||
    moneyLabel(currency, summary?.netAmount)
  const addDrivers = chargeAmount(charges, (k) => k.includes('driver') || k.includes('additional'))
  const delivery = chargeAmount(charges, (k) => k.includes('deliver') || k.includes('collect'))
  const optional = chargeAmount(
    charges,
    (k) => k.includes('optional') || k.includes('cover') || k.includes('service'),
  )
  const vat = moneyLabel(currency, summary?.taxAmount || '0.00')
  const grand = moneyLabel(currency, summary?.grandTotal)
  const advance = moneyLabel(currency, summary?.advanceReceived || '0.00')
  const balance = moneyLabel(currency, summary?.balanceDue || '0.00')
  const deposit = moneyLabel(currency, summary?.deposit || '0.00')

  const partyType = display(hirer.type)?.toUpperCase() || 'B2C'
  const fromPlate = display(replacedVehicle?.plate) || '—'
  const toPlate = display(pageVehicle.plate) || '—'

  return (
    <Page size="A4" style={contractPageStyle(branding)} wrap={isReplacement}>
      <PdfHeader branding={branding} />
      <View style={contentStyle(branding)}>
      <View style={s.titleRow}>
        <Text style={s.titleEn}>
          {isReplacement ? 'Vehicle Replacement Agreement' : 'Vehicle Rental Agreement'}
        </Text>
        <Text style={s.titleAr}>
          {isReplacement ? 'اتفاقية استبدال مركبة' : 'عقد إيجار مركبة'}
        </Text>
      </View>
      <View style={s.metaRow}>
        <Text style={s.metaText}>
          {isReplacement
            ? `${partyType} · ${fromPlate} → ${toPlate} · Ref: ${data.contractNumber}`
            : `${partyType} · Issued: ${display(data.startsAt) || '—'} · Ref: ${data.contractNumber}`}
        </Text>
        <Text style={s.metaText}>{data.status}</Text>
      </View>
      {isReplacement ? (
        <View style={s.noticeBox}>
          <Text style={s.noticeEn}>
            This appendix records the vehicle swap under the same rental agreement. Inspection
            pages follow for the replaced and replacement vehicles.
          </Text>
          <Text style={s.noticeAr}>
            يسجّل هذا الملحق استبدال المركبة ضمن نفس عقد الإيجار. تلي صفحات الفحص للمركبة
            المستبدلة ومركبة الاستبدال.
          </Text>
        </View>
      ) : null}

      <View style={s.twinRow}>
        <View style={s.half}>
          <SectionHead en="Hirer Details" ar="بيانات المستأجر" />
          <View style={s.fieldGrid}>
            <FieldCell en="Full name" ar="الاسم الكامل" value={hirer.name} />
            <FieldCell en="Nationality" ar="الجنسية" value={hirer.nationality} />
            <FieldCell en="ID / passport no." ar="رقم الهوية / جواز السفر" value={hirer.identityNumber} />
            <FieldCell en="Date of birth" ar="تاريخ الميلاد" value={hirer.dateOfBirth} />
            <FieldCell en="ID issue date" ar="تاريخ إصدار الهوية" value={hirer.identityIssuedOn} />
            <FieldCell en="ID expiry date" ar="تاريخ انتهاء الهوية" value={hirer.identityExpiresOn} />
            <FieldCell en="Contact no." ar="رقم التواصل" value={hirer.phone} />
            <FieldCell
              en="Address / email"
              ar="العنوان / البريد"
              value={joinParts(hirer.address, hirer.email)}
              lastRow
            />
          </View>
        </View>
        <View style={s.half}>
          <SectionHead en="Primary Driver Details" ar="بيانات السائق الرئيسي" />
          <View style={s.fieldGrid}>
            <FieldCell
              en="Hirer acting as driver"
              ar="المستأجر هو السائق"
              value={actingAsDriver ? 'Yes · نعم' : 'No · لا'}
            />
            <FieldCell en="Full name" ar="الاسم الكامل" value={driver.name} />
            <FieldCell en="Nationality" ar="الجنسية" value={driver.nationality} />
            <FieldCell en="Driving licence no." ar="رقم رخصة القيادة" value={driver.licenseNumber} />
            <FieldCell en="Date of birth" ar="تاريخ الميلاد" value={driver.dateOfBirth} />
            <FieldCell en="Place of issue" ar="مكان الإصدار" value={driver.licenseIssuePlace} />
            <FieldCell en="Licence issue date" ar="تاريخ إصدار الرخصة" value={driver.licenseIssuedOn} />
            <FieldCell en="Licence expiry" ar="انتهاء الرخصة" value={driver.licenseExpiresOn} />
            <FieldCell en="Contact no." ar="رقم التواصل" value={driver.phone} lastRow />
          </View>
        </View>
      </View>

      <Section en="Additional Authorized Drivers" ar="السائقون الإضافيون المصرح لهم">
        <View style={s.tableHead}>
          <View style={[s.tableHeadCell, { width: '22%' }]}>
            <Text style={s.tableHeadEn}>Full name</Text>
            <Text style={s.tableHeadAr}>الاسم الكامل</Text>
          </View>
          <View style={[s.tableHeadCell, { width: '18%' }]}>
            <Text style={s.tableHeadEn}>Driving licence no.</Text>
            <Text style={s.tableHeadAr}>رقم الرخصة</Text>
          </View>
          <View style={[s.tableHeadCell, { width: '14%' }]}>
            <Text style={s.tableHeadEn}>Issued in</Text>
            <Text style={s.tableHeadAr}>مكان الإصدار</Text>
          </View>
          <View style={[s.tableHeadCell, { width: '14%' }]}>
            <Text style={s.tableHeadEn}>Issue date</Text>
            <Text style={s.tableHeadAr}>تاريخ الإصدار</Text>
          </View>
          <View style={[s.tableHeadCell, { width: '14%' }]}>
            <Text style={s.tableHeadEn}>Expiry date</Text>
            <Text style={s.tableHeadAr}>تاريخ الانتهاء</Text>
          </View>
          <View style={[s.tableHeadCell, { width: '18%' }]}>
            <Text style={s.tableHeadEn}>Signature</Text>
            <Text style={s.tableHeadAr}>التوقيع</Text>
          </View>
        </View>
        {hasAdditional ? (
          additionalDriverRows.map((row, index) => (
            <View key={`add-driver-${index}`} style={s.tableRow}>
              <Text style={[s.tableCell, { width: '22%' }]}>{display(row.name)}</Text>
              <Text style={[s.tableCell, { width: '18%' }]}>{display(row.licenseNumber)}</Text>
              <Text style={[s.tableCell, { width: '14%' }]}>{display(row.licenseIssuePlace)}</Text>
              <Text style={[s.tableCell, { width: '14%' }]}>{display(row.licenseIssuedOn)}</Text>
              <Text style={[s.tableCell, { width: '14%' }]}>{display(row.licenseExpiresOn)}</Text>
              <Text style={[s.tableCell, { width: '18%' }]}> </Text>
            </View>
          ))
        ) : (
          <View style={s.tableRow}>
            <View
              style={{
                width: '100%',
                flexDirection: 'row',
                justifyContent: 'space-between',
                paddingVertical: 3,
                paddingHorizontal: 4,
              }}
            >
              <Text style={[s.tableCell, { color: colors.muted, paddingVertical: 0 }]}>
                No additional drivers listed
              </Text>
              <Text style={[s.tableHeadAr, { color: colors.muted }]}>
                لا يوجد سائقون إضافيون
              </Text>
            </View>
          </View>
        )}
        <View style={s.disclaimer}>
          <Text style={s.disclaimerText}>Only listed, eligible drivers may drive.</Text>
          <Text style={s.disclaimerAr}>يُسمح فقط للسائقين المدرجين والمؤهلين بالقيادة.</Text>
        </View>
      </Section>

      {isReplacement && replacedVehicle ? (
        <View style={s.twinRow}>
          <View style={s.half}>
            <SectionHead
              en={replacedSection?.titleEn || 'Replaced vehicle'}
              ar={replacedSection?.titleAr || 'المركبة المستبدلة'}
            />
            <VehicleDetailsFields
              vehicle={replacedVehicle}
              data={data}
              deposit={deposit}
              currency={currency}
            />
          </View>
          <View style={s.half}>
            <SectionHead
              en={currentSection?.titleEn || 'Replacement vehicle'}
              ar={currentSection?.titleAr || 'مركبة الاستبدال'}
            />
            <VehicleDetailsFields
              vehicle={pageVehicle}
              data={data}
              deposit={deposit}
              currency={currency}
            />
          </View>
        </View>
      ) : (
        <Section en="Vehicle & Rental Details" ar="بيانات المركبة والإيجار">
          <VehicleDetailsFields
            vehicle={pageVehicle}
            data={data}
            deposit={display(summary?.deposit) ? deposit : ''}
            currency={currency}
          />
        </Section>
      )}

      <View style={s.twinRow}>
        <View style={s.half}>
          <SectionHead
            en={isReplacement ? 'Replacement handover / OUT' : 'Handover / OUT'}
            ar={isReplacement ? 'تسليم مركبة الاستبدال / خروج' : 'التسليم / الخروج'}
          />
          <View style={s.fieldGrid}>
            <FieldCell en="Start date & time" ar="تاريخ ووقت البدء" value={startWhen} full />
            <FieldCell en="KM OUT" ar="عداد الخروج" value={pageVehicle.kmOut} />
            <FieldCell en="Fuel OUT" ar="الوقود عند التسليم" value={fuelOut} />
            <FieldCell en="Given by" ar="تم التسليم بواسطة" value={pageVehicle.givenBy} full lastRow />
          </View>
        </View>
        <View style={s.half}>
          <SectionHead
            en={isReplacement ? 'Replacement return / IN' : 'Scheduled Return / IN'}
            ar={isReplacement ? 'إرجاع مركبة الاستبدال / دخول' : 'الإرجاع المجدول / الدخول'}
          />
          <View style={s.fieldGrid}>
            <FieldCell en="Due date & time" ar="تاريخ ووقت الاستحقاق" value={endWhen} full />
            <FieldCell en="KM IN" ar="عداد الإرجاع" value={pageVehicle.kmIn} />
            <FieldCell
              en="Fuel IN"
              ar="الوقود عند الإرجاع"
              value={display(pageVehicle.fuelIn) ? `${display(pageVehicle.fuelIn)}%` : ''}
            />
            <FieldCell
              en="Received by"
              ar="تم الاستلام بواسطة"
              value={pageVehicle.receivedBy}
              full
              lastRow
            />
          </View>
        </View>
      </View>

      {isReplacement && replacedVehicle ? (
        <View style={s.twinRow}>
          <View style={s.half}>
            <SectionHead en="Replaced vehicle custody" ar="عهدة المركبة المستبدلة" />
            <View style={s.fieldGrid}>
              <FieldCell
                en="Assignment period"
                ar="فترة التخصيص"
                value={joinParts(
                  joinParts(replacedVehicle.outDate, replacedVehicle.outTime),
                  joinParts(replacedVehicle.inDate, replacedVehicle.inTime),
                )}
                full
              />
              <FieldCell en="KM OUT" ar="عداد الخروج" value={replacedVehicle.kmOut} />
              <FieldCell en="KM IN" ar="عداد الإرجاع" value={replacedVehicle.kmIn} />
              <FieldCell
                en="Fuel OUT"
                ar="الوقود عند التسليم"
                value={display(replacedVehicle.fuelPercent) ? `${display(replacedVehicle.fuelPercent)}%` : ''}
              />
              <FieldCell
                en="Fuel IN"
                ar="الوقود عند الإرجاع"
                value={display(replacedVehicle.fuelIn) ? `${display(replacedVehicle.fuelIn)}%` : ''}
                lastRow
              />
            </View>
          </View>
          <View style={s.half}>
            <SectionHead en="Replacement vehicle custody" ar="عهدة مركبة الاستبدال" />
            <View style={s.fieldGrid}>
              <FieldCell
                en="Assignment period"
                ar="فترة التخصيص"
                value={joinParts(
                  joinParts(pageVehicle.outDate, pageVehicle.outTime),
                  joinParts(pageVehicle.inDate, pageVehicle.inTime),
                )}
                full
              />
              <FieldCell en="KM OUT" ar="عداد الخروج" value={pageVehicle.kmOut} />
              <FieldCell en="KM IN" ar="عداد الإرجاع" value={pageVehicle.kmIn} />
              <FieldCell en="Fuel OUT" ar="الوقود عند التسليم" value={fuelOut} />
              <FieldCell
                en="Fuel IN"
                ar="الوقود عند الإرجاع"
                value={display(pageVehicle.fuelIn) ? `${display(pageVehicle.fuelIn)}%` : ''}
                lastRow
              />
            </View>
          </View>
        </View>
      ) : null}

      {isReplacement ? (
        <View style={s.twinRow}>
          <View style={s.half}>
            <SectionHead en="Replacement Summary" ar="ملخص الاستبدال" />
            <View style={s.fieldGrid}>
              <FieldCell en="Agreement no." ar="رقم الاتفاقية" value={data.contractNumber} />
              <FieldCell en="From plate" ar="من اللوحة" value={fromPlate} />
              <FieldCell en="To plate" ar="إلى اللوحة" value={toPlate} />
              <FieldCell
                en="Replacement date"
                ar="تاريخ الاستبدال"
                value={joinParts(replacedVehicle?.inDate, replacedVehicle?.inTime) || joinParts(pageVehicle.outDate, pageVehicle.outTime)}
              />
              <FieldCell
                en="Replaced vehicle period"
                ar="فترة المركبة المستبدلة"
                value={joinParts(
                  joinParts(replacedVehicle?.outDate, replacedVehicle?.outTime),
                  joinParts(replacedVehicle?.inDate, replacedVehicle?.inTime),
                )}
              />
              <FieldCell
                en="Replacement vehicle period"
                ar="فترة مركبة الاستبدال"
                value={joinParts(
                  joinParts(pageVehicle.outDate, pageVehicle.outTime),
                  joinParts(pageVehicle.inDate, pageVehicle.inTime),
                )}
                lastRow
              />
            </View>
          </View>
          <View style={{ flex: 1 }}>
            <View style={[s.section, { marginBottom: 0 }]}>
              <SectionHead en="Basic Terms & Conditions" ar="الشروط والأحكام الأساسية" />
              <View style={s.termsPreviewBody}>
                {BASIC_TERMS.slice(0, 3).map((term) => (
                  <View key={term.en} style={s.termsPreviewItem}>
                    <Text style={s.termsPreviewEn}>{term.en}</Text>
                    <Text style={s.termsPreviewAr}>{term.ar}</Text>
                  </View>
                ))}
              </View>
            </View>
          </View>
        </View>
      ) : null}

      {showChargesAndTerms ? (
        <View style={s.twinRow}>
          <View style={s.half}>
            <SectionHead en={`Rental Charges (${currency})`} ar={`رسوم الإيجار (${currency})`} />
            <ChargeLine en="Base rental" ar="الإيجار الأساسي" value={baseRental || '—'} />
            <CompactChargeLine en="Additional drivers" ar="سائقون إضافيون" value={addDrivers} />
            <CompactChargeLine en="Delivery / collection" ar="التوصيل / الاستلام" value={delivery} />
            <CompactChargeLine en="Optional services" ar="خدمات اختيارية" value={optional} />
            <ChargeLine en="VAT" ar="ضريبة القيمة المضافة" value={vat} />
            <View style={s.chargeGrand}>
              <View style={s.chargeGrandLabel}>
                <Text style={s.chargeGrandText}>Grand total incl. VAT</Text>
                <Text style={s.chargeGrandTextAr}>الإجمالي شامل الضريبة</Text>
              </View>
              <Text style={s.chargeGrandValue}>{grand || '—'}</Text>
            </View>
            <ChargeLine en="Advance received" ar="المبلغ المستلم مقدماً" value={advance} />
            <ChargeLine en="Rental balance" ar="رصيد الإيجار" value={balance} last />
          </View>
          <View style={{ flex: 1 }}>
            <View style={[s.section, { marginBottom: 4 }]}>
              <SectionHead en="Deposit & Optional Services" ar="الوديعة والخدمات الاختيارية" />
              <View style={s.fieldGrid}>
                <FieldCell en="Refundable deposit" ar="الوديعة القابلة للاسترداد" value={deposit} />
                <FieldCell en="Optional cover" ar="تغطية اختيارية" value={optional} />
                <FieldCell en="Tolls / fines" ar="رسوم الطرق / الغرامات" value="" />
                <FieldCell en="Payment method" ar="طريقة الدفع" value="" lastRow />
              </View>
            </View>
            <View style={[s.section, { marginBottom: 0 }]}>
              <SectionHead en="Basic Terms & Conditions" ar="الشروط والأحكام الأساسية" />
              <View style={s.termsPreviewBody}>
                {BASIC_TERMS.slice(0, 3).map((term) => (
                  <View key={term.en} style={s.termsPreviewItem}>
                    <Text style={s.termsPreviewEn}>{term.en}</Text>
                    <Text style={s.termsPreviewAr}>{term.ar}</Text>
                  </View>
                ))}
              </View>
            </View>
          </View>
        </View>
      ) : null}
      </View>
      <SignatureTrio
        branding={branding}
        left={{ en: 'Hirer signature', ar: 'توقيع المستأجر' }}
        middle={{ en: 'Primary driver signature', ar: 'توقيع السائق الرئيسي' }}
        right={{ en: 'Company representative', ar: 'ممثل الشركة' }}
        hirerSignatureSrc={data.hirerSignatureSrc}
      />
    </Page>
  )
}

function ChargeLine({
  en,
  ar,
  value,
  last = false,
}: {
  en: string
  ar: string
  value?: string
  last?: boolean
}) {
  return (
    <View style={[s.chargeRow, last ? { borderBottomWidth: 0 } : {}]}>
      <View style={s.chargeLabel}>
        <Text style={s.chargeLabelEn}>{en}</Text>
        <Text style={s.chargeLabelAr}>{ar}</Text>
      </View>
      <Text style={s.chargeValue}>{display(value) || '—'}</Text>
    </View>
  )
}

/** Skip empty optional charge rows so page 1 stays within the letterhead band. */
function CompactChargeLine({
  en,
  ar,
  value,
}: {
  en: string
  ar: string
  value?: string
}) {
  if (!display(value)) return null
  return <ChargeLine en={en} ar={ar} value={value} />
}

function resolveDamageDirection(damage: ContractPdfDamage): 'in' | 'out' | undefined {
  return (
    normalizeDamageDirection(String(damage.directionKey ?? '')) ||
    normalizeDamageDirection(String(damage.direction ?? ''))
  )
}

function resolveDamagePart(damage: ContractPdfDamage): PdfDamagePartKey | undefined {
  return (
    normalizeDamagePartKey(String(damage.partKey ?? '')) ||
    normalizeDamagePartKey(String(damage.partType ?? ''))
  )
}

function markedPartsForDirection(
  damages: ContractPdfDamage[],
  direction: 'in' | 'out',
): Set<PdfDamagePartKey> {
  const marked = new Set<PdfDamagePartKey>()
  for (const damage of damages) {
    if (resolveDamageDirection(damage) !== direction) continue
    const part = resolveDamagePart(damage)
    if (part) marked.add(part)
  }
  return marked
}

function damagesForDirection(damages: ContractPdfDamage[], direction: 'in' | 'out') {
  return damages.filter((d) => resolveDamageDirection(d) === direction)
}

function damageNotesFor(damages: ContractPdfDamage[], direction: 'in' | 'out') {
  return damagesForDirection(damages, direction)
    .map((d) => {
      const part = d.partType || d.partKey || 'Damage'
      const desc = d.description?.trim()
      return desc ? `${part}: ${desc}` : part
    })
    .filter(Boolean)
    .join(' · ')
}

function checklistStatus(
  marked: Set<PdfDamagePartKey>,
  parts: PdfDamagePartKey[],
): { status: string; remarks: string } {
  if (parts.length === 0) return { status: 'OK', remarks: '' }
  const hits = parts.filter((part) => marked.has(part))
  if (hits.length === 0) return { status: 'OK', remarks: '' }
  return {
    status: 'Damaged',
    remarks: hits.map((p) => p.replace(/_/g, ' ')).join(', '),
  }
}

const CONDITION_MAP_WIDTH = 220
const CONDITION_MAP_HEIGHT = Math.round(
  (CONDITION_MAP_WIDTH * PDF_DAMAGE_VIEWBOX.height) / PDF_DAMAGE_VIEWBOX.width,
)

function InspectionMap({
  marked,
  notes,
}: {
  marked: Set<PdfDamagePartKey>
  notes?: string
}) {
  const { width: vbW, height: vbH } = PDF_DAMAGE_VIEWBOX
  const markedSpots = PDF_DAMAGE_HOTSPOTS.filter((spot) => marked.has(spot.partType))
  return (
    <View style={s.mapWrap}>
      <View
        style={{
          width: CONDITION_MAP_WIDTH,
          height: CONDITION_MAP_HEIGHT,
          position: 'relative',
        }}
      >
        {carMapSrc ? (
          <>
            <Image
              src={carMapSrc}
              style={{ width: CONDITION_MAP_WIDTH, height: CONDITION_MAP_HEIGHT }}
            />
            {markedSpots.length > 0 ? (
              <Svg
                style={{
                  position: 'absolute',
                  left: 0,
                  top: 0,
                  width: CONDITION_MAP_WIDTH,
                  height: CONDITION_MAP_HEIGHT,
                }}
                viewBox={`0 0 ${vbW} ${vbH}`}
              >
                {markedSpots.map((spot) =>
                  spot.shape === 'circle' ? (
                    <Circle
                      key={spot.partType}
                      cx={spot.x + spot.width / 2}
                      cy={spot.y + spot.height / 2}
                      r={Math.min(spot.width, spot.height) / 2}
                      fill="rgba(220, 38, 38, 0.5)"
                      stroke="#DC2626"
                      strokeWidth={3}
                    />
                  ) : (
                    <Rect
                      key={spot.partType}
                      x={spot.x}
                      y={spot.y}
                      width={spot.width}
                      height={spot.height}
                      fill="rgba(220, 38, 38, 0.5)"
                      stroke="#DC2626"
                      strokeWidth={3}
                      rx={4}
                      ry={4}
                    />
                  ),
                )}
              </Svg>
            ) : null}
          </>
        ) : (
          <Text style={s.emptyText}>Vehicle diagram unavailable.</Text>
        )}
      </View>
      <View style={s.notesBox}>
        <Text style={s.notesLabel}>Recorded damage / notes · الأضرار المسجلة</Text>
        {notes ? (
          <Text style={{ fontSize: 6.5, fontFamily: FONT, color: colors.black, lineHeight: 1.25 }}>
            {notes}
          </Text>
        ) : (
          <>
            <View style={s.notesLine} />
            <View style={s.notesLine} />
          </>
        )}
      </View>
    </View>
  )
}

function ConditionAndDamagePage({
  branding,
  data,
  damages,
  vehicleSections,
}: {
  branding: PdfBranding
  data: ContractPdfData
  damages: ContractPdfDamage[]
  vehicleSections?: ContractPdfVehicleSection[]
}) {
  const activeSection =
    vehicleSections && vehicleSections.length > 0 ? vehicleSections[0] : undefined
  const vehicle = activeSection?.vehicle ?? data.vehicle
  // Prefer explicit section damages (replacement pages); otherwise use contract damages.
  const sectionDamages = activeSection
    ? (activeSection.damages ?? [])
    : damages.length
      ? damages
      : (data.damages ?? [])
  const outMarked = markedPartsForDirection(sectionDamages, 'out')
  const inMarked = markedPartsForDirection(sectionDamages, 'in')
  const outNotes = damageNotesFor(sectionDamages, 'out')
  const inNotes = damageNotesFor(sectionDamages, 'in')
  const vehicleLabel =
    joinParts(vehicle.make, vehicle.model, vehicle.year) || display(vehicle.label)
  const outWhen = joinParts(vehicle.outDate || data.startsAt, vehicle.outTime)
  const inWhen = joinParts(vehicle.inDate || data.endsAt, vehicle.inTime)
  const fuelOut = display(vehicle.fuelPercent) ? `${display(vehicle.fuelPercent)}%` : ''
  const sectionTitleEn = activeSection?.titleEn || activeSection?.title
  const sectionTitleAr = activeSection?.titleAr

  return (
    <Page size="A4" style={contractPageStyle(branding)} wrap={false}>
      <PdfHeader branding={branding} />
      <View style={contentStyle(branding)}>
      <View style={s.titleRow}>
        <Text style={s.titleEn}>Vehicle Inspection Record</Text>
        <Text style={s.titleAr}>سجل فحص المركبة</Text>
      </View>
      <Text style={s.subtitle}>
        {sectionTitleEn
          ? `${sectionTitleEn}${sectionTitleAr ? ` · ${sectionTitleAr}` : ''}`
          : 'Agreement appendix · Actual condition at handover and return'}
      </Text>

      <Section en="Vehicle Identification" ar="بيانات المركبة">
        <View style={s.fieldGrid}>
          <FieldCell en="Vehicle" ar="المركبة" value={vehicleLabel} />
          <FieldCell en="Plate no." ar="رقم اللوحة" value={vehicle.plate} />
          <FieldCell en="Agreement no." ar="رقم الاتفاقية" value={data.contractNumber} />
          <FieldCell en="Colour" ar="اللون" value={vehicle.color} lastRow />
        </View>
      </Section>

      <View style={[s.section, { marginBottom: 7 }]}>
        <View style={s.inspectTwin}>
          <View style={s.inspectCol}>
            <SectionHead en="Handover Inspection / OUT" ar="فحص التسليم / خروج" />
            <View style={s.inspectMetaGrid}>
              <View style={s.inspectMetaCell}>
                <BiLabel en="Date & time" ar="التاريخ والوقت" />
                <Text style={s.fieldValue}>{outWhen || ' '}</Text>
              </View>
              <View style={s.inspectMetaCell}>
                <BiLabel en="Odometer" ar="عداد المسافة" />
                <Text style={s.fieldValue}>{display(vehicle.kmOut) || ' '}</Text>
              </View>
              <View style={s.inspectMetaCell}>
                <BiLabel en="Fuel level" ar="مستوى الوقود" />
                <Text style={s.fieldValue}>{fuelOut || ' '}</Text>
              </View>
              <View style={[s.inspectMetaCell, { borderRightWidth: 0 }]}>
                <BiLabel en="Inspected by" ar="تم الفحص بواسطة" />
                <Text style={s.fieldValue}>{display(vehicle.givenBy) || ' '}</Text>
              </View>
            </View>
            <InspectionMap marked={outMarked} notes={outNotes} />
          </View>
          <View style={[s.inspectCol, s.inspectColLast]}>
            <SectionHead en="Return Inspection / IN" ar="فحص الإرجاع / دخول" />
            <View style={s.inspectMetaGrid}>
              <View style={s.inspectMetaCell}>
                <BiLabel en="Date & time" ar="التاريخ والوقت" />
                <Text style={s.fieldValue}>{inWhen || ' '}</Text>
              </View>
              <View style={s.inspectMetaCell}>
                <BiLabel en="Odometer" ar="عداد المسافة" />
                <Text style={s.fieldValue}>{display(vehicle.kmIn) || ' '}</Text>
              </View>
              <View style={s.inspectMetaCell}>
                <BiLabel en="Fuel level" ar="مستوى الوقود" />
                <Text style={s.fieldValue}>
                  {display(vehicle.fuelIn) ? `${display(vehicle.fuelIn)}%` : ' '}
                </Text>
              </View>
              <View style={[s.inspectMetaCell, { borderRightWidth: 0 }]}>
                <BiLabel en="Inspected by" ar="تم الفحص بواسطة" />
                <Text style={s.fieldValue}>{display(vehicle.receivedBy) || ' '}</Text>
              </View>
            </View>
            <InspectionMap marked={inMarked} notes={inNotes} />
          </View>
        </View>
        <View style={s.legendBar}>
          <Text style={s.legendItem}>
            Red highlight = recorded damage · التمييز الأحمر = ضرر مسجل
          </Text>
          <Text style={s.legendItem}>
            OUT: {outMarked.size} · IN: {inMarked.size}
          </Text>
        </View>
      </View>

      <Section en="Recorded Damage Details" ar="تفاصيل الأضرار المسجلة">
        <View style={s.checklistHead}>
          <View style={[s.checklistHeadCell, { width: '14%' }]}>
            <Text style={s.tableHeadEn}>Dir</Text>
            <Text style={s.tableHeadAr}>الاتجاه</Text>
          </View>
          <View style={[s.checklistHeadCell, { width: '28%' }]}>
            <Text style={s.tableHeadEn}>Part</Text>
            <Text style={s.tableHeadAr}>الجزء</Text>
          </View>
          <View style={[s.checklistHeadCell, { width: '58%' }]}>
            <Text style={s.tableHeadEn}>Description</Text>
            <Text style={s.tableHeadAr}>الوصف</Text>
          </View>
        </View>
        {sectionDamages.length ? (
          sectionDamages.map((damage, index) => (
            <View
              key={`dmg-${index}`}
              style={[s.checklistRow, index % 2 === 1 ? s.tableRowAlt : {}]}
            >
              <Text style={[s.checklistCell, { width: '14%' }]}>
                {(resolveDamageDirection(damage) || damage.direction || '—').toUpperCase()}
              </Text>
              <Text style={[s.checklistCell, { width: '28%' }]}>
                {damage.partType || damage.partKey || '—'}
              </Text>
              <Text style={[s.checklistCell, { width: '58%' }]}>
                {damage.description || '—'}
              </Text>
            </View>
          ))
        ) : (
          <Text style={s.emptyText}>No damage recorded · لا يوجد ضرر مسجل</Text>
        )}
      </Section>

      <Section en="Condition Checklist" ar="قائمة فحص الحالة">
        <View style={s.checklistHead}>
          <View style={[s.checklistHeadCell, { width: '38%' }]}>
            <Text style={s.tableHeadEn}>Item</Text>
            <Text style={s.tableHeadAr}>البند</Text>
          </View>
          <View style={[s.checklistHeadCell, { width: '16%' }]}>
            <Text style={s.tableHeadEn}>OUT status</Text>
            <Text style={s.tableHeadAr}>حالة التسليم</Text>
          </View>
          <View style={[s.checklistHeadCell, { width: '16%' }]}>
            <Text style={s.tableHeadEn}>IN status</Text>
            <Text style={s.tableHeadAr}>حالة الإرجاع</Text>
          </View>
          <View style={[s.checklistHeadCell, { width: '30%' }]}>
            <Text style={s.tableHeadEn}>Remarks</Text>
            <Text style={s.tableHeadAr}>ملاحظات</Text>
          </View>
        </View>
        {CHECKLIST_ITEMS.map((item, index) => {
          const outStatus = checklistStatus(outMarked, item.parts)
          const inStatus = checklistStatus(inMarked, item.parts)
          const remarks = [outStatus.remarks && `OUT: ${outStatus.remarks}`, inStatus.remarks && `IN: ${inStatus.remarks}`]
            .filter(Boolean)
            .join(' · ')
          return (
            <View
              key={item.en}
              style={[s.checklistRow, index % 2 === 1 ? s.tableRowAlt : {}]}
            >
              <View style={s.checklistItemCell}>
                <Text style={s.checklistItemEn}>{item.en}</Text>
                <Text style={s.checklistItemAr}>{item.ar}</Text>
              </View>
              <Text style={s.checklistStatusCell}>{outStatus.status}</Text>
              <Text style={s.checklistStatusCell}>{inStatus.status}</Text>
              <Text style={s.checklistRemarksCell}>{remarks || ' '}</Text>
            </View>
          )
        })}
      </Section>

      <Section en="Inspection Evidence & Return Notes" ar="أدلة الفحص وملاحظات الإرجاع">
        <View style={s.fieldGrid}>
          <FieldCell
            en="Handover damages"
            ar="أضرار التسليم"
            value={outNotes || (outMarked.size ? `${outMarked.size} part(s)` : 'None')}
          />
          <FieldCell
            en="Return damages"
            ar="أضرار الإرجاع"
            value={inNotes || (inMarked.size ? `${inMarked.size} part(s)` : 'None')}
          />
          <FieldCell
            en="New damage / recovery ref."
            ar="مرجع ضرر جديد / استرداد"
            value={sectionDamages.length ? `${sectionDamages.length} record(s)` : ''}
          />
          <FieldCell
            en="Additional charges"
            ar="رسوم إضافية"
            value={moneyLabel(data.currency, data.chargesSummary?.balanceDue)}
            lastRow
          />
        </View>
        <View style={s.disclaimer}>
          <Text style={s.disclaimerText}>
            Complete handover and return separately. Mark new damage clearly before signature.
          </Text>
          <Text style={s.disclaimerAr}>
            أكمل التسليم والإرجاع بشكل منفصل. وضّح الأضرار الجديدة قبل التوقيع.
          </Text>
        </View>
      </Section>

      </View>
      <SignatureTrio
        branding={branding}
        left={{ en: 'Handover acknowledgement', ar: 'الإقرار بالتسليم' }}
        middle={{ en: 'Return acknowledgement', ar: 'الإقرار بالإرجاع' }}
        right={{ en: 'Company representative', ar: 'توقيع ممثل الشركة' }}
      />
    </Page>
  )
}

function splitTerms(branding: PdfBranding) {
  return (branding.termsAndConditions ?? '')
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean)
}

function TermsAndConditionsPage({
  branding,
  data,
}: {
  branding: PdfBranding
  data: ContractPdfData
}) {
  const custom = splitTerms(branding)
  const clauses =
    custom.length > 0
      ? custom.slice(0, 8).map((paragraph, index) => {
          const fallback = FULL_TERMS[index] ?? FULL_TERMS[FULL_TERMS.length - 1]!
          return {
            titleEn: `${index + 1}.`,
            bodyEn: paragraph,
            titleAr: fallback.titleAr,
            bodyAr: fallback.bodyAr,
          }
        })
      : FULL_TERMS.map((t) => ({
          titleEn: t.titleEn,
          bodyEn: t.bodyEn,
          titleAr: t.titleAr,
          bodyAr: t.bodyAr,
        }))

  return (
    <Page size="A4" style={contractPageStyle(branding)} wrap={false}>
      <PdfHeader branding={branding} />
      <View style={contentStyle(branding)}>
      <View style={s.titleRow}>
        <Text style={s.titleEn}>Terms & Conditions</Text>
        <Text style={s.titleAr}>الشروط والأحكام</Text>
      </View>
      <Text style={s.subtitle}>Illustrative wording for configuration and approval</Text>

      <View style={s.noticeBox}>
        <Text style={s.noticeEn}>
          Template only — replace with your approved bilingual legal wording before live use.
        </Text>
        <Text style={s.noticeAr}>
          نموذج فقط — استبدل بالنص القانوني المعتمد ثنائي اللغة قبل الاستخدام الفعلي.
        </Text>
      </View>

      <View style={{ borderWidth: 0.75, borderColor: colors.line }}>
        <View style={s.termsColHead}>
          <Text style={s.termsColHeadText}>English Terms</Text>
          <Text style={s.termsColHeadAr}>الشروط باللغة العربية</Text>
        </View>
        {clauses.map((clause) => (
          <View key={clause.titleEn + clause.bodyEn.slice(0, 12)} style={s.termsClauseRow} wrap={false}>
            <View style={[s.termsClauseCell, s.termsClauseCellBorder]}>
              <Text style={s.termsClauseTitle}>{clause.titleEn}</Text>
              <Text style={s.termsClauseBody}>{clause.bodyEn}</Text>
            </View>
            <View style={s.termsClauseCell}>
              <Text style={s.termsClauseTitleAr}>{clause.titleAr}</Text>
              <Text style={s.termsClauseBodyAr}>{clause.bodyAr}</Text>
            </View>
          </View>
        ))}
      </View>
      </View>
      <SignatureTrio
        branding={branding}
        left={{ en: 'Hirer acknowledgement', ar: 'إقرار المستأجر' }}
        middle={{ en: 'Primary driver acknowledgement', ar: 'إقرار السائق الرئيسي' }}
        right={{ en: 'Company representative', ar: 'توقيع ممثل الشركة' }}
        hirerSignatureSrc={data.hirerSignatureSrc}
      />
    </Page>
  )
}

function chunkAttachments(items: ContractPdfAttachment[], size: number) {
  const pages: ContractPdfAttachment[][] = []
  for (let index = 0; index < items.length; index += size) {
    pages.push(items.slice(index, index + size))
  }
  return pages
}

function AttachmentsPages({
  branding,
  data,
  attachments,
}: {
  branding: PdfBranding
  data: ContractPdfData
  attachments: ContractPdfAttachment[]
}) {
  const pages = chunkAttachments(attachments, 4)
  return (
    <>
      {pages.map((pageItems, pageIndex) => (
        <Page key={`attachments-${pageIndex}`} size="A4" style={contractPageStyle(branding)}>
          <PdfHeader branding={branding} />
          <View style={contentStyle(branding)}>
            <View style={s.titleRow}>
              <Text style={s.titleEn}>
                {pages.length > 1
                  ? `Contract Attachments (${pageIndex + 1}/${pages.length})`
                  : 'Contract Attachments'}
              </Text>
              <Text style={s.titleAr}>مرفقات العقد</Text>
            </View>
            <Text style={s.subtitle}>Supporting documents · المستندات الداعمة</Text>

            <Section en="Attached Images" ar="الصور المرفقة">
              <View style={s.attachmentGrid}>
                {pageItems.map((item, index) => (
                  <View key={`att-${pageIndex}-${index}`} style={s.attachmentCard} wrap={false}>
                    <Text style={s.attachmentLabel}>{item.label}</Text>
                    <Image src={item.imageSrc} style={s.attachmentImage} />
                  </View>
                ))}
              </View>
            </Section>
          </View>
        </Page>
      ))}
    </>
  )
}

/** Extra vehicle sections (e.g. after replace) keep the same inspection theme. */
function ExtraVehicleInspectionPages({
  branding,
  data,
  vehicleSections,
}: {
  branding: PdfBranding
  data: ContractPdfData
  vehicleSections: ContractPdfVehicleSection[]
}) {
  if (vehicleSections.length <= 1) return null
  return (
    <>
      {vehicleSections.slice(1).map((section, index) => (
        <ConditionAndDamagePage
          key={`extra-inspect-${index}`}
          branding={branding}
          data={{
            ...data,
            vehicle: section.vehicle,
          }}
          damages={section.damages ?? []}
          vehicleSections={[section]}
        />
      ))}
    </>
  )
}

export function ContractPdfDocument({
  branding,
  data,
}: {
  branding: PdfBranding
  data: ContractPdfData
}) {
  // Same shell for rental + replacement: details, inspection(s), terms, attachments.
  const damages = data.damages ?? []
  const attachments = data.attachments ?? []
  const vehicleSections = data.vehicleSections
  const isReplacement = Boolean(data.isReplacementDocument)

  return (
    <Document>
      <ContractDetailsPage branding={branding} data={data} />
      {isReplacement && vehicleSections && vehicleSections.length > 0 ? (
        <>
          <ConditionAndDamagePage
            branding={branding}
            data={data}
            damages={vehicleSections[0]!.damages ?? []}
            vehicleSections={[vehicleSections[0]!]}
          />
          <ExtraVehicleInspectionPages
            branding={branding}
            data={data}
            vehicleSections={vehicleSections}
          />
        </>
      ) : (
        <ConditionAndDamagePage
          branding={branding}
          data={data}
          damages={damages}
          vehicleSections={vehicleSections}
        />
      )}
      <TermsAndConditionsPage branding={branding} data={data} />
      {attachments.length ? (
        <AttachmentsPages branding={branding} data={data} attachments={attachments} />
      ) : null}
    </Document>
  )
}
