import { createWorker, type Worker } from 'tesseract.js'
import { CUSTOMER_DOCUMENT_TYPES, type CustomerDocumentType } from '../../constants/customers.js'
import { parseDocumentFields } from './document-field-parser.js'
import {
  getImageSize,
  preprocessOcrImage,
  type OcrPreprocessMode,
} from './ocr-image-preprocess.js'
import type { OcrExtractedField, OcrInput, OcrProvider, OcrResult } from './ocr-provider.js'
import { extractUaeDrivingLicenseByBands } from './uae-driving-license-bands.js'

export const LOCAL_OCR_PROVIDER = 'local-tesseract'
export const LOCAL_OCR_MODEL_VERSION = 'tesseract-5'

let sharedWorker: Worker | undefined
let workerReady: Promise<Worker> | undefined
/** Serialize recognizes — one Tesseract worker cannot safely run two jobs at once. */
let recognizeChain: Promise<unknown> = Promise.resolve()

async function getWorker(): Promise<Worker> {
  if (sharedWorker) return sharedWorker
  workerReady ??= (async () => {
    const worker = await createWorker('eng', 1, {
      logger: () => undefined,
    })
    await worker.setParameters({
      tessedit_pageseg_mode: '6',
      preserve_interword_spaces: '1',
    })
    sharedWorker = worker
    return worker
  })()
  return workerReady
}

async function runRecognize(
  prepared: Buffer,
  psm: '4' | '6' | '7',
  digitsOnly = false,
): Promise<string> {
  const run = async () => {
    const worker = await getWorker()
    await worker.setParameters({
      tessedit_pageseg_mode: psm,
      preserve_interword_spaces: '1',
      // Include `<` so passport / Emirates ID MRZ lines survive OCR.
      tessedit_char_whitelist: digitsOnly
        ? '0123456789-./: '
        : "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ-./:#&%'()<> ",
    })
    const recognized = await worker.recognize(prepared)
    return recognized.data.text?.trim() ?? ''
  }

  const next = recognizeChain.then(run, run)
  recognizeChain = next.then(
    () => undefined,
    () => undefined,
  )
  return next
}

async function recognizeText(
  bytes: Buffer,
  psm: '4' | '6' = '6',
  mode: OcrPreprocessMode = 'full',
  digitsOnly = false,
): Promise<string> {
  const prepared = await preprocessOcrImage(bytes, mode).catch(() => bytes)
  return runRecognize(prepared, psm, digitsOnly)
}

/** Raw receipt OCR text for expense parsers (parking / fuel / service). */
export async function recognizeReceiptText(bytes: Buffer): Promise<string> {
  const primary = await recognizeText(bytes, '6', 'full')
  const soft = await recognizeText(bytes, '4', 'soft').catch(() => '')
  if (!soft || soft === primary) return primary
  // Only keep soft-pass lines that look like labeled fields — raw digit noise
  // (e.g. 2247) was polluting amount extraction on workshop memos.
  const usefulSoft = soft
    .split('\n')
    .map((line) => line.trim())
    .filter(
      (line) =>
        line.length > 0 &&
        /total|amount|date|plate|fee|inv|valid|exp|tyre|tire|spring|mechanic|macanic|cash|debit|m\s*\/\s*s|no\.|المجموع|puncture|vulcaniz|adnoc|emarat|pump|ulg|vehicle|receipt|invoice|vat/i.test(
          line,
        ),
    )
  if (usefulSoft.length === 0) return primary
  return `${primary}\n${usefulSoft.join('\n')}`
}

/** Full dual-pass OCR text for bilingual cards (Mulkiya / vehicle licence). */
export async function recognizeCardText(bytes: Buffer): Promise<string> {
  const primary = await recognizeText(bytes, '6', 'full')
  const soft = await recognizeText(bytes, '4', 'soft').catch(() => '')
  if (!soft || soft === primary) return primary
  const seen = new Set(
    primary
      .split(/\n/)
      .map((line) => line.trim().toLowerCase())
      .filter(Boolean),
  )
  const extra = soft
    .split(/\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !seen.has(line.toLowerCase()))
  if (extra.length === 0) return primary
  return `${primary}\n${extra.join('\n')}`
}

/**
 * FTA VAT certificate OCR — prefer the clean English pass.
 * Soft-pass lines are kept only when they look like English TRN / company / address rows
 * (Arabic misreads as Latin garbage must not pollute company name / address).
 */
