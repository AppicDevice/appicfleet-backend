import type { OcrExtractedField } from '../ocr/ocr-provider.js'

export type ParkingOcrReceiptKind = 'aman_sms' | 'parkin_ticket' | 'unknown'

function field(key: string, value: string, confidence: number): OcrExtractedField {
  return { key, value: value.trim(), confidence }
}

function normalizeOcrNoise(text: string): string {
  return text
    .replace(/\u00a0/g, ' ')
    .replace(/[|]/g, 'I')
    .replace(/\r/g, '\n')
    // Common Tesseract glitches on AMAN SMS amounts: Fee-AEDG6.30, AEDO0.30, 5Y for 5%.
    .replace(/AED\s*[OQGIlS]\s*(?=\d)/gi, 'AED ')
    .replace(/AEDO(?=\d)/gi, 'AED 0')
    .replace(/Vat\s*[-:]?\s*5\s*Y\b/gi, 'Vat-5%')
    .replace(/(\d)\s*,\s*(\d{1,2})\b/g, '$1.$2')
    .replace(/[ \t]+/g, ' ')
    .trim()
}

/** Convert UAE day-first dates to `YYYY-MM-DD`. */
export function parseParkingDateToIso(raw: string): string | undefined {
  const value = raw.trim()
  const full = value.match(/\b(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})\b/)
  if (full) {
    const day = Number(full[1])
    const month = Number(full[2])
    const year = Number(full[3])
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
    }
  }
  const short = value.match(/\b(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2})\b/)
  if (short) {
    const day = Number(short[1])
    const month = Number(short[2])
    const yy = Number(short[3])
    const year = yy >= 70 ? 1900 + yy : 2000 + yy
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
    }
  }
  return undefined
}

function moneyFromMatch(raw: string): string | undefined {
  const cleaned = raw.replace(/,/g, '').trim()
  // ".30" (leading dot from OCR) must stay 0.30 — not 30.
  const leadingDot = cleaned.match(/^\.(\d{1,2})$/)
  if (leadingDot) {
    const amount = Number(`0.${leadingDot[1]}`)
    if (!Number.isFinite(amount) || amount <= 0) return undefined
    return amount.toFixed(2)
  }
  const match = cleaned.match(/^(\d+(?:\.\d{1,2})?)/)
  if (!match) return undefined
  const amount = Number(match[1])
  if (!Number.isFinite(amount) || amount <= 0) return undefined
  return amount.toFixed(2)
}

/**
 * Main parking fee from AMAN `Fee-AED…` lines only — never `TnxFee`.
 * OCR often turns `AED6.30` into `AEDG6.30` / `AED.30`; keep those as 6.30 / 0.30.
 */
function extractMainFeeAmount(text: string): string | undefined {
  const candidates: Array<{ amount: string; value: number }> = []
  for (const line of text.split(/\n/)) {
    if (/tnx\s*fee/i.test(line)) continue
    const match = line.match(
      /(?:^|[^A-Za-z])Fee\s*[-:]?\s*AED\s*([^0-9\n]{0,3})(\d+(?:\.\d{1,2})?|\.\d{1,2})/i,
    )
    if (!match) continue
    const junk = match[1] ?? ''
    let raw = match[2]
    if (raw.startsWith('.')) raw = `0${raw}`
    else if (junk.includes('.') && !raw.includes('.')) raw = `0.${raw}`
    const amount = moneyFromMatch(raw)
    if (!amount) continue
    candidates.push({ amount, value: Number(amount) })
  }
  if (candidates.length === 0) return undefined
  // Prefer real parking fees (>= 1 AED) over the 0.30 transaction surcharge.
  const main = candidates.filter((item) => item.value >= 1)
  const pool = main.length > 0 ? main : candidates
  return pool.reduce((best, item) => (item.value > best.value ? item : best)).amount
}

function isAmanSmsShape(text: string): boolean {
  // AMAN SMS uses Plate-/INV-/Fee-AED/Exp- (Extension messages may also link "Parkin app").
  return (
    /plate\s*-/i.test(text) &&
    /inv\s*-/i.test(text) &&
    (/fee\s*-?\s*aed/i.test(text) || /exp\s*-/i.test(text) || /tnxfee/i.test(text))
  )
}

function detectReceiptKind(text: string): ParkingOcrReceiptKind {
  // Prefer AMAN SMS shape first — Extension texts often include "Parkin app:" which is not a PARKIN ticket.
  if (isAmanSmsShape(text) || /amanroads/i.test(text)) return 'aman_sms'
  if (/e-?ticket\s*receipt/i.test(text) || /fee\s*paid/i.test(text)) return 'parkin_ticket'
  if (/parkin/i.test(text) && !/parkin\s*app/i.test(text)) return 'parkin_ticket'
  if (/tnxfee|valid\s*-/i.test(text)) return 'aman_sms'
  return 'unknown'
}

