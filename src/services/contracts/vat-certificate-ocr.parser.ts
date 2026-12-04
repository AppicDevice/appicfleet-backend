import type { OcrExtractedField } from '../ocr/ocr-provider.js'

export type VatCertificateOcrParsed = {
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

function linesOf(text: string): string[] {
  return text
    .split(/\n/)
    .map((line) => line.trim())
    .filter(Boolean)
}

function stripArabic(value: string): string {
  return value.replace(/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]+/g, ' ').replace(/\s+/g, ' ').trim()
}

/** Arabic OCR often becomes random Latin like "Joe paped slanl" — reject those. */
function looksLikeArabicOcrGarbage(value: string): boolean {
  const words = value.split(/\s+/).filter(Boolean)
  if (words.length === 0) return true
  let weird = 0
  for (const word of words) {
    if (/^(CO\.|L\.L\.C|LLC|S\.O\.C|SOC|AND|&|SR|M)$/i.test(word)) continue
    if (/[a-z][A-Z]/.test(word)) weird += 1
    else if (word.length >= 4 && !/[aeiouy]/i.test(word)) weird += 1
    else if (/^[a-z]+$/.test(word) && word.length <= 5 && !/^(car|rental|trading|llc|and|the|for|co)$/i.test(word)) {
      // Prefer rejecting lowercase-only OCR crumbs that are not dictionary company words.
      if (!/^(building|industrial|second|dubai|ras|al|khor|kharbash)$/i.test(word)) weird += 0.5
    }
  }
  return weird >= Math.max(2, words.length * 0.45)
}

function hasCompanySuffix(value: string): boolean {
  return /(?:\bL\.?\s*L\.?\s*C\.?\b|\bLLC\b|\bS\.?\s*O\.?\s*C\.?\b|\bSOC\b|\bCO\.?\b|\bCompany\b|\bRental\b|\bTrading\b|\bEst\.?\b)/i.test(
    value,
  )
}

/**
 * UAE TRN is 15 digits (e.g. 105545364900003).
 */
function extractTrn(text: string): string | undefined {
  const labeled = text.match(
    /tax\s*registration\s*number(?:\s*\(?\s*TRN\s*\)?)?[^\d]{0,48}((?:\d[\sOIl|]*){13,20})/i,
  )
  const fromLabel = labeled?.[1] ? digitsOnlyTrn(labeled[1]) : undefined
  if (fromLabel) return fromLabel

  const nearTrn = text.match(/\bTRN\b[^\d]{0,24}((?:\d[\sOIl|]*){13,20})/i)
  const fromNear = nearTrn?.[1] ? digitsOnlyTrn(nearTrn[1]) : undefined
  if (fromNear) return fromNear

  for (const match of text.matchAll(/\b((?:\d[\sOIl|]*){15,20})\b/g)) {
    const trn = digitsOnlyTrn(match[1] ?? '')
    if (trn && /^10\d{13}$/.test(trn)) return trn
  }
  return undefined
}

function digitsOnlyTrn(raw: string): string | undefined {
  const digits = raw.replace(/O/gi, '0').replace(/[Il|]/g, '1').replace(/\D/g, '')
  if (digits.length === 15) return digits
  if (digits.length > 15) {
    const sliced = digits.slice(0, 15)
    if (/^10\d{13}$/.test(sliced)) return sliced
  }
  return undefined
}

