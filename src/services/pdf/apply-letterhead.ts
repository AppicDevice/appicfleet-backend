import { createRequire } from 'node:module'
import type { PDFDocument as PDFDocumentType, PDFEmbeddedPage } from 'pdf-lib'

// tsx can resolve pdf-lib to its TypeScript `src/` tree; load the built CJS entry instead.
const require = createRequire(import.meta.url)
const pdfLib = require('pdf-lib') as {
  PDFDocument: typeof PDFDocumentType
}

const { PDFDocument } = pdfLib

/** ISO A4 in PDF points — every stamped page uses this box so letterhead never stretches differently per page. */
const A4_WIDTH = 595.28
const A4_HEIGHT = 841.89

/**
 * Top / bottom safe margins (pt) so generated content clears the letterhead
 * header and footer bands (full-page letterhead template).
 */
export const LETTERHEAD_CONTENT_TOP = 108
export const LETTERHEAD_CONTENT_BOTTOM = 128

function fitContain(
  embedded: PDFEmbeddedPage,
  boxWidth: number,
  boxHeight: number,
): { x: number; y: number; width: number; height: number } {
  const scale = Math.min(boxWidth / embedded.width, boxHeight / embedded.height)
  const width = embedded.width * scale
  const height = embedded.height * scale
  return {
    x: (boxWidth - width) / 2,
    // Top-align so header band stays consistent across pages
    y: boxHeight - height,
    width,
    height,
  }
}

/**
 * Letterhead under content (no Multiply). Content pages must use a transparent
 * background so the letterhead shows through empty areas — Multiply was removing
 * white section titles and column headers.
 *
 * Content is drawn 1:1 into the A4 box — never scale/fit in a way that
 * squashes fonts or shifts dense pages into the letterhead footer.
 */
export async function applyLetterheadPdf(contentPdf: Buffer, letterheadPdf: Buffer): Promise<Buffer> {
  const contentDoc = await PDFDocument.load(contentPdf)
  const letterheadDoc = await PDFDocument.load(letterheadPdf)
  if (letterheadDoc.getPageCount() < 1) return contentPdf

  const outDoc = await PDFDocument.create()
  const [letterhead] = await outDoc.embedPdf(letterheadDoc, [0])
  const pageCount = contentDoc.getPageCount()
  const contentPages = await outDoc.embedPdf(
    contentDoc,
    Array.from({ length: pageCount }, (_, index) => index),
  )

  const letterheadBox = fitContain(letterhead, A4_WIDTH, A4_HEIGHT)

  for (let index = 0; index < pageCount; index += 1) {
    const page = outDoc.addPage([A4_WIDTH, A4_HEIGHT])
    page.drawPage(letterhead, letterheadBox)
    // Exact A4 placement — preserves glyph aspect and full width on every page.
    page.drawPage(contentPages[index]!, {
      x: 0,
      y: 0,
      width: A4_WIDTH,
      height: A4_HEIGHT,
    })
  }

  return Buffer.from(await outDoc.save())
}
