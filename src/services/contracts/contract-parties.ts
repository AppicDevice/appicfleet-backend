/**
 * Hirer / primary / additional driver helpers for contract.details.
 * Person master = Customer; details hold snapshots + FKs for PDF/audit.
 */

export type AdditionalDriverDetail = {
  customerId?: string
  name?: string
  mobile?: string
  dob?: string
  nationality?: string
  idType?: string
  idNumber?: string
  idExpiry?: string
  licenseNumber?: string
  licenseIssue?: string
  licenseExpiry?: string
  licenseCountry?: string
  licensePlace?: string
  licenseCategory?: string
  fee?: string
}

export type PartySnapshot = {
  capturedAt: string
  hirerActingAsDriver: boolean
  hirer: Record<string, string | undefined>
  primaryDriver: Record<string, string | undefined>
  additionalDrivers: AdditionalDriverDetail[]
  chauffeur?: boolean
  staffDriverName?: string
}

function text(details: Record<string, unknown> | undefined, key: string): string {
  const value = details?.[key]
  if (value == null) return ''
  return String(value).trim()
}

function flag(details: Record<string, unknown> | undefined, key: string): boolean {
  return details?.[key] === true
}

export function isHirerActingAsDriver(details?: Record<string, unknown>): boolean {
  if (!details) return true
  if (details.hirerActingAsDriver === false) return false
  if (details.hirerActingAsDriver === true) return true
  // Legacy: separate primary name means hirer is not driving.
  return !text(details, 'drvName')
}

export function readAdditionalDrivers(details?: Record<string, unknown>): AdditionalDriverDetail[] {
  const raw = details?.additionalDrivers
  if (Array.isArray(raw) && raw.length) {
    return raw
      .filter((row): row is Record<string, unknown> => Boolean(row) && typeof row === 'object')
      .map((row) => ({
        customerId: text(row, 'customerId') || undefined,
        name: text(row, 'name') || undefined,
        mobile: text(row, 'mobile') || undefined,
        dob: text(row, 'dob') || undefined,
        nationality: text(row, 'nationality') || undefined,
        idType: text(row, 'idType') || undefined,
        idNumber: text(row, 'idNumber') || undefined,
        idExpiry: text(row, 'idExpiry') || undefined,
        licenseNumber: text(row, 'licenseNumber') || undefined,
        licenseIssue: text(row, 'licenseIssue') || undefined,
        licenseExpiry: text(row, 'licenseExpiry') || undefined,
        licenseCountry: text(row, 'licenseCountry') || undefined,
        licensePlace: text(row, 'licensePlace') || undefined,
        licenseCategory: text(row, 'licenseCategory') || undefined,
        fee: text(row, 'fee') || undefined,
      }))
      .filter((row) => Boolean(row.name))
  }
  if (flag(details, 'addDriver') && text(details, 'addDriverName')) {
    return [
      {
        customerId: text(details, 'additionalDriverCustomerId') || undefined,
        name: text(details, 'addDriverName'),
        mobile: text(details, 'addDriverMobile') || undefined,
        licenseNumber: text(details, 'addDriverLicense') || undefined,
        licenseExpiry: text(details, 'addDriverLicenseExpiry') || undefined,
      },
    ]
  }
  return []
}

/** Sync legacy single-driver fields from additionalDrivers[0] for older consumers. */
export function syncLegacyAdditionalDriverFields(
  details: Record<string, unknown>,
): Record<string, unknown> {
  const next = { ...details }
  const rows = readAdditionalDrivers(next)
  const first = rows[0]
  if (!first?.name) {
    next.addDriver = false
    next.addDriverName = ''
    next.addDriverMobile = ''
    next.addDriverLicense = ''
    next.addDriverLicenseExpiry = ''
    next.additionalDriverCustomerId = ''
    next.additionalDrivers = []
    return next
  }
  next.addDriver = true
  next.addDriverName = first.name
  next.addDriverMobile = first.mobile ?? ''
  next.addDriverLicense = first.licenseNumber ?? ''
  next.addDriverLicenseExpiry = first.licenseExpiry ?? ''
  next.additionalDriverCustomerId = first.customerId ?? next.additionalDriverCustomerId ?? ''
  next.additionalDrivers = rows
  return next
}