export async function recognizeCertificateText(bytes: Buffer): Promise<string> {
  const primary = await recognizeText(bytes, '6', 'full')
  const soft = await recognizeText(bytes, '4', 'soft').catch(() => '')
  if (!soft || soft === primary) return primary
  const seen = new Set(
    primary
      .split(/\n/)
      .map((line) => line.trim().toLowerCase())
      .filter(Boolean),
  )
  const extra = soft
    .split(/\n/)
    .map((line) => line.trim())
    .filter((line) => {
      if (!line || seen.has(line.toLowerCase())) return false
      if (/[\u0600-\u06FF]/.test(line)) return false
      return /trn|tax\s*registration|legal\s*name|registered\s*address|l\.?l\.?c|rental|building|dubai|ras\s*al|kharbash|\+971|\d{15}|license\s*no|licence\s*no|expiry|commercial\s*license|issue\s*date|register\s*no/i.test(
        line,
      )
    })
  if (extra.length === 0) return primary
  return `${primary}\n${extra.join('\n')}`
}

function classifyHintOrFilename(input: OcrInput): CustomerDocumentType | null {
  const haystack = `${input.documentTypeHint} ${input.filename}`.toLowerCase()
  if (/emirates/.test(haystack)) return CUSTOMER_DOCUMENT_TYPES.EMIRATES_ID
  if (/passport/.test(haystack)) return CUSTOMER_DOCUMENT_TYPES.PASSPORT
  if (/license|licence/.test(haystack)) return CUSTOMER_DOCUMENT_TYPES.DRIVING_LICENSE
  if (/trade/.test(haystack)) return CUSTOMER_DOCUMENT_TYPES.TRADE_LICENSE
  if (/(^|[^a-z])vat([^a-z]|$)/.test(haystack)) return CUSTOMER_DOCUMENT_TYPES.VAT_CERTIFICATE
  if (
    input.documentTypeHint === CUSTOMER_DOCUMENT_TYPES.PASSPORT ||
    input.documentTypeHint === CUSTOMER_DOCUMENT_TYPES.EMIRATES_ID ||
    input.documentTypeHint === CUSTOMER_DOCUMENT_TYPES.DRIVING_LICENSE ||
    input.documentTypeHint === CUSTOMER_DOCUMENT_TYPES.TRADE_LICENSE ||
    input.documentTypeHint === CUSTOMER_DOCUMENT_TYPES.VAT_CERTIFICATE
  ) {
    return input.documentTypeHint
  }
  return null
}

/** Prefer higher-confidence values when merging front/back (or multi-PSM) passes. */
export function mergeOcrFields(passes: OcrExtractedField[][]): OcrExtractedField[] {
  const best = new Map<string, OcrExtractedField>()
  for (const fields of passes) {
    for (const field of fields) {
      const existing = best.get(field.key)
      if (!existing || field.confidence > existing.confidence) {
        best.set(field.key, field)
      }
    }
  }
  return [...best.values()]
}

function missingLicenseCore(fields: OcrExtractedField[]): boolean {
  const keys = new Set(fields.map((field) => field.key))
  return !keys.has('documentNumber') || !keys.has('issueDate') || !keys.has('expiryDate')
}

function confidenceFor(fields: OcrExtractedField[]): number {
  if (fields.length >= 4) return 0.93
  if (fields.length >= 2) return 0.85
  if (fields.length === 1) return 0.7
  return 0.4
}

/**
 * Local OCR. Driving licences: heavy English-column upscale + digit pass first
 * (works on small screenshots), then optional field-row bands.
 */
