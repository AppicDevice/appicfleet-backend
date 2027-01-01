import React from 'react'
import { Document } from '@react-pdf/renderer'
import { InvoicePdfPage, type InvoicePdfData } from './invoice-pdf.js'
import type { PdfBranding } from './pdf-branding.js'

export function ReceiptPdfDocument({
  branding,
  invoices,
  paidStampSrc,
}: {
  branding: PdfBranding
  invoices: InvoicePdfData[]
  paidStampSrc?: string
}) {
  return (
    <Document>
      {invoices.map((data, index) => (
        <InvoicePdfPage
          key={`${data.documentNumber ?? 'invoice'}-${index}`}
          branding={branding}
          data={data}
          paidStampSrc={paidStampSrc}
        />
      ))}
    </Document>
  )
}
