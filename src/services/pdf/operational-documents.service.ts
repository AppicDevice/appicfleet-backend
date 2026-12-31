import React from 'react'
import { CHARGE_KINDS, CONTRACT_DOCUMENT_TYPES } from '../../constants/contracts.js'
import { toPublicEnum } from '../../constants/vehicles.js'
import { insertAgreementHistory } from '../../repositories/contracts/contract-agreement-history.repository.js'
import { insertInvoicePdfHistory } from '../../repositories/finance/invoice-pdf-history.repository.js'
import { listContractDamages } from '../../repositories/contracts/contract-damage.repository.js'
import {
  deleteContractDocument,
  insertContractDocument,
  listContractDocuments,
} from '../../repositories/contracts/contract-document.repository.js'
import {
  findContractById,
  findHandover,
  findReturn,
  listCharges,
  listReplacements,
  type ContractRecord,
} from '../../repositories/contracts/contract.repository.js'
import { listAssignmentsForContract } from '../../repositories/vehicles/vehicle-assignment.repository.js'
import {
  assignmentPdfHandoverFallbacks,
  originalContractAssignment,
} from '../contracts/assignment-handover.js'
import {
  AGREEMENT_HISTORY_REASON_REPLACED,
  buildContractPdfVehicle,
  buildReplacementVehicleSections,
  mapContractPdfDamage,
  replacementAgreementFilename,
} from './build-contract-pdf-data.js'
import { listCustomerDocuments } from '../../repositories/customers/customer-document.repository.js'
import { findCustomerById } from '../../repositories/customers/customer.repository.js'
import {
  findInvoiceById,
  type InvoiceRecord,
} from '../../repositories/finance/finance.repository.js'
import { findEmployeeById, type EmployeeRecord } from '../../repositories/hr/hr.repository.js'
import { findLegalEntityById } from '../../repositories/legal-entities/legal-entity.repository.js'
import { findOrganizationById } from '../../repositories/organizations/organization.repository.js'
import { findTaxConfiguration } from '../../repositories/tax/tax.repository.js'
import { listVehicleDocuments } from '../../repositories/vehicles/vehicle-document.repository.js'
import { findVehicleById } from '../../repositories/vehicles/vehicle.repository.js'
import { FLEET_DEFAULT_TIMEZONE } from '../../constants/vehicles.js'
import { formatFleetDate, formatFleetDateOnly, formatFleetTime } from '../vehicles/fleet-timezone.js'
import { resolveBranchTimezone, resolveContractTimezone } from '../contracts/contract-timezone.js'
import type { AccessContext, RequestMeta } from '../../types/access.js'
import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES, recordAuditEvent } from '../audit/audit.service.js'
import {
  applyProratedRentalFromDetails,
  partialPeriodPolicyFromFlag,
  periodFeeForWindow,
  resolveCustomPeriodDays,
  resolveRentalPeriod,
  vatFlagsFromDetails,
} from '../pricing/rental-pricing.service.js'
import {
  chargeAmountsFromStoredCharge,
  overlayContractFinancialDetails,
  replacementChargeSummary,
} from '../contracts/contract-financial-summary.js'
import { loadContractFinancials } from '../contracts/contract-financial-summary.service.js'
import { addMoney, compareMoney, isZeroMoney, subtractMoney } from '../../utils/money.js'
import { getStorage } from '../storage/index.js'
import { buildInvoicePdfData } from './build-invoice-pdf-data.js'
import { ContractPdfDocument, type ContractPdfAttachment } from './contract-pdf.js'
import { InvoicePdfDocument } from './invoice-pdf.js'
import { applyLetterheadPdf } from './apply-letterhead.js'
import { resolvePdfBranding } from './pdf-branding.js'
import { renderPdfToBuffer } from './render-pdf.js'

const IMAGE_MIME = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif'])

type PdfChargeLine = {
  kind: string
  unitAmount: string
  totalAmount: string
  taxAmount?: string
  currency: string
  quantityDays?: number
  rateType?: string
  periodStart?: string
  periodEnd?: string
}

/** Append common detail-based add-ons when they are not already present as charge rows. */
function appendDetailAddonCharges(
  charges: PdfChargeLine[],
  details: Record<string, unknown>,
  currency: string,
): PdfChargeLine[] {
  const rows = [...charges]
  const hasKind = (pattern: RegExp) => rows.some((row) => pattern.test(row.kind))
  const money = (value: unknown) => {
    const text = value == null ? '' : String(value).trim().replace(/,/g, '')
    if (!/^-?\d+(\.\d+)?$/.test(text)) return undefined
    const amount = Number(text)
    return Number.isFinite(amount) && amount > 0 ? amount.toFixed(2) : undefined
  }
  const push = (kind: string, amount: string) => {
    rows.push({
      kind,
      unitAmount: amount,
      totalAmount: amount,
      currency,
    })
  }

  const period = resolveRentalPeriod(details.rentalPeriod)
  const days = Math.max(1, Number(details.rentalDays) || Number(details.rentalUnits) || 1)
  const customPeriodDays = resolveCustomPeriodDays(details.customPeriodDays)
  const policy = partialPeriodPolicyFromFlag(applyProratedRentalFromDetails(details))
  const windowFee = (fee: string, qty = 1) =>
    (Number(periodFeeForWindow(fee, days, period, policy, customPeriodDays)) * qty).toFixed(2)

  if (!hasKind(/baby\s*seat/i)) {
    const unit = money(details.babySeatFee)
    const count = Math.max(1, Number(details.babySeatCount) || 1)
    const total =
      money(details.babySeatCharge) ||
      (unit && (details.babySeats === true || details.babySeats === 'true')
        ? windowFee(unit, count)
        : undefined)
    if (total) push('Baby Seat', total)
  }
  if (!hasKind(/deliver/i) && !hasKind(/pickup/i)) {
    const fee = money(details.deliveryFee) || money(details.pickupCharge)
    if (fee && (details.deliver === true || details.deliver === 'true' || fee)) push('Delivery', fee)
  }
  if (!hasKind(/insurance/i)) {
    const fee = money(details.insuranceFee) || money(details.insurance)
    if (fee && (details.insurance === true || details.insurance === 'true' || fee)) {
      push('Insurance', windowFee(fee))
    }
  }
  return rows
}

