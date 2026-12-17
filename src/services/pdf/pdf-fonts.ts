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

function tryRegisterArabic(): void {
  if (attempted) return
  attempted = true

  const win = 'C:/Windows/Fonts'
  const arabicSrc = [
    path.join(win, 'arial.ttf'),
    path.join(win, 'tahoma.ttf'),
    path.join(win, 'segoeui.ttf'),
  ].find((p) => fs.existsSync(p))

  if (!arabicSrc) return

  Font.register({
    family: PDF_ARABIC_FAMILY,
    src: arabicSrc,
  })
  Font.registerHyphenationCallback((word) => [word])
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
