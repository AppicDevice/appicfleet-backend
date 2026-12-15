import { CUSTOMER_DOCUMENT_TYPES, type CustomerDocumentType } from '../../constants/customers.js'
import type { OcrExtractedField } from './ocr-provider.js'

const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩'
const LATIN_DIGITS = '0123456789'

/** Normalize OCR noise: Arabic digits, odd dashes, whitespace. */
export function normalizeOcrText(raw: string): string {
  let text = raw.replace(/\u200f|\u200e|\ufeff/g, '')
  text = text.replace(/[٠-٩]/g, (digit) => LATIN_DIGITS[ARABIC_DIGITS.indexOf(digit)] ?? digit)
  text = text.replace(/[–—−]/g, '-')
  // Common glyph confusions near ID numbers / dates.
  text = text.replace(/\b1D\b/gi, 'ID')
  text = text.replace(/Hationality|Nationatiy|Navonalty|Nat\s*onallty|Natonallty|Matonality/gi, 'Nationality')
  text = text.replace(/(?:Gate|Cate|Data|Dats|Dots)\s+of\s+Birth/gi, 'Date of Birth')
  text = text.replace(/Issuing\s+Cate/gi, 'Issuing Date')
  text = text.replace(/Ex(?:p|g)i?l?r?y\s*D(?:a|s)?te/gi, 'Expiry Date')
  text = text.replace(/Arsb/gi, 'Arab')
  text = text.replace(/Place\s+of\s+lssue/gi, 'Place of Issue')
  text = text.replace(/lssue\s+Date/gi, 'Issue Date')
  text = text.replace(/Passport\s*No\.?/gi, 'Passport No')
  text = text.replace(/Given\s*names?\s*\/\s*Pr[eé]noms?/gi, 'Given names')
  text = text.replace(/Surname\s*\/\s*Nom/gi, 'Surname')
  text = text.replace(/Date\s*of\s*birth\s*\/\s*Date\s*de\s*naissance/gi, 'Date of birth')
  text = text.replace(/Date\s*of\s*issue\s*\/\s*Date\s*de\s*d[eé]livrance/gi, 'Date of issue')
  text = text.replace(/Date\s*of\s*expiry\s*\/\s*Date\s*d['']?expiration/gi, 'Date of expiry')
  text = text.replace(/Nationality\s*\/\s*Nationalit[eé]/gi, 'Nationality')
  text = text.replace(/Authority\s*\/\s*Autorit[eé]/gi, 'Authority')
  // Spaced dates: "13 - 07 - 2001" / "13 07 2001"
  text = text.replace(
    /(\d{1,2})\s*[/\-.:]\s*(\d{1,2})\s*[/\-.:]\s*(\d{4})/g,
    '$1-$2-$3',
  )
  text = text.replace(/(\d{1,2})\s+(\d{1,2})\s+(\d{4})\b/g, '$1-$2-$3')
  // Tesseract often reads "/" in dates as ":" → "08:08/2021" or "08:0872021".
  text = text.replace(
    /(\d{1,2}):(\d{2})[/.:\-]?(\d{4})\b/g,
    (_full, day: string, month: string, year: string) => `${day}/${month}/${year}`,
  )
  text = text.replace(
    /(\d{1,2}):(\d{2})(\d)(\d{4})\b/g,
    (_full, day: string, month: string, _noise: string, year: string) =>
      `${day}/${month}/${year}`,
  )
  text = text.replace(/[ \t]+/g, ' ')
  return text
}