export function resolvePrimaryDriverName(input: {
  details?: Record<string, unknown>
  contractDriverName?: string
  hirerName?: string
  staffDriverName?: string
}): string {
  const details = input.details
  if (flag(details, 'chauffeur') && (text(details, 'staffDriverName') || input.staffDriverName)) {
    return text(details, 'staffDriverName') || input.staffDriverName || ''
  }
  if (isHirerActingAsDriver(details)) {
    return text(details, 'custName') || input.hirerName || input.contractDriverName || ''
  }
  return text(details, 'drvName') || input.contractDriverName || ''
}

export function buildPartySnapshot(input: {
  details?: Record<string, unknown>
  hirerName?: string
  staffDriverName?: string
}): PartySnapshot {
  const details = input.details ?? {}
  const acting = isHirerActingAsDriver(details)
  const hirer = {
    name: text(details, 'custName') || input.hirerName,
    phone: text(details, 'custMobile'),
    email: text(details, 'custEmail'),
    dob: text(details, 'custDob'),
    nationality: text(details, 'custNationality'),
    address: text(details, 'custAddress'),
    idNumber: text(details, 'custIdNumber'),
    idExpiry: text(details, 'custIdExpiry'),
    idIssue: text(details, 'custIdIssueDate'),
    idPlace: text(details, 'custIdIssuePlace'),
    licenseNumber: text(details, 'custLicenseNumber'),
    licenseIssue: text(details, 'custLicenseIssue'),
    licenseExpiry: text(details, 'custLicenseExpiry'),
  }
  const primaryDriver = acting
    ? {
        ...hirer,
        source: 'hirer',
      }
    : {
        source: flag(details, 'chauffeur') ? 'staff' : 'primary',
        customerId: text(details, 'primaryDriverCustomerId'),
        name: resolvePrimaryDriverName({
          details,
          hirerName: input.hirerName,
          staffDriverName: input.staffDriverName,
        }),
        phone: text(details, 'drvMobile') || text(details, 'staffDriverName'),
        email: text(details, 'drvEmail'),
        dob: text(details, 'drvDob'),
        nationality: text(details, 'drvNationality'),
        idType: text(details, 'drvIdType'),
        idNumber: text(details, 'drvIdNumber'),
        idExpiry: text(details, 'drvIdExpiry'),
        idIssue: text(details, 'drvIdIssueDate'),
        idPlace: text(details, 'drvIdIssuePlace'),
        licenseNumber: text(details, 'drvLicenseNumber') || text(details, 'custLicenseNumber'),
        licenseIssue: text(details, 'drvLicenseIssue') || text(details, 'custLicenseIssue'),
        licenseExpiry: text(details, 'drvLicenseExpiry') || text(details, 'custLicenseExpiry'),
        licenseCountry: text(details, 'drvLicenseCountry'),
        licensePlace: text(details, 'drvLicensePlace'),
        licenseCategory: text(details, 'drvLicenseCategory'),
        staffDriverName: input.staffDriverName || text(details, 'staffDriverName'),
      }

  return {
    capturedAt: new Date().toISOString(),
    hirerActingAsDriver: acting,
    hirer,
    primaryDriver,
    additionalDrivers: readAdditionalDrivers(details),
    chauffeur: flag(details, 'chauffeur'),
    staffDriverName: input.staffDriverName || text(details, 'staffDriverName') || undefined,
  }
}

/** Soft checks for issuance / handover — returns field paths that are incomplete. */
export function missingDriverRequirements(details?: Record<string, unknown>): string[] {
  const missing: string[] = []
  const acting = isHirerActingAsDriver(details)
  if (!text(details, 'custName')) missing.push('details.custName')
  if (flag(details, 'chauffeur')) {
    if (!text(details, 'staffDriver') && !text(details, 'staffDriverEmployeeId')) {
      missing.push('details.staffDriver')
    }
    return missing
  }
  if (acting) {
    if (!text(details, 'custLicenseNumber')) missing.push('details.custLicenseNumber')
    if (!text(details, 'custLicenseExpiry')) missing.push('details.custLicenseExpiry')
  } else {
    if (!text(details, 'drvName')) missing.push('details.drvName')
    if (!text(details, 'drvLicenseNumber')) missing.push('details.drvLicenseNumber')
    if (!text(details, 'drvLicenseExpiry')) missing.push('details.drvLicenseExpiry')
  }
  for (const [index, row] of readAdditionalDrivers(details).entries()) {
    if (!row.name) missing.push(`details.additionalDrivers.${index}.name`)
    if (!row.licenseNumber) missing.push(`details.additionalDrivers.${index}.licenseNumber`)
  }
  return missing
}