function emirateFromPlateCode(code: string): string | undefined {
  const map: Record<string, string> = {
    DXB: 'Dubai',
    DUBAI: 'Dubai',
    AUH: 'Abu Dhabi',
    SHJ: 'Sharjah',
    AJM: 'Ajman',
    RAK: 'Ras Al Khaimah',
    FUJ: 'Fujairah',
    UAQ: 'Umm Al Quwain',
  }
  return map[code.toUpperCase()]
}

function detectAmanVat(text: string): boolean {
  return (
    /inc\.?\s*Vat\s*[-:]?\s*5\s*%?/i.test(text) ||
    /includes?\s*5\s*%?\s*VAT/i.test(text) ||
    /5\s*%\s*VAT/i.test(text) ||
    /Vat\s*[-:]?\s*5\s*%?/i.test(text)
  )
}

/** Split a thread screenshot into individual AMAN SMS blocks. */
function splitAmanBlocks(text: string): string[] {
  const starts: number[] = []
  const startRe = /(?:^|\n)\s*(?:Extension\s*\n\s*)?Plate\s*[-:]/gi
  let match: RegExpExecArray | null
  while ((match = startRe.exec(text)) !== null) {
    const plateAt = text.indexOf('Plate', match.index)
    starts.push(plateAt >= 0 ? plateAt : match.index)
  }
  if (starts.length === 0) return [text]

  const blocks: string[] = []
  for (let i = 0; i < starts.length; i += 1) {
    const end = i + 1 < starts.length ? starts[i + 1] : text.length
    const block = text.slice(starts[i], end).trim()
    if (block) blocks.push(block)
  }
  return blocks.length > 0 ? blocks : [text]
}

function scoreAmanFields(fields: OcrExtractedField[]): number {
  const keys = new Set(fields.map((item) => item.key))
  let score = 0
  if (keys.has('amount')) score += 5
  if (keys.has('receiptNumber')) score += 3
  if (keys.has('plateNumber')) score += 2
  if (keys.has('expiresOn') || keys.has('expenseDate')) score += 2
  if (keys.has('zoneCode')) score += 1
  if (keys.has('addVat')) score += 1
  return score
}

/**
 * Outbound AMAN request SMS in the green bubble, e.g. `T20287 621Q 2`
 * (series + number, zone, hours).
 */
function parseOutboundAmanRequest(text: string): {
  plateNumber?: string
  plateSeries?: string
  plateDigits?: string
  zoneCode?: string
} {
  const match = text.match(/\b([A-Z])\s*(\d{3,6})\s+([A-Z0-9]{2,8})\s+(\d{1,2})\b/i)
  if (!match) return {}
  const series = match[1].toUpperCase()
  const digits = match[2]
  return {
    plateSeries: series,
    plateDigits: digits,
    plateNumber: `${series} ${digits}`,
    zoneCode: match[3].toUpperCase(),
  }
}

