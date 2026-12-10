import React from 'react'
import { Document, Image, Page, Text, View, StyleSheet } from '@react-pdf/renderer'
import type { PdfBranding } from './pdf-branding.js'

const colors = {
  ink: '#0f172a',
  muted: '#64748b',
  line: '#e2e8f0',
  brand: '#0b5fff',
  surface: '#f8fafc',
}

/** Default content inset when page itself has no horizontal padding (full-bleed chrome). */
export const PDF_CONTENT_INSET = 28

export const pdfStyles = StyleSheet.create({
  page: {
    paddingTop: 0,
    paddingBottom: 0,
    paddingHorizontal: 0,
    fontSize: 10,
    fontFamily: 'Helvetica',
    color: colors.ink,
  },
  content: {
    paddingTop: 12,
    paddingBottom: 64,
    paddingHorizontal: PDF_CONTENT_INSET,
  },
  header: {
    width: '100%',
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  headerImage: {
    width: '100%',
    maxHeight: 110,
  },
  headerFallbackWrap: {
    paddingTop: 28,
    paddingBottom: 10,
    paddingHorizontal: PDF_CONTENT_INSET,
  },
  headerFallback: {
    fontSize: 16,
    fontFamily: 'Helvetica-Bold',
    color: colors.brand,
  },
  docTitle: {
    fontSize: 14,
    fontFamily: 'Helvetica-Bold',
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
    fontFamily: 'Helvetica-Bold',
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
  totalStrong: { fontFamily: 'Helvetica-Bold' },
  footer: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
  },
  footerImage: {
    width: '100%',
    maxHeight: 64,
  },
  pageNumberWrap: {
    paddingVertical: 6,
    paddingHorizontal: PDF_CONTENT_INSET,
  },
  pageNumber: {
    fontSize: 8,
    color: colors.muted,
    textAlign: 'right',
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
    fontFamily: 'Helvetica-Bold',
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
  return (
    <View style={pdfStyles.header} fixed>
      {branding.headerImageSrc ? (
        <Image src={branding.headerImageSrc} style={pdfStyles.headerImage} />
      ) : (
        <View style={pdfStyles.headerFallbackWrap}>
          <Text style={pdfStyles.headerFallback}>{branding.organizationName}</Text>
        </View>
      )}
    </View>
  )
}

export function PdfFooter({ branding }: { branding: PdfBranding }) {
  return (
    <View style={pdfStyles.footer} fixed>
      {branding.footerImageSrc ? (
        <Image src={branding.footerImageSrc} style={pdfStyles.footerImage} />
      ) : null}
      <View style={pdfStyles.pageNumberWrap}>
        <Text
          style={pdfStyles.pageNumber}
          render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`}
        />
      </View>
    </View>
  )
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
      <Page size="A4" style={pdfStyles.page}>
        <PdfHeader branding={branding} />
        <View style={pdfStyles.content}>{children}</View>
        <PdfFooter branding={branding} />
      </Page>
    </Document>
  )
}
