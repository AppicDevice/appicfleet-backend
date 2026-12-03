import type { OcrExtractedField } from '../ocr/ocr-provider.js'
import { parseParkingDateToIso } from './expense-parking-ocr.parser.js'

export type VehicleServiceOcrReceiptKind =
  | 'workshop_memo'
  | 'tyre_shop'
  | 'unknown'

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
  const match = cleaned.match(/^(\d+(?:\.\d{1,2})?)/)
  if (!match) return undefined
  const amount = Number(match[1])
  if (!Number.isFinite(amount) || amount <= 0) return undefined
  return amount.toFixed(2)
}

function detectReceiptKind(text: string): VehicleServiceOcrReceiptKind {
  if (/tyre|tire|puncture|vulcaniz|wheel\s*balance|alignment|al\s*salah/i.test(text)) {
    return 'tyre_shop'
  }
  if (
    /cash\s*\/?\s*debit|auto\s*main|mechanic|macanic|spring|denting|painting|workshop|garage|perfect\s+car/i.test(
      text,
    )
  ) {
    return 'workshop_memo'
  }
  if (/total|qty|particulars|description/i.test(text)) return 'workshop_memo'
  return 'unknown'
}

function detectEmirate(text: string): string | undefined {
  if (/sharjah|الشارقة/i.test(text)) return 'Sharjah'
  if (/dubai|دبي/i.test(text)) return 'Dubai'
  if (/abu\s*dhabi|أبوظبي|ابوظبي/i.test(text)) return 'Abu Dhabi'
  if (/ajman|عجمان/i.test(text)) return 'Ajman'
  if (/ras\s*al\s*khaimah|\brak\b|رأس\s*الخيمة/i.test(text)) return 'Ras Al Khaimah'
  if (/fujairah|الفجيرة/i.test(text)) return 'Fujairah'
  if (/umm\s*al\s*quwain|أم\s*القيوين/i.test(text)) return 'Umm Al Quwain'
  return undefined
}