function parseAmanSmsBlock(text: string): OcrExtractedField[] {
  const fields: OcrExtractedField[] = []
  const outbound = parseOutboundAmanRequest(text)
  const plateWithCategory = text.match(
    /Plate\s*[-:]?\s*([A-Z]{2,4})\s+([A-Z])\s*[-]?\s*(\d{1,6})/i,
  )
  const platePlain = text.match(/Plate\s*[-:]?\s*([A-Z]{2,4})\s*[-]?\s*(\d{1,6})/i)
  if (plateWithCategory) {
    const code = plateWithCategory[1].toUpperCase()
    const category = plateWithCategory[2].toUpperCase()
    const number = plateWithCategory[3]
    fields.push(field('plateNumber', `${code} ${category} ${number}`, 0.92))
    fields.push(field('plateCode', code, 0.9))
    fields.push(field('plateSeries', category, 0.9))
    fields.push(field('plateDigits', number, 0.9))
    const emirate = emirateFromPlateCode(code)
    if (emirate) fields.push(field('emirate', emirate, 0.88))
  } else if (platePlain) {
    const code = platePlain[1].toUpperCase()
    const number = platePlain[2]
    fields.push(field('plateNumber', `${code} ${number}`, 0.9))
    fields.push(field('plateCode', code, 0.88))
    fields.push(field('plateDigits', number, 0.88))
    const emirate = emirateFromPlateCode(code)
    if (emirate) fields.push(field('emirate', emirate, 0.86))
  } else if (outbound.plateNumber) {
    // Green outbound SMS only (no Plate- line in this crop).
    fields.push(field('plateNumber', outbound.plateNumber, 0.88))
    if (outbound.plateSeries) fields.push(field('plateSeries', outbound.plateSeries, 0.88))
    if (outbound.plateDigits) fields.push(field('plateDigits', outbound.plateDigits, 0.88))
  }

  // Keep short plate from outbound as an extra match key for fleet lookup.
  if (outbound.plateNumber && plateWithCategory) {
    fields.push(field('plateShort', outbound.plateNumber, 0.85))
    if (outbound.plateSeries) fields.push(field('plateSeries', outbound.plateSeries, 0.85))
    if (outbound.plateDigits) fields.push(field('plateDigits', outbound.plateDigits, 0.85))
  }

  const inv = text.match(/INV\s*[-:]?\s*(\d{6,})/i)
  if (inv) fields.push(field('receiptNumber', inv[1], 0.95))

  const zone = text.match(/Valid\s*[-:]?\s*([A-Z0-9]{2,8})/i)
  if (zone) fields.push(field('zoneCode', zone[1].toUpperCase(), 0.9))
  else if (outbound.zoneCode) fields.push(field('zoneCode', outbound.zoneCode, 0.82))

  const amount = extractMainFeeAmount(text)
  if (amount) fields.push(field('amount', amount, 0.93))

  if (detectAmanVat(text)) {
    fields.push(field('addVat', 'true', 0.9))
    fields.push(field('amountContainsVat', 'true', 0.9))
  }

  const exp = text.match(
    /Exp\s*[-:]?\s*(\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{2,4})(?:\s+(\d{1,2}:\d{2}\s*(?:AM|PM)?))?/i,
  )
  if (exp) {
    const iso = parseParkingDateToIso(exp[1])
    if (iso) {
      fields.push(field('expiresOn', iso, 0.9))
      fields.push(field('expenseDate', iso, 0.75))
    }
  }

  fields.push(field('categoryName', 'Parking', 0.95))
  fields.push(field('currency', 'AED', 0.95))
  fields.push(field('vendorName', 'AMAN Parking', 0.8))
  fields.push(field('paymentType', 'other', 0.6))

  const zoneLabel = fields.find((item) => item.key === 'zoneCode')?.value
  const plateLabel = fields.find((item) => item.key === 'plateNumber')?.value
  const isExtension = /^Extension\b/i.test(text.trim()) || /\bExtension\b/i.test(text.slice(0, 40))
  const description = [
    isExtension ? 'Parking extension' : 'Parking',
    zoneLabel ? `zone ${zoneLabel}` : null,
    plateLabel ? `plate ${plateLabel}` : null,
  ]
    .filter(Boolean)
    .join(' — ')
  if (description) fields.push(field('description', description, 0.85))

  return fields
}

function mergeMissingPlateFromOutbound(
  fields: OcrExtractedField[],
  fullText: string,
): OcrExtractedField[] {
  const outbound = parseOutboundAmanRequest(fullText)
  if (!outbound.plateNumber) return fields
  const keys = new Set(fields.map((item) => item.key))
  const next = [...fields]
  if (!keys.has('plateNumber')) {
    next.push(field('plateNumber', outbound.plateNumber, 0.88))
  } else if (!keys.has('plateShort')) {
    next.push(field('plateShort', outbound.plateNumber, 0.85))
  }
  if (outbound.plateSeries && !keys.has('plateSeries')) {
    next.push(field('plateSeries', outbound.plateSeries, 0.85))
  }
  if (outbound.plateDigits && !keys.has('plateDigits')) {
    next.push(field('plateDigits', outbound.plateDigits, 0.85))
  }
  if (outbound.zoneCode && !keys.has('zoneCode')) {
    next.push(field('zoneCode', outbound.zoneCode, 0.82))
  }
  return next
}

function parseAmanSms(text: string): OcrExtractedField[] {
  const blocks = splitAmanBlocks(text)
  if (blocks.length <= 1) {
    // Include full thread so the green outbound `T20287 621Q 2` is visible even when
    // the receipt block starts at Plate-.
    return mergeMissingPlateFromOutbound(parseAmanSmsBlock(text), text)
  }

  let best: OcrExtractedField[] = []
  let bestScore = -1
  // Prefer later blocks when scores tie (extension / most recent SMS in the thread).
  for (const block of blocks) {
    const fields = parseAmanSmsBlock(block)
    const score = scoreAmanFields(fields)
    if (score >= bestScore) {
      bestScore = score
      best = fields
    }
  }
  const chosen = best.length > 0 ? best : parseAmanSmsBlock(text)
  return mergeMissingPlateFromOutbound(chosen, text)
}

