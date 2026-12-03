import type { OcrExtractedField } from '../ocr/ocr-provider.js'
import { parseParkingDateToIso } from './expense-parking-ocr.parser.js'

export type FuelOcrReceiptKind = 'adnoc' | 'emarat' | 'fuel_station' | 'unknown'

function field(key: string, value: string, confidence: number): OcrExtractedField {
  return { key, value: value.trim(), confidence }
}

function normalizeOcrNoise(text: string): string {
  return text
    .replace(/\u00a0/g, ' ')
    .replace(/[|]/g, 'I')
    .replace(/\r/g, '\n')
    .replace(/(?<=\b|\/|-|\.)O(?=\d)/g, '0')
    .replace(/(?<=\d)O(?=\d|\/|-|\.|\b)/g, '0')
    .replace(/(\d)\s*,\s*(\d{1,2})\b/g, '$1.$2')
    .replace(/[ \t]+/g, ' ')
    .trim()
}

function moneyFromMatch(raw: string): string | undefined {
  const cleaned = raw.replace(/,/g, '').replace(/\/-?\s*$/g, '').trim()
  const match = cleaned.match(/(\d+(?:\.\d{1,2})?)/)
  if (!match) return undefined
  const amount = Number(match[1])
  if (!Number.isFinite(amount) || amount <= 0) return undefined
  return amount.toFixed(2)
}

function isPlausibleExpenseIso(iso: string | undefined): iso is string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false
  const year = Number(iso.slice(0, 4))
  return year >= 1990 && year <= 2100
}

