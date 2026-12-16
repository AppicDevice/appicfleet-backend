import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import React from 'react'
import { Document, Image, Page, StyleSheet, Text, View } from '@react-pdf/renderer'
import {
  normalizeDamageDirection,
  normalizeDamagePartKey,
  PDF_DAMAGE_HOTSPOTS,
  PDF_DAMAGE_VIEWBOX,
  type PdfDamagePartKey,
} from './damage-hotspots.js'
import {
  PDF_CONTENT_INSET,
  PdfFooter,
  PdfHeader,
  contentStyle,
  pageStyle,
} from './document-shell.js'
import type { PdfBranding } from './pdf-branding.js'

const carMapPath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../assets/car-map.png',
)
const carMapSrc = fs.existsSync(carMapPath)
  ? `data:image/png;base64,${fs.readFileSync(carMapPath).toString('base64')}`
  : undefined

const colors = {
  navy: '#0B2C5A',
  navySoft: '#163A6B',
  row: '#D7E6F5',
  rowAlt: '#EAF2FA',
  line: '#B7CBE0',
  ink: '#0B2C5A',
  muted: '#4A6280',
  white: '#FFFFFF',
  fuelTrack: '#C5D8EC',
  fuelFill: '#2F6FED',
  damageMark: 'rgba(220, 38, 38, 0.48)',
  signatureLine: '#94A3B8',
}