async function storageToDataUri(
  storageKey: string | undefined,
  mimeType?: string,
): Promise<{ src: string; mimeType: string } | undefined> {
  if (!storageKey) return undefined
  try {
    const bytes = await getStorage().read(storageKey)
    const detected = mimeType && IMAGE_MIME.has(mimeType) ? mimeType : detectImageMime(bytes)
    if (!detected) return undefined
    return { src: `data:${detected};base64,${bytes.toString('base64')}`, mimeType: detected }
  } catch {
    return undefined
  }
}

function detectImageMime(bytes: Buffer): string | undefined {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg'
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return 'image/png'
  }
  if (
    bytes.length >= 12 &&
    bytes.toString('ascii', 0, 4) === 'RIFF' &&
    bytes.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'image/webp'
  }
  if (bytes.length >= 6 && bytes.toString('ascii', 0, 3) === 'GIF') {
    return 'image/gif'
  }
  return undefined
}

function pad2(value: number) {
  return String(value).padStart(2, '0')
}

function moneyDate(value?: Date | string | null, timeZone = FLEET_DEFAULT_TIMEZONE): string | undefined {
  if (!value) return undefined
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return undefined
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed
  }
  return formatFleetDate(value, timeZone)
}

function dateOnly(value?: Date | string | null): string | undefined {
  return formatFleetDateOnly(value)
}

function moneyTime(value?: Date | string | null, timeZone = FLEET_DEFAULT_TIMEZONE): string | undefined {
  return formatFleetTime(value, timeZone, true)
}

function textOf(value: unknown): string | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed || undefined
}

function flagOf(value: unknown): boolean {
  return value === true || value === 'true' || value === 1 || value === '1'
}

function employeeDisplayName(employee: EmployeeRecord): string {
  return [employee.firstName, employee.middleName, employee.lastName]
    .map((part) => (typeof part === 'string' ? part.trim() : ''))
    .filter(Boolean)
    .join(' ')
}

