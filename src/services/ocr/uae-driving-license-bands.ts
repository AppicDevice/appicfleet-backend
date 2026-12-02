import {
  parseDocumentFields,
  parseFlexibleDate,
} from './document-field-parser.js'
import { CUSTOMER_DOCUMENT_TYPES } from '../../constants/customers.js'
import type { OcrExtractedField } from './ocr-provider.js'
import {
  preprocessLicenseBand,
  UAE_DL_FIELD_BANDS,
  type LicenseBandKey,
} from './ocr-image-preprocess.js'

function field(key: string, value: string, confidence: number): OcrExtractedField {
  return { key, value: value.trim(), confidence }
}

function stripLabels(raw: string): string {
  return raw
    .replace(
      /license\s*no\.?|licence\s*no\.?|name|nationality|date\s*of\s*birth|issue\s*date|expir(?:y|ation)?\s*date|place\s*of\s*issue/gi,
      ' ',
    )
    .replace(/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function parseBandValue(key: LicenseBandKey, raw: string): string | null {
  const text = stripLabels(raw)
  if (!text) return null

  if (key === 'documentNumber') {
    const match = text.match(/\b(\d{6,12})\b/)
    if (!match) return null
    const value = match[1]!
    // Reject Licensing Authority stamp fragments.
    if (/^2644/.test(value) || /^SHTR/i.test(value)) return null
    return value
  }

  if (key === 'dateOfBirth' || key === 'issueDate' || key === 'expiryDate') {
    const normalized = text.replace(/[Oo]/g, '0').replace(/[Il|]/g, '1')
    const token =
      normalized.match(/\d{1,2}[-./]\d{1,2}[-./]\d{4}/)?.[0] ??
      normalized.match(/[0-9]{8,14}/)?.[0]
    if (!token) return null
    return parseFlexibleDate(token)
  }

  if (key === 'nationality') {
    const cleaned = text.replace(/[^A-Za-z\s]/g, ' ').replace(/\s+/g, ' ').trim()
    if (/^alge/i.test(cleaned)) return 'ALGERIA'
    // Reject OCR crumbs like "PES" / "ILY".
    if (cleaned.length < 4) return null
    if (/united|arab|emirates|driving|license|date|birth/i.test(cleaned)) return null
    return cleaned.toUpperCase()
  }

  if (key === 'issuePlace') {
    const cleaned = text.replace(/[^A-Za-z\s]/g, ' ').replace(/\s+/g, ' ').trim()
    const lower = cleaned.toLowerCase()
    if (lower.includes('sharjah') || lower.includes('shariah') || lower.includes('sharja')) {
      return 'Sharjah'
    }
    if (lower.includes('dubai')) return 'Dubai'
    if (lower.includes('abu')) return 'Abu Dhabi'
    if (lower.includes('ajman')) return 'Ajman'
    if (lower.includes('fujairah')) return 'Fujairah'
    if (cleaned.length >= 4) return cleaned
    return null
  }

  if (key === 'fullName') {
    const cleaned = text
      .replace(/[^A-Za-z .'-]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
    const parts = cleaned.split(/\s+/).filter((part) => part.length >= 2)
    if (parts.length < 2) return null
    if (!parts.some((part) => part.length >= 4)) return null
    return parts.join(' ').toUpperCase()
  }

  return null
}

type RecognizeBand = (prepared: Buffer) => Promise<string>

/**
 * OCR each English field row on a UAE DL front (PSM 7 / single line).
 * Falls back to column text parse when a band is empty.
 */
export async function extractUaeDrivingLicenseByBands(
  bytes: Buffer,
  recognizePrepared: RecognizeBand,
): Promise<{ fields: OcrExtractedField[]; combinedText: string }> {
  const bandTexts: string[] = []
  const values = new Map<string, string>()

  for (const band of UAE_DL_FIELD_BANDS) {
    const prepared = await preprocessLicenseBand(bytes, band).catch(() => null)
    if (!prepared) continue
    const raw = (await recognizePrepared(prepared)).trim()
    if (!raw) continue
    bandTexts.push(`${band.key}: ${raw}`)
    const parsed = parseBandValue(band.key, raw)
    if (parsed) values.set(band.key, parsed)
  }

  const combinedText = bandTexts.join('\n')
  // Fill gaps from a normal document parse of the concatenated band text.
  const fallback = parseDocumentFields(combinedText, CUSTOMER_DOCUMENT_TYPES.DRIVING_LICENSE)
  for (const item of fallback.fields) {
    if (!values.has(item.key)) values.set(item.key, item.value)
  }

  const fields: OcrExtractedField[] = [...values.entries()].map(([key, value]) =>
    field(key, value, 0.9),
  )
  return { fields, combinedText }
}