const s = StyleSheet.create({
  page: {
    paddingTop: 0,
    paddingBottom: 0,
    paddingHorizontal: 0,
    fontSize: 9,
    fontFamily: 'Helvetica',
    color: colors.ink,
    backgroundColor: 'transparent',
  },
  content: {
    paddingTop: 12,
    paddingBottom: 64,
    paddingHorizontal: PDF_CONTENT_INSET,
  },
  meta: {
    fontSize: 8,
    color: colors.muted,
    marginBottom: 6,
  },
  twinRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 8,
  },
  halfCard: {
    width: '49%',
  },
  fullCard: {
    width: '100%',
    marginBottom: 8,
  },
  card: {
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 8,
    overflow: 'hidden',
  },
  header: {
    backgroundColor: colors.navy,
    paddingVertical: 7,
    paddingHorizontal: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  headerIcon: {
    width: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: colors.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerIconText: {
    fontSize: 7,
    fontFamily: 'Helvetica-Bold',
    color: colors.navy,
  },
  headerTitle: {
    color: '#FFFFFF',
    fontSize: 11,
    fontFamily: 'Helvetica-Bold',
  },
  body: {
    backgroundColor: colors.row,
  },
  fieldRow: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
    minHeight: 22,
  },
  fieldRowLast: {
    borderBottomWidth: 0,
  },
  fieldLabel: {
    width: '38%',
    paddingVertical: 5,
    paddingHorizontal: 8,
    fontSize: 8,
    color: colors.muted,
    borderRightWidth: 1,
    borderRightColor: colors.line,
  },
  fieldValue: {
    width: '62%',
    paddingVertical: 5,
    paddingHorizontal: 8,
    fontSize: 9,
    fontFamily: 'Helvetica-Bold',
    color: colors.ink,
  },
  splitCell: {
    width: '50%',
    flexDirection: 'row',
    borderRightWidth: 1,
    borderRightColor: colors.line,
  },
  splitCellLast: {
    borderRightWidth: 0,
  },
  splitLabel: {
    width: '46%',
    paddingVertical: 5,
    paddingHorizontal: 6,
    fontSize: 8,
    color: colors.muted,
    borderRightWidth: 1,
    borderRightColor: colors.line,
  },
  splitValue: {
    width: '54%',
    paddingVertical: 5,
    paddingHorizontal: 6,
    fontSize: 9,
    fontFamily: 'Helvetica-Bold',
    color: colors.ink,
  },
  specsRow: {
    flexDirection: 'row',
    backgroundColor: colors.row,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
    minHeight: 42,
  },
  specCell: {
    flexGrow: 1,
    flexBasis: 0,
    paddingVertical: 6,
    paddingHorizontal: 6,
    borderRightWidth: 1,
    borderRightColor: colors.line,
    alignItems: 'center',
  },
  specCellLast: {
    borderRightWidth: 0,
  },
  specLabel: {
    fontSize: 7,
    color: colors.muted,
    marginBottom: 3,
    textAlign: 'center',
  },
  specValue: {
    fontSize: 9,
    fontFamily: 'Helvetica-Bold',
    color: colors.ink,
    textAlign: 'center',
  },
  fuelTrack: {
    width: '90%',
    height: 8,
    backgroundColor: colors.fuelTrack,
    borderRadius: 4,
    marginTop: 2,
    overflow: 'hidden',
  },
  fuelFill: {
    height: 8,
    backgroundColor: colors.fuelFill,
  },
  fuelText: {
    fontSize: 7,
    color: colors.ink,
    marginTop: 2,
  },
  tripRow: {
    flexDirection: 'row',
    gap: 8,
    padding: 8,
    backgroundColor: colors.rowAlt,
  },
  tripCard: {
    width: '49%',
    flexDirection: 'row',
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 6,
    overflow: 'hidden',
    backgroundColor: colors.row,
  },
  tripTab: {
    width: 26,
    backgroundColor: colors.navy,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
  },
  tripTabChar: {
    color: '#FFFFFF',
    fontSize: 9,
    fontFamily: 'Helvetica-Bold',
    lineHeight: 1.15,
    textAlign: 'center',
  },
  tripBody: {
    flexGrow: 1,
    paddingVertical: 5,
    paddingHorizontal: 8,
  },
  tripLine: {
    flexDirection: 'row',
    marginBottom: 2,
  },
  tripLabel: {
    width: 54,
    fontSize: 8,
    color: colors.muted,
  },
  tripValue: {
    flexGrow: 1,
    fontSize: 8,
    fontFamily: 'Helvetica-Bold',
    color: colors.ink,
  },
  chargeHeader: {
    flexDirection: 'row',
    backgroundColor: colors.navy,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  chargeHeaderText: {
    color: '#FFFFFF',
    fontSize: 8,
    fontFamily: 'Helvetica-Bold',
    paddingVertical: 6,
    paddingHorizontal: 8,
  },
  chargeRow: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
    backgroundColor: colors.row,
    minHeight: 22,
  },
  chargeRowAlt: {
    backgroundColor: colors.rowAlt,
  },
  chargeCell: {
    paddingVertical: 5,
    paddingHorizontal: 8,
    fontSize: 8,
    color: colors.ink,
    borderRightWidth: 1,
    borderRightColor: colors.line,
  },
  chargeCellLast: {
    borderRightWidth: 0,
  },
  chargeCellBold: {
    fontFamily: 'Helvetica-Bold',
  },
  colKind: { width: '34%' },
  colDays: { width: '12%', textAlign: 'right' },
  colUnit: { width: '27%', textAlign: 'right' },
  colTotal: { width: '27%', textAlign: 'right' },
  emptyText: {
    padding: 10,
    fontSize: 9,
    color: colors.muted,
    backgroundColor: colors.row,
  },
  termsBody: {
    backgroundColor: colors.row,
  },
  termsParagraph: {
    fontSize: 9,
    lineHeight: 1.45,
    color: colors.ink,
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  damageHeader: {
    flexDirection: 'row',
    backgroundColor: colors.navy,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  damageRow: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
    backgroundColor: colors.row,
    minHeight: 22,
  },
  damageRowAlt: {
    backgroundColor: colors.rowAlt,
  },
  colDirection: { width: '18%' },
  colPart: { width: '28%' },
  colDesc: { width: '54%' },
  summaryBlock: {
    borderTopWidth: 2,
    borderTopColor: colors.navy,
    backgroundColor: colors.rowAlt,
  },
  summaryRow: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
    minHeight: 22,
  },
  summaryRowLast: {
    borderBottomWidth: 0,
  },
  summaryRowStrong: {
    backgroundColor: colors.row,
  },
  summaryLabel: {
    width: '62%',
    paddingVertical: 5,
    paddingHorizontal: 8,
    fontSize: 8,
    color: colors.muted,
    borderRightWidth: 1,
    borderRightColor: colors.line,
  },
  summaryLabelStrong: {
    fontFamily: 'Helvetica-Bold',
    color: colors.ink,
    fontSize: 9,
  },
  summaryValue: {
    width: '38%',
    paddingVertical: 5,
    paddingHorizontal: 8,
    fontSize: 9,
    fontFamily: 'Helvetica-Bold',
    color: colors.ink,
    textAlign: 'right',
  },
  attachmentGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    padding: 8,
    backgroundColor: colors.row,
  },
  attachmentCard: {
    width: '48%',
  },
  attachmentLabel: {
    fontSize: 8,
    fontFamily: 'Helvetica-Bold',
    marginBottom: 4,
    color: colors.ink,
  },
  attachmentImage: {
    width: '100%',
    maxHeight: 200,
    objectFit: 'contain',
    borderWidth: 1,
    borderColor: colors.line,
  },
  termsPreviewNote: {
    fontSize: 8,
    color: colors.muted,
    paddingVertical: 6,
    paddingHorizontal: 10,
    fontFamily: 'Helvetica-Oblique',
  },
  conditionRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 8,
    justifyContent: 'space-between',
  },
  conditionHalf: {
    width: '49%',
    alignItems: 'center',
  },
  conditionTitle: {
    fontSize: 11,
    fontFamily: 'Helvetica-Bold',
    color: colors.navy,
    textAlign: 'center',
    marginBottom: 4,
  },
  conditionFrame: {
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 6,
    overflow: 'hidden',
    backgroundColor: colors.rowAlt,
    position: 'relative',
  },
  conditionEmpty: {
    padding: 16,
    fontSize: 8,
    color: colors.muted,
    textAlign: 'center',
  },
  signatureRow: {
    flexDirection: 'row',
    gap: 12,
    marginTop: 8,
    marginBottom: 0,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: colors.line,
  },
  signatureBlock: {
    width: '32%',
    alignItems: 'center',
  },
  signatureLine: {
    width: '100%',
    borderBottomWidth: 1,
    borderBottomColor: colors.signatureLine,
    borderStyle: 'dashed',
    marginBottom: 6,
    minHeight: 32,
  },
  signatureImage: {
    width: '100%',
    height: 42,
    objectFit: 'contain',
    marginBottom: 6,
  },
  signatureLabel: {
    fontSize: 9,
    fontFamily: 'Helvetica-Bold',
    color: colors.ink,
    textAlign: 'center',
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
  /** Raw enum key: in | out */
  directionKey?: string
  partType: string
  /** Raw enum key: front_bumper, door_fl, … */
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

export type ContractPdfDriver = {
  name?: string
  nationality?: string
  dateOfBirth?: string
  licenseNumber?: string
  licenseIssuePlace?: string
  licenseIssuedOn?: string
  licenseExpiresOn?: string
  phone?: string
  additionalDriverSelected?: boolean
  additionalName?: string
  additionalPhone?: string
  additionalLicense?: string
  additionalLicenseExpiresOn?: string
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
  receivedBy?: string
}

/** One vehicle block on replacement / multi-vehicle agreements. */
export type ContractPdfVehicleSection = {
  title: string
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
  /** When set (e.g. after replace), page 1/2 render each vehicle with its damages. */
  vehicleSections?: ContractPdfVehicleSection[]
  charges?: ContractPdfCharge[]
  chargesSummary?: ContractPdfChargesSummary
  damages?: ContractPdfDamage[]
  attachments?: ContractPdfAttachment[]
  hirerSignatureSrc?: string
  /** Replacement agreement: omit Charges Details and Terms sections. */
  hideChargesAndTerms?: boolean
}

function display(value?: string) {
  const trimmed = value?.trim()
  return trimmed && trimmed !== '—' ? trimmed : ''
}

function HeaderIcon({ mark }: { mark: string }) {
  return (
    <View style={s.headerIcon}>
      <Text style={s.headerIconText}>{mark}</Text>
    </View>
  )
}

function CardHeader({ title, mark }: { title: string; mark: string }) {
  return (
    <View style={s.header}>
      <HeaderIcon mark={mark} />
      <Text style={s.headerTitle}>{title}</Text>
    </View>
  )
}

function FieldRow({
  label,
  value,
  last = false,
}: {
  label: string
  value?: string
  last?: boolean
}) {
  return (
    <View style={[s.fieldRow, last ? s.fieldRowLast : {}]}>
      <Text style={s.fieldLabel}>{label}</Text>
      <Text style={s.fieldValue}>{display(value)}</Text>
    </View>
  )
}

function SplitRow({
  leftLabel,
  leftValue,
  rightLabel,
  rightValue,
  last = false,
}: {
  leftLabel: string
  leftValue?: string
  rightLabel: string
  rightValue?: string
  last?: boolean
}) {
  return (
    <View style={[s.fieldRow, last ? s.fieldRowLast : {}]}>
      <View style={s.splitCell}>
        <Text style={s.splitLabel}>{leftLabel}</Text>
        <Text style={s.splitValue}>{display(leftValue)}</Text>
      </View>
      <View style={[s.splitCell, s.splitCellLast]}>
        <Text style={s.splitLabel}>{rightLabel}</Text>
        <Text style={s.splitValue}>{display(rightValue)}</Text>
      </View>
    </View>
  )
}

function DetailCard({
  title,
  mark,
  children,
  style,
}: {
  title: string
  mark: string
  children: React.ReactNode
  style?: object
}) {
  return (
    <View style={[s.card, style]}>
      <CardHeader title={title} mark={mark} />
      <View style={s.body}>{children}</View>
    </View>
  )
}

function VehicleDetailsBody({
  vehicle,
  compact = false,
}: {
  vehicle: ContractPdfVehicle
  compact?: boolean
}) {
  if (compact) {
    return (
      <>
        <FieldRow label="Vehicle Type" value={vehicle.category} />
        <FieldRow label="Plate No." value={vehicle.plate} />
        <FieldRow label="Model" value={vehicle.model || vehicle.label} />
        <FieldRow label="KM Limit" value={vehicle.kmLimit} />
        <FieldRow
          label="OUT"
          value={[vehicle.outDate, vehicle.outTime, vehicle.kmOut ? `${vehicle.kmOut} km` : '']
            .filter(Boolean)
            .join(' · ')}
        />
        <FieldRow
          label="IN"
          value={[vehicle.inDate, vehicle.inTime, vehicle.kmIn ? `${vehicle.kmIn} km` : '']
            .filter(Boolean)
            .join(' · ')}
          last
        />
      </>
    )
  }

  return (
    <>
      <View style={s.specsRow}>
        <View style={s.specCell}>
          <Text style={s.specLabel}>Vehicle Type</Text>
          <Text style={s.specValue}>{display(vehicle.category)}</Text>
        </View>
        <View style={s.specCell}>
          <Text style={s.specLabel}>Plate No.</Text>
          <Text style={s.specValue}>{display(vehicle.plate)}</Text>
        </View>
        <View style={s.specCell}>
          <Text style={s.specLabel}>KM Limit</Text>
          <Text style={s.specValue}>{display(vehicle.kmLimit)}</Text>
        </View>
        <View style={s.specCell}>
          <Text style={s.specLabel}>Model</Text>
          <Text style={s.specValue}>{display(vehicle.model)}</Text>
        </View>
        <View style={[s.specCell, s.specCellLast]}>
          <Text style={s.specLabel}>Fuel</Text>
          <FuelMeter percent={vehicle.fuelPercent} />
        </View>
      </View>

      <View style={s.tripRow}>
        <TripCard
          title="OUT"
          date={vehicle.outDate}
          time={vehicle.outTime}
          kmLabel="KM Out:"
          kmValue={vehicle.kmOut}
          personLabel="Given By:"
          personValue={vehicle.givenBy}
        />
        <TripCard
          title="IN"
          date={vehicle.inDate}
          time={vehicle.inTime}
          kmLabel="KM In:"
          kmValue={vehicle.kmIn}
          personLabel="Rec By:"
          personValue={vehicle.receivedBy}
        />
      </View>
    </>
  )
}

function TripCard({
  title,
  date,
  time,
  kmLabel,
  kmValue,
  personLabel,
  personValue,
}: {
  title: string
  date?: string
  time?: string
  kmLabel: string
  kmValue?: string
  personLabel: string
  personValue?: string
}) {
  return (
    <View style={s.tripCard}>
      <View style={s.tripTab}>
        {title.split('').map((char, index) => (
          <Text key={`${title}-${index}`} style={s.tripTabChar}>
            {char}
          </Text>
        ))}
      </View>
      <View style={s.tripBody}>
        <View style={s.tripLine}>
          <Text style={s.tripLabel}>Date:</Text>
          <Text style={s.tripValue}>{display(date)}</Text>
        </View>
        <View style={s.tripLine}>
          <Text style={s.tripLabel}>Time:</Text>
          <Text style={s.tripValue}>{display(time)}</Text>
        </View>
        <View style={s.tripLine}>
          <Text style={s.tripLabel}>{kmLabel}</Text>
          <Text style={s.tripValue}>{display(kmValue)}</Text>
        </View>
        <View style={s.tripLine}>
          <Text style={s.tripLabel}>{personLabel}</Text>
          <Text style={s.tripValue}>{display(personValue)}</Text>
        </View>
      </View>
    </View>
  )
}

function FuelMeter({ percent }: { percent?: string }) {
  const raw = Number(percent)
  const value = Number.isFinite(raw) ? Math.max(0, Math.min(100, raw)) : 0
  return (
    <View style={{ alignItems: 'center', width: '100%' }}>
      <View style={s.fuelTrack}>
        <View style={[s.fuelFill, { width: `${value}%` }]} />
      </View>
      <Text style={s.fuelText}>{percent ? `${value}%` : ''}</Text>
    </View>
  )
}

function moneyLabel(currency: string | undefined, amount: string | undefined) {
  const value = display(amount)
  if (!value) return ''
  return currency ? `${currency} ${value}` : value
}

function SummaryRow({
  label,
  value,
  strong = false,
  last = false,
}: {
  label: string
  value?: string
  strong?: boolean
  last?: boolean
}) {
  return (
    <View style={[s.summaryRow, strong ? s.summaryRowStrong : {}, last ? s.summaryRowLast : {}]}>
      <Text style={[s.summaryLabel, strong ? s.summaryLabelStrong : {}]}>{label}</Text>
      <Text style={s.summaryValue}>{display(value)}</Text>
    </View>
  )
}

function ContractDetailsPage({ branding, data }: { branding: PdfBranding; data: ContractPdfData }) {
  const charges = data.charges ?? []
  const summary = data.chargesSummary
  const summaryCurrency = summary?.currency || data.currency
  const { hirer, driver, vehicle } = data
  const showChargesAndTerms = !data.hideChargesAndTerms

  return (
    <Page size="A4" style={pageStyle(branding)} wrap={false}>
      <PdfHeader branding={branding} />
      <View style={contentStyle(branding)}>
        <Text style={s.meta}>
          {data.contractNumber} · {data.status} · {data.type}
        </Text>

        <View style={s.twinRow}>
          <DetailCard title="Hirer Details" mark="H" style={s.halfCard}>
            <FieldRow label="Name" value={hirer.name} />
            <SplitRow
              leftLabel="Nationality"
              leftValue={hirer.nationality}
              rightLabel="D.O.B"
              rightValue={hirer.dateOfBirth}
            />
            <FieldRow label="Passport / I.D. No." value={hirer.identityNumber} />
            <FieldRow label="Expiry Date" value={hirer.identityExpiresOn} />
            <FieldRow label="Date of Issue" value={hirer.identityIssuedOn} />
            <FieldRow label="Contact No" value={hirer.phone} last />
          </DetailCard>

          <DetailCard title="Driver Details" mark="D" style={s.halfCard}>
            <FieldRow label="Name" value={driver.name} />
            <SplitRow
              leftLabel="Nationality"
              leftValue={driver.nationality}
              rightLabel="D.O.B"
              rightValue={driver.dateOfBirth}
            />
            <FieldRow label="Driving Lic. No" value={driver.licenseNumber} />
            <FieldRow label="Place of Issue" value={driver.licenseIssuePlace} />
            <FieldRow label="Date of Issue" value={driver.licenseIssuedOn} />
            <FieldRow label="Date of Expiry" value={driver.licenseExpiresOn} last />
          </DetailCard>
        </View>

        {(() => {
          const vehicleBlocks = data.vehicleSections?.length
            ? data.vehicleSections
            : [{ title: 'Vehicle Details', vehicle }]
          const hasAdditionalDriver =
            Boolean(driver.additionalDriverSelected) || Boolean(display(driver.additionalName))
          const singleVehicle = vehicleBlocks.length === 1

          if (singleVehicle && hasAdditionalDriver) {
            const section = vehicleBlocks[0]!
            return (
              <View style={s.twinRow} wrap={false}>
                <DetailCard title={section.title} mark="V" style={s.halfCard}>
                  <VehicleDetailsBody vehicle={section.vehicle} compact />
                </DetailCard>
                <DetailCard title="Additional Driver Details" mark="A" style={s.halfCard}>
                  <FieldRow label="Name" value={driver.additionalName} />
                  <FieldRow label="Contact No" value={driver.additionalPhone} />
                  <FieldRow label="Driving Lic. No" value={driver.additionalLicense} />
                  <FieldRow label="Date of Expiry" value={driver.additionalLicenseExpiresOn} last />
                </DetailCard>
              </View>
            )
          }

          return (
            <>
              {vehicleBlocks.map((section, index) => (
                <DetailCard
                  key={`vehicle-${index}-${section.vehicle.plate ?? index}`}
                  title={section.title}
                  mark="V"
                  style={s.fullCard}
                >
                  <VehicleDetailsBody vehicle={section.vehicle} />
                </DetailCard>
              ))}
              {hasAdditionalDriver ? (
                <DetailCard title="Additional Driver Details" mark="A" style={s.fullCard}>
                  <FieldRow label="Name" value={driver.additionalName} />
                  <FieldRow label="Contact No" value={driver.additionalPhone} />
                  <FieldRow label="Driving Lic. No" value={driver.additionalLicense} />
                  <FieldRow label="Date of Expiry" value={driver.additionalLicenseExpiresOn} last />
                </DetailCard>
              ) : null}
            </>
          )
        })()}

        {showChargesAndTerms ? (
          <View style={s.twinRow} wrap={false}>
            <DetailCard title="Charges Details" mark="$" style={s.halfCard}>
              {charges.length ? (
                <>
                  <View style={s.chargeHeader}>
                    <Text style={[s.chargeHeaderText, { width: '55%' }]}>Kind</Text>
                    <Text style={[s.chargeHeaderText, { width: '45%', textAlign: 'right' }]}>
                      Total
                    </Text>
                  </View>
                  {charges.slice(0, 4).map((charge, index) => (
                    <View
                      key={`charge-${index}`}
                      style={[s.chargeRow, index % 2 === 1 ? s.chargeRowAlt : {}]}
                    >
                      <Text style={[s.chargeCell, s.chargeCellBold, { width: '55%' }]}>
                        {charge.kind}
                        {charge.rateType ? ` (${charge.rateType})` : ''}
                      </Text>
                      <Text
                        style={[
                          s.chargeCell,
                          s.chargeCellBold,
                          s.chargeCellLast,
                          { width: '45%', textAlign: 'right' },
                        ]}
                      >
                        {charge.currency} {charge.totalAmount}
                      </Text>
                    </View>
                  ))}
                </>
              ) : (
                <Text style={s.emptyText}>No charges recorded.</Text>
              )}

              {summary ? (
                <View style={s.summaryBlock}>
                  {summary.netAmount ? (
                    <SummaryRow
                      label="Subtotal"
                      value={moneyLabel(summaryCurrency, summary.netAmount)}
                    />
                  ) : null}
                  <SummaryRow
                    label="Tax / VAT"
                    value={moneyLabel(summaryCurrency, summary.taxAmount || '0.00')}
                  />
                  {summary.grandTotal ? (
                    <SummaryRow
                      label="Grand Total"
                      value={moneyLabel(summaryCurrency, summary.grandTotal)}
                      strong
                    />
                  ) : null}
                  <SummaryRow
                    label="Advance Received"
                    value={moneyLabel(summaryCurrency, summary.advanceReceived || '0.00')}
                  />
                  <SummaryRow
                    label="Deposit"
                    value={moneyLabel(summaryCurrency, summary.deposit || '0.00')}
                  />
                  <SummaryRow
                    label="Balance"
                    value={moneyLabel(summaryCurrency, summary.balanceDue || '0.00')}
                    strong
                    last
                  />
                </View>
              ) : null}
            </DetailCard>

            <TermsPreviewCard branding={branding} style={s.halfCard} />
          </View>
        ) : null}

        <View style={s.signatureRow} wrap={false}>
          <SignatureBlock label="Sign of Hirer" imageSrc={data.hirerSignatureSrc} />
          <SignatureBlock label="Sign of Driver" />
          <SignatureBlock label="Sign of Employee" />
        </View>
      </View>
      <PdfFooter branding={branding} />
    </Page>
  )
}

function splitTerms(branding: PdfBranding) {
  return (branding.termsAndConditions ?? '')
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean)
}