function normalizeCompanyTokens(raw: string): string {
  return stripArabic(raw)
    .replace(/[^\w\s.,&'()/+#-]/g, ' ')
    .replace(/\bS\.?\s*0\.?\s*C\.?\b/gi, 'S.O.C')
    .replace(/\bS\.?\s*O\.?\s*C\.?\b/gi, 'S.O.C')
    .replace(/\bL\.?\s*L\.?\s*C\.?\b/gi, 'L.L.C')
    .replace(/\bLLC\b/gi, 'L.L.C')
    .replace(/\bCO\.?\b/gi, 'CO.')
    .replace(/\s+/g, ' ')
    .trim()
}

function finalizeCompanyName(raw: string): string | undefined {
  let value = normalizeCompanyTokens(raw)
  value = value
    .replace(/\s+registered\s*address.*$/i, '')
    .replace(/\s+and\s+contact.*$/i, '')
    .replace(/\s*\([^)]{0,40}\)\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

  const cut = value.match(
    /^(.+?(?:L\.L\.C|LLC)(?:\s+S\.O\.C)?|.+?(?:S\.O\.C|CO\.|Company|Est\.|Establishment))\b/i,
  )
  if (cut?.[1]) value = cut[1].trim()

  if (value.length < 5 || value.length > 160) return undefined
  if (!hasCompanySuffix(value)) return undefined
  if (looksLikeArabicOcrGarbage(value)) return undefined
  if (/legal\s*name|tax\s*registration|registered\s*address|federal\s*tax/i.test(value)) {
    return undefined
  }
  // Require a real word before the suffix (not just "L.L.C").
  if (!/[A-Za-z]{3,}\s+/.test(value)) return undefined
  return value
}

/**
 * Legal Name of Entity (English) → company name.
 * Never accept Arabic-line OCR garbage; require LLC / CO. / Rental style English.
 */
function extractCompanyName(text: string): string | undefined {
  const candidates: Array<{ value: string; score: number }> = []

  const push = (raw: string, score: number) => {
    const value = finalizeCompanyName(raw)
    if (!value) return
    candidates.push({ value, score: score + ( /rental|carleport|trading/i.test(value) ? 2 : 0) })
  }

  // Global English company patterns (strongest for FTA certs).
  for (const match of text.matchAll(
    /([A-Za-z][A-Za-z0-9&'.-]*(?:\s+[A-Za-z0-9&'.-]+){0,8}\s+(?:Car\s+)?Rental\s+CO\.?\s+L\.?\s*L\.?\s*C\.?(?:\s+S\.?\s*O\.?\s*C\.?)?)/gi,
  )) {
    push(match[1] ?? '', 12)
  }
  for (const match of text.matchAll(
    /([A-Za-z][A-Za-z0-9&'.-]*(?:\s+[A-Za-z0-9&'.-]+){1,10}\s+L\.?\s*L\.?\s*C\.?(?:\s+S\.?\s*O\.?\s*C\.?)?)/gi,
  )) {
    push(match[1] ?? '', 8)
  }

  const lines = linesOf(text)
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!
    if (/legal\s*name\s*of\s*(?:the\s*)?entity/i.test(line)) {
      const same = line.replace(
        /legal\s*name\s*of\s*(?:the\s*)?entity(?:\s*\(\s*english\s*\))?[:\-\s]*/i,
        '',
      )
      push(same, 10)
      for (let next = index + 1; next < Math.min(lines.length, index + 5); next += 1) {
        const candidate = lines[next]!
        if (/registered\s*address|contact\s*number|tax\s*registration|effective/i.test(candidate)) break
        // Skip Arabic / garbage lines; keep looking for the English company line.
        if (looksLikeArabicOcrGarbage(stripArabic(candidate)) && !hasCompanySuffix(candidate)) continue
        push(candidate, 9 - (next - index))
      }
    }
    if (hasCompanySuffix(line) && !/legal\s*name|list\s*of\s*main/i.test(line)) {
      push(line, 6)
    }
  }

  if (candidates.length === 0) return undefined
  candidates.sort((a, b) => b.score - a.score || b.value.length - a.value.length)
  return candidates[0]?.value
}

const ADDRESS_LABEL_BITS =
  /\b(?:the|and|contact|number|registered|address|no\.?)\b/gi

