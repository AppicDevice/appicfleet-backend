import React from 'react'
import { Document, Image, Page, Text, View, StyleSheet } from '@react-pdf/renderer'
import { LETTERHEAD_CONTENT_BOTTOM, LETTERHEAD_CONTENT_TOP } from './apply-letterhead.js'
import { ensurePdfFonts, pdfBold, pdfFontFamily } from './pdf-fonts.js'
import type { PdfBranding } from './pdf-branding.js'

ensurePdfFonts()

const colors = {
  ink: '#0f172a',
  muted: '#64748b',
  line: '#e2e8f0',
  brand: '#0b5fff',
  surface: '#f8fafc',
}

const font = pdfFontFamily()
const bold = pdfBold()

/** Default content inset when page itself has no horizontal padding (full-bleed chrome). */
export const PDF_CONTENT_INSET = 28

export const pdfStyles = StyleSheet.create({
  page: {
    paddingTop: 0,
    paddingBottom: 0,
    paddingHorizontal: 0,
    fontSize: 10,
    fontFamily: font,
    color: colors.ink,
  },
  pageOnLetterhead: {
    paddingTop: LETTERHEAD_CONTENT_TOP,
    paddingBottom: LETTERHEAD_CONTENT_BOTTOM,
    paddingHorizontal: 0,
    // Required so letterhead underlay shows through; Multiply was hiding white headings.
    backgroundColor: 'transparent',
  },
  content: {
    paddingTop: 12,
    paddingBottom: 64,
    paddingHorizontal: PDF_CONTENT_INSET,
  },
  /** Keep body clear of fixed signatures above the letterhead footer band. */
  contentOnLetterhead: {
    paddingTop: 2,
    paddingBottom: 44,
    paddingHorizontal: PDF_CONTENT_INSET,
  },
  header: {
    width: '100%',
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  letterheadImage: {
    width: '100%',
    maxHeight: 120,
    objectFit: 'contain',
  },
  headerFallbackWrap: {
    paddingTop: 28,
    paddingBottom: 10,
    paddingHorizontal: PDF_CONTENT_INSET,
  },
  headerFallback: {
    fontSize: 16,
    fontFamily: bold.fontFamily,
    color: colors.brand,
  },
  docTitle: {
    fontSize: 14,
    fontFamily: bold.fontFamily,
    marginBottom: 4,
  },
  docMeta: {
    fontSize: 9,
    color: colors.muted,
    marginBottom: 14,
  },
  section: {
    marginBottom: 14,
  },
  sectionTitle: {
    fontSize: 11,
    fontFamily: bold.fontFamily,
    marginBottom: 6,
    color: colors.ink,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  field: {
    width: '48%',
    marginBottom: 6,
  },
  fieldLabel: {
    fontSize: 8,
    color: colors.muted,
    marginBottom: 2,
    textTransform: 'uppercase',
  },
  fieldValue: {
    fontSize: 10,
    color: colors.ink,
  },
  tableHeader: {
    flexDirection: 'row',
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
    paddingVertical: 6,
    paddingHorizontal: 4,
  },
  tableRow: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
    paddingVertical: 6,
    paddingHorizontal: 4,
  },
  colDesc: { width: '46%' },
  colQty: { width: '12%', textAlign: 'right' },
  colPrice: { width: '20%', textAlign: 'right' },
  colTotal: { width: '22%', textAlign: 'right' },
  totals: {
    marginTop: 10,
    alignItems: 'flex-end',
  },
  totalRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 24,
    marginBottom: 3,
  },
  totalLabel: { width: 90, textAlign: 'right', color: colors.muted },
  totalValue: { width: 80, textAlign: 'right' },
  totalStrong: {
    fontFamily: bold.fontFamily,
  },
  footer: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 16,
  },
  footerOnLetterhead: {
    position: 'absolute',
    left: 0,
    right: 0,
    /** Immediately above stamped contact band / teal rule. */
    bottom: LETTERHEAD_CONTENT_BOTTOM,
  },
  pageNumberWrap: {
    paddingTop: 0,
    paddingBottom: 0,
    paddingHorizontal: PDF_CONTENT_INSET,
  },
  pageNumber: {
    fontSize: 7,
    fontFamily: font,
    color: colors.muted,
    textAlign: 'right',
    lineHeight: 1.2,
  },
  termsBody: {
    fontSize: 9,
    lineHeight: 1.45,
    color: colors.ink,
    marginBottom: 8,
  },
  damageImage: {
    marginTop: 8,
    width: 180,
    maxHeight: 120,
    objectFit: 'contain',
  },
  attachmentGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  attachmentCard: {
    width: '48%',
    marginBottom: 10,
  },
  attachmentLabel: {
    fontSize: 9,
    fontFamily: bold.fontFamily,
    marginBottom: 4,
    color: colors.ink,
  },
  attachmentImage: {
    width: '100%',
    maxHeight: 220,
    objectFit: 'contain',
    borderWidth: 1,
    borderColor: colors.line,
  },
})

export function PdfHeader({ branding }: { branding: PdfBranding }) {
  // Full-page PDF letterhead already supplies header chrome.
  if (branding.reserveLetterheadSpace) return null

  return (
    <View style={pdfStyles.header} fixed>
      {branding.letterheadImageSrc ? (
        <Image src={branding.letterheadImageSrc} style={pdfStyles.letterheadImage} />
      ) : (
        <View style={pdfStyles.headerFallbackWrap}>
          <Text style={pdfStyles.headerFallback}>{branding.organizationName}</Text>
        </View>
      )}
    </View>
  )
}

export function PdfFooter({
  branding,
  leftText,
}: {
  branding: PdfBranding
  /** Optional left meta (e.g. contract number · org). */
  leftText?: string
}) {
  return (
    <View
      style={branding.reserveLetterheadSpace ? pdfStyles.footerOnLetterhead : pdfStyles.footer}
      fixed
    >
      <View
        style={[
          pdfStyles.pageNumberWrap,
          leftText
            ? { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }
            : {},
        ]}
      >
        {leftText ? <Text style={[pdfStyles.pageNumber, { textAlign: 'left' }]}>{leftText}</Text> : null}
        <Text
          style={pdfStyles.pageNumber}
          render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`}
        />
      </View>
    </View>
  )
}

export function contentStyle(branding: PdfBranding) {
  return branding.reserveLetterheadSpace ? pdfStyles.contentOnLetterhead : pdfStyles.content
}

export function pageStyle(branding: PdfBranding) {
  return branding.reserveLetterheadSpace
    ? [pdfStyles.page, pdfStyles.pageOnLetterhead]
    : pdfStyles.page
}

export function PdfShell({
  branding,
  children,
}: {
  branding: PdfBranding
  children: React.ReactNode
}) {
  return (
    <Document>
      <Page size="A4" style={pageStyle(branding)} wrap={false}>
        <PdfHeader branding={branding} />
        <View style={contentStyle(branding)}>{children}</View>
        <PdfFooter branding={branding} />
      </Page>
    </Document>
  )
}