function truncateTermsLine(value: string, max = 140) {
  const trimmed = value.trim()
  if (trimmed.length <= max) return trimmed
  return `${trimmed.slice(0, max - 1).trimEnd()}…`
}

function TermsPreviewCard({
  branding,
  style,
}: {
  branding: PdfBranding
  style?: object
}) {
  const paragraphs = splitTerms(branding)
  const preview = paragraphs.slice(0, 3)
  const hasMore = paragraphs.length > preview.length

  return (
    <DetailCard title="Terms and Conditions" mark="T" style={style ?? s.fullCard}>
      <View style={s.termsBody}>
        {preview.length ? (
          <>
            {preview.map((paragraph, index) => (
              <Text key={`terms-preview-${index}`} style={s.termsParagraph}>
                {`${index + 1}. ${truncateTermsLine(paragraph)}`}
              </Text>
            ))}
            <Text style={[s.termsPreviewNote, { borderBottomWidth: 0 }]}>
              {hasMore
                ? 'Full terms continue on a following page.'
                : 'Full terms are listed above.'}
            </Text>
          </>
        ) : (
          <Text style={s.emptyText}>No terms configured for this organization.</Text>
        )}
      </View>
    </DetailCard>
  )
}

function markedPartsForDirection(
  damages: ContractPdfDamage[],
  direction: 'in' | 'out',
): Set<PdfDamagePartKey> {
  const marked = new Set<PdfDamagePartKey>()
  for (const damage of damages) {
    const dir =
      normalizeDamageDirection(damage.directionKey ?? '') ||
      normalizeDamageDirection(damage.direction)
    if (dir !== direction) continue
    const part =
      normalizeDamagePartKey(damage.partKey ?? '') || normalizeDamagePartKey(damage.partType)
    if (part) marked.add(part)
  }
  return marked
}

