import React from 'react'
import { Text, View } from '@react-pdf/renderer'
import { PdfShell, pdfStyles } from './document-shell.js'
import type { PdfBranding } from './pdf-branding.js'

export type InvoicePdfLine = {
  description: string
  quantity: number
  unitPrice: string
  lineTotal: string
}

export type InvoicePdfData = {
  documentNumber?: string
  status: string
  customerName: string
  contractNumber?: string
  vehicleLabel?: string
  plate?: string
  documentDate: string
  dueDate: string
  currency: string
  subtotal: string
  taxAmount: string
  totalAmount: string
  lines: InvoicePdfLine[]
}

function Field({ label, value }: { label: string; value?: string }) {
  return (
    <View style={pdfStyles.field}>
      <Text style={pdfStyles.fieldLabel}>{label}</Text>
      <Text style={pdfStyles.fieldValue}>{value?.trim() || '—'}</Text>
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
      <Text style={pdfStyles.docTitle}>Tax invoice</Text>
      <Text style={pdfStyles.docMeta}>
        {data.documentNumber ?? 'Draft'} · {data.status} · {data.documentDate}
      </Text>

      <View style={pdfStyles.section}>
        <Text style={pdfStyles.sectionTitle}>Bill to</Text>
        <View style={pdfStyles.grid}>
          <Field label="Customer" value={data.customerName} />
          <Field label="Contract" value={data.contractNumber} />
          <Field label="Vehicle" value={data.vehicleLabel} />
          <Field label="Plate" value={data.plate} />
          <Field label="Invoice date" value={data.documentDate} />
          <Field label="Due date" value={data.dueDate} />
        </View>
      </View>

      <View style={pdfStyles.section}>
        <Text style={pdfStyles.sectionTitle}>Lines</Text>
        <View style={pdfStyles.tableHeader}>
          <Text style={[pdfStyles.colDesc, pdfStyles.totalStrong]}>Description</Text>
          <Text style={[pdfStyles.colQty, pdfStyles.totalStrong]}>Qty</Text>
          <Text style={[pdfStyles.colPrice, pdfStyles.totalStrong]}>Unit</Text>
          <Text style={[pdfStyles.colTotal, pdfStyles.totalStrong]}>Total</Text>
        </View>
        {data.lines.map((line, index) => (
          <View key={`${line.description}-${index}`} style={pdfStyles.tableRow}>
            <Text style={pdfStyles.colDesc}>{line.description}</Text>
            <Text style={pdfStyles.colQty}>{String(line.quantity)}</Text>
            <Text style={pdfStyles.colPrice}>
              {data.currency} {line.unitPrice}
            </Text>
            <Text style={pdfStyles.colTotal}>
              {data.currency} {line.lineTotal}
            </Text>
          </View>
        ))}
      </View>

      <View style={pdfStyles.totals}>
        <View style={pdfStyles.totalRow}>
          <Text style={pdfStyles.totalLabel}>Subtotal</Text>
          <Text style={pdfStyles.totalValue}>
            {data.currency} {data.subtotal}
          </Text>
        </View>
        <View style={pdfStyles.totalRow}>
          <Text style={pdfStyles.totalLabel}>VAT</Text>
          <Text style={pdfStyles.totalValue}>
            {data.currency} {data.taxAmount}
          </Text>
        </View>
        <View style={pdfStyles.totalRow}>
          <Text style={[pdfStyles.totalLabel, pdfStyles.totalStrong]}>Total</Text>
          <Text style={[pdfStyles.totalValue, pdfStyles.totalStrong]}>
            {data.currency} {data.totalAmount}
          </Text>
        </View>
      </View>
    </PdfShell>
  )
}