export class LocalOcrProvider implements OcrProvider {
  async classifyAndExtract(input: OcrInput): Promise<OcrResult> {
    const hint = classifyHintOrFilename(input) ?? CUSTOMER_DOCUMENT_TYPES.OTHER
    const bytes = input.bytes

    if (!bytes || bytes.length === 0) {
      return {
        provider: LOCAL_OCR_PROVIDER,
        modelVersion: LOCAL_OCR_MODEL_VERSION,
        detectedType: hint === CUSTOMER_DOCUMENT_TYPES.OTHER ? CUSTOMER_DOCUMENT_TYPES.OTHER : hint,
        typeConfidence: hint === CUSTOMER_DOCUMENT_TYPES.OTHER ? 0.4 : 0.55,
        fields: [],
      }
    }

    if (input.mimeType === 'application/pdf') {
      return {
        provider: LOCAL_OCR_PROVIDER,
        modelVersion: LOCAL_OCR_MODEL_VERSION,
        detectedType: hint === CUSTOMER_DOCUMENT_TYPES.OTHER ? CUSTOMER_DOCUMENT_TYPES.OTHER : hint,
        typeConfidence: 0.45,
        fields: [],
      }
    }

    if (hint === CUSTOMER_DOCUMENT_TYPES.DRIVING_LICENSE) {
      const size = await getImageSize(bytes).catch(() => ({ width: 0, height: 0 }))
      const texts: string[] = []

      // 1) English column — strongest path for UAE DL (including tiny screenshots).
      const columnText = await recognizeText(bytes, '4', 'licenseFields')
      if (columnText) texts.push(columnText)

      // 2) Digit/date pass on the same column (binary threshold).
      const digitsText = await recognizeText(bytes, '6', 'licenseDigits', true)
      if (digitsText) texts.push(digitsText)

      let fields = parseDocumentFields(texts.join('\n'), CUSTOMER_DOCUMENT_TYPES.DRIVING_LICENSE)
        .fields

      // 3) Field-row bands only when core values are still missing.
      if (missingLicenseCore(fields)) {
        const banded = await extractUaeDrivingLicenseByBands(bytes, (prepared) =>
          runRecognize(prepared, '7'),
        )
        fields = mergeOcrFields([fields, banded.fields])
        if (banded.combinedText) texts.push(banded.combinedText)
        // Re-parse combined text for labeled recovery.
        const combined = parseDocumentFields(
          texts.join('\n'),
          CUSTOMER_DOCUMENT_TYPES.DRIVING_LICENSE,
        )
        fields = mergeOcrFields([fields, combined.fields])
      }

      // Soft full-card last resort for very small images.
      if (missingLicenseCore(fields) && size.width > 0 && size.width < 900) {
        const soft = await recognizeText(bytes, '6', 'soft')
        if (soft) {
          const softParsed = parseDocumentFields(soft, CUSTOMER_DOCUMENT_TYPES.DRIVING_LICENSE)
          fields = mergeOcrFields([fields, softParsed.fields])
        }
      }

      return {
        provider: LOCAL_OCR_PROVIDER,
        modelVersion: LOCAL_OCR_MODEL_VERSION,
        detectedType: CUSTOMER_DOCUMENT_TYPES.DRIVING_LICENSE,
        typeConfidence: confidenceFor(fields),
        fields,
      }
    }

    // Passport / Emirates ID: dual-pass + combined re-parse so MRZ + visual labels merge.
    if (
      hint === CUSTOMER_DOCUMENT_TYPES.PASSPORT ||
      hint === CUSTOMER_DOCUMENT_TYPES.EMIRATES_ID
    ) {
      const primaryText = await recognizeText(bytes, '6', 'full')
      const softText = await recognizeText(bytes, '4', 'soft').catch(() => '')
      const texts = [primaryText, softText].filter(
        (text, index, all) => text && all.indexOf(text) === index,
      )
      let parsed = parseDocumentFields(texts.join('\n'), hint)
      const coreMissing =
        !parsed.fields.some((field) => field.key === 'documentNumber') ||
        !parsed.fields.some((field) => field.key === 'fullName') ||
        !parsed.fields.some((field) => field.key === 'dateOfBirth')
      if (coreMissing) {
        const extra = await recognizeText(bytes, '6', 'soft').catch(() => '')
        if (extra && !texts.includes(extra)) {
          texts.push(extra)
          const reparsed = parseDocumentFields(texts.join('\n'), hint)
          parsed = {
            detectedType:
              parsed.detectedType !== CUSTOMER_DOCUMENT_TYPES.OTHER
                ? parsed.detectedType
                : reparsed.detectedType,
            typeConfidence: Math.max(parsed.typeConfidence, reparsed.typeConfidence),
            fields: mergeOcrFields([parsed.fields, reparsed.fields]),
          }
        }
      }

      return {
        provider: LOCAL_OCR_PROVIDER,
        modelVersion: LOCAL_OCR_MODEL_VERSION,
        detectedType:
          parsed.detectedType === CUSTOMER_DOCUMENT_TYPES.OTHER ? hint : parsed.detectedType,
        typeConfidence: confidenceFor(parsed.fields),
        fields: parsed.fields,
      }
    }

    const primaryText = await recognizeText(bytes, '6', 'full')
    let parsed = parseDocumentFields(primaryText, hint)
    const hasIssue = parsed.fields.some((field) => field.key === 'issueDate')
    const hasExpiry = parsed.fields.some((field) => field.key === 'expiryDate')
    if (!hasIssue || !hasExpiry) {
      const secondary = await recognizeText(bytes, '6', 'soft')
      if (secondary && secondary !== primaryText) {
        const secondaryParsed = parseDocumentFields(secondary, hint)
        parsed = {
          detectedType:
            parsed.detectedType !== CUSTOMER_DOCUMENT_TYPES.OTHER
              ? parsed.detectedType
              : secondaryParsed.detectedType,
          typeConfidence: Math.max(parsed.typeConfidence, secondaryParsed.typeConfidence),
          fields: mergeOcrFields([parsed.fields, secondaryParsed.fields]),
        }
      }
    }

    return {
      provider: LOCAL_OCR_PROVIDER,
      modelVersion: LOCAL_OCR_MODEL_VERSION,
      detectedType:
        parsed.detectedType === CUSTOMER_DOCUMENT_TYPES.OTHER &&
        hint !== CUSTOMER_DOCUMENT_TYPES.OTHER
          ? hint
          : parsed.detectedType,
      typeConfidence: confidenceFor(parsed.fields),
      fields: parsed.fields,
    }
  }
}

let provider: OcrProvider | undefined

/** Default OCR engine for the API. */
export function getOcrProvider(): OcrProvider {
  provider ??= new LocalOcrProvider()
  return provider
}