function extractVendorName(text: string): string | undefined {
  if (/(?:THE\s+)?PERFECT\s+CAR\s+AUTO/i.test(text)) {
    return 'The Perfect Car Auto Main L.L.C.'
  }
  if (/AL\s*SALAH\s+TYRES?/i.test(text)) return 'Al Salah Tyres TR.'

  const header = text
    .split('\n')
    .map((line) => line.trim())
    .find(
      (line) =>
        line.length >= 6 &&
        line.length <= 80 &&
        /[A-Za-z]{3,}/.test(line) &&
        !/cash|debit|date|total|particulars|description|qty|amount|mobile|mob\.|tel|trn/i.test(
          line,
        ),
    )
  if (!header) return undefined
  return header
    .replace(/\s+/g, ' ')
    .replace(/[^\w\s.&'/-]/g, '')
    .trim()
    .slice(0, 80)
}

/** UAE mobiles (e.g. 054-479 9288) — never treat fragments as amount/receipt/plate. */
function collectPhoneDigits(text: string): Set<string> {
  const phones = new Set<string>()
  for (const match of text.matchAll(
    /(?:\+?971[\s-]?)?0?\s*5\d(?:[\s-]?\d){7,9}|\b05\d{8,9}\b/g,
  )) {
    const digits = match[0].replace(/\D/g, '')
    if (digits.length >= 9) phones.add(digits.replace(/^971/, '').replace(/^0/, '0'))
  }
  // Also store without leading 0 for substring checks.
  for (const phone of [...phones]) {
    phones.add(phone.replace(/^0/, ''))
  }
  return phones
}

function isPhoneNoise(value: string, phones: Set<string>): boolean {
  const digits = value.replace(/\D/g, '')
  if (!digits) return false
  if (/^0?5\d{7,9}$/.test(digits)) return true
  // Reject phone chunks (479, 9288, 0544799288, …).
  for (const phone of phones) {
    if (digits.length >= 3 && phone.includes(digits)) return true
  }
  return false
}

function isReceiptNoise(value: string, receiptNumber?: string): boolean {
  if (!receiptNumber) return false
  const digits = value.replace(/\D/g, '')
  const receipt = receiptNumber.replace(/\D/g, '')
  return digits === receipt || digits === receipt.replace(/^0+/, '')
}

function extractReceiptNumber(text: string, phones: Set<string>): string | undefined {
  const patterns = [
    /\bNo\.?\s*[:#-]?\s*([0-9]{2,6})\b/i,
    /\bINV(?:oice)?\.?\s*[:#-]?\s*([0-9]{2,6})\b/i,
    /\b(?:Bill|Memo)\s*No\.?\s*[:#-]?\s*([0-9]{2,6})\b/i,
  ]
  for (const pattern of patterns) {
    const match = text.match(pattern)
    if (!match) continue
    if (isPhoneNoise(match[1], phones)) continue
    if (/^(0[1-9]|[12]\d|3[01])(0[1-9]|1[0-2])(\d{2})$/.test(match[1])) continue
    return match[1]
  }
  return undefined
}

function isPlausibleExpenseIso(iso: string | undefined): iso is string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false
  const year = Number(iso.slice(0, 4))
  return year >= 1990 && year <= 2100
}

function extractExpenseDate(text: string): string | undefined {
  const toIso = (raw: string): string | undefined => {
    const iso = parseParkingDateToIso(raw.replace(/O/gi, '0').replace(/\s+/g, ''))
    return isPlausibleExpenseIso(iso) ? iso : undefined
  }

  // 1) Explicit Date label (handwritten 21-10-26).
  const labeled = [
    /\bD[ao]te\s*[:\-]?\s*([O0-9]{1,2}\s*[\/\-.]\s*[O0-9]{1,2}\s*[\/\-.]\s*[O0-9]{2,4})\b/i,
    /\bD[ao]te\b[^\n]{0,40}?([O0-9]{1,2})\s*[\/\-. ]\s*([O0-9]{1,2})\s*[\/\-. ]\s*([O0-9]{2,4})\b/i,
  ]
  for (const pattern of labeled) {
    const match = text.match(pattern)
    if (!match) continue
    const raw =
      match[2] && match[3] ? `${match[1]}/${match[2]}/${match[3]}` : match[1]
    const iso = toIso(raw)
    if (iso) return iso
  }

  // 2) Same header row as receipt No. (No. 0086 … Date 21-10-26).
  const nearNo = text.match(
    /\bNo\.?\s*[:#-]?\s*[0-9]{2,6}[^\n]{0,50}?([O0-9]{1,2}[\/\-.][O0-9]{1,2}[\/\-.][O0-9]{2,4})\b/i,
  )
  if (nearNo) {
    const iso = toIso(nearNo[1])
    if (iso) return iso
  }

  // 3) Header-only fallback (first 15 lines) — never scan the whole page.
  const header = text.split('\n').slice(0, 15).join('\n')
  for (const match of header.matchAll(
    /\b([O0-9]{1,2}[\/\-.][O0-9]{1,2}[\/\-.][O0-9]{2,4})\b/g,
  )) {
    const iso = toIso(match[1])
    if (iso) return iso
  }
  return undefined
}

function parseMoneyToken(raw: string | undefined, phones: Set<string>, receiptNumber?: string) {
  if (!raw) return undefined
  if (isPhoneNoise(raw, phones) || isReceiptNoise(raw, receiptNumber)) return undefined
  const amount = moneyFromMatch(raw)
  if (!amount) return undefined
  const value = Number(amount)
  if (value < 1 || value > 50000) return undefined
  return { amount, value }
}

/** TOTAL / المجموع row — amount is the last money token on that row (or next few lines). */
function extractLabeledTotal(
  text: string,
  phones: Set<string>,
  receiptNumber?: string,
): string | undefined {
  const lines = text.split('\n')
  for (let i = 0; i < lines.length; i += 1) {
    // OCR often mangles TOTAL (T0TAL / Totai / Totat).
    if (!/\bT[O0]T[A4I]L\b|\bTOTAL\b|المجموع/i.test(lines[i])) continue

    const onLine: number[] = []
    for (const match of lines[i].matchAll(/(\d{1,5}(?:\.\d{1,2})?)/g)) {
      const parsed = parseMoneyToken(match[1], phones, receiptNumber)
      if (parsed && parsed.value <= 20000) onLine.push(parsed.value)
    }
    if (onLine.length > 0) return onLine[onLine.length - 1].toFixed(2)

    for (let j = i + 1; j < Math.min(i + 6, lines.length); j += 1) {
      if (/sign|mob|tel|hour|www/i.test(lines[j])) continue
      const only = lines[j].match(/^\s*(\d{1,5}(?:\.\d{1,2})?)\s*(?:\/\s*-)?\s*$/)
      const parsed = parseMoneyToken(only?.[1], phones, receiptNumber)
      if (parsed && parsed.value >= 5 && parsed.value <= 20000) return parsed.amount
    }
  }
  return undefined
}

/**
 * Workshop line rates (Perfect Car style): last money token on item lines, summed.
 * e.g. SPRING … 100 + MACANIC … 100 => 200.
 */
function sumWorkshopLineAmounts(
  text: string,
  phones: Set<string>,
  receiptNumber?: string,
): string | undefined {
  const rates: number[] = []
  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed || /\bT[O0]T[A4I]L\b|المجموع|cash|debit|date|mob|tel|trn|sign/i.test(trimmed)) {
      continue
    }
    if (
      !/spr+i?ng|macani[ck]|mechani|labour|labor|repair|dent|paint|oil|filter|part|service|work|a\s*\/?\s*c|qty|dhs|fils/i.test(
        trimmed,
      )
    ) {
      // Also accept bare memo rows: "2 … 100" style with a trailing rate.
      if (!/^\d{1,2}\b.+\b(\d{2,4})(?:\.\d{1,2})?\s*$/.test(trimmed)) continue
    }
    const nums = [...trimmed.matchAll(/\b(\d{1,5}(?:\.\d{1,2})?)\b/g)]
    if (nums.length === 0) continue
    const last = parseMoneyToken(nums[nums.length - 1][1], phones, receiptNumber)
    // Unit/line rates on these memos are typically tens–thousands, not qty 1–9.
    if (!last || last.value < 10 || last.value > 5000) continue
    rates.push(last.value)
  }
  if (rates.length === 0) return undefined
  const sum = rates.reduce((acc, value) => acc + value, 0)
  return sum.toFixed(2)
}

/**
 * Last plausible cash-memo total near the bottom (20–5000), never 4-digit phone junk.
 */
function extractBottomMemoTotal(
  text: string,
  phones: Set<string>,
  receiptNumber?: string,
): string | undefined {
  const lines = text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
  const bottom = lines.slice(-10)
  const candidates: number[] = []
  for (const line of bottom) {
    if (/mob|tel|sign|hour|www|http|trn|area|sharjah|dubai/i.test(line)) continue
    for (const match of line.matchAll(/\b(\d{2,4}(?:\.\d{1,2})?)\b/g)) {
      const parsed = parseMoneyToken(match[1], phones, receiptNumber)
      if (!parsed) continue
      if (parsed.value < 20 || parsed.value > 5000) continue
      // 4-digit values only when the line looks like a total (avoids 2247 noise).
      if (parsed.value >= 1000 && !/total|مجموع|amount|dhs|fils/i.test(line)) continue
      candidates.push(parsed.value)
    }
  }
  if (candidates.length === 0) return undefined
  // Prefer the last bottom candidate (handwritten total sits at the end).
  return candidates[candidates.length - 1].toFixed(2)
}

function extractTotalAmount(
  text: string,
  phones: Set<string>,
  receiptNumber: string | undefined,
  kind: VehicleServiceOcrReceiptKind,
): string | undefined {
  // 1) 30/- style cash totals
  const slash: number[] = []
  for (const match of text.matchAll(/(\d{1,5}(?:\.\d{1,2})?)\s*\/\s*-/g)) {
    const parsed = parseMoneyToken(match[1], phones, receiptNumber)
    if (parsed) slash.push(parsed.value)
  }
  if (slash.length > 0) return Math.max(...slash).toFixed(2)

  // 2) Explicit TOTAL / المجموع
  const labeled = extractLabeledTotal(text, phones, receiptNumber)
  if (labeled) return labeled

  // 3) Tyre shop priced row
  if (kind === 'tyre_shop') {
    const serviceLine = text.match(
      /(?:VULCANIZ\w*|PATCH\s*REPAIR|PUNCTURE)[^\n]{0,50}?(\d{1,5}(?:\.\d{1,2})?)/i,
    )
    const parsed = parseMoneyToken(serviceLine?.[1], phones, receiptNumber)
    if (parsed && parsed.value >= 5) return parsed.amount
  }

  // 4) Workshop: sum item-line rates (100 + 100 => 200)
  if (kind === 'workshop_memo' || kind === 'unknown') {
    const summed = sumWorkshopLineAmounts(text, phones, receiptNumber)
    if (summed) return summed
  }

  // 5) Conservative bottom-of-memo total (still rejects 4-digit OCR junk).
  return extractBottomMemoTotal(text, phones, receiptNumber)
}

function extractPlateDigits(
  text: string,
  phones: Set<string>,
  receiptNumber?: string,
): string | undefined {
  const patterns = [
    /\bM\s*\/\s*S\.?\s*[:\-]?\s*([A-Z]{0,3}\s*-?\s*\d{3,6})\b/i,
    /\bM\s*S\.?\s*[:\-]?\s*([A-Z]{0,3}\s*-?\s*\d{3,6})\b/i,
    /\bMIS\.?\s*[:\-]?\s*([A-Z]{0,3}\s*-?\s*\d{3,6})\b/i,
    /\bMr\.?\s*\/?\s*M\s*\/?\s*s\.?\s*[:\-]?\s*([A-Z]{0,3}\s*-?\s*\d{3,6})\b/i,
    /\bPlate\s*[:\-]?\s*([A-Z]{0,4}\s*[A-Z]?\s*-?\s*\d{3,6})\b/i,
  ]
  for (const pattern of patterns) {
    const match = text.match(pattern)
    if (!match) continue
    const digits = match[1].replace(/\D/g, '')
    if (digits.length < 3 || digits.length > 6) continue
    if (isPhoneNoise(digits, phones) || isReceiptNoise(digits, receiptNumber)) continue
    if (/^(0[1-9]|[12]\d|3[01])(0[1-9]|1[0-2])(\d{2})$/.test(digits)) continue
    return digits
  }
  return undefined
}

function extractServiceDescription(text: string, kind: VehicleServiceOcrReceiptKind): string {
  const bits: string[] = []

  if (kind === 'tyre_shop') {
    if (/puncture/i.test(text)) bits.push('Tyre puncture')
    if (/vulcaniz|patch\s*repair/i.test(text)) bits.push('Vulcanizing / patch repair')
    if (/wheel\s*balance/i.test(text)) bits.push('Wheel balance')
    if (/alignment/i.test(text)) bits.push('Alignment')
    if (/new\s*tyre|new\s*tire/i.test(text)) bits.push('New tyre')
    if (bits.length === 0) bits.push('Tyre service')
  } else {
    if (/spring/i.test(text)) bits.push('Spring parts')
    if (/macanic|mechanic|mechanical/i.test(text)) bits.push('Mechanic labor')
    if (/denting|painting/i.test(text)) bits.push('Body work')
    if (/a\s*\/?\s*c|air\s*condition/i.test(text)) bits.push('A/C work')
    if (/oil\s*change/i.test(text)) bits.push('Oil change')
    if (bits.length === 0) bits.push('Vehicle service')
  }

  return bits.join(' — ')
}

function parseVehicleServiceText(text: string): {
  receiptKind: VehicleServiceOcrReceiptKind
  fields: OcrExtractedField[]
} {
  const receiptKind = detectReceiptKind(text)
  const fields: OcrExtractedField[] = []
  const phones = collectPhoneDigits(text)

  const vendorName = extractVendorName(text)
  if (vendorName) fields.push(field('vendorName', vendorName, 0.9))

  const receiptNumber = extractReceiptNumber(text, phones)
  if (receiptNumber) fields.push(field('receiptNumber', receiptNumber, 0.92))

  const expenseDate = extractExpenseDate(text)
  if (expenseDate) fields.push(field('expenseDate', expenseDate, 0.9))

  const amount = extractTotalAmount(text, phones, receiptNumber, receiptKind)
  if (amount) fields.push(field('amount', amount, 0.93))

  const plateDigits = extractPlateDigits(text, phones, receiptNumber)
  if (plateDigits) {
    fields.push(field('plateDigits', plateDigits, 0.88))
    fields.push(field('plateNumber', plateDigits, 0.85))
  }

  const emirate = detectEmirate(text)
  if (emirate) fields.push(field('emirate', emirate, 0.86))

  fields.push(field('description', extractServiceDescription(text, receiptKind), 0.84))
  fields.push(field('categoryName', 'Vehicle Service', 0.95))
  fields.push(field('currency', 'AED', 0.95))
  fields.push(field('paymentType', 'cash', 0.8))
  fields.push(field('paymentStatus', 'paid', 0.75))
  fields.push(field('addVat', 'false', 0.7))
  fields.push(field('amountContainsVat', 'false', 0.65))

  return { receiptKind, fields }
}

/**
 * Parse OCR text from UAE workshop / tyre-shop cash memos (vehicle service).
 */
export function parseVehicleServiceExpenseOcr(rawText: string): {
  receiptKind: VehicleServiceOcrReceiptKind
  fields: OcrExtractedField[]
  typeConfidence: number
} {
  const text = normalizeOcrNoise(rawText)
  const parsed = parseVehicleServiceText(text)

  const coreKeys = new Set(['amount', 'receiptNumber', 'expenseDate', 'vendorName', 'plateNumber'])
  const hitCount = parsed.fields.filter((item) => coreKeys.has(item.key)).length
  const typeConfidence =
    parsed.receiptKind === 'unknown'
      ? hitCount >= 2
        ? 0.6
        : 0.35
      : hitCount >= 3
        ? 0.9
        : hitCount >= 2
          ? 0.78
          : 0.55

  return {
    receiptKind: parsed.receiptKind,
    fields: parsed.fields,
    typeConfidence,
  }
}
