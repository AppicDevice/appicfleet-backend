import type { OcrExtractedField } from '../ocr/ocr-provider.js'

export type TradeLicenseOcrParsed = {
  confidence: number
  fields: OcrExtractedField[]
}

function field(key: string, value: string, confidence: number): OcrExtractedField {
  return { key, value: value.trim(), confidence }
}

function normalizeText(text: string): string {
  return text
    .replace(/\u00a0/g, ' ')
    .replace(/[|]/g, 'I')
    .replace(/\r/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** UAE day-first dates → YYYY-MM-DD. */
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

const DATE_TOKEN = '(\\d{1,2}\\s*[\\/\\-.]\\s*\\d{1,2}\\s*[\\/\\-.]\\s*\\d{2,4})'
const SAME_LINE_GAP = '(?:(?!(?:license\\s*no|expiry|issue\\s*date|register\\s*no|dcci))[^\\d\\n]){0,40}'

/**
 * Parse OCR text from a Dubai / UAE commercial (trade) license image.
 * Primary fields: License No. + Expiry Date.
 */
export function parseTradeLicenseOcr(text: string): TradeLicenseOcrParsed {
  const normalized = normalizeText(text)
  const fields: OcrExtractedField[] = []

  const licenseNumber = extractLicenseNumber(normalized)
  if (licenseNumber) fields.push(field('licenseNumber', licenseNumber, 0.94))

  const expiryDate = extractExpiryDate(normalized)
  if (expiryDate) fields.push(field('expiryDate', expiryDate, 0.92))

  const issueDate = extractIssueDate(normalized)
  if (issueDate) fields.push(field('issueDate', issueDate, 0.75))

  const companyName = extractCompanyName(normalized)
  if (companyName) fields.push(field('companyName', companyName, 0.7))

  const coreCount = fields.filter((item) =>
    item.key === 'licenseNumber' || item.key === 'expiryDate',
  ).length
  const confidence =
    fields.length === 0 ? 0.15 : Math.min(0.96, 0.4 + coreCount * 0.22 + fields.length * 0.04)

  return { confidence, fields }
}

function extractLicenseNumber(text: string): string | undefined {
  const patterns = [
    new RegExp(
      `(?:license\\s*no\\.?|licence\\s*no\\.?|main\\s*license\\s*no\\.?)\\s*[:\\-]?${SAME_LINE_GAP}(\\d{5,12})`,
      'i',
    ),
    new RegExp(`(\\d{5,12})\\s*${SAME_LINE_GAP}(?:license\\s*no\\.?|licence\\s*no\\.?)`, 'i'),
    /رقم\s*(?:الرخصة|الترخيص)\s*[:\-]?\s*(\d{5,12})/i,
  ]

  for (const pattern of patterns) {
    const match = text.match(pattern)
    const value = match?.[1]?.trim()
    if (value && isPlausibleLicenseNo(value, text, match!.index ?? 0)) return value
  }

  // Fallback: near "Commercial License" / license details, prefer 6–7 digit DET numbers.
  for (const match of text.matchAll(/\b(\d{6,8})\b/g)) {
    const value = match[1]!
    const start = Math.max(0, (match.index ?? 0) - 40)
    const window = text.slice(start, (match.index ?? 0) + value.length + 40)
    if (/license\s*no|licence\s*no|main\s*license|رقم\s*الرخصة/i.test(window)) {
      if (!/register\s*no|dcci|issue\s*date|expiry/i.test(window) || /license\s*no|main\s*license/i.test(window)) {
        return value
      }
    }
  }

  return undefined
}

function isPlausibleLicenseNo(value: string, text: string, index: number): boolean {
  if (!/^\d{5,12}$/.test(value)) return false
  const start = Math.max(0, index - 30)
  const window = text.slice(start, index + value.length + 30)
  // Reject if clearly Register No. / DCCI only.
  if (/register\s*no|dcci\s*no/i.test(window) && !/license\s*no|licence\s*no|main\s*license/i.test(window)) {
    return false
  }
  return true
}

function extractExpiryDate(text: string): string | undefined {
  const patterns = [
    new RegExp(`(?:expiry\\s*date|expires?(?:\\s*on)?|انتهاء|تاريخ\\s*الانتهاء)\\s*[:\\-]?${SAME_LINE_GAP}${DATE_TOKEN}`, 'i'),
    new RegExp(`${DATE_TOKEN}\\s*${SAME_LINE_GAP}(?:expiry\\s*date|expires?)`, 'i'),
  ]
  for (const pattern of patterns) {
    const match = text.match(pattern)
    const iso = match?.[1] ? parseUaeDateToIso(match[1]) : undefined
    if (iso) return iso
  }

  // Line-based: "Expiry Date" then date on same line.
  for (const line of text.split(/\n/)) {
    if (!/expiry|انتهاء/i.test(line)) continue
    if (/issue\s*date/i.test(line) && !/expiry/i.test(line)) continue
    const dateMatch = line.match(new RegExp(DATE_TOKEN, 'i'))
    const iso = dateMatch?.[1] ? parseUaeDateToIso(dateMatch[1]) : undefined
    if (iso) return iso
  }

  return undefined
}

function extractIssueDate(text: string): string | undefined {
  const patterns = [
    new RegExp(`(?:issue\\s*date|تاريخ\\s*الإصدار)\\s*[:\\-]?${SAME_LINE_GAP}${DATE_TOKEN}`, 'i'),
  ]
  for (const pattern of patterns) {
    const match = text.match(pattern)
    const iso = match?.[1] ? parseUaeDateToIso(match[1]) : undefined
    if (iso) return iso
  }
  return undefined
}

function extractCompanyName(text: string): string | undefined {
  for (const match of text.matchAll(
    /(?:business\s*name|company\s*name|trade\s*name)\s*[:\-]?\s*([A-Za-z][A-Za-z0-9\s.,&'()/-]{4,100}?)(?=\s*(?:\n|legal\s*type|license|issue|expiry|$))/gi,
  )) {
    const value = cleanCompany(match[1] ?? '')
    if (value) return value
  }
  for (const match of text.matchAll(
    /([A-Za-z][A-Za-z0-9&'.-]*(?:\s+[A-Za-z0-9&'.-]+){1,10}\s+L\.?\s*L\.?\s*C\.?(?:\s+S\.?\s*O\.?\s*C\.?)?)/gi,
  )) {
    const value = cleanCompany(match[1] ?? '')
    if (value) return value
  }
  return undefined
}

function cleanCompany(raw: string): string | undefined {
  let value = raw
    .replace(/[\u0600-\u06FF]+/g, ' ')
    .replace(/\bL\.?\s*L\.?\s*C\.?\b/gi, 'L.L.C')
    .replace(/\bS\.?\s*O\.?\s*C\.?\b/gi, 'S.O.C')
    .replace(/\bCO\.?\b/gi, 'CO.')
    .replace(/\s+/g, ' ')
    .trim()
  const cut = value.match(/^(.+?(?:L\.L\.C)(?:\s+S\.O\.C)?)/i)
  if (cut?.[1]) value = cut[1].trim()
  if (value.length < 5 || value.length > 160) return undefined
  if (/license|commercial|government|dubai\s*economy/i.test(value)) return undefined
  return value
}
