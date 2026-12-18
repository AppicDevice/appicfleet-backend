import fs from 'node:fs'
import path from 'node:path'
import { Font } from '@react-pdf/renderer'

/**
 * Body / English: always use built-in Helvetica.
 * Custom TTF faces (Arial, Segoe, Calibri) often render with wrong vertical
 * metrics in @react-pdf — text looks vertically compressed / flattened.
 *
 * Arabic: optional separate family so AR glyphs still render.
 */
export const PDF_FONT_FAMILY = 'Helvetica'
export const PDF_FONT_BOLD = 'Helvetica-Bold'
export const PDF_ARABIC_FAMILY = 'ContractArabic'

let arabicRegistered = false
let attempted = false

/**
 * Arabic-capable fonts, first match wins. PDF_ARABIC_FONT (absolute .ttf path) overrides.
 * Linux servers: `apt install fonts-noto-core` provides the Noto files below.
 * Without any of these, Arabic falls back to Helvetica and prints as garbage.
 */
function arabicFontCandidates(): string[] {
  const win = 'C:/Windows/Fonts'
  const noto = '/usr/share/fonts/truetype/noto'
  return [
    process.env.PDF_ARABIC_FONT ?? '',
    path.join(noto, 'NotoSansArabic-Regular.ttf'),
    path.join(noto, 'NotoNaskhArabic-Regular.ttf'),
    '/usr/share/fonts/truetype/fonts-arabeyes/ae_AlArabiya.ttf',
    '/usr/share/fonts/truetype/kacst/KacstOne.ttf',
    path.join(win, 'arial.ttf'),
    path.join(win, 'tahoma.ttf'),
    path.join(win, 'segoeui.ttf'),
  ].filter(Boolean)
}

function tryRegisterArabic(): void {
  if (attempted) return
  attempted = true

  // Never split words with hyphens (applies to all text, not only Arabic).
  Font.registerHyphenationCallback((word) => [word])

  const arabicSrc = arabicFontCandidates().find((p) => fs.existsSync(p))

  if (!arabicSrc) {
    console.warn('[pdf-fonts] No Arabic font found; Arabic text in PDFs will not render. Install fonts-noto-core or set PDF_ARABIC_FONT.')
    return
  }

  Font.register({
    family: PDF_ARABIC_FAMILY,
    src: arabicSrc,
  })
  arabicRegistered = true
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