function detectReceiptKind(text: string): FuelOcrReceiptKind {
  if (/adnoc/i.test(text)) return 'adnoc'
  if (/emarat|emcan/i.test(text)) return 'emarat'
  if (/tax\s*invoice|pump\s*no|ulg|special\s*\(|diesel|petrol|fuel/i.test(text)) {
    return 'fuel_station'
  }
  return 'unknown'
}

function detectEmirate(text: string): string | undefined {
  if (/abu\s*dhabi|أبوظبي|ابوظبي|alaabar|al\s*aabar/i.test(text)) return 'Abu Dhabi'
  if (/dubai|دبي|nad\s*al\s*hamar|hamar/i.test(text)) return 'Dubai'
  if (/sharjah|الشارقة/i.test(text)) return 'Sharjah'
  if (/ajman|عجمان/i.test(text)) return 'Ajman'
  if (/ras\s*al\s*khaimah|\brak\b/i.test(text)) return 'Ras Al Khaimah'
  if (/fujairah|الفجيرة/i.test(text)) return 'Fujairah'
  if (/umm\s*al\s*quwain/i.test(text)) return 'Umm Al Quwain'
  return undefined
}

function extractVendorName(text: string, kind: FuelOcrReceiptKind): string | undefined {
  if (kind === 'adnoc' || /adnoc\s*distribution/i.test(text)) return 'ADNOC Distribution'
  if (kind === 'emarat' || /\bemarat\b/i.test(text)) return 'Emarat'
  if (/enoc/i.test(text)) return 'ENOC'
  if (/al\s*petrol|petrol\s*station/i.test(text)) return undefined
  return undefined
}

function extractReceiptNumber(text: string): string | undefined {
  const labeled =
    text.match(/\bReceipt\s*No\.?\s*[:#-]?\s*([0-9]{4,12})\b/i) ??
    text.match(/\bReceipt\s*#?\s*[:#-]?\s*([0-9]{4,12})\b/i)
  if (labeled) return labeled[1]

  // Prefer shorter station receipt no over long Invoice No.
  const invoice = text.match(/\bInvoice\s*No\.?\s*[:#-]?\s*([0-9]{6,24})\b/i)
  if (invoice && invoice[1].length <= 12) return invoice[1]
  return undefined
}

function extractExpenseDate(text: string): string | undefined {
  const labeled =
    text.match(/\bDate\s*[:\-]?\s*([O0-9]{1,2}[\/\-.][O0-9]{1,2}[\/\-.][O0-9]{2,4})/i) ??
    text.match(
      /\bDate\s*[:\-]?\s*([O0-9]{1,2}[\/\-.][O0-9]{1,2}[\/\-.][O0-9]{2,4})\s+\d{1,2}:\d{2}/i,
    ) ??
    text.match(/\b([O0-9]{1,2}[\/\-.][O0-9]{1,2}[\/\-.][O0-9]{4})\s+\d{1,2}:\d{2}:\d{2}\b/)
  if (!labeled) return undefined
  const iso = parseParkingDateToIso(labeled[1].replace(/O/gi, '0'))
  return isPlausibleExpenseIso(iso) ? iso : undefined
}

function extractTotalAmount(text: string): string | undefined {
  const patterns = [
    /\bTotal\s*Amount\b[^\d]{0,20}(?:AED|Dhs\.?|د\.?\s*إ)?\s*([0-9]+(?:\.[0-9]{1,2})?)/i,
    /\bTOTAL\s*AMOUNT\b[^\d]{0,20}(?:AED|Dhs\.?)?\s*([0-9]+(?:\.[0-9]{1,2})?)/i,
    /\bTotal\s*Amount\b[\s\S]{0,40}?([0-9]+(?:\.[0-9]{1,2})?)/i,
    // Line total on item row sometimes duplicated as grand total.
    /\bTotal\b[^\d]{0,12}(?:AED|Dhs\.?)?\s*([0-9]+(?:\.[0-9]{1,2})?)/i,
  ]
  for (const pattern of patterns) {
    const match = text.match(pattern)
    if (!match) continue
    const amount = moneyFromMatch(match[1])
    if (!amount) continue
    const value = Number(amount)
    // Fuel fills are typically tens–low thousands AED; reject TRN/invoice fragments.
    if (value >= 5 && value <= 5000) return amount
  }

  // Fallback: money next to AED near the middle/lower receipt.
  for (const match of text.matchAll(/(?:AED|Dhs\.?)\s*([0-9]+(?:\.[0-9]{1,2})?)/gi)) {
    const amount = moneyFromMatch(match[1])
    if (!amount) continue
    const value = Number(amount)
    if (value >= 5 && value <= 5000) return amount
  }
  return undefined
}

function extractFuelProduct(text: string): string | undefined {
  const ulg = text.match(/\bULG\s*95\b/i)
  if (ulg) return 'ULG 95'
  const ulg91 = text.match(/\bULG\s*91\b/i)
  if (ulg91) return 'ULG 91'
  const diesel = text.match(/\bDiesel\b/i)
  if (diesel) return 'Diesel'
  const special = text.match(/\bSpecial\b/i)
  if (special) return 'Special'
  const superFuel = text.match(/\bSuper\b/i)
  if (superFuel) return 'Super'
  return undefined
}

function extractFuelQty(text: string): string | undefined {
  const qty =
    text.match(/\bQty\b[^\d]{0,12}([0-9]+(?:\.[0-9]{1,3})?)/i) ??
    text.match(/\bQuantity\b[^\d]{0,12}([0-9]+(?:\.[0-9]{1,3})?)/i)
  if (!qty) return undefined
  const value = Number(qty[1])
  if (!Number.isFinite(value) || value <= 0 || value > 500) return undefined
  return value.toFixed(2)
}

function extractPaymentType(text: string): string {
  if (/visa|master\s*card|credit|debit\s*card|\bbank\b|apple\s*pay|samsung\s*pay/i.test(text)) {
    return 'card'
  }
  if (/\bcash\b/i.test(text)) return 'cash'
  return 'card'
}

/** Vehicle No / handwritten "vehicle # AA-74961". */
function extractPlateFields(text: string): {
  plateNumber?: string
  plateShort?: string
  plateDigits?: string
  plateSeries?: string
} {
  const handwritten =
    text.match(
      /vehicle\s*#?\s*([A-Z]{1,3})\s*[-–]?\s*(\d{3,6})\b/i,
    ) ?? text.match(/\bvehicle\s*no\.?\s*[:#-]?\s*([A-Z]{1,3})\s*[-–]?\s*(\d{3,6})\b/i)

  if (handwritten && handwritten[2]) {
    const series = handwritten[1].toUpperCase()
    const digits = handwritten[2]
    return {
      plateSeries: series,
      plateDigits: digits,
      plateShort: `${series} ${digits}`,
      plateNumber: `${series}-${digits}`,
    }
  }

  const vehicleNo =
    text.match(/\bVehicle\s*No\.?\s*[:#-]?\s*([A-Z]{0,3}\s*[-–]?\s*\d{3,6})\b/i) ??
    text.match(/\bVehicle\s*#\s*[:#-]?\s*([A-Z]{0,3}\s*[-–]?\s*\d{3,6})\b/i) ??
    text.match(/\bVeh(?:icle)?\s*No\.?\s*[:#-]?\s*([A-Z]{0,3}\s*[-–]?\s*\d{3,6})\b/i)

  if (!vehicleNo) return {}
  const raw = vehicleNo[1].trim()
  const withSeries = raw.match(/^([A-Z]{1,3})\s*[-–]?\s*(\d{3,6})$/i)
  if (withSeries) {
    const series = withSeries[1].toUpperCase()
    const digits = withSeries[2]
    return {
      plateSeries: series,
      plateDigits: digits,
      plateShort: `${series} ${digits}`,
      plateNumber: `${series}-${digits}`,
    }
  }
  const digits = raw.replace(/\D/g, '')
  if (digits.length >= 3 && digits.length <= 6) {
    return { plateDigits: digits, plateNumber: digits, plateShort: digits }
  }
  return {}
}

function buildDescription(product?: string, qty?: string, vendor?: string): string {
  const bits = ['Fuel']
  if (product) bits.push(product)
  if (qty) bits.push(`${qty} L`)
  if (vendor) bits.push(vendor)
  return bits.join(' — ')
}

/**
 * Parse OCR text from UAE fuel station tax invoices (ADNOC / Emarat).
 */
export function parseFuelExpenseOcr(rawText: string): {
  receiptKind: FuelOcrReceiptKind
  fields: OcrExtractedField[]
  typeConfidence: number
} {
  const text = normalizeOcrNoise(rawText)
  const receiptKind = detectReceiptKind(text)
  const fields: OcrExtractedField[] = []

  const vendorName = extractVendorName(text, receiptKind)
  if (vendorName) fields.push(field('vendorName', vendorName, 0.94))

  const receiptNumber = extractReceiptNumber(text)
  if (receiptNumber) fields.push(field('receiptNumber', receiptNumber, 0.93))

  const expenseDate = extractExpenseDate(text)
  if (expenseDate) fields.push(field('expenseDate', expenseDate, 0.92))

  const amount = extractTotalAmount(text)
  if (amount) fields.push(field('amount', amount, 0.95))

  const product = extractFuelProduct(text)
  if (product) fields.push(field('fuelProduct', product, 0.9))

  const qty = extractFuelQty(text)
  if (qty) fields.push(field('fuelQtyLiters', qty, 0.88))

  const plate = extractPlateFields(text)
  if (plate.plateNumber) fields.push(field('plateNumber', plate.plateNumber, 0.9))
  if (plate.plateShort) fields.push(field('plateShort', plate.plateShort, 0.88))
  if (plate.plateSeries) fields.push(field('plateSeries', plate.plateSeries, 0.86))
  if (plate.plateDigits) fields.push(field('plateDigits', plate.plateDigits, 0.9))

  const emirate = detectEmirate(text)
  if (emirate) fields.push(field('emirate', emirate, 0.85))

  fields.push(
    field('description', buildDescription(product, qty, vendorName), 0.86),
  )
  fields.push(field('categoryName', 'Fuel', 0.96))
  fields.push(field('currency', 'AED', 0.96))
  fields.push(field('paymentType', extractPaymentType(text), 0.88))
  fields.push(field('paymentStatus', 'paid', 0.9))
  // UAE fuel tax invoices are VAT-inclusive.
  fields.push(field('addVat', 'true', 0.9))
  fields.push(field('amountContainsVat', 'true', 0.92))

  const coreKeys = new Set(['amount', 'receiptNumber', 'expenseDate', 'vendorName', 'plateNumber'])
  const hitCount = fields.filter((item) => coreKeys.has(item.key)).length
  const typeConfidence =
    receiptKind === 'unknown'
      ? hitCount >= 2
        ? 0.62
        : 0.4
      : hitCount >= 3
        ? 0.93
        : hitCount >= 2
          ? 0.8
          : 0.58

  return { receiptKind, fields, typeConfidence }
}