/** Keep OUT/IN maps at car-map.png aspect (828×513) so hotspot pt math matches the bitmap. */
const CONDITION_MAP_WIDTH = 248
const CONDITION_MAP_HEIGHT = Math.round(
  (CONDITION_MAP_WIDTH * PDF_DAMAGE_VIEWBOX.height) / PDF_DAMAGE_VIEWBOX.width,
)

function ConditionMap({
  title,
  marked,
}: {
  title: string
  marked: Set<PdfDamagePartKey>
}) {
  const { width: vbW, height: vbH } = PDF_DAMAGE_VIEWBOX
  return (
    <View style={s.conditionHalf}>
      <Text style={s.conditionTitle}>{title}</Text>
      <View
        style={[
          s.conditionFrame,
          { width: CONDITION_MAP_WIDTH, height: CONDITION_MAP_HEIGHT },
        ]}
      >
        {carMapSrc ? (
          <>
            <Image
              src={carMapSrc}
              style={{ width: CONDITION_MAP_WIDTH, height: CONDITION_MAP_HEIGHT }}
            />
            {PDF_DAMAGE_HOTSPOTS.filter((spot) => marked.has(spot.partType)).map((spot) => (
              <View
                key={`${title}-${spot.partType}`}
                style={{
                  position: 'absolute',
                  left: (spot.x / vbW) * CONDITION_MAP_WIDTH,
                  top: (spot.y / vbH) * CONDITION_MAP_HEIGHT,
                  width: (spot.width / vbW) * CONDITION_MAP_WIDTH,
                  height: (spot.height / vbH) * CONDITION_MAP_HEIGHT,
                  backgroundColor: colors.damageMark,
                  borderRadius: spot.shape === 'circle' ? 999 : 2,
                }}
              />
            ))}
          </>
        ) : (
          <Text style={s.conditionEmpty}>Vehicle diagram unavailable.</Text>
        )}
      </View>
    </View>
  )
}

