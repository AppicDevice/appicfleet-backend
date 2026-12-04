import type { OcrExtractedField } from '../ocr/ocr-provider.js'

export type MulkiyaOcrParsed = {
  sideHint: 'front' | 'back' | 'unknown'
  confidence: number
  fields: OcrExtractedField[]
}

function field(key: string, value: string, confidence: number): OcrExtractedField {
  return { key, value: value.trim(), confidence }
}

function normalizeMulkiyaText(text: string): string {
  return text
    .replace(/\u00a0/g, ' ')
    .replace(/[|]/g, 'I')
    .replace(/\r/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .trim()
}

/** UAE day-first dates → `YYYY-MM-DD` (tolerates OCR spaces / dots / 2-digit years). */
function parseUaeDateToIso(raw: string): string | undefined {
  const spaced = raw.trim().match(/(\d{1,2})\s*[\/\-.]\s*(\d{1,2})\s*[\/\-.]\s*(\d{2,4})/)
  if (!spaced) return undefined
  const day = Number(spaced[1])
  const month = Number(spaced[2])
  let year = Number(spaced[3])
  if (spaced[3]!.length === 2) year = year >= 70 ? 1900 + year : 2000 + year
  if (month >= 1 && month <= 12 && day >= 1 && day <= 31 && year >= 1990 && year <= 2100) {
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
  }
  return undefined
}

/** Date capture that allows bilingual junk between the label and the value. */
const DATE_TOKEN = '(\\d{1,2}\\s*[\\/\\-.]\\s*\\d{1,2}\\s*[\\/\\-.]\\s*\\d{2,4})'

/** Same-line gap: Arabic / punctuation OK; never cross another date label or a newline. */
function betweenExcept(...blockLabels: string[]): string {
  const blocked = blockLabels.filter(Boolean).join('|')
  return `(?:(?!(?:${blocked}))[^\\d\\n]){0,48}`
}

/** VIN model-year character (10th) → calendar year for recent vehicles. */
const VIN_YEAR_CODE: Record<string, number> = {
  '1': 2001,
  '2': 2002,
  '3': 2003,
  '4': 2004,
  '5': 2005,
  '6': 2006,
  '7': 2007,
  '8': 2008,
  '9': 2009,
  A: 2010,
  B: 2011,
  C: 2012,
  D: 2013,
  E: 2014,
  F: 2015,
  G: 2016,
  H: 2017,
  J: 2018,
  K: 2019,
  L: 2020,
  M: 2021,
  N: 2022,
  P: 2023,
  R: 2024,
  S: 2025,
  T: 2026,
  V: 2027,
  W: 2028,
  X: 2029,
  Y: 2030,
}

function yearFromVin(vin: string | undefined): string | undefined {
  if (!vin || vin.length < 10) return undefined
  const code = vin.charAt(9).toUpperCase()
  const year = VIN_YEAR_CODE[code]
  if (!year) return undefined
  const max = new Date().getFullYear() + 1
  if (year < 1995 || year > max) return undefined
  return String(year)
}

function detectSide(text: string): MulkiyaOcrParsed['sideHint'] {
  const hasPlate = /traffic\s*plate|رقم\s*اللوحة|t\.\s*c\.\s*no|الرمز\s*المروري|vehicle\s*license|رخصة\s*مركبة/i.test(
    text,
  )
  const hasVehicleInfo =
    /chassis\s*no|رقم\s*القاعدة|veh\.?\s*type|vehicle\s*class|صنف\s*المركبة|بيانات\s*المركبة|g\.?\s*v\.?\s*w/i.test(
      text,
    )
  if (hasPlate && !hasVehicleInfo) return 'front'
  if (hasVehicleInfo && !hasPlate) return 'back'
  if (hasPlate) return 'front'
  if (hasVehicleInfo) return 'back'
  return 'unknown'
}

const KNOWN_MAKES = [
  'HYUNDAI',
  'TOYOTA',
  'NISSAN',
  'HONDA',
  'KIA',
  'FORD',
  'CHEVROLET',
  'CHEVY',
  'BMW',
  'MERCEDES',
  'MERCEDES-BENZ',
  'AUDI',
  'LEXUS',
  'MITSUBISHI',
  'MAZDA',
  'VOLKSWAGEN',
  'VW',
  'LAND ROVER',
  'RANGE ROVER',
  'JEEP',
  'GMC',
  'ISUZU',
  'SUZUKI',
  'SUBARU',
  'PORSCHE',
  'VOLVO',
  'PEUGEOT',
  'RENAULT',
  'MG',
  'GEELY',
  'CHERY',
  'HAVAL',
  'TESLA',
  'INFINITI',
  'CADILLAC',
  'DODGE',
  'RAM',
  'CITROEN',
  'SKODA',
  'SEAT',
  'MINI',
  'JAGUAR',
  'BENTLEY',
  'ROLLS-ROYCE',
] as const

function splitMakeModel(raw: string): { make?: string; model?: string } {
  const cleaned = raw
    .replace(/veh\.?\s*type[:\s]*/i, '')
    .replace(/vehicle\s*type[:\s]*/i, '')
    .replace(/نوع\s*المركبة[:\s]*/gi, '')
    .replace(/[^\w\s\-./]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!cleaned) return {}
  const upper = cleaned.toUpperCase()
  for (const make of KNOWN_MAKES) {
    if (upper === make || upper.startsWith(`${make} `)) {
      const model = cleaned.slice(make.length).trim()
      return {
        make: make === 'CHEVY' ? 'Chevrolet' : make === 'VW' ? 'Volkswagen' : titleCase(make),
        ...(model ? { model: titleCase(model) } : {}),
      }
    }
  }
  const parts = cleaned.split(/\s+/)
  if (parts.length === 1) return { model: titleCase(parts[0]!) }
  return { make: titleCase(parts[0]!), model: titleCase(parts.slice(1).join(' ')) }
}

function titleCase(value: string): string {
  return value
    .split(/[\s/-]+/)
    .filter(Boolean)
    .map((part) => {
      if (/^[A-Z0-9]{2,}$/.test(part) && part.length <= 4) return part.toUpperCase()
      return part.charAt(0).toUpperCase() + part.slice(1).toLowerCase()
    })
    .join(' ')
}

/** Display label for the Type catalog (saved as free-text vehicle type). */
function displayVehicleClass(raw: string): string | undefined {
  const value = raw.trim()
  if (!value) return undefined
  if (/saloon|صالون/i.test(value)) return 'Saloon'
  if (/sedan|سيدان/i.test(value)) return 'Sedan'
  if (/\bsuv\b|دفع\s*رباعي/i.test(value)) return 'SUV'
  if (/hatch|هاتش/i.test(value)) return 'Hatchback'
  if (/coupe|كوبيه/i.test(value)) return 'Coupe'
  if (/\bvan\b|فان|minibus/i.test(value)) return 'Van'
  if (/pick\s*-?\s*up|بيك\s*اب/i.test(value)) return 'Pickup'
  if (/\bbus\b|باص|حافلة/i.test(value)) return 'Bus'
  if (/luxur|فاره|فاخر/i.test(value)) return 'Luxury'
  if (/^[A-Za-z][A-Za-z\s-]{1,30}$/.test(value)) return titleCase(value)
  return undefined
}

function normalizeColor(raw: string): string | undefined {
  const value = raw.trim()
  if (!value || value.length > 40) return undefined
  if (/black|اسود|أسود/i.test(value)) return 'Black'
  if (/white|ابيض|أبيض/i.test(value)) return 'White'
  if (/silver|فضي|فضى/i.test(value)) return 'Silver'
  if (/grey|gray|رمادي/i.test(value)) return 'Grey'
  if (/red|احمر|أحمر/i.test(value)) return 'Red'
  if (/blue|ازرق|أزرق/i.test(value)) return 'Blue'
  if (/green|اخضر|أخضر/i.test(value)) return 'Green'
  if (/brown|بني/i.test(value)) return 'Brown'
  if (/beige|بيج/i.test(value)) return 'Beige'
  if (/gold|ذهبي/i.test(value)) return 'Gold'
  if (/orange|برتقالي/i.test(value)) return 'Orange'
  if (/yellow|اصفر|أصفر/i.test(value)) return 'Yellow'
  if (/^[A-Za-z][A-Za-z\s-]{1,30}$/.test(value)) return titleCase(value)
  return undefined
}

function extractLabeledValue(text: string, patterns: RegExp[]): string | undefined {
  for (const pattern of patterns) {
    const match = text.match(pattern)
    const value = match?.[1]?.trim()
    if (value) return value.replace(/\s+/g, ' ')
  }
  return undefined
}

function extractPlate(text: string): string | undefined {
  const labeled = extractLabeledValue(text, [
    /traffic\s*plate\s*(?:no\.?)?\s*[:\-]?\s*([A-Z]{1,3}\s*[\/\-]?\s*\d{1,6})/i,
    /plate\s*(?:no\.?)?\s*[:\-]?\s*([A-Z]{1,3}\s*[\/\-]?\s*\d{1,6})/i,
    /رقم\s*اللوحة\s*[:\-]?\s*([A-Z]{1,3}\s*[\/\-]?\s*\d{1,6})/i,
  ])
  if (labeled) return labeled.replace(/\s+/g, '').toUpperCase()

  const loose = text.match(/\b([A-Z]{1,3})\s*[\/\-]\s*(\d{3,6})\b/)
  if (loose) return `${loose[1]}/${loose[2]}`.toUpperCase()
  return undefined
}

function extractChassis(text: string): string | undefined {
  const labeled = extractLabeledValue(text, [
    /chassis\s*(?:no\.?|number)?\s*[:\-]?\s*([A-HJ-NPR-Z0-9]{11,17})/i,
    /رقم\s*(?:القاعدة|الشاصي|الشاسيه)\s*[:\-]?\s*([A-HJ-NPR-Z0-9]{11,17})/i,
  ])
  if (labeled) return labeled.toUpperCase()
  const vin = text.match(/\b([A-HJ-NPR-Z0-9]{17})\b/i)
  return vin?.[1]?.toUpperCase()
}

function extractEngineNumber(text: string): string | undefined {
  const labeled = extractLabeledValue(text, [
    /eng(?:ine)?\.?\s*(?:no\.?|number)?\s*[:\-]?\s*([A-Za-z0-9][A-Za-z0-9\-\/]{2,24})/i,
    /رقم\s*المحرك\s*[:\-]?\s*([A-Za-z0-9][A-Za-z0-9\-\/]{2,24})/i,
  ])
  if (!labeled) return undefined
  if (/^(n|na|nil|none|-)$/i.test(labeled)) return undefined
  if (/chassis|weight|pass|g\.?v\.?w/i.test(labeled)) return undefined
  return labeled.toUpperCase()
}

function extractYear(text: string, chassis?: string): string | undefined {
  // UAE Mulkiya labels the manufacture year as "Model" (often alone on the card).
  const labeled = extractLabeledValue(text, [
    /(?:^|\n)\s*model\s*[:\-]?\s*(20\d{2}|19\d{2})\b/im,
    /year\s*of\s*manufacture\s*[:\-]?\s*(20\d{2}|19\d{2})\b/i,
    /سنة\s*الصنع\s*[:\-]?\s*(20\d{2}|19\d{2})\b/i,
    /model\s*(?:year)?\s*[:\-]?\s*(20\d{2}|19\d{2})\b/i,
    /\b(20\d{2}|19\d{2})\b(?=[^\n]{0,24}(?:model|year|صنع))/i,
  ])
  if (labeled && Number(labeled) >= 1990 && Number(labeled) <= 2100) return labeled

  const fromVin = yearFromVin(chassis)
  if (fromVin) return fromVin

  // Prefer a lone model year near vehicle-info headers (not licence expiry years).
  if (/vehicle\s*information|بيانات\s*المركبة|veh\.?\s*type|chassis|صنف\s*المركبة/i.test(text)) {
    const years = [...text.matchAll(/\b(20\d{2}|19\d{2})\b/g)].map((match) => match[1]!)
    const max = new Date().getFullYear() + 1
    const modelYear = years.find((year) => {
      const value = Number(year)
      return value >= 1995 && value <= max
    })
    if (modelYear) return modelYear
  }
  return undefined
}

/**
 * Mulkiya front is bilingual: English label, date, Arabic label (any order on one line).
 * Keep matches on the same line so Exp. Date cannot steal Reg./Ins. values.
 */
function extractMulkiyaDates(text: string): {
  registrationExpiry?: string
  insuranceExpiry?: string
  registrationDate?: string
} {
  const findDate = (patterns: RegExp[]): string | undefined => {
    for (const pattern of patterns) {
      const match = text.match(pattern)
      const iso = match?.[1] ? parseUaeDateToIso(match[1]) : undefined
      if (iso) return iso
    }
    return undefined
  }

  const otherThanExp = betweenExcept(
    'reg\\.?\\s*date',
    'ins\\.?\\s*exp',
    'insurance\\s*exp',
    'تاريخ\\s*الترخيص',
    '[اأإ]نتهاء\\s*الت[اأ]مين',
  )
  const otherThanIns = betweenExcept(
    'exp\\.?\\s*date',
    'reg\\.?\\s*date',
    'تاريخ\\s*الترخيص',
    '[اأإ]نتهاء\\s*الترخيص',
  )
  const otherThanReg = betweenExcept(
    'exp\\.?\\s*date',
    'ins\\.?\\s*exp',
    'insurance\\s*exp',
    '[اأإ]نتهاء\\s*الترخيص',
    '[اأإ]نتهاء\\s*الت[اأ]مين',
  )

  // Horizontal space only — never jump to the next line for a date.
  const gap = '[^\\S\\n]*'

  // License / registration expiry — Exp. Date / إنتهاء الترخيص.
  let registrationExpiry = findDate([
    new RegExp(
      `(?:exp\\.?\\s*date|expiry\\s*date|license\\s*exp(?:iry)?)${gap}${otherThanExp}${DATE_TOKEN}`,
      'i',
    ),
    new RegExp(`${DATE_TOKEN}${gap}${otherThanExp}(?:exp\\.?\\s*date|expiry\\s*date)`, 'i'),
    new RegExp(`[اأإ]نتهاء\\s*الترخيص${gap}${otherThanExp}${DATE_TOKEN}`, 'i'),
    new RegExp(`${DATE_TOKEN}${gap}${otherThanExp}[اأإ]نتهاء\\s*الترخيص`, 'i'),
  ])

  // Insurance expiry — Ins. Exp. / إنتهاء التأمين.
  let insuranceExpiry = findDate([
    new RegExp(
      `(?:ins\\.?\\s*exp\\.?|insurance\\s*exp(?:iry)?|ins\\.?\\s*expiry)${gap}${otherThanIns}${DATE_TOKEN}`,
      'i',
    ),
    new RegExp(`${DATE_TOKEN}${gap}${otherThanIns}(?:ins\\.?\\s*exp\\.?|insurance\\s*exp)`, 'i'),
    new RegExp(`[اأإ]نتهاء\\s*الت[اأ]مين${gap}${otherThanIns}${DATE_TOKEN}`, 'i'),
    new RegExp(`${DATE_TOKEN}${gap}${otherThanIns}[اأإ]نتهاء\\s*الت[اأ]مين`, 'i'),
  ])

  // Registration / issue date — Reg. Date / تاريخ الترخيص.
  let registrationDate = findDate([
    new RegExp(
      `(?:reg\\.?\\s*date|registration\\s*date|issue\\s*date)${gap}${otherThanReg}${DATE_TOKEN}`,
      'i',
    ),
    new RegExp(`${DATE_TOKEN}${gap}${otherThanReg}(?:reg\\.?\\s*date|registration\\s*date)`, 'i'),
    new RegExp(`تاريخ\\s*الترخيص${gap}${otherThanReg}${DATE_TOKEN}`, 'i'),
    new RegExp(`${DATE_TOKEN}${gap}${otherThanReg}تاريخ\\s*الترخيص`, 'i'),
  ])

  if (!registrationExpiry || !insuranceExpiry || !registrationDate) {
    const scored = scoreDatesByContext(text)
    registrationExpiry ??= scored.registrationExpiry
    insuranceExpiry ??= scored.insuranceExpiry
    registrationDate ??= scored.registrationDate
  }

  return { registrationExpiry, insuranceExpiry, registrationDate }
}

/** Assign DD-MM-YYYY values using keywords on the same line (preferred) or ±50 chars. */
function scoreDatesByContext(text: string): {
  registrationExpiry?: string
  insuranceExpiry?: string
  registrationDate?: string
} {
  const result: {
    registrationExpiry?: string
    insuranceExpiry?: string
    registrationDate?: string
  } = {}
  const used = new Set<string>()

  const lines = text.split(/\n/)
  const consider = (iso: string, window: string) => {
    if (used.has(iso)) return
    const isInsurance = /ins\.?\s*exp|insurance\s*exp|[اأإ]نتهاء\s*الت[اأ]مين/i.test(window)
    const isRegIssue = /reg\.?\s*date|registration\s*date|تاريخ\s*الترخيص/i.test(window)
    const isLicenseExp =
      (/exp\.?\s*date|expiry\s*date|license\s*exp|[اأإ]نتهاء\s*الترخيص/i.test(window) && !isInsurance) ||
      (/[اأإ]نتهاء\s*الترخيص/i.test(window) && !isInsurance)

    if (isInsurance && !result.insuranceExpiry) {
      result.insuranceExpiry = iso
      used.add(iso)
      return
    }
    if (isLicenseExp && !result.registrationExpiry) {
      result.registrationExpiry = iso
      used.add(iso)
      return
    }
    if (isRegIssue && !result.registrationDate) {
      result.registrationDate = iso
      used.add(iso)
    }
  }

  for (const line of lines) {
    for (const match of line.matchAll(/(\d{1,2}\s*[\/\-.]\s*\d{1,2}\s*[\/\-.]\s*\d{2,4})/g)) {
      const iso = match[1] ? parseUaeDateToIso(match[1]) : undefined
      if (iso) consider(iso, line)
    }
  }

  if (result.registrationExpiry && result.insuranceExpiry && result.registrationDate) return result

  for (const match of text.matchAll(/(\d{1,2}\s*[\/\-.]\s*\d{1,2}\s*[\/\-.]\s*\d{2,4})/g)) {
    const raw = match[1]
    if (!raw || match.index === undefined) continue
    const iso = parseUaeDateToIso(raw)
    if (!iso) continue
    const start = Math.max(0, match.index - 50)
    const end = Math.min(text.length, match.index + raw.length + 50)
    consider(iso, text.slice(start, end))
  }

  return result
}

function extractPassengers(text: string): string | undefined {
  const labeled = extractLabeledValue(text, [
    /(?:num(?:ber)?\.?\s*of\s*pass(?:engers)?\.?|no\.?\s*of\s*pass\.?|عدد\s*الركاب)\s*[:\-]?\s*(\d{1,2})/i,
  ])
  if (!labeled) return undefined
  const count = Number(labeled)
  if (count < 1 || count > 60) return undefined
  return String(count)
}

/**
 * Parse OCR text from one or both sides of a UAE vehicle licence (Mulkiya).
 */
export function parseMulkiyaOcr(text: string): MulkiyaOcrParsed {
  const normalized = normalizeMulkiyaText(text)
  const sideHint = detectSide(normalized)
  const fields: OcrExtractedField[] = []

  const plate = extractPlate(normalized)
  if (plate) fields.push(field('plateNumber', plate, 0.92))

  const chassis = extractChassis(normalized)
  if (chassis) {
    fields.push(field('chassisNumber', chassis, 0.95))
    fields.push(field('vin', chassis, 0.9))
  }

  const engineNumber = extractEngineNumber(normalized)
  if (engineNumber) fields.push(field('engineNumber', engineNumber, 0.8))

  const year = extractYear(normalized, chassis)
  if (year) fields.push(field('year', year, 0.92))

  const passengers = extractPassengers(normalized)
  if (passengers) fields.push(field('passengers', passengers, 0.75))

  const vehicleTypeRaw = extractLabeledValue(normalized, [
    /veh(?:icle)?\.?\s*type\s*[:\-]?\s*([A-Za-z0-9][A-Za-z0-9 \-/.]{1,40}?)(?=\s*(?:\n|g\.?\s*v\.?\s*w|empty|eng\.?|chassis|chassis\s*no|$))/i,
    /نوع\s*المركبة\s*[:\-]?\s*([A-Za-z0-9][A-Za-z0-9 \-/.]{1,40})/i,
  ])
  if (vehicleTypeRaw) {
    const { make, model } = splitMakeModel(vehicleTypeRaw)
    if (make) fields.push(field('make', make, 0.9))
    if (model) fields.push(field('model', model, 0.9))
  }

  const classRaw = extractLabeledValue(normalized, [
    /vehicle\s*class\s*[:\-]?\s*([A-Za-z\u0600-\u06FF][A-Za-z\u0600-\u06FF\s-]{1,30})/i,
    /صنف\s*المركبة\s*[:\-]?\s*([^\n]{2,40})/i,
    /\b(saloon|sedan|suv|hatchback|coupe|van|pickup|bus)\b/i,
  ])
  if (classRaw) {
    const display = displayVehicleClass(classRaw)
    if (display) fields.push(field('vehicleType', display, 0.9))
  }

  const colorRaw = extractLabeledValue(normalized, [
    /(?:^|\n)\s*(?:color|colour|اللون)\s*[:\-]?\s*([A-Za-z\u0600-\u06FF][A-Za-z\u0600-\u06FF\s-]{1,30})/im,
    /\b(black|white|silver|grey|gray|red|blue|green|brown|beige|gold|orange|yellow)\b/i,
    /\b(اسود|أسود|ابيض|أبيض|فضي|رمادي|احمر|أحمر|ازرق|أزرق)\b/,
  ])
  const color = colorRaw ? normalizeColor(colorRaw) : undefined
  if (color) fields.push(field('color', color, 0.85))

  const dates = extractMulkiyaDates(normalized)
  if (dates.registrationExpiry) {
    fields.push(field('registrationExpiry', dates.registrationExpiry, 0.92))
  }
  if (dates.insuranceExpiry) {
    fields.push(field('insuranceExpiry', dates.insuranceExpiry, 0.9))
  }
  if (dates.registrationDate) {
    fields.push(field('registrationDate', dates.registrationDate, 0.8))
  }

  const tcNumber = extractLabeledValue(normalized, [
    /t\.?\s*c\.?\s*no\.?\s*[:\-]?\s*(\d{5,12})/i,
    /الرمز\s*المروري\s*[:\-]?\s*(\d{5,12})/i,
  ])
  if (tcNumber) fields.push(field('tcNumber', tcNumber, 0.85))

  const placeOfIssue = extractLabeledValue(normalized, [
    /place\s*of\s*issue\s*[:\-]?\s*([A-Za-z][A-Za-z\s]{2,40})/i,
    /جهة\s*الترخيص\s*[:\-]?\s*([^\n]{2,40})/i,
  ])
  if (placeOfIssue) {
    fields.push(field('placeOfIssue', placeOfIssue.replace(/\s+/g, ' ').trim(), 0.7))
  } else if (/دبي|dubai/i.test(normalized)) {
    fields.push(field('placeOfIssue', 'Dubai', 0.75))
  }

  const owner = extractLabeledValue(normalized, [
    /owner\s*[:\-]?\s*([A-Za-z0-9][A-Za-z0-9\s.,&()/-]{4,80})/i,
    /المالك\s*[:\-]?\s*([^\n]{4,80})/i,
  ])
  if (owner && !/nationality|exp\.|reg\.|ins\./i.test(owner)) {
    fields.push(field('ownerName', owner.replace(/\s+/g, ' ').trim(), 0.7))
  }

  const policyNumber = extractLabeledValue(normalized, [
    /policy\s*(?:no\.?|number)?\s*[:\-]?\s*([A-Za-z0-9][A-Za-z0-9\-\/]{4,40})/i,
    /رقم\s*الوثيقة\s*[:\-]?\s*([A-Za-z0-9][A-Za-z0-9\-\/]{4,40})/i,
  ])
  if (policyNumber) fields.push(field('policyNumber', policyNumber, 0.75))

  const coreKeys = new Set(['plateNumber', 'chassisNumber', 'vin', 'make', 'model', 'year'])
  const coreCount = fields.filter((item) => coreKeys.has(item.key)).length
  const confidence =
    fields.length === 0 ? 0.15 : Math.min(0.96, 0.35 + coreCount * 0.12 + fields.length * 0.02)

  return { sideHint, confidence, fields }
}

/** Prefer higher-confidence values when merging front + back OCR. */
export function mergeMulkiyaFields(
  batches: readonly OcrExtractedField[][],
): OcrExtractedField[] {
  const best = new Map<string, OcrExtractedField>()
  for (const batch of batches) {
    for (const item of batch) {
      const previous = best.get(item.key)
      if (!previous || item.confidence > previous.confidence) best.set(item.key, item)
    }
  }
  return [...best.values()]
}