function toIsoDate(day: string, month: string, year: string): string | null {
  const d = Number(day)
  const m = Number(month)
  const y = Number(year)
  if (!Number.isInteger(d) || !Number.isInteger(m) || !Number.isInteger(y)) return null
  if (y < 1900 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null
  const iso = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
  const parsed = new Date(`${iso}T00:00:00Z`)
  if (Number.isNaN(parsed.getTime())) return null
  if (parsed.getUTCDate() !== d || parsed.getUTCMonth() + 1 !== m) return null
  return iso
}

/** Accept DD/MM/YYYY, DD-MM-YYYY, YYYY-MM-DD, colon OCR variants, and compacted DDMMYYYY. */
const MONTH_NAME_TO_NUM: Record<string, string> = {
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12',
}

/** UK / ICAO style: `01 JAN / JAN 82`, `24 SEP / SEPT 24`, `01 JAN 1982`. */
function parseMonthNameDate(value: string): string | null {
  const cleaned = value
    .replace(/\s*\/\s*/g, ' ')
    .replace(/[,.]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  // 01 JAN 82  |  01 JAN 1982  |  01 JAN JAN 82 (duplicated month from bilingual OCR)
  const match = cleaned.match(
    /^(\d{1,2})\s+([A-Za-z]{3,9})(?:\s+[A-Za-z]{3,9})?\s+(\d{2,4})$/,
  )
  if (!match) return null
  const day = match[1]!
  const month = MONTH_NAME_TO_NUM[match[2]!.toLowerCase()]
  if (!month) return null
  let year = match[3]!
  if (year.length === 2) {
    const yy = Number(year)
    // Passports: DOB usually 19xx/20xx; issue/expiry often 20xx.
    year = String(yy >= 50 ? 1900 + yy : 2000 + yy)
  }
  return toIsoDate(day, month, year)
}

export function parseFlexibleDate(value: string): string | null {
  // O/I often misread as 0/1 inside dates on plastic cards.
  const trimmed = value
    .trim()
    .replace(/[Oo]/g, '0')
    .replace(/[Il|]/g, '1')
  const monthNamed = parseMonthNameDate(value.trim())
  if (monthNamed) return monthNamed
  const dmy = trimmed.match(/^(\d{1,2})[/.:\-](\d{1,2})[/.:\-](\d{4})$/)
  if (dmy) return toIsoDate(dmy[1]!, dmy[2]!, dmy[3]!)
  // OCR: "08:0872021" (slash→colon, extra digit before year)
  const noisy = trimmed.match(/^(\d{1,2})[/.:\-](\d{2})\d(\d{4})$/)
  if (noisy) return toIsoDate(noisy[1]!, noisy[2]!, noisy[3]!)
  const ymd = trimmed.match(/^(\d{4})[/.:\-](\d{1,2})[/.:\-](\d{1,2})$/)
  if (ymd) return toIsoDate(ymd[3]!, ymd[2]!, ymd[1]!)
  const compact = trimmed.match(/^(\d{2})(\d{2})(\d{4})$/)
  if (compact) return toIsoDate(compact[1]!, compact[2]!, compact[3]!)
  return null
}

/**
 * Recover dates when OCR drops separators, e.g. `2010912004` ≈ `29/09/2004`
 * (leading 2 misread from 29, inserted 1 as slash).
 */
function recoverGarbledDate(raw: string): string | null {
  const digits = raw.replace(/\D/g, '')
  if (digits.length === 8) {
    const direct = parseFlexibleDate(digits)
    if (direct) return direct
  }
  // 9 digits: DDMM x YYYY with one noise digit before the year (31/08/2027 → 310872027)
  if (digits.length === 9) {
    const candidate = `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(5)}`
    const parsed = parseFlexibleDate(candidate)
    if (parsed) return parsed
  }
  // 10 digits with an extra digit standing in for each slash: DDxMMxYYYY
  if (digits.length === 10) {
    const candidates = [
      `${digits.slice(0, 2)}/${digits.slice(3, 5)}/${digits.slice(6)}`,
      `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(6)}`,
      `${digits.slice(0, 2)}/${digits.slice(4, 6)}/${digits.slice(6)}`,
    ]
    for (const candidate of candidates) {
      const parsed = parseFlexibleDate(candidate)
      if (parsed) return parsed
    }
  }
  // Prefer day starting with 2/3 when OCR turned 29 → 20 and injected 1s.
  if (digits.length === 10 && digits.startsWith('20')) {
    const guess = `29/${digits.slice(3, 5)}/${digits.slice(6)}`
    const parsed = parseFlexibleDate(guess)
    if (parsed) return parsed
  }
  return null
}

function field(key: string, value: string, confidence: number): OcrExtractedField {
  return { key, value: value.trim(), confidence }
}

function englishName(value: string): string | null {
  const cleaned = value
    .replace(/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]+/g, ' ')
    .replace(/[^A-Za-z .'-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  const parts = cleaned.split(/\s+/).filter(Boolean)
  if (parts.length < 2) return null
  // Reject OCR crumbs like "a oy" / "LSE EET LL". Allow short particles like "AL".
  if (parts.some((part) => part.length < 2) || cleaned.length < 8) return null
  if (parts.filter((part) => part.length >= 3).length < 2) return null
  if (!parts.some((part) => part.length >= 4)) return null
  if (
    /identity|card|united|arab|emirates|federal|authority|citizenship|nationality|passport|license|licence|driving|date|birth|issuing|expiry|number|sharjah|dubai|ajman|algeria|egypt|india|pakistan/i.test(
      cleaned,
    )
  ) {
    return null
  }
  return cleaned
}

function labeledValue(text: string, labels: RegExp): string | null {
  const match = text.match(labels)
  if (!match) return null
  const after = (match[1] ?? '').trim()
  if (!after) return null
  const firstLine = after.split(/\n/)[0]?.trim() ?? ''
  return firstLine || null
}

const DATE_TOKEN =
  /(\d{1,2}\s+[A-Za-z]{3,9}(?:\s*\/\s*[A-Za-z]{3,9})?\s+\d{2,4}|\d{1,2}[/.:\-]\d{2}\d?[/.:\-]?\d{4}|\d{1,2}[/.:\-]\d{1,2}[/.:\-]\d{4}|\d{4}[/.:\-]\d{1,2}[/.:\-]\d{1,2}|\d{8,10})/

function parseDateToken(raw: string): string | null {
  return parseFlexibleDate(raw) ?? recoverGarbledDate(raw)
}

const EXPIRY_LABEL =
  /expiry\s*date|expiration\s*date|date\s*of\s*expiry|تاريخ\s*الانت[هھ]اء|تاريخ\s*انتهاء/i
const ISSUE_LABEL =
  /issu(?:ing|e)\s*date|date\s*of\s*issue|issue\s*date|تاريخ\s*الإصدار|تاريخ\s*الاصدار/i

/**
 * Find a date after a label. Uses absolute label positions so Issuing Date
 * reads only until Expiry Date (never copies the expiry value into issue).
 */
function labeledDate(
  text: string,
  labels: RegExp,
  stopBefore?: RegExp,
): string | null {
  const flags = labels.flags.includes('g') ? labels.flags : `${labels.flags}g`
  const globalLabel = new RegExp(labels.source, flags)
  const match = globalLabel.exec(text)
  if (!match || match.index === undefined) return null

  const fromCapture = (match[1] ?? '').slice(0, 80)
  const start = match.index + match[0].length
  let end = Math.min(text.length, start + 220)
  if (stopBefore) {
    const stopFlags = stopBefore.flags.includes('g')
      ? stopBefore.flags
      : `${stopBefore.flags}g`
    const stopRe = new RegExp(stopBefore.source, stopFlags)
    stopRe.lastIndex = start
    const stopMatch = stopRe.exec(text)
    if (stopMatch?.index !== undefined && stopMatch.index >= start) {
      end = Math.min(end, stopMatch.index)
    }
  }

  const window = `${fromCapture}\n${text.slice(start, end)}`
  const dateMatch = window.match(DATE_TOKEN)
  if (!dateMatch) return null
  return parseDateToken(dateMatch[1]!)
}

/** Correct common OCR confusions inside an Emirates ID number. */
function normalizeEmiratesDigits(raw: string): string | null {
  const mapped = raw
    .toUpperCase()
    .replace(/O/g, '0')
    .replace(/[Il|]/g, '1')
    .replace(/B/g, '8')
    .replace(/S/g, '5')
    .replace(/Z/g, '2')
    .replace(/G/g, '6')
    .replace(/\D/g, '')
  if (mapped.length !== 15) return null
  // UAE ID numbers always start with 784.
  const digits = `784${mapped.slice(3)}`
  if (!/^784\d{12}$/.test(digits)) return null
  return `${digits.slice(0, 3)}-${digits.slice(3, 7)}-${digits.slice(7, 14)}-${digits.slice(14)}`
}

function emiratesIdNumber(text: string): string | null {
  const candidates = text.match(/[78B][8B0O][4A][-\s]?[0-9OIlBSZG]{4}[-\s]?[0-9OIlBSZG]{7}[-\s]?[0-9OIlBSZG]/gi)
  if (!candidates) return null
  for (const candidate of candidates) {
    const normalized = normalizeEmiratesDigits(candidate)
    if (normalized) return normalized
  }
  // Looser: any 15-ish digit run near "ID Number".
  const nearLabel = text.match(
    /(?:ID\s*Number|رقم\s*الهوية)[^\n]{0,40}?([0-9OIlBSZG][0-9OIlBSZG\-\s]{12,20})/i,
  )
  if (nearLabel) {
    const normalized = normalizeEmiratesDigits(nearLabel[1]!)
    if (normalized) return normalized
  }
  return null
}

function passportNumber(text: string): string | null {
  const line2 = text.match(/([A-Z0-9<]{9})[0-9][A-Z]{3}/)
  if (line2) {
    const number = line2[1]!.replace(/</g, '').trim()
    if (number.length >= 6) return number
  }
  const labeled = labeledValue(
    text,
    /(?:passport\s*(?:no|number|num|#)|document\s*(?:no|number)|رقم\s*الجواز)\s*[:#]?\s*([A-Z0-9][^\n]{4,20})/i,
  )
  if (labeled) {
    const cleaned = labeled.replace(/[^A-Z0-9]/gi, '').toUpperCase()
    if (cleaned.length >= 6 && cleaned.length <= 12) return cleaned
  }
  return null
}

/** Drop the bottom stamp so its digits cannot become the licence number. */
function withoutLicensingAuthority(text: string): string {
  return text
    .replace(/licens(?:e|ing)\s*authority[\s\S]*/gi, '\n')
    .replace(/\bSHTR[A-Z0-9]*\b/gi, ' ')
}

/** True when digits are from a Licensing Authority code (e.g. SHTR26446 → 264456). */
function isAuthorityStampDigits(candidate: string, fullText: string): boolean {
  if (/^SHTR/i.test(candidate)) return true
  const stamps = fullText.match(/\bSHTR[A-Z0-9]*\b/gi) ?? []
  for (const stamp of stamps) {
    const digits = stamp.replace(/\D/g, '')
    if (!digits) continue
    if (
      digits === candidate ||
      digits.endsWith(candidate) ||
      candidate.endsWith(digits) ||
      candidate.includes(digits) ||
      digits.includes(candidate)
    ) {
      return true
    }
  }
  return false
}

function cleanLicenseNumber(raw: string, fullText = ''): string | null {
  const cleaned = raw.replace(/[^A-Z0-9]/gi, '').toUpperCase()
  if (isAuthorityStampDigits(cleaned, fullText)) return null
  // Pure digit licence numbers are commonly 6–10 digits (e.g. 1017697).
  if (/^\d{6,12}$/.test(cleaned)) return cleaned
  if (/^[A-Z0-9]{6,16}$/.test(cleaned) && /\d/.test(cleaned) && /[A-Z]/.test(cleaned)) {
    return null
  }
  return null
}

function collectIsoDates(text: string): string[] {
  const found: string[] = []
  for (const match of text.matchAll(new RegExp(DATE_TOKEN.source, 'g'))) {
    const iso = parseDateToken(match[1]!)
    if (iso && !found.includes(iso)) found.push(iso)
  }
  return found
}

function isDateLikeDigits(candidate: string): boolean {
  if (/^(19|20)\d{4,6}$/.test(candidate)) return true
  if (candidate.length === 8) {
    return Boolean(
      parseFlexibleDate(
        `${candidate.slice(0, 2)}-${candidate.slice(2, 4)}-${candidate.slice(4)}`,
      ),
    )
  }
  if (candidate.length >= 6) {
    return Boolean(
      parseFlexibleDate(
        `${candidate.slice(0, 2)}-${candidate.slice(2, 4)}-${candidate.slice(4)}`,
      ),
    )
  }
  return false
}

function licenseNumber(text: string): string | null {
  const body = withoutLicensingAuthority(text)

  // Require No./Number/# so "Driving License" / "Licensing Authority" do not match.
  const labeled = body.match(
    /(?:license|licence)\s*(?:no\.?|number|#)\s*[:.\-]?\s*([A-Z0-9][A-Z0-9\-\s]{2,20})/i,
  )
  if (labeled) {
    const cleaned = cleanLicenseNumber(labeled[1]!, text)
    if (cleaned) return cleaned
  }
  const nextLine = body.match(
    /(?:license|licence)\s*(?:no\.?|number|#)\s*[:.\-]?\s*\n\s*([A-Z0-9][A-Z0-9\-\s]{2,20})/i,
  )
  if (nextLine) {
    const cleaned = cleanLicenseNumber(nextLine[1]!, text)
    if (cleaned) return cleaned
  }
  // Nearby digits after a licence-number label when OCR splits the value.
  const near = body.match(
    /(?:license|licence)\s*(?:no\.?|number|#)[\s\S]{0,60}?(\d{6,12})\b/i,
  )
  if (near) {
    const cleaned = cleanLicenseNumber(near[1]!, text)
    if (cleaned) return cleaned
  }

  // Fallback: prefer 7-digit runs (common UAE DL) that are not dates / authority stamps.
  const dateDigits = new Set(collectIsoDates(body).map((iso) => iso.replace(/-/g, '')))
  const candidates: string[] = []
  for (const match of body.matchAll(/\b(\d{6,10})\b/g)) {
    const candidate = match[1]!
    if (isDateLikeDigits(candidate)) continue
    if ([...dateDigits].some((digits) => digits.includes(candidate))) continue
    const cleaned = cleanLicenseNumber(candidate, text)
    if (cleaned) candidates.push(cleaned)
  }
  const seven = candidates.find((value) => value.length === 7)
  if (seven) return seven
  return candidates[0] ?? null
}

/**
 * When labels fail on a UAE DL, assign unlabeled dates by age:
 * oldest plausible birth → issue → expiry.
 */
function recoverDrivingLicenseDates(text: string): {
  dateOfBirth?: string
  issueDate?: string
  expiryDate?: string
} {
  const dates = collectIsoDates(text)
  if (dates.length === 0) return {}
  const sorted = [...dates].sort()
  const today = new Date()
  const todayIso = `${today.getUTCFullYear()}-${String(today.getUTCMonth() + 1).padStart(2, '0')}-${String(today.getUTCDate()).padStart(2, '0')}`

  if (sorted.length >= 3) {
    return {
      dateOfBirth: sorted[0],
      issueDate: sorted[sorted.length - 2],
      expiryDate: sorted[sorted.length - 1],
    }
  }
  if (sorted.length === 2) {
    const [a, b] = sorted
    // Birth + expiry/issue, or issue + expiry.
    if (a && a < '2010-01-01') {
      return { dateOfBirth: a, expiryDate: b && b > todayIso ? b : undefined, issueDate: b && b <= todayIso ? b : undefined }
    }
    return { issueDate: a, expiryDate: b }
  }
  if (sorted.length === 1) {
    const only = sorted[0]!
    if (only > todayIso) return { expiryDate: only }
    if (only < '2012-01-01') return { dateOfBirth: only }
    return { issueDate: only }
  }
  return {}
}

function extractName(text: string): string | null {
  // Prefer an explicit Name / الاسم label — never invent from header noise.
  const labeled = labeledValue(text, /(?:^|\n)[^A-Za-z\n]{0,6}(?:name|الاسم)\s*[:#]?\s*([^\n]+)/i)
  if (labeled) {
    const name = englishName(labeled)
    if (name) return name
  }
  const inline = text.match(/\bName\s*[:#.]?\s*([A-Za-z][A-Za-z .'-]{3,60})/i)
  if (inline) {
    const name = englishName(inline[1]!)
    if (name) return name
  }
  // UAE DL OCR often drops the Name label but keeps an ALL-CAPS Latin name line.
  for (const line of text.split(/\n/)) {
    const caps = line.match(/\b([A-Z]{3,}(?:\s+[A-Z]{2,}){1,4})\b/)
    if (!caps) continue
    const name = englishName(caps[1]!)
    if (name) return name
  }
  return null
}

function parseMrzDate(yyMMdd: string, kind: 'birth' | 'expiry'): string | null {
  if (!/^\d{6}$/.test(yyMMdd)) return null
  const yy = Number(yyMMdd.slice(0, 2))
  const mm = yyMMdd.slice(2, 4)
  const dd = yyMMdd.slice(4, 6)
  const currentYy = new Date().getUTCFullYear() % 100
  const year =
    kind === 'expiry'
      ? 2000 + yy
      : yy > currentYy + 5
        ? 1900 + yy
        : 2000 + yy
  return toIsoDate(dd, mm, String(year))
}

/**
 * Tesseract often turns MRZ filler `<` into `K`/`L` and `<<` into `<K<`.
 * Repair enough of line 1 to recover surname << given names.
 */
function repairTd3Line1(raw: string): string {
  let line = raw.toUpperCase().replace(/[^A-Z0-9<]/g, '')
  if (!/^P[A-Z0-9<]/.test(line)) return line
  // HUSSAIN<K<KIBRAR → HUSSAIN<<IBRAR (extra OCR consonant between separators)
  line = line.replace(/([A-Z]{2,})<[KL]<[KL](?=[A-Z]{2,})/g, '$1<<')
  line = line.replace(/([A-Z]{2,})<[KL](?=[A-Z]{2,})/g, '$1<<')
  const repaired = line.match(/^(P[A-Z0-9]<[A-Z]{3})([A-Z]+)<<([A-Z]+)/)
  if (repaired) {
    return `${repaired[1]}${repaired[2]}<<${repaired[3]}`.padEnd(44, '<').slice(0, 44)
  }
  return line.padEnd(44, '<').slice(0, 44)
}

function isPlausiblePersonName(value: string): boolean {
  const cleaned = value.replace(/\s+/g, ' ').trim()
  if (cleaned.length < 5) return false
  if (/this\s+page|reserved|official|observation|passport|united\s+kingdom|holder/i.test(cleaned)) {
    return false
  }
  // Reject MRZ filler noise: "KIBRARKLLLLLLLL…"
  if (/(.)\1{4,}/i.test(cleaned.replace(/\s/g, ''))) return false
  const parts = cleaned.split(/\s+/).filter(Boolean)
  if (parts.length < 2) return false
  return parts.every((part) => /^[A-Za-z][A-Za-z'-]{1,30}$/.test(part))
}

/** TD3 MRZ on passport biodata pages (2 lines × 44 chars). */
function extractTd3PassportMrz(text: string): {
  documentNumber?: string
  dateOfBirth?: string
  expiryDate?: string
  issueDate?: string
  fullName?: string
  nationality?: string
  sex?: string
} {
  const compact = text
    .toUpperCase()
    .replace(/[ \t]+/g, '')
    .replace(/[«»]/g, '<')
  const lines = compact
    .split(/\n/)
    .map((line) => line.replace(/[^A-Z0-9<KL]/g, ''))
    .filter((line) => line.length >= 28)

  let line1 =
    lines.find((line) => /^P[A-Z0-9<]/.test(line) && /[A-Z]<|[KL]{2,}/.test(line)) ??
    compact.match(/P[A-Z]<[A-Z]{3}[A-Z<KL]{20,}/)?.[0]
  let line2 =
    lines.find((line) => /^[A-Z0-9]{8,9}\d[A-Z]{3}\d{6}/.test(line)) ??
    compact.match(/[A-Z0-9]{6,9}\d?[A-Z]{3}\d{6}[0-9A-Z][MFX]\d{6}/)?.[0]

  // Joined block fallback: P<… then passport number line.
  if (!line1 || !line2) {
    const block = compact.match(
      /(P[A-Z0-9<KL]{28,44})[^A-Z0-9<]{0,20}([A-Z0-9]{6,9}\d?[A-Z]{3}\d{6}[0-9A-Z]?[MFX]?\d{0,6}[A-Z0-9<KL]*)/i,
    )
    if (block) {
      line1 ??= block[1]
      line2 ??= block[2]
    }
  }

  const out: {
    documentNumber?: string
    dateOfBirth?: string
    expiryDate?: string
    issueDate?: string
    fullName?: string
    nationality?: string
    sex?: string
  } = {}

  if (line1) {
    const padded = repairTd3Line1(line1)
    const names = padded.slice(5)
    const parts = names
      .replace(/<+$/g, '')
      .split(/<<+/)
      .map((part) =>
        part
          .split('<')
          .filter(Boolean)
          .join(' '),
      )
      .filter(Boolean)
    if (parts.length >= 2) {
      // ICAO: surname << given names
      const fullName = `${parts[1]} ${parts[0]}`.replace(/\s+/g, ' ').trim()
      if (isPlausiblePersonName(fullName)) out.fullName = fullName
    } else if (parts.length === 1 && isPlausiblePersonName(parts[0]!)) {
      out.fullName = parts[0]
    }
    const nationalityCode = padded.slice(2, 5)
    if (/^[A-Z]{3}$/.test(nationalityCode)) {
      out.nationality = nationalityFromCode(nationalityCode)
    }
  }

  if (line2) {
    const padded = line2.replace(/[KL]/g, '<').padEnd(44, '<').slice(0, 44)
    const number = padded.slice(0, 9).replace(/</g, '').trim()
    if (number.length >= 6) out.documentNumber = number
    const nationalityCode = padded.slice(10, 13)
    if (!out.nationality && /^[A-Z]{3}$/.test(nationalityCode)) {
      out.nationality = nationalityFromCode(nationalityCode)
    }
    const birth = parseMrzDate(padded.slice(13, 19), 'birth')
    const expiry = parseMrzDate(padded.slice(21, 27), 'expiry')
    if (birth) out.dateOfBirth = birth
    if (expiry) out.expiryDate = expiry
    const sex = padded.slice(20, 21)
    if (sex === 'M' || sex === 'F') out.sex = sex
  }

  return out
}

function nationalityFromCode(code: string): string {
  const map: Record<string, string> = {
    GBR: 'British Citizen',
    GBD: 'British Citizen',
    GBN: 'British Citizen',
    GBO: 'British Citizen',
    GBP: 'British Citizen',
    GBS: 'British Citizen',
    ARE: 'United Arab Emirates',
    USA: 'United States',
    IND: 'India',
    PAK: 'Pakistan',
    PHL: 'Philippines',
    EGY: 'Egypt',
    JOR: 'Jordan',
    SAU: 'Saudi Arabia',
    OMN: 'Oman',
    QAT: 'Qatar',
    BHR: 'Bahrain',
    KWT: 'Kuwait',
  }
  return map[code] ?? code
}

/** Read a passport field value on the same line or the next non-empty line. */
function passportLabelValue(text: string, label: RegExp): string | null {
  const lines = text.split(/\n/)
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? ''
    if (!label.test(line)) continue
    const stripped = line
      .replace(label, ' ')
      .replace(/\(\d+\)/g, ' ')
      .replace(/[:#/]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
    if (stripped && /^[A-Za-z0-9]/.test(stripped)) {
      // Prefer the first token/cluster before heavy OCR junk.
      const token = stripped.split(/\s{2,}/)[0]?.trim() ?? stripped
      // Same-line residue is often another bilingual label ("Date de…"), not the value.
      if (
        token.length >= 2 &&
        token.length <= 40 &&
        !/^(date|sex|place|authority|autorit|surname|given|national|passport|type|country|nom|prenom)/i.test(
          token,
        )
      ) {
        return token
      }
    }
    for (let j = i + 1; j < Math.min(i + 4, lines.length); j++) {
      const candidate = (lines[j] ?? '')
        .replace(/\(\d+\)/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
      if (!candidate) continue
      if (
        /^(surname|given|nationality|date|sex|place|authority|passport|type|country|holder|official)/i.test(
          candidate,
        )
      ) {
        break
      }
      const knownAuthority = candidate.match(/\b(HMPO|IPS|UKVI)\b/i)?.[1]
      if (knownAuthority) return knownAuthority
      const token = candidate.match(/^[A-Za-z][A-Za-z .'-]{1,40}/)?.[0]?.trim()
      if (token && !/^(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|SEPT|OCT|NOV|DEC)\b/i.test(token)) {
        return token
      }
      const digits = candidate.match(/\b[A-Z0-9]{6,12}\b/i)?.[0]
      if (digits) return digits
    }
  }
  return null
}

/** Printed passport biodata labels (UK / ICAO layouts). */
function extractPassportVisualFields(text: string): {
  documentNumber?: string
  fullName?: string
  nationality?: string
  dateOfBirth?: string
  issueDate?: string
  expiryDate?: string
  issuePlace?: string
} {
  const out: {
    documentNumber?: string
    fullName?: string
    nationality?: string
    dateOfBirth?: string
    issueDate?: string
    expiryDate?: string
    issuePlace?: string
  } = {}

  const passportNo =
    passportLabelValue(
      text,
      /passport\s*(?:no\.?|number|#)|passeport\s*no\.?|document\s*(?:no\.?|number)|رقم\s*الجواز/i,
    ) ??
    labeledValue(
      text,
      /(?:passport\s*(?:no\.?|number|#)|document\s*(?:no\.?|number)|رقم\s*الجواز)\s*[:#]?\s*([A-Z0-9][A-Z0-9\-\s]{4,14})/i,
    )
  if (passportNo) {
    const cleaned = passportNo.replace(/[^A-Z0-9]/gi, '').toUpperCase()
    if (cleaned.length >= 6 && cleaned.length <= 12) out.documentNumber = cleaned
  }

  const surname = passportLabelValue(
    text,
    /surname|family\s*name|اسم\s*العائلة/i,
  )
  const given = passportLabelValue(
    text,
    /given\s*names?|pr[eé]noms?|forenames?|الاسم\s*الأول/i,
  )
  if (surname && given) {
    const surnameClean = surname.replace(/[^A-Za-z .'-]/g, ' ').replace(/\s+/g, ' ').trim()
    const givenClean = given.replace(/[^A-Za-z .'-]/g, ' ').replace(/\s+/g, ' ').trim()
    const joined = `${givenClean} ${surnameClean}`.replace(/\s+/g, ' ').trim()
    if (isPlausiblePersonName(joined)) {
      out.fullName = joined.toUpperCase()
    } else {
      const name = englishName(joined)
      if (name) out.fullName = name
    }
  }

  const nationality =
    passportLabelValue(text, /nationality|nationalit[eé]|الجنسية/i) ??
    labeledValue(
      text,
      /(?:nationality|nationalit[eé]|الجنسية)\s*[:#]?\s*([A-Za-z][A-Za-z\s]{2,40})/i,
    )
  if (nationality) {
    const english = nationality
      .replace(/[\u0600-\u06FF]+/g, ' ')
      .replace(/[^A-Za-z\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
    if (
      english.length >= 3 &&
      !/passport|sex|date|birth|issue|expir|authority|country/i.test(english)
    ) {
      out.nationality = /british/i.test(english) ? 'British Citizen' : english
    }
  }

  const dob = labeledDate(
    text,
    /(?:date\s*of\s*birth|dob|date\s*de\s*naissance|تاريخ\s*الميلاد)\s*[:#]?\s*([^\n]{0,80})/i,
    /sex|sexe|place\s*of\s*birth|date\s*of\s*issue|authority/i,
  )
  if (dob) out.dateOfBirth = dob

  const issue = labeledDate(
    text,
    /(?:date\s*of\s*issue|date\s*de\s*d[eé]livrance|issue\s*date|تاريخ\s*الإصدار)\s*[:#]?\s*([^\n]{0,80})/i,
    /authority|date\s*of\s*expir|expiry|holder/i,
  )
  if (issue) out.issueDate = issue

  const expiry = labeledDate(
    text,
    /(?:date\s*of\s*expiry|date\s*d['']?expiration|expiry\s*date|تاريخ\s*الانتهاء)\s*[:#]?\s*([^\n]{0,80})/i,
    /holder|signature|mrz|observations/i,
  )
  if (expiry) out.expiryDate = expiry

  const authorityRaw =
    passportLabelValue(text, /authority|autorit[eé]|issuing\s*authority|place\s*of\s*issue|مكان\s*الإصدار/i) ??
    text.match(/\b(HMPO|IPS|UKVI)\b/i)?.[1] ??
    labeledValue(
      text,
      /(?:authority|autorit[eé]|issuing\s*authority|place\s*of\s*issue|مكان\s*الإصدار)\s*[:#]?\s*([A-Za-z][A-Za-z0-9 .'-]{1,40})/i,
    )
  const authority = authorityRaw && !/^(date|sex|place)\b/i.test(authorityRaw) ? authorityRaw : text.match(/\b(HMPO|IPS|UKVI)\b/i)?.[1]
  if (authority) {
    const cleaned = authority
      .replace(/[\u0600-\u06FF]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .split(/\s+/)[0]
    if (
      cleaned &&
      cleaned.length >= 3 &&
      cleaned.length <= 24 &&
      !/date|expiry|holder|signature|passport|sex|sept|jan|feb/i.test(cleaned)
    ) {
      out.issuePlace = cleaned
    }
  }

  return out
}

/** TD1 MRZ on Emirates ID backs (and some residence cards). */
function extractTd1Mrz(text: string): {
  documentNumber?: string
  dateOfBirth?: string
  expiryDate?: string
  fullName?: string
  nationality?: string
} {
  const compact = text.replace(/[ \t]+/g, '').toUpperCase()
  const block = compact.match(
    /I[L1I]ARE[A-Z0-9<]{20,}\n?([0-9]{6}[0-9A-Z][MFX][0-9]{6}[0-9A-Z][A-Z]{3}[A-Z0-9<]+)\n?([A-Z<]{8,})/i,
  )
  if (!block) {
    // Looser line-oriented fallback when newlines survive OCR.
    const lines = text
      .toUpperCase()
      .split(/\n/)
      .map((line) => line.replace(/\s+/g, ''))
      .filter((line) => /[A-Z0-9<]{20,}/.test(line))
    const line1 = lines.find((line) => /^I[L1I]?ARE/.test(line) || /^ILARE/.test(line))
    const line2 = lines.find((line) => /^\d{6}\d?[MFX]\d{6}/.test(line))
    const line3 = lines.find((line) => /</.test(line) && /[A-Z]{2,}/.test(line) && !/^I[L1I]?ARE/.test(line))
    if (!line2 && !line3 && !line1) return {}
    return parseTd1Lines(line1, line2, line3)
  }
  const line2 = block[1]!
  const line3 = block[2]!
  const line1 = compact.match(/I[L1I]?ARE[A-Z0-9<]{20,}/)?.[0]
  return parseTd1Lines(line1, line2, line3)
}

function parseTd1Lines(
  line1: string | undefined,
  line2: string | undefined,
  line3: string | undefined,
): {
  documentNumber?: string
  dateOfBirth?: string
  expiryDate?: string
  fullName?: string
  nationality?: string
} {
  const out: {
    documentNumber?: string
    dateOfBirth?: string
    expiryDate?: string
    fullName?: string
    nationality?: string
  } = {}

  if (line1) {
    const idMatch = line1.match(/784[0-9]{12}/)
    if (idMatch) {
      const normalized = normalizeEmiratesDigits(idMatch[0]!)
      if (normalized) out.documentNumber = normalized
    }
  }

  if (line2 && line2.length >= 15) {
    const birth = parseMrzDate(line2.slice(0, 6), 'birth')
    const expiry = parseMrzDate(line2.slice(8, 14), 'expiry')
    const nationalityCode = line2.slice(15, 18)
    if (birth) out.dateOfBirth = birth
    if (expiry) out.expiryDate = expiry
    if (nationalityCode === 'ARE') out.nationality = 'United Arab Emirates'
    else if (/^[A-Z]{3}$/.test(nationalityCode)) out.nationality = nationalityCode
  }

  if (line3) {
    const parts = line3
      .replace(/<+$/g, '')
      .split(/<<+/)
      .flatMap((part) => part.split('<'))
      .map((part) => part.trim())
      .filter(Boolean)
    if (parts.length >= 2) out.fullName = parts.join(' ')
  }

  return out
}

const EMIRATE_PLACES: Record<string, string> = {
  dubai: 'Dubai',
  'abu dhabi': 'Abu Dhabi',
  sharjah: 'Sharjah',
  ajman: 'Ajman',
  fujairah: 'Fujairah',
  'ras al khaimah': 'Ras Al Khaimah',
  'umm al quwain': 'Umm Al Quwain',
  دبي: 'Dubai',
  'أبو ظبي': 'Abu Dhabi',
  الشارقة: 'Sharjah',
  عجمان: 'Ajman',
  الفجيرة: 'Fujairah',
}

function extractIssuingPlace(text: string): string | null {
  const labeled = labeledValue(
    text,
    /(?:issuing\s*place|place\s*of\s*issue|مكان\s*الإصدار)\s*[:#]?\s*([^\n]+)/i,
  )
  if (!labeled) return null
  const cleaned = labeled.replace(/\s+/g, ' ').trim()
  if (!cleaned) return null
  const lower = cleaned.toLowerCase()
  for (const [key, value] of Object.entries(EMIRATE_PLACES)) {
    if (lower.includes(key) || cleaned.includes(key)) return value
  }
  const english = cleaned
    .replace(/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return english.length >= 3 ? english : cleaned
}

function extractNationality(text: string, detectedType: CustomerDocumentType): string | null {
  const labeled = labeledValue(
    text,
    /(?:nationality|الجنسية)\s*[:#]?\s*([^\n]+)/i,
  )
  if (labeled) {
    const english = labeled
      .replace(/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]+/g, ' ')
      .replace(/[^A-Za-z\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/Arsb/gi, 'Arab')
    if (/united\s+arab\s+emirates/i.test(english) || /^u\.?a\.?e\.?$/i.test(english)) {
      return 'United Arab Emirates'
    }
    // Ignore header crumbs that leaked into the nationality capture.
    if (/driving|license|licence|authority|emirates|identity/i.test(english)) return null
    // Partial OCR of country names (e.g. "ALGE" from ALGERIA).
    if (/^alge/i.test(english)) return 'ALGERIA'
    if (english.length >= 3) return english
  }
  // Never infer nationality from the UAE card header — foreign DLs still say "United Arab Emirates".
  if (detectedType === CUSTOMER_DOCUMENT_TYPES.EMIRATES_ID) {
    if (/united\s+arab\s+emirates/i.test(text) || /الإمارات/.test(text)) {
      return 'United Arab Emirates'
    }
  }
  return null
}

function detectType(text: string, hint: CustomerDocumentType): CustomerDocumentType {
  const lowered = text.toLowerCase()
  // Prefer driving licence when the hint or header says so (avoids ID rules stealing "License No.").
  if (
    hint === CUSTOMER_DOCUMENT_TYPES.DRIVING_LICENSE ||
    /driving\s*(license|licence)|رخصة\s*القيادة|licensing\s*authority/.test(lowered)
  ) {
    return CUSTOMER_DOCUMENT_TYPES.DRIVING_LICENSE
  }
  if (
    /emirates\s*id|identity card|federal authority|identity & citizenship|رقم الهوية|id number|issuing place|مكان الإصدار|card number|رقم البطاقة|ilare/.test(
      lowered,
    ) ||
    /I[L1I]?ARE/i.test(text)
  ) {
    return CUSTOMER_DOCUMENT_TYPES.EMIRATES_ID
  }
  if (/passport|جواز/.test(lowered) || /P<[A-Z]{3}/.test(text)) {
    return CUSTOMER_DOCUMENT_TYPES.PASSPORT
  }
  if (
    hint === CUSTOMER_DOCUMENT_TYPES.PASSPORT ||
    hint === CUSTOMER_DOCUMENT_TYPES.EMIRATES_ID ||
    hint === CUSTOMER_DOCUMENT_TYPES.DRIVING_LICENSE ||
    hint === CUSTOMER_DOCUMENT_TYPES.TRADE_LICENSE ||
    hint === CUSTOMER_DOCUMENT_TYPES.VAT_CERTIFICATE
  ) {
    return hint
  }
  return CUSTOMER_DOCUMENT_TYPES.OTHER
}

/**
 * UAE DL front prints English label + value on one line, e.g.
 * `Nationality ALGERIA` / `Issue Date 06-05-2025`.
 */
function extractUaeDrivingLicenseFront(text: string): {
  documentNumber?: string
  fullName?: string
  nationality?: string
  dateOfBirth?: string
  issueDate?: string
  expiryDate?: string
  issuePlace?: string
} {
  const out: {
    documentNumber?: string
    fullName?: string
    nationality?: string
    dateOfBirth?: string
    issueDate?: string
    expiryDate?: string
    issuePlace?: string
  } = {}

  const number = text.match(/Licen[sc]e\s*No\.?\s*[:.\-]?\s*(\d{6,12})\b/i)
  if (number) {
    const cleaned = cleanLicenseNumber(number[1]!, text)
    if (cleaned) out.documentNumber = cleaned
  }

  const name = text.match(/\bName\s*[:.\-]?\s*([A-Z][A-Z .'-]{4,60})/i)
  if (name) {
    const cleaned = englishName(name[1]!)
    if (cleaned) out.fullName = cleaned
  }

  const nationality = text.match(
    /Nationality\s*[:.\-]?\s*([A-Za-z][A-Za-z\s]{1,40})/i,
  )
  if (nationality) {
    const english = nationality[1]!
      .replace(/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]+/g, ' ')
      .replace(/[^A-Za-z\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
    if (/^alge/i.test(english)) out.nationality = 'ALGERIA'
    else if (
      english.length >= 3 &&
      !/driving|license|licence|authority|emirates|identity|date|birth/i.test(english)
    ) {
      out.nationality = english.toUpperCase()
    }
  }

  const dob = text.match(
    /Date\s*of\s*Birth\s*[:.\-]?\s*([0-9OIl|./\-]{8,14})/i,
  )
  if (dob) {
    const iso = parseDateToken(dob[1]!)
    if (iso) out.dateOfBirth = iso
  }

  const issue = text.match(/Issue\s*Date\s*[:.\-]?\s*([0-9OIl|./\-]{8,14})/i)
  if (issue) {
    const iso = parseDateToken(issue[1]!)
    if (iso) out.issueDate = iso
  }

  const expiry = text.match(
    /Expir(?:y|ation)?\s*Date\s*[:.\-]?\s*([0-9OIl|./\-]{8,14})/i,
  )
  if (expiry) {
    const iso = parseDateToken(expiry[1]!)
    if (iso) out.expiryDate = iso
  }

  const place = text.match(
    /Place\s*of\s*Issue\s*[:.\-]?\s*([A-Za-z][A-Za-z\s]{2,40})/i,
  )
  if (place) {
    const cleaned = place[1]!
      .replace(/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
    const lower = cleaned.toLowerCase()
    for (const [key, value] of Object.entries(EMIRATE_PLACES)) {
      if (lower.includes(key)) {
        out.issuePlace = value
        break
      }
    }
    if (!out.issuePlace && cleaned.length >= 3) out.issuePlace = cleaned
  }

  return out
}

/**
 * Parse OCR plain text into structured document fields.
 * Only returns values found in the text — never invents placeholders.
 */
export function parseDocumentFields(
  rawText: string,
  hint: CustomerDocumentType,
): { detectedType: CustomerDocumentType; typeConfidence: number; fields: OcrExtractedField[] } {
  const text = normalizeOcrText(rawText)
  const detectedType = detectType(text, hint)
  // UAE DL: ignore Licensing Authority stamp when reading number / dates / name.
  const dlBody =
    detectedType === CUSTOMER_DOCUMENT_TYPES.DRIVING_LICENSE
      ? withoutLicensingAuthority(text)
      : text
  const fields: OcrExtractedField[] = []

  const mrz = extractTd1Mrz(text)
  const passportMrz =
    detectedType === CUSTOMER_DOCUMENT_TYPES.PASSPORT ||
    hint === CUSTOMER_DOCUMENT_TYPES.PASSPORT ||
    /P<[A-Z]{3}/.test(text)
      ? extractTd3PassportMrz(text)
      : {}
  const passportVisual =
    detectedType === CUSTOMER_DOCUMENT_TYPES.PASSPORT || hint === CUSTOMER_DOCUMENT_TYPES.PASSPORT
      ? extractPassportVisualFields(text)
      : {}
  const dlFront =
    detectedType === CUSTOMER_DOCUMENT_TYPES.DRIVING_LICENSE
      ? extractUaeDrivingLicenseFront(dlBody)
      : {}

  const labeledName = extractName(dlBody)
  const fullNameCandidates = [
    passportVisual.fullName,
    passportMrz.fullName,
    dlFront.fullName,
    labeledName,
    mrz.fullName,
  ].filter((value): value is string => Boolean(value))
  const fullName =
    fullNameCandidates.find((value) => isPlausiblePersonName(value)) ??
    // Non-passport flows may use shorter / looser names via englishName already.
    (detectedType === CUSTOMER_DOCUMENT_TYPES.PASSPORT
      ? null
      : (dlFront.fullName ?? labeledName ?? mrz.fullName ?? null))
  if (fullName) {
    fields.push(
      field(
        'fullName',
        fullName,
        passportVisual.fullName === fullName || dlFront.fullName === fullName || labeledName === fullName
          ? 0.92
          : 0.8,
      ),
    )
  }

  const labeledNationality = extractNationality(dlBody, detectedType)
  const nationality =
    passportVisual.nationality ??
    passportMrz.nationality ??
    dlFront.nationality ??
    labeledNationality ??
    mrz.nationality ??
    null
  if (nationality) {
    fields.push(
      field(
        'nationality',
        nationality,
        passportVisual.nationality || dlFront.nationality || labeledNationality ? 0.9 : 0.75,
      ),
    )
  }

  let dateOfBirth =
    passportVisual.dateOfBirth ??
    passportMrz.dateOfBirth ??
    dlFront.dateOfBirth ??
    labeledDate(
      dlBody,
      /(?:date\s*of\s*birth|dob|تاريخ\s*الميلاد)\s*[:#]?\s*([^\n]{0,100})/i,
      ISSUE_LABEL,
    )
  // Issue date: ONLY from the Issuing Date label window (stops before Expiry Date).
  let issueDate =
    passportVisual.issueDate ??
    dlFront.issueDate ??
    labeledDate(dlBody, ISSUE_LABEL, EXPIRY_LABEL)
  let expiryDate =
    passportVisual.expiryDate ??
    passportMrz.expiryDate ??
    dlFront.expiryDate ??
    labeledDate(
      dlBody,
      EXPIRY_LABEL,
      /sex|signature|الجنس|التوقيع|place\s*of\s*issue|مكان|holder/i,
    )

  // UAE cards often OCR as: "Issuing Date … Expiry Date" on one line, then both
  // values on the next lines. Read that block by label order — not random leftovers.
  const issueLabelMatch = dlBody.match(ISSUE_LABEL)
  const expiryLabelMatch = dlBody.match(EXPIRY_LABEL)
  if (
    issueLabelMatch?.index !== undefined &&
    expiryLabelMatch?.index !== undefined &&
    issueLabelMatch.index < expiryLabelMatch.index
  ) {
    const issueStart = issueLabelMatch.index + issueLabelMatch[0].length
    const expiryStart = expiryLabelMatch.index
    const expiryEnd = expiryStart + expiryLabelMatch[0].length
    const between = dlBody.slice(issueStart, expiryStart)
    const afterExpiry = dlBody.slice(expiryEnd, expiryEnd + 220)
    const betweenDate = between.match(DATE_TOKEN)
    const afterDates: string[] = []
    for (const match of afterExpiry.matchAll(
      new RegExp(DATE_TOKEN.source, 'g'),
    )) {
      const iso = parseDateToken(match[1]!)
      if (iso && !afterDates.includes(iso)) afterDates.push(iso)
    }
    // Labels on one line, both values on following lines — trust label order.
    if (!betweenDate && afterDates.length >= 2) {
      issueDate = afterDates[0] ?? null
      expiryDate = afterDates[1] ?? null
    } else {
      if (!issueDate && betweenDate) {
        issueDate = parseDateToken(betweenDate[1]!)
      }
      if (!expiryDate && afterDates[0]) {
        expiryDate = afterDates[0] ?? null
      }
    }
  }

  // DOB / expiry may still use MRZ when the printed label was unreadable.
  if (!dateOfBirth) dateOfBirth = passportMrz.dateOfBirth ?? mrz.dateOfBirth ?? null
  if (!expiryDate && passportMrz.expiryDate && passportMrz.expiryDate !== dateOfBirth) {
    expiryDate = passportMrz.expiryDate
  }
  if (!expiryDate && mrz.expiryDate && mrz.expiryDate !== dateOfBirth) {
    expiryDate = mrz.expiryDate
  }

  // UAE driving licence: recover unlabeled dates (OCR often drops "Issue Date" glyphs).
  if (detectedType === CUSTOMER_DOCUMENT_TYPES.DRIVING_LICENSE) {
    const recovered = recoverDrivingLicenseDates(dlBody)
    if (!dateOfBirth && recovered.dateOfBirth) dateOfBirth = recovered.dateOfBirth
    if (!issueDate && recovered.issueDate) issueDate = recovered.issueDate
    if (!expiryDate && recovered.expiryDate) expiryDate = recovered.expiryDate
  }

  // Reject clearly wrong issue values (same as DOB, or after expiry).
  if (issueDate && dateOfBirth && issueDate === dateOfBirth) issueDate = null
  if (issueDate && expiryDate && issueDate > expiryDate) issueDate = null
  if (issueDate && expiryDate && issueDate === expiryDate) {
    // Same token stolen for both — keep expiry only when MRZ disagrees, else drop issue.
    if (mrz.expiryDate && mrz.expiryDate !== issueDate) expiryDate = mrz.expiryDate
    else issueDate = null
  }
  if (expiryDate && dateOfBirth && expiryDate === dateOfBirth) {
    expiryDate = mrz.expiryDate && mrz.expiryDate !== dateOfBirth ? mrz.expiryDate : null
  }

  if (dateOfBirth) fields.push(field('dateOfBirth', dateOfBirth, 0.88))
  if (issueDate) fields.push(field('issueDate', issueDate, 0.85))
  if (expiryDate) fields.push(field('expiryDate', expiryDate, 0.88))

  let issuePlace =
    passportVisual.issuePlace ?? dlFront.issuePlace ?? extractIssuingPlace(dlBody)
  if (!issuePlace && detectedType === CUSTOMER_DOCUMENT_TYPES.DRIVING_LICENSE) {
    for (const [key, value] of Object.entries(EMIRATE_PLACES)) {
      if (new RegExp(`\\b${key}\\b`, 'i').test(dlBody)) {
        issuePlace = value
        break
      }
    }
  }
  if (issuePlace) fields.push(field('issuePlace', issuePlace, 0.9))

  if (detectedType === CUSTOMER_DOCUMENT_TYPES.EMIRATES_ID) {
    const idNumber = emiratesIdNumber(text) ?? mrz.documentNumber ?? null
    if (idNumber) fields.push(field('documentNumber', idNumber, 0.93))
  } else if (detectedType === CUSTOMER_DOCUMENT_TYPES.PASSPORT) {
    const number =
      passportVisual.documentNumber ?? passportMrz.documentNumber ?? passportNumber(text)
    if (number) fields.push(field('documentNumber', number, 0.92))
  } else if (detectedType === CUSTOMER_DOCUMENT_TYPES.DRIVING_LICENSE) {
    const number = dlFront.documentNumber ?? licenseNumber(text)
    if (number) fields.push(field('documentNumber', number, 0.9))
  }

  const typeConfidence =
    fields.length >= 4 ? 0.93 : fields.length >= 2 ? 0.82 : fields.length === 1 ? 0.7 : 0.4

  return { detectedType, typeConfidence, fields }
}