function SignatureBlock({ label, imageSrc }: { label: string; imageSrc?: string }) {
  return (
    <View style={s.signatureBlock}>
      {imageSrc ? (
        <Image src={imageSrc} style={s.signatureImage} />
      ) : (
        <View style={s.signatureLine} />
      )}
      <Text style={s.signatureLabel}>{label}</Text>
    </View>
  )
}

function DamageDetailsCard({
  title,
  damages,
}: {
  title: string
  damages: ContractPdfDamage[]
}) {
  return (
    <DetailCard title={title} mark="X" style={s.fullCard}>
      {damages.length ? (
        <>
          <View style={s.damageHeader}>
            <Text style={[s.chargeHeaderText, s.colDirection]}>Direction</Text>
            <Text style={[s.chargeHeaderText, s.colPart]}>Part</Text>
            <Text style={[s.chargeHeaderText, s.colDesc, s.chargeCellLast]}>Description</Text>
          </View>
          {damages.map((damage, index) => (
            <View
              key={`damage-${title}-${index}`}
              style={[s.damageRow, index % 2 === 1 ? s.damageRowAlt : {}]}
              wrap={false}
            >
              <Text style={[s.chargeCell, s.chargeCellBold, s.colDirection]}>
                {damage.direction}
              </Text>
              <Text style={[s.chargeCell, s.colPart]}>{damage.partType}</Text>
              <Text style={[s.chargeCell, s.colDesc, s.chargeCellLast]}>
                {damage.description}
              </Text>
            </View>
          ))}
        </>
      ) : (
        <Text style={s.emptyText}>No damage recorded.</Text>
      )}
    </DetailCard>
  )
}