function parseParkinTicket(text: string): OcrExtractedField[] {
  const fields: OcrExtractedField[] = []

  const feePaid =
    text.match(/Fee\s*Paid\s*[:\-]?\s*([0-9]+(?:\.[0-9]{1,2})?)\s*AED/i) ??
    text.match(/([0-9]+(?:\.[0-9]{1,2})?)\s*AED/)
  const amount = feePaid ? moneyFromMatch(feePaid[1]) : undefined
  if (amount) fields.push(field('amount', amount, 0.92))

  const purchase = text.match(
    /Purchase\s*Date\s*(?:\/\s*Time)?\s*[:\-]?\s*(\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{2,4})/i,
  )
  if (purchase) {
    const iso = parseParkingDateToIso(purchase[1])
    if (iso) fields.push(field('expenseDate', iso, 0.93))
  }

  const expiry = text.match(
    /Expir(?:y|ation)\s*Date\s*(?:\/\s*Time)?\s*[:\-]?\s*(\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{2,4})/i,
  )
  if (expiry) {
    const iso = parseParkingDateToIso(expiry[1])
    if (iso) fields.push(field('expiresOn', iso, 0.92))
  }

  const zone =
    text.match(/Valid\s*in\s*zone\s*code\s*[:\-]?\s*([A-Z0-9]{2,8})/i) ??
    text.match(/zone\s*code\s*[:\-]?\s*([A-Z0-9]{2,8})/i)
  if (zone) fields.push(field('zoneCode', zone[1].toUpperCase(), 0.88))

  const plate =
    text.match(/\b(DXB|AUH|SHJ|AJM|RAK|FUJ|UAQ)\b[\s\S]{0,40}?\b([A-Z]{1,3})\s*[-–]?\s*(\d{1,6})\b/i) ??
    text.match(/\b([A-Z]{1,3})\s*[-–]\s*(\d{1,6})\b/)
  if (plate) {
    if (plate.length >= 4 && plate[3]) {
      const code = plate[1].toUpperCase()
      const series = plate[2].toUpperCase()
      const number = plate[3]
      fields.push(field('plateNumber', `${code} ${series}-${number}`, 0.9))
      fields.push(field('plateCode', code, 0.88))
      const emirate = emirateFromPlateCode(code)
      if (emirate) fields.push(field('emirate', emirate, 0.88))
    } else {
      fields.push(field('plateNumber', `${plate[1].toUpperCase()}-${plate[2]}`, 0.8))
    }
  }

  const txn =
    text.match(/Transaction\s*#\s*([0-9]+)/i) ?? text.match(/Transaction\s*[:\-]?\s*([0-9]+)/i)
  if (txn) fields.push(field('receiptNumber', txn[1], 0.9))

  if (/Card\s*#/i.test(text)) fields.push(field('paymentType', 'card', 0.85))
  else fields.push(field('paymentType', 'other', 0.55))

  fields.push(field('categoryName', 'Parking', 0.95))
  fields.push(field('currency', 'AED', 0.95))
  fields.push(field('vendorName', 'PARKIN PJSC', 0.9))
  fields.push(field('addVat', 'true', 0.7))

  const zoneLabel = fields.find((item) => item.key === 'zoneCode')?.value
  const plateLabel = fields.find((item) => item.key === 'plateNumber')?.value
  const description = [
    'Parking — PARKIN',
    zoneLabel ? `zone ${zoneLabel}` : null,
    plateLabel ? `plate ${plateLabel}` : null,
  ]
    .filter(Boolean)
    .join(' — ')
  fields.push(field('description', description, 0.85))

  return fields
}

/**
 * Parse OCR text from UAE parking receipts (AMAN SMS or PARKIN e-ticket).
 */
export function parseParkingExpenseOcr(rawText: string): {
  receiptKind: ParkingOcrReceiptKind
  fields: OcrExtractedField[]
  typeConfidence: number
} {
  const text = normalizeOcrNoise(rawText)
  const receiptKind = detectReceiptKind(text)
  const fields =
    receiptKind === 'parkin_ticket'
      ? parseParkinTicket(text)
      : receiptKind === 'aman_sms'
        ? parseAmanSms(text)
        : mergeUnknownParking(text)

  const coreKeys = new Set(['amount', 'receiptNumber', 'expenseDate', 'expiresOn', 'plateNumber'])
  const hitCount = fields.filter((item) => coreKeys.has(item.key)).length
  const typeConfidence =
    receiptKind === 'unknown'
      ? hitCount >= 2
        ? 0.65
        : 0.4
      : hitCount >= 3
        ? 0.92
        : hitCount >= 2
          ? 0.8
          : 0.55

  return { receiptKind, fields, typeConfidence }
}

function mergeUnknownParking(text: string): OcrExtractedField[] {
  // Try both parsers and keep the richer result.
  const aman = parseAmanSms(text)
  const parkin = parseParkinTicket(text)
  return scoreAmanFields(parkin) >= scoreAmanFields(aman) ? parkin : aman
}
