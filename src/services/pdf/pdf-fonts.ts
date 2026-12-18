import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Font } from '@react-pdf/renderer'

/**
 * Body / English: always use built-in Helvetica.
 * Custom TTF faces (Arial, Segoe, Calibri) often render with wrong vertical
 * metrics in @react-pdf — text looks vertically compressed / flattened.
 *
 * Arabic: bundled Noto Naskh Arabic (OFL) so Linux production matches local Windows.
 * Optional override: PDF_ARABIC_FONT=/absolute/path/to.ttf
 */
export const PDF_FONT_FAMILY = 'Helvetica'
export const PDF_FONT_BOLD = 'Helvetica-Bold'
export const PDF_ARABIC_FAMILY = 'ContractArabic'

const ARABIC_FONT_FILENAME = 'NotoNaskhArabic-Regular.ttf'

let arabicRegistered = false
let attempted = false
let arabicFontPath: string | undefined

function moduleDir(): string {
  return path.dirname(fileURLToPath(import.meta.url))
}

/** Env override, then bundled font, then common Linux/Windows system faces. */
function resolveArabicFontSrc(): string | undefined {
  const envOverride = process.env.PDF_ARABIC_FONT?.trim()
  const bundled = [
    // src/services/pdf or dist/services/pdf → backend/assets/fonts
    path.resolve(moduleDir(), '../../../assets/fonts', ARABIC_FONT_FILENAME),
    path.join(process.cwd(), 'assets', 'fonts', ARABIC_FONT_FILENAME),
    path.join(process.cwd(), 'backend', 'assets', 'fonts', ARABIC_FONT_FILENAME),
  ]
  const linux = [
    `/usr/share/fonts/truetype/noto/${ARABIC_FONT_FILENAME}`,
    '/usr/share/fonts/truetype/noto/NotoSansArabic-Regular.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
    '/usr/share/fonts/truetype/freefont/FreeSans.ttf',
  ]
  const windows = [
    'C:/Windows/Fonts/arial.ttf',
    'C:/Windows/Fonts/tahoma.ttf',
    'C:/Windows/Fonts/segoeui.ttf',
  ]

  const candidates = [
    ...(envOverride ? [envOverride] : []),
    ...bundled,
    ...linux,
    ...windows,
  ]

  return candidates.find((candidate) => {
    try {
      return fs.existsSync(candidate)
    } catch {
      return false
    }
  })
}

function tryRegisterArabic(): void {
  if (attempted) return
  attempted = true

  // Never split words with hyphens (applies to all text, not only Arabic).
  Font.registerHyphenationCallback((word) => [word])

  const arabicSrc = resolveArabicFontSrc()
  if (!arabicSrc) {
    console.warn(
      '[pdf-fonts] Arabic font not found (bundled Noto missing and no system fallback). Set PDF_ARABIC_FONT or ship assets/fonts. Arabic PDF text may render incorrectly.',
    )
    return
  }

  try {
    Font.register({
      family: PDF_ARABIC_FAMILY,
      src: arabicSrc,
    })
    arabicRegistered = true
    arabicFontPath = arabicSrc
  } catch (error) {
    console.warn('[pdf-fonts] Failed to register Arabic font:', error)
  }
}

/** Call once before building StyleSheet / Document. */
export function ensurePdfFonts(): void {
  tryRegisterArabic()
}

/** Latin / numbers — never a custom TTF (avoids vertical squash). */
export function pdfFontFamily(): string {
  ensurePdfFonts()
  return PDF_FONT_FAMILY
}

export function pdfBold(): { fontFamily: string } {
  ensurePdfFonts()
  return { fontFamily: PDF_FONT_BOLD }
}

/** Arabic runs only — Helvetica has no Arabic glyphs. */
export function pdfArabicFamily(): string {
  ensurePdfFonts()
  return arabicRegistered ? PDF_ARABIC_FAMILY : PDF_FONT_FAMILY
}

export function hasCustomPdfFont(): boolean {
  ensurePdfFonts()
  return arabicRegistered
}

/** Resolved Arabic font path after ensurePdfFonts() (for diagnostics). */
export function resolvedArabicFontPath(): string | undefined {
  ensurePdfFonts()
  return arabicFontPath
}