/** Page 2: OUT/IN condition diagrams + damage list (one or more vehicles). */
function ConditionAndDamagePage({
  branding,
  damages,
  vehicleSections,
}: {
  branding: PdfBranding
  damages: ContractPdfDamage[]
  vehicleSections?: ContractPdfVehicleSection[]
}) {
  const sections =
    vehicleSections && vehicleSections.length > 0
      ? vehicleSections
      : [{ title: 'Vehicle', vehicle: {}, damages }]

  return (
    <Page size="A4" style={pageStyle(branding)}>
      <PdfHeader branding={branding} />
      <View style={contentStyle(branding)}>
        {sections.map((section, sectionIndex) => {
          const sectionDamages = section.damages ?? (sections.length === 1 ? damages : [])
          const outMarked = markedPartsForDirection(sectionDamages, 'out')
          const inMarked = markedPartsForDirection(sectionDamages, 'in')
          const plate = display(section.vehicle.plate)
          const conditionTitle = plate
            ? `Vehicle Condition — ${plate}`
            : `Vehicle Condition (OUT / IN)${sections.length > 1 ? ` (${sectionIndex + 1})` : ''}`
          const damageTitle = plate
            ? `Damage Details — ${plate}`
            : sections.length > 1
              ? `Damage Details — ${section.title}`
              : 'Damage Details'
          return (
            <View key={`condition-${sectionIndex}-${plate || sectionIndex}`}>
              <DetailCard title={conditionTitle} mark="C" style={s.fullCard}>
                <View style={{ padding: 8, backgroundColor: colors.row }}>
                  <View style={s.conditionRow} wrap={false}>
                    <ConditionMap title="OUT" marked={outMarked} />
                    <ConditionMap title="IN" marked={inMarked} />
                  </View>
                  <Text style={{ fontSize: 8, color: colors.muted, marginBottom: 2 }}>
                    Damaged parts are highlighted in red on each diagram.
                  </Text>
                </View>
              </DetailCard>
              <DamageDetailsCard title={damageTitle} damages={sectionDamages} />
            </View>
          )
        })}
      </View>
      <PdfFooter branding={branding} />
    </Page>
  )
}