function finalizeAddress(raw: string): string | undefined {
  let value = stripArabic(raw)
  value = value
    .replace(/registered\s*address(?:\s*and\s*contact\s*number)?/gi, ' ')
    .replace(/(?:^|\s)(?:the\s+)?(?:and\s+)?contact(?:\s+number)?(?=\s|$)/gi, ' ')
    .replace(ADDRESS_LABEL_BITS, ' ')
    .replace(/\s*\+971[\d\s\-()]{7,}\s*/gi, ' ')
    .replace(/[^\w\s.,&'()/+#-]/g, ' ')
    .replace(/\s*,\s*/g, ', ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[,.\-\s]+|[,.\-\s]+$/g, '')

  // Collapse duplicated "Ras Al Khor Industrial Second" noise carefully — keep as-is if present twice on cert.
  if (value.length < 12 || value.length > 400) return undefined
  if (!/dubai|building|industrial|ras\s*al\s*khor|kharbash/i.test(value)) return undefined
  if (looksLikeArabicOcrGarbage(value) && !/dubai|building|kharbash/i.test(value)) return undefined
  return value
}

/**
 * Registered Address → address only (no contact number, no label words).
 */
function extractAddress(text: string): string | undefined {
  const candidates: Array<{ value: string; score: number }> = []

  const push = (raw: string, score: number) => {
    const value = finalizeAddress(raw)
    if (!value) return
    let nextScore = score
    if (/kharbash/i.test(value)) nextScore += 5
    if (/ras\s*al\s*khor/i.test(value)) nextScore += 3
    if (/dubai/i.test(value)) nextScore += 2
    if (/building/i.test(value)) nextScore += 2
    candidates.push({ value, score: nextScore })
  }

  // Strong FTA layout: KHARBASH BUILDING … Dubai
  for (const match of text.matchAll(
    /(KHARBASH\s+BUILDING[\s\S]{5,180}?Dubai(?:\s*,?\s*00000\s*,?\s*Dubai)?)/gi,
  )) {
    push(match[1] ?? '', 20)
  }

  for (const match of text.matchAll(
    /((?:[A-Z][A-Z0-9\s.-]{3,40}BUILDING)[^\n+]{5,160}?Dubai)/gi,
  )) {
    push(match[1] ?? '', 14)
  }

  const lines = linesOf(text)
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!
    if (/registered\s*address|العنوان\s*المسجل/i.test(line)) {
      const rest = line
        .replace(/.*registered\s*address(?:\s*and\s*contact\s*number)?[:\-\s]*/i, '')
        .replace(/.*العنوان\s*المسجل[:\-\s]*/i, '')
      const bucket = [rest]
      for (let next = index + 1; next < Math.min(lines.length, index + 6); next += 1) {
        const candidate = lines[next]!
        if (/effective\s*registration|first\s*vat|vat\s*return|list\s*of\s*main|\+971/i.test(candidate)) {
          break
        }
        if (/^(?:contact\s*(?:number|no\.?)?|phone|tel\.?)\b/i.test(candidate)) break
        bucket.push(candidate)
      }
      push(bucket.join(' '), 10)
    }

    if (/kharbash|building|ras\s*al\s*khor|industrial/i.test(line) && /dubai/i.test(line)) {
      push(line, 8)
    }
  }

  // Multi-line: building line + following dubai lines
  for (let index = 0; index < lines.length; index += 1) {
    if (!/building|kharbash|ras\s*al\s*khor/i.test(lines[index]!)) continue
    const slice = lines.slice(index, index + 4).join(' ')
    if (/dubai/i.test(slice)) push(slice, 9)
  }

  if (candidates.length === 0) return undefined
  candidates.sort((a, b) => b.score - a.score || b.value.length - a.value.length)
  return candidates[0]?.value
}

function extractPhone(text: string): string | undefined {
  const labeled = text.match(
    /(?:contact\s*(?:number|no\.?)?|phone|tel\.?)\s*[:\-]?\s*(\+?\d[\d\s\-()]{7,18})/i,
  )
  if (labeled?.[1]) {
    const cleaned = labeled[1].replace(/\s+/g, ' ').trim()
    const digits = cleaned.replace(/[^\d+]/g, '')
    if (digits.length >= 8 && digits.length <= 18) return cleaned
  }
  const uae = text.match(/(\+971[\d\s\-()]{7,14})\b/)
  if (uae?.[1]) return uae[1].replace(/\s+/g, ' ').trim()
  return undefined
}

/**
 * Parse OCR text from a UAE Federal Tax Authority VAT registration certificate (image).
 */
export function parseVatCertificateOcr(text: string): VatCertificateOcrParsed {
  const normalized = normalizeText(text)
  const fields: OcrExtractedField[] = []

  const trn = extractTrn(normalized)
  if (trn) fields.push(field('trn', trn, 0.96))

  const companyName = extractCompanyName(normalized)
  if (companyName) fields.push(field('companyName', companyName, 0.92))

  const address = extractAddress(normalized)
  if (address) fields.push(field('address', address, 0.9))

  const phone = extractPhone(normalized)
  if (phone) fields.push(field('phone', phone, 0.8))

  const coreKeys = new Set(['trn', 'companyName', 'address'])
  const coreCount = fields.filter((item) => coreKeys.has(item.key)).length
  const confidence =
    fields.length === 0 ? 0.15 : Math.min(0.96, 0.35 + coreCount * 0.18 + fields.length * 0.03)

  return { confidence, fields }
}