function titleCase(value?: string): string | undefined {
  if (!value) return undefined
  return value
    .split(/[_\s]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(' ')
}

function formatAddress(address?: {
  line1?: string
  city?: string
  country?: string
}): string | undefined {
  if (!address) return undefined
  const parts = [address.line1, address.city, address.country].map((part) => part?.trim()).filter(Boolean)
  return parts.length ? parts.join(', ') : undefined
}

async function replaceGeneratedDocument(input: {
  contractId: string
  organizationId: string
  branchId: string
  documentType: string
  filename: string
  bytes: Buffer
  actorUserId: string
}) {
  const existing = (await listContractDocuments(input.contractId, input.organizationId)).filter(
    (row) => row.documentType === input.documentType,
  )
  const storage = getStorage()
  for (const row of existing) {
    await deleteContractDocument(input.contractId, input.organizationId, row.id).catch(() => undefined)
    await storage.remove(row.storageKey).catch(() => undefined)
  }

  const { storageKey } = await storage.put(input.bytes, { mimeType: 'application/pdf' })
  try {
    return await insertContractDocument({
      contractId: input.contractId,
      organizationId: input.organizationId,
      branchId: input.branchId,
      documentType: input.documentType,
      storageKey,
      originalFilename: input.filename,
      byteSize: input.bytes.length,
      mimeType: 'application/pdf',
      uploadedBy: input.actorUserId,
    })
  } catch (error) {
    await storage.remove(storageKey).catch(() => undefined)
    throw error
  }
}

async function collectContractAttachments(input: {
  contract: ContractRecord
  vehicleId?: string
  customerId: string
}): Promise<{ attachments: ContractPdfAttachment[]; hirerSignatureSrc?: string }> {
  const attachments: ContractPdfAttachment[] = []
  const seen = new Set<string>()

  async function push(label: string, storageKey: string | undefined, mimeType?: string) {
    if (!storageKey || seen.has(storageKey)) return
    const image = await storageToDataUri(storageKey, mimeType)
    if (!image) return
    seen.add(storageKey)
    attachments.push({ label, imageSrc: image.src })
  }

  const [contractDocs, damages, customerDocs, vehicle, vehicleDocs] = await Promise.all([
    listContractDocuments(input.contract.id, input.contract.organizationId),
    listContractDamages(input.contract.id, input.contract.organizationId),
    listCustomerDocuments({
      customerId: input.customerId,
      organizationId: input.contract.organizationId,
      skip: 0,
      take: 50,
    }),
    input.vehicleId
      ? findVehicleById(input.vehicleId, { includeDeleted: true })
      : Promise.resolve(null),
    input.vehicleId
      ? listVehicleDocuments({
          vehicleId: input.vehicleId,
          organizationId: input.contract.organizationId,
          skip: 0,
          take: 50,
        })
      : Promise.resolve({ items: [], total: 0 }),
  ])

  let hirerSignatureSrc: string | undefined
  for (const doc of contractDocs) {
    if (
      doc.documentType === CONTRACT_DOCUMENT_TYPES.GENERATED_CONTRACT ||
      doc.documentType === CONTRACT_DOCUMENT_TYPES.GENERATED_INVOICE ||
      doc.documentType === CONTRACT_DOCUMENT_TYPES.GENERATED_REPLACEMENT ||
      doc.documentType === CONTRACT_DOCUMENT_TYPES.GENERATED_EXTENSION_INVOICE
    ) {
      continue
    }
    if (!IMAGE_MIME.has(doc.mimeType)) continue
    const typeKey = String(doc.documentType || '').trim().toUpperCase()
    const isCustomerSignature = typeKey === CONTRACT_DOCUMENT_TYPES.CUSTOMER_SIGNATURE
    if (isCustomerSignature && !hirerSignatureSrc) {
      const image = await storageToDataUri(doc.storageKey, doc.mimeType)
      if (image) hirerSignatureSrc = image.src
    }
    await push(
      isCustomerSignature
        ? 'Customer signature'
        : `Contract · ${toPublicEnum(doc.documentType).replace(/_/g, ' ')}`,
      doc.storageKey,
      doc.mimeType,
    )
  }

  for (const damage of damages) {
    await push(
      `Damage · ${toPublicEnum(damage.partType).replace(/_/g, ' ')} (${toPublicEnum(damage.direction)})`,
      damage.storageKey,
      damage.mimeType,
    )
  }

  if (vehicle?.photoStorageKey) {
    await push('Vehicle photo', vehicle.photoStorageKey, vehicle.photoMimeType)
  }

  for (const doc of vehicleDocs.items) {
    await push(
      `Vehicle · ${toPublicEnum(doc.documentType).replace(/_/g, ' ')}`,
      doc.storageKey,
    )
  }

  for (const doc of customerDocs.items) {
    if (!IMAGE_MIME.has(doc.mimeType)) continue
    await push(
      `Hirer · ${toPublicEnum(doc.documentType).replace(/_/g, ' ')}`,
      doc.storageKey,
      doc.mimeType,
    )
  }

  return { attachments, hirerSignatureSrc }
}

export async function generateContractPdfDocument(
  ctx: AccessContext,
  contract: ContractRecord,
  meta: RequestMeta,
  options?: {
    reason?: string
    /** Multi-vehicle PDF saved as GENERATED_REPLACEMENT — never overwrites the rental agreement. */
    asReplacementDocument?: boolean
  },
) {
  const organization = await findOrganizationById(contract.organizationId)
  const { branding, letterheadPdfBytes } = await resolvePdfBranding(
    organization?.name ?? 'Fleet',
    organization?.pdfBranding,
  )
  let details = (contract.details ?? {}) as Record<string, unknown>
  const dailyRate = details.dailyRate != null ? String(details.dailyRate) : undefined
  const staffDriverId =
    contract.staffDriverEmployeeId ||
    textOf(details.staffDriverEmployeeId) ||
    textOf(details.staffDriver) ||
    undefined
  const staffDriverIdLooksValid = Boolean(staffDriverId && /^[a-f\d]{24}$/i.test(staffDriverId))

  // Repair rental charge if it was stored as daily while the contract period is weekly/monthly.
  try {
    const { ensureRentalCharge } = await import('../finance/contract-invoice.service.js')
    await ensureRentalCharge(contract, ctx.userId)
    const { syncContractProtectionCharges } = await import('../contracts/contract-charges.service.js')
    await syncContractProtectionCharges(contract, ctx.userId)
  } catch {
    // PDF generation should still proceed if charge repair fails.
  }

  const [
    charges,
    damages,
    customer,
    vehicle,
    handover,
    vehicleReturn,
    attachmentBundle,
    replacements,
    staffDriverEmployee,
    assignments,
  ] = await Promise.all([
    listCharges(contract.id),
    listContractDamages(contract.id, contract.organizationId),
    findCustomerById(contract.customerId),
    contract.currentVehicleId
      ? findVehicleById(contract.currentVehicleId, { includeDeleted: true })
      : Promise.resolve(null),
    findHandover(contract.id),
    findReturn(contract.id),
    collectContractAttachments({
      contract,
      vehicleId: contract.currentVehicleId,
      customerId: contract.customerId,
    }),
    listReplacements(contract.id),
    staffDriverIdLooksValid ? findEmployeeById(staffDriverId!) : Promise.resolve(null),
    listAssignmentsForContract(contract.id, contract.organizationId),
  ])
  try {
    const financials = await loadContractFinancials(contract)
    details = overlayContractFinancialDetails(details, financials.summary, financials.postedInvoiceCount)
  } catch {
    // PDF generation still proceeds from the stored snapshot if finance documents cannot be loaded.
  }
  const attachments = attachmentBundle.attachments
  const hirerSignatureSrc = attachmentBundle.hirerSignatureSrc
  const contractZone = await resolveContractTimezone(contract)

  const hirerName =
    textOf(details.custName) ||
    customer?.displayName ||
    contract.customerSnapshot?.displayName ||
    contract.customerId

  const hirerNationality =
    textOf(details.custNationality) || customer?.individual?.nationality
  const hirerDob =
    dateOnly(details.custDob as string | Date | null | undefined) ||
    dateOnly(customer?.individual?.dateOfBirth)
  const hirerIdNumber = textOf(details.custIdNumber) || customer?.identityNumber
  const hirerIdExpiry =
    dateOnly(details.custIdExpiry as string | Date | null | undefined) ||
    dateOnly(customer?.identityExpiresOn)
  const hirerIdIssue =
    dateOnly(details.custIdIssueDate as string | Date | null | undefined) ||
    dateOnly(customer?.identityIssuedOn)
  const hirerPhone =
    textOf(details.custMobile) || customer?.phone || contract.customerSnapshot?.phone

  const staffDriverNameSnap =
    textOf(details.staffDriverName) ||
    (staffDriverEmployee ? employeeDisplayName(staffDriverEmployee) : undefined)
  // Prefer immutable issuance snapshot when present.
  const partySnapshot =
    details.partySnapshot && typeof details.partySnapshot === 'object'
      ? (details.partySnapshot as Record<string, unknown>)
      : undefined
  const snapHirer =
    partySnapshot?.hirer && typeof partySnapshot.hirer === 'object'
      ? (partySnapshot.hirer as Record<string, unknown>)
      : undefined
  const snapPrimary =
    partySnapshot?.primaryDriver && typeof partySnapshot.primaryDriver === 'object'
      ? (partySnapshot.primaryDriver as Record<string, unknown>)
      : undefined

  const {
    isHirerActingAsDriver,
    readAdditionalDrivers,
  } = await import('../contracts/contract-parties.js')
  const hirerActingAsDriver =
    typeof partySnapshot?.hirerActingAsDriver === 'boolean'
      ? partySnapshot.hirerActingAsDriver
      : isHirerActingAsDriver(details)

  // Chauffeur / company driver going with the vehicle → Driver Details.
  const useStaffAsDriver =
    flagOf(details.chauffeur) && Boolean(staffDriverNameSnap || staffDriverEmployee)
  const useSeparatePrimary = !useStaffAsDriver && !hirerActingAsDriver

  const driverName = useStaffAsDriver
    ? staffDriverNameSnap || contract.driverName || hirerName
    : useSeparatePrimary
      ? textOf(snapPrimary?.name) ||
        textOf(details.drvName) ||
        contract.driverName ||
        hirerName
      : textOf(snapPrimary?.name) || contract.driverName || hirerName
  const driverNationality = useStaffAsDriver
    ? staffDriverEmployee?.nationality || undefined
    : useSeparatePrimary
      ? textOf(snapPrimary?.nationality) || textOf(details.drvNationality) || undefined
      : textOf(snapPrimary?.nationality) || hirerNationality
  const driverDob = useStaffAsDriver
    ? dateOnly(staffDriverEmployee?.dateOfBirth) || undefined
    : useSeparatePrimary
      ? dateOnly(snapPrimary?.dob as string | Date | null | undefined) ||
        dateOnly(details.drvDob as string | Date | null | undefined)
      : textOf(snapPrimary?.dob) || hirerDob
  const driverLicense = useStaffAsDriver
    ? staffDriverEmployee?.drivingLicenseNumber ||
      textOf(details.driverLicense) ||
      textOf(details.drivingLicense)
    : useSeparatePrimary
      ? textOf(snapPrimary?.licenseNumber) ||
        textOf(details.drvLicenseNumber) ||
        textOf(details.driverLicense)
      : textOf(snapPrimary?.licenseNumber) ||
        textOf(details.driverLicense) ||
        textOf(details.drivingLicense) ||
        textOf(details.custLicenseNumber) ||
        textOf(details.licenseNumber) ||
        textOf(details.drvLicenseNumber) ||
        customer?.licenseNumber
  const driverLicenseIssue = useStaffAsDriver
    ? dateOnly(staffDriverEmployee?.dateOfIssue) ||
      dateOnly(details.driverLicenseIssue as string | Date | null | undefined)
    : useSeparatePrimary
      ? dateOnly(snapPrimary?.licenseIssue as string | Date | null | undefined) ||
        dateOnly(details.drvLicenseIssue as string | Date | null | undefined)
      : dateOnly(snapPrimary?.licenseIssue as string | Date | null | undefined) ||
        dateOnly(details.driverLicenseIssue as string | Date | null | undefined) ||
        dateOnly(details.custLicenseIssue as string | Date | null | undefined) ||
        dateOnly(customer?.licenseIssuedOn)
  const driverLicenseExpiry = useStaffAsDriver
    ? dateOnly(staffDriverEmployee?.dateOfExpiry) ||
      dateOnly(details.driverLicenseExpiry as string | Date | null | undefined)
    : useSeparatePrimary
      ? dateOnly(snapPrimary?.licenseExpiry as string | Date | null | undefined) ||
        dateOnly(details.drvLicenseExpiry as string | Date | null | undefined)
      : dateOnly(snapPrimary?.licenseExpiry as string | Date | null | undefined) ||
        dateOnly(details.driverLicenseExpiry as string | Date | null | undefined) ||
        dateOnly(details.custLicenseExpiry as string | Date | null | undefined) ||
        dateOnly(customer?.licenseExpiresOn)
  const driverLicensePlace = useStaffAsDriver
    ? staffDriverEmployee?.placeOfIssue ||
      textOf(details.driverLicensePlace)
    : useSeparatePrimary
      ? textOf(snapPrimary?.licensePlace) ||
        textOf(details.drvLicensePlace) ||
        textOf(details.drvIdIssuePlace)
      : textOf(snapPrimary?.licensePlace) ||
        textOf(details.driverLicensePlace) ||
        textOf(details.custLicensePlace) ||
        textOf(details.custIdIssuePlace) ||
        customer?.identityIssuePlace
  const driverPhone = useStaffAsDriver
    ? staffDriverEmployee?.personalPhone ||
      staffDriverEmployee?.workPhone ||
      textOf(details.driverMobile) ||
      textOf(details.driverPhone)
    : useSeparatePrimary
      ? textOf(snapPrimary?.phone) || textOf(details.drvMobile) || textOf(details.driverPhone)
      : textOf(snapPrimary?.phone) ||
        textOf(details.driverMobile) ||
        textOf(details.driverPhone) ||
        hirerPhone

  const additionalDriverRows = (
    Array.isArray(partySnapshot?.additionalDrivers)
      ? (partySnapshot!.additionalDrivers as Array<Record<string, unknown>>)
      : readAdditionalDrivers(details)
  ).map((row) => ({
    name: textOf(row.name),
    phone: textOf(row.mobile) || textOf(row.phone),
    licenseNumber: textOf(row.licenseNumber),
    licenseIssuePlace: textOf(row.licensePlace) || textOf(row.licenseCountry),
    licenseIssuedOn: textOf(row.licenseIssue),
    licenseExpiresOn: textOf(row.licenseExpiry),
  }))
  const firstAdditional = additionalDriverRows[0]

  const originalAssignment = originalContractAssignment(assignments)
  const currentAssignment =
    [...assignments]
      .filter(
        (row) =>
          String(row.assignmentType ?? '').toUpperCase() !== 'HOLD' &&
          (!contract.currentVehicleId || row.vehicleId === contract.currentVehicleId),
      )
      .at(-1) ?? originalAssignment
  const currentIsOriginal = originalAssignment?.id === currentAssignment?.id
  const currentFallbacks = assignmentPdfHandoverFallbacks({
    assignment: currentAssignment,
    details,
    handoverMileageKm:
      currentIsOriginal && handover && typeof handover.mileageKm === 'number' ? handover.mileageKm : undefined,
    handoverFuelPercent:
      currentIsOriginal && handover && typeof handover.fuelPercent === 'number'
        ? handover.fuelPercent
        : undefined,
    allowOriginalDetails: currentIsOriginal,
  })
  const outAt =
    currentAssignment?.handoverAt ??
    currentAssignment?.startsAt ??
    (currentIsOriginal && handover?.occurredAt instanceof Date ? handover.occurredAt : contract.startsAt)
  const inAt =
    currentAssignment?.returnAt ??
    currentAssignment?.endsAt ??
    (currentIsOriginal && vehicleReturn?.occurredAt instanceof Date
      ? vehicleReturn.occurredAt
      : contract.endsAt)
  const fuelPercent =
    currentFallbacks.fuelOut ||
    (currentIsOriginal && handover && typeof handover.fuelPercent === 'number'
      ? String(handover.fuelPercent)
      : undefined) ||
    (currentIsOriginal ? textOf(details.fuelPercent) || textOf(details.fuelLevel) || textOf(details.fuel) : undefined)

  const asReplacementDocument = Boolean(options?.asReplacementDocument)
  const activeCharges = charges.filter((row) => !row.supersededBy)
  // Rental agreement PDF stays like a normal single-vehicle contract: no replacement adjustment lines.
  const pdfCharges = asReplacementDocument
    ? activeCharges.filter(
        (row) =>
          String(row.kind) === CHARGE_KINDS.VEHICLE_ADJUSTMENT ||
          String(row.sourceId ?? '').startsWith('replacement:'),
      )
    : activeCharges.filter((row) => String(row.kind) !== CHARGE_KINDS.VEHICLE_ADJUSTMENT)
  const vatFlags = vatFlagsFromDetails(details)
  const pdfChargeMoney = asReplacementDocument
    ? replacementChargeSummary(
        pdfCharges.map((row) => ({
          kind: String(row.kind),
          sourceId: row.sourceId ? String(row.sourceId) : undefined,
          unitAmount: row.unitAmount,
          quantityDays: row.quantityDays,
          totalAmount: row.totalAmount,
          taxAmount: row.taxAmount,
        })),
        vatFlags,
      )
    : pdfCharges.reduce(
        (sum, row) => {
          const amounts = chargeAmountsFromStoredCharge(
            {
              kind: String(row.kind),
              unitAmount: row.unitAmount,
              quantityDays: row.quantityDays,
              totalAmount: row.totalAmount,
              taxAmount: row.taxAmount,
            },
            vatFlags,
          )
          return {
            net: addMoney(sum.net, amounts.net),
            vat: addMoney(sum.vat, amounts.vat),
            gross: addMoney(sum.gross, amounts.gross),
          }
        },
        { net: '0.00', vat: '0.00', gross: '0.00' },
      )
  const chargeTaxTotal = pdfChargeMoney.vat
  const chargeNetTotal = pdfChargeMoney.net
  const chargeGrandTotal = pdfChargeMoney.gross
  const moneyOrFallback = (value: unknown, fallback?: string) =>
    textOf(value) || fallback

  const vehicleContext = {
    details,
    timeZone: contractZone,
    fuelPercent,
    outAt,
    inAt,
    kmOut:
      currentFallbacks.kmOut ||
      (currentIsOriginal && handover && typeof handover.mileageKm === 'number'
        ? String(handover.mileageKm)
        : undefined) ||
      (currentIsOriginal ? textOf(details.kmOut) || textOf(details.mileage) : undefined),
    kmIn:
      currentAssignment?.kmIn != null
        ? String(currentAssignment.kmIn)
        : currentIsOriginal && vehicleReturn && typeof vehicleReturn.mileageKm === 'number'
          ? String(vehicleReturn.mileageKm)
          : currentIsOriginal
            ? textOf(details.kmIn)
            : undefined,
    fuelIn:
      currentAssignment?.fuelIn != null
        ? String(currentAssignment.fuelIn)
        : currentIsOriginal && vehicleReturn && typeof vehicleReturn.fuelPercent === 'number'
          ? String(vehicleReturn.fuelPercent)
          : currentIsOriginal
            ? textOf(details.fuelIn)
            : undefined,
    givenBy: textOf(details.givenBy) || textOf(details.staffDriverName) || undefined,
    receivedBy: textOf(details.receivedBy) || textOf(details.recBy),
  }

  // Rental agreement inspection lists every damage recorded on the contract (same as the UI).
  // Replacement PDFs still split damages per vehicle via vehicleSections below.
  const mappedDamages = damages.map(mapContractPdfDamage)
  const vehicleSections =
    asReplacementDocument && replacements.length > 0
      ? await buildReplacementVehicleSections({
          contract,
          currentVehicle: vehicle,
          replacements,
          assignments,
          damages,
          context: vehicleContext,
        })
      : undefined

  const summaryCurrency =
    textOf(details.currency) || contract.currency || pdfCharges[0]?.currency
  const advanceReceived =
    moneyOrFallback(details.advancePaid) ||
    moneyOrFallback(details.advanceAmount) ||
    '0.00'
  const deposit =
    moneyOrFallback(details.depositAmount) ||
    moneyOrFallback(details.deposit) ||
    '0.00'
  // Prefer contract.details pricing (matches form: net / VAT / grand total).
  // Charge rows alone miss add-ons VAT and can disagree with Including-VAT totals.
  const taxAmount =
    moneyOrFallback(details.vatAmount) ||
    (!isZeroMoney(chargeTaxTotal) ? chargeTaxTotal : '0.00')
  const netAmount =
    moneyOrFallback(details.netAmount) ||
    (!isZeroMoney(chargeNetTotal) ? chargeNetTotal : undefined)
  const grandTotal =
    moneyOrFallback(details.grandTotal) ||
    (!isZeroMoney(chargeGrandTotal) ? chargeGrandTotal : undefined)
  const paidTotal = moneyOrFallback(details.paidTotal)
  const balanceDue =
    moneyOrFallback(details.balanceDue) ||
    (() => {
      if (!grandTotal) return '0.00'
      try {
        const remaining = subtractMoney(grandTotal, advanceReceived, true)
        return compareMoney(remaining, '0.00') < 0 ? '0.00' : remaining
      } catch {
        return '0.00'
      }
    })()

  const renderedBytes = await renderPdfToBuffer(
    React.createElement(ContractPdfDocument, {
      branding,
      data: {
        contractNumber: contract.contractNumber,
        status: titleCase(toPublicEnum(contract.status)) ?? toPublicEnum(contract.status),
        type: titleCase(toPublicEnum(contract.type)) ?? toPublicEnum(contract.type),
        startsAt: moneyDate(contract.startsAt, contractZone) ?? '',
        endsAt: moneyDate(contract.endsAt, contractZone) ?? '',
        currency: contract.currency,
        dailyRate,
        notes: contract.notes,
        hirer: {
          name: textOf(snapHirer?.name) || hirerName,
          nationality: textOf(snapHirer?.nationality) || hirerNationality,
          dateOfBirth: textOf(snapHirer?.dob) || hirerDob,
          identityNumber: textOf(snapHirer?.idNumber) || hirerIdNumber,
          identityExpiresOn: textOf(snapHirer?.idExpiry) || hirerIdExpiry,
          identityIssuedOn: textOf(snapHirer?.idIssue) || hirerIdIssue,
          phone: textOf(snapHirer?.phone) || hirerPhone,
          email:
            textOf(snapHirer?.email) ||
            customer?.email ||
            contract.customerSnapshot?.email,
          address: textOf(snapHirer?.address) || formatAddress(customer?.address),
          type: customer?.type
            ? titleCase(toPublicEnum(customer.type))
            : contract.customerSnapshot?.type
              ? titleCase(toPublicEnum(contract.customerSnapshot.type))
              : undefined,
          customerNumber: customer?.customerNumber ?? contract.customerSnapshot?.customerNumber,
          companyName:
            customer?.corporate?.legalName ??
            customer?.corporate?.tradeName ??
            contract.customerSnapshot?.companyName,
          identityType: customer?.identityDocumentType
            ? titleCase(toPublicEnum(customer.identityDocumentType))
            : undefined,
          licenseNumber: textOf(snapHirer?.licenseNumber) || customer?.licenseNumber,
          licenseExpiresOn:
            textOf(snapHirer?.licenseExpiry) || dateOnly(customer?.licenseExpiresOn),
          vatNumber: customer?.vatNumber,
          alternatePhone: customer?.alternatePhone,
        },
        driver: {
          name: driverName,
          nationality: driverNationality,
          dateOfBirth: driverDob,
          licenseNumber: driverLicense,
          licenseIssuePlace: driverLicensePlace,
          licenseIssuedOn: driverLicenseIssue,
          licenseExpiresOn: driverLicenseExpiry,
          phone: driverPhone,
          authorizedContactName: contract.authorizedContactName,
          staffDriverName: staffDriverNameSnap,
          // Chauffeur as primary driver overrides the checkbox for PDF display only.
          hirerActingAsDriver: useStaffAsDriver ? false : hirerActingAsDriver,
          additionalDriverSelected: additionalDriverRows.length > 0 || flagOf(details.addDriver),
          additionalName: firstAdditional?.name || textOf(details.addDriverName),
          additionalPhone: firstAdditional?.phone || textOf(details.addDriverMobile),
          additionalLicense: firstAdditional?.licenseNumber || textOf(details.addDriverLicense),
          additionalLicenseExpiresOn:
            firstAdditional?.licenseExpiresOn || textOf(details.addDriverLicenseExpiry),
          additionalDrivers: additionalDriverRows,
        },
        vehicle: buildContractPdfVehicle(vehicle, vehicleContext, {
          plate: contract.currentPlate,
          name: contract.currentVehicleName,
          vin: contract.currentVin,
        }),
        vehicleSections,
        isReplacementDocument: asReplacementDocument,
        // Same document shell as rental; only rental charge blocks are omitted.
        hideChargesAndTerms: false,
        charges: asReplacementDocument
          ? pdfCharges.map((row) => ({
              kind: titleCase(toPublicEnum(String(row.kind))) ?? toPublicEnum(String(row.kind)),
              unitAmount: String(row.unitAmount),
              totalAmount: String(row.totalAmount),
              taxAmount: row.taxAmount != null ? String(row.taxAmount) : undefined,
              currency: String(row.currency),
              quantityDays: Number(row.quantityDays) || undefined,
              rateType: row.rateType
                ? titleCase(toPublicEnum(String(row.rateType)))
                : undefined,
              periodStart: moneyDate(row.periodStart instanceof Date ? row.periodStart : undefined, contractZone),
              periodEnd: moneyDate(row.periodEnd instanceof Date ? row.periodEnd : undefined, contractZone),
            }))
          : appendDetailAddonCharges(
              pdfCharges.map((row) => ({
                kind: titleCase(toPublicEnum(String(row.kind))) ?? toPublicEnum(String(row.kind)),
                unitAmount: String(row.unitAmount),
                totalAmount: String(row.totalAmount),
                taxAmount: row.taxAmount != null ? String(row.taxAmount) : undefined,
                currency: String(row.currency),
                quantityDays: Number(row.quantityDays) || undefined,
                rateType: row.rateType
                  ? titleCase(toPublicEnum(String(row.rateType)))
                  : undefined,
                periodStart: moneyDate(row.periodStart instanceof Date ? row.periodStart : undefined, contractZone),
                periodEnd: moneyDate(row.periodEnd instanceof Date ? row.periodEnd : undefined, contractZone),
              })),
              details,
              String(summaryCurrency || contract.currency || 'AED'),
            ),
        chargesSummary: asReplacementDocument
          ? {
              currency: summaryCurrency,
              netAmount: chargeNetTotal,
              taxAmount: chargeTaxTotal,
              grandTotal: chargeGrandTotal,
              advanceReceived: '0.00',
              deposit: '0.00',
              paidTotal: '0.00',
              balanceDue: chargeGrandTotal,
            }
          : {
              currency: summaryCurrency,
              netAmount,
              taxAmount,
              grandTotal,
              advanceReceived,
              deposit,
              paidTotal,
              balanceDue,
            },
        damages: mappedDamages,
        attachments,
        hirerSignatureSrc,
      },
    }),
  )

  const bytes = letterheadPdfBytes
    ? await applyLetterheadPdf(renderedBytes, letterheadPdfBytes)
    : renderedBytes

  const latestReplacement = replacements[replacements.length - 1]
  const documentType = asReplacementDocument
    ? CONTRACT_DOCUMENT_TYPES.GENERATED_REPLACEMENT
    : CONTRACT_DOCUMENT_TYPES.GENERATED_CONTRACT
  const filename = asReplacementDocument
    ? replacementAgreementFilename(
        contract.contractNumber,
        latestReplacement ? String(latestReplacement.previousPlate ?? '') : undefined,
        latestReplacement ? String(latestReplacement.replacementPlate ?? '') : undefined,
      )
    : `${contract.contractNumber}-rental-agreement.pdf`
  const document = await replaceGeneratedDocument({
    contractId: contract.id,
    organizationId: contract.organizationId,
    branchId: contract.branchId,
    documentType,
    filename,
    bytes,
    actorUserId: ctx.userId,
  })

  // Keep every generated agreement / replacement as an immutable history row (date/time + PDF).
  const historyStorage = await getStorage().put(bytes, { mimeType: 'application/pdf' })
  try {
    await insertAgreementHistory({
      contractId: contract.id,
      organizationId: contract.organizationId,
      branchId: contract.branchId,
      storageKey: historyStorage.storageKey,
      originalFilename: filename,
      byteSize: bytes.length,
      mimeType: 'application/pdf',
      reason:
        options?.reason ??
        (asReplacementDocument ? AGREEMENT_HISTORY_REASON_REPLACED : 'updated'),
      createdBy: ctx.userId,
    })
  } catch (error) {
    await getStorage().remove(historyStorage.storageKey).catch(() => undefined)
    throw error
  }

  await recordAuditEvent({
    action: AUDIT_ACTIONS.CONTRACT_UPDATE,
    entityType: AUDIT_ENTITY_TYPES.CONTRACT,
    entityId: contract.id,
    actorUserId: ctx.userId,
    organizationId: contract.organizationId,
    branchId: contract.branchId,
    metadata: {
      generatedPdf: true,
      documentType,
      contractDocumentId: document.id,
      attachmentCount: attachments.length,
      agreementHistoryReason:
        options?.reason ??
        (asReplacementDocument ? AGREEMENT_HISTORY_REASON_REPLACED : 'updated'),
    },
    meta,
  })

  return document
}

export async function renderInvoicePdfFromSnapshot(invoice: InvoiceRecord): Promise<{
  bytes: Buffer
  filename: string
}> {
  const organization = await findOrganizationById(invoice.organizationId)
  const { branding, letterheadPdfBytes } = await resolvePdfBranding(
    organization?.name ?? 'Fleet',
    organization?.pdfBranding,
  )
  const { loadProjectedInvoiceLines } = await import('../tax/tax-engine.service.js')
  const [lines, taxConfig, legalEntity] = await Promise.all([
    loadProjectedInvoiceLines(invoice),
    findTaxConfiguration(invoice.organizationId, invoice.legalEntityId),
    findLegalEntityById(invoice.legalEntityId),
  ])
  const trn =
    (taxConfig?.vatRegistrationNumber ? String(taxConfig.vatRegistrationNumber).trim() : '') ||
    legalEntity?.taxIdentifier?.trim() ||
    undefined
  const contract = invoice.contractId ? await findContractById(invoice.contractId) : null
  const timeZone = contract
    ? await resolveContractTimezone(contract)
    : await resolveBranchTimezone(invoice.branchId)
  const pdfData = buildInvoicePdfData({
    invoice,
    invoiceLines: lines,
    trn,
    timeZone,
  })
  const filename = `${invoice.documentNumber ?? invoice.contractNumber ?? invoice.id}-tax-invoice.pdf`
  const renderedBytes = await renderPdfToBuffer(
    React.createElement(InvoicePdfDocument, {
      branding,
      data: pdfData,
    }),
  )
  const bytes = letterheadPdfBytes
    ? await applyLetterheadPdf(renderedBytes, letterheadPdfBytes)
    : renderedBytes
  return { bytes, filename }
}

export async function generateInvoicePdfDocument(
  ctx: AccessContext,
  contract: ContractRecord,
  invoice: InvoiceRecord,
  meta: RequestMeta,
  options?: { reason?: string },
) {
  const { bytes, filename } = await renderInvoicePdfFromSnapshot(invoice)
  const reason = options?.reason ?? 'updated'

  const document = await replaceGeneratedDocument({
    contractId: contract.id,
    organizationId: contract.organizationId,
    branchId: contract.branchId,
    documentType: CONTRACT_DOCUMENT_TYPES.GENERATED_INVOICE,
    filename,
    bytes,
    actorUserId: ctx.userId,
  })

  const historyStorage = await getStorage().put(bytes, { mimeType: 'application/pdf' })
  try {
    await insertInvoicePdfHistory({
      invoiceId: invoice.id,
      organizationId: invoice.organizationId,
      branchId: invoice.branchId,
      storageKey: historyStorage.storageKey,
      originalFilename: filename,
      byteSize: bytes.length,
      mimeType: 'application/pdf',
      reason,
      createdBy: ctx.userId,
    })
  } catch (error) {
    await getStorage().remove(historyStorage.storageKey).catch(() => undefined)
    throw error
  }

  await recordAuditEvent({
    action: AUDIT_ACTIONS.CONTRACT_UPDATE,
    entityType: AUDIT_ENTITY_TYPES.CONTRACT,
    entityId: contract.id,
    actorUserId: ctx.userId,
    organizationId: contract.organizationId,
    branchId: contract.branchId,
    metadata: {
      generatedPdf: true,
      documentType: CONTRACT_DOCUMENT_TYPES.GENERATED_INVOICE,
      invoiceId: invoice.id,
      contractDocumentId: document.id,
      invoicePdfHistoryReason: reason,
    },
    meta,
  })

  return document
}

/**
 * Extension / supplement tax invoice PDF — stored separately so the original
 * GENERATED_INVOICE is never overwritten. Only the latest extension PDF stays in
 * Contract documents; prior versions are archived to agreement history.
 */
export async function generateExtensionInvoicePdfDocument(
  ctx: AccessContext,
  contract: ContractRecord,
  invoice: InvoiceRecord,
  meta: RequestMeta,
  options?: { reason?: string },
) {
  const rendered = await renderInvoicePdfFromSnapshot(invoice)
  const bytes = rendered.bytes
  const reason = options?.reason ?? 'extension_invoice'
  // Same tax-invoice layout as the original; distinct file so the final invoice is kept.
  const filename = `${invoice.documentNumber ?? contract.contractNumber}-tax-invoice-extension.pdf`

  const document = await replaceGeneratedDocument({
    contractId: contract.id,
    organizationId: contract.organizationId,
    branchId: contract.branchId,
    documentType: CONTRACT_DOCUMENT_TYPES.GENERATED_EXTENSION_INVOICE,
    filename,
    bytes,
    actorUserId: ctx.userId,
  })

  const storage = getStorage()
  const historyStorage = await storage.put(bytes, { mimeType: 'application/pdf' })
  try {
    await insertAgreementHistory({
      contractId: contract.id,
      organizationId: contract.organizationId,
      branchId: contract.branchId,
      storageKey: historyStorage.storageKey,
      originalFilename: filename,
      byteSize: bytes.length,
      mimeType: 'application/pdf',
      reason,
      createdBy: ctx.userId,
    })
  } catch (error) {
    await storage.remove(historyStorage.storageKey).catch(() => undefined)
    throw error
  }

  const invoiceHistoryStorage = await storage.put(bytes, { mimeType: 'application/pdf' })
  try {
    await insertInvoicePdfHistory({
      invoiceId: invoice.id,
      organizationId: invoice.organizationId,
      branchId: invoice.branchId,
      storageKey: invoiceHistoryStorage.storageKey,
      originalFilename: filename,
      byteSize: bytes.length,
      mimeType: 'application/pdf',
      reason,
      createdBy: ctx.userId,
    })
  } catch (error) {
    await storage.remove(invoiceHistoryStorage.storageKey).catch(() => undefined)
    throw error
  }

  await recordAuditEvent({
    action: AUDIT_ACTIONS.CONTRACT_UPDATE,
    entityType: AUDIT_ENTITY_TYPES.CONTRACT,
    entityId: contract.id,
    actorUserId: ctx.userId,
    organizationId: contract.organizationId,
    branchId: contract.branchId,
    metadata: {
      generatedPdf: true,
      documentType: CONTRACT_DOCUMENT_TYPES.GENERATED_EXTENSION_INVOICE,
      invoiceId: invoice.id,
      contractDocumentId: document.id,
      invoicePdfHistoryReason: reason,
      agreementHistoryReason: reason,
      extensionInvoice: true,
    },
    meta,
  })

  return document
}

/**
 * After activation + invoice ensure: create/replace professional PDFs using org header/footer.
 * Soft-fails so contract activation is never blocked by PDF rendering.
 */
export async function generateOperationalPdfsOnActivation(
  ctx: AccessContext,
  contract: ContractRecord,
  invoiceId: string | undefined,
  meta: RequestMeta,
) {
  try {
    await generateContractPdfDocument(ctx, contract, meta, { reason: 'created' })
  } catch {
    // PDF generation must not block activation.
  }

  if (!invoiceId) return
  try {
    const invoice = await findInvoiceById(invoiceId)
    if (!invoice) return
    await generateInvoicePdfDocument(ctx, contract, invoice, meta, { reason: 'created' })
  } catch {
    // PDF generation must not block activation.
  }
}

/**
 * Staff-triggered refresh: regenerate rental agreement PDF, latest replacement PDF
 * (when a swap exists), and linked invoice PDF.
 */
export async function regenerateContractOperationalDocuments(
  ctx: AccessContext,
  contract: ContractRecord,
  meta: RequestMeta,
): Promise<{ contractDocumentId?: string; invoiceId?: string }> {
  let contractDocumentId: string | undefined
  try {
    const document = await generateContractPdfDocument(ctx, contract, meta, { reason: 'updated' })
    contractDocumentId = document?.id
  } catch {
    // Soft-fail contract PDF.
  }

  try {
    const replacements = await listReplacements(contract.id)
    if (replacements.length > 0) {
      await generateContractPdfDocument(ctx, contract, meta, {
        reason: AGREEMENT_HISTORY_REASON_REPLACED,
        asReplacementDocument: true,
      })
    }
  } catch {
    // Soft-fail replacement PDF.
  }

  let invoiceId: string | undefined
  try {
    const {
      ensureInvoiceOnContractActivation,
      syncInvoiceOnContractUpdate,
    } = await import('../finance/contract-invoice.service.js')
    const synced = await syncInvoiceOnContractUpdate(ctx, contract, meta, { reason: 'updated' })
    invoiceId = synced.invoiceId
    const { listInvoices } = await import('../../repositories/finance/finance.repository.js')
    const { DOC_STATUSES } = await import('../../constants/finance.js')
    const page = await listInvoices({
      organizationId: contract.organizationId,
      contractId: contract.id,
      skip: 0,
      take: 50,
      sort: 'createdAt',
      order: 'desc',
    })
    const live = page.items.find((row) => row.status !== DOC_STATUSES.VOIDED)
    invoiceId = live?.id ?? invoiceId
    if (!invoiceId) {
      const ensured = await ensureInvoiceOnContractActivation(ctx, contract, meta)
      invoiceId = ensured.invoiceId
    }
    if (invoiceId) {
      const invoice = await findInvoiceById(invoiceId)
      if (invoice && invoice.status !== DOC_STATUSES.VOIDED) {
        await generateInvoicePdfDocument(ctx, contract, invoice, meta, { reason: 'updated' })
      }
    }
  } catch {
    // Soft-fail invoice PDF.
  }

  return { contractDocumentId, invoiceId }
}