function TermsAndConditionsPage({ branding }: { branding: PdfBranding }) {
  const paragraphs = splitTerms(branding)

  return (
    <Page size="A4" style={pageStyle(branding)}>
      <PdfHeader branding={branding} />
      <View style={contentStyle(branding)}>
        <DetailCard title="Terms and Conditions" mark="T" style={s.fullCard}>
          <View style={s.termsBody}>
            {paragraphs.length ? (
              paragraphs.map((paragraph, index) => (
                <Text
                  key={`terms-${index}`}
                  style={[
                    s.termsParagraph,
                    index === paragraphs.length - 1 ? { borderBottomWidth: 0 } : {},
                  ]}
                >
                  {paragraph}
                </Text>
              ))
            ) : (
              <Text style={s.emptyText}>No terms configured.</Text>
            )}
          </View>
        </DetailCard>
      </View>
      <PdfFooter branding={branding} />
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
  attachments,
}: {
  branding: PdfBranding
  attachments: ContractPdfAttachment[]
}) {
  const pages = chunkAttachments(attachments, 4)
  return (
    <>
      {pages.map((pageItems, pageIndex) => (
        <Page key={`attachments-${pageIndex}`} size="A4" style={pageStyle(branding)}>
          <PdfHeader branding={branding} />
          <View style={contentStyle(branding)}>
            <DetailCard
              title={
                pages.length > 1
                  ? `Contract Attachments (${pageIndex + 1}/${pages.length})`
                  : 'Contract Attachments'
              }
              mark="A"
              style={s.fullCard}
            >
              <View style={s.attachmentGrid}>
                {pageItems.map((item, index) => (
                  <View key={`att-${pageIndex}-${index}`} style={s.attachmentCard} wrap={false}>
                    <Text style={s.attachmentLabel}>{item.label}</Text>
                    <Image src={item.imageSrc} style={s.attachmentImage} />
                  </View>
                ))}
              </View>
            </DetailCard>
          </View>
          <PdfFooter branding={branding} />
        </Page>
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
  const hasTerms = Boolean(branding.termsAndConditions?.trim()) && !data.hideChargesAndTerms
  const damages = data.damages ?? []
  const attachments = data.attachments ?? []
  return (
    <Document>
      {/* Page 1: Hirer, Driver, Vehicle(s), Charges, Terms preview, signatures */}
      <ContractDetailsPage branding={branding} data={data} />
      {/* Page 2+: OUT/IN condition maps + damage details per vehicle when replaced */}
      <ConditionAndDamagePage
        branding={branding}
        damages={damages}
        vehicleSections={data.vehicleSections}
      />
      {hasTerms ? <TermsAndConditionsPage branding={branding} /> : null}
      {attachments.length ? <AttachmentsPages branding={branding} attachments={attachments} /> : null}
    </Document>
  )
}
