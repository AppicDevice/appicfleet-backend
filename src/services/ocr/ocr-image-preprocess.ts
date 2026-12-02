import sharp from 'sharp'

/** Full-card / column targets. Tiny screenshots need heavy upscale. */
const TARGET_WIDTH = 1600
const TINY_MAX_SOURCE = 900
const TINY_TARGET_WIDTH = 2400
const BAND_WIDTH = 1400

export type OcrPreprocessMode = 'full' | 'licenseFields' | 'soft' | 'licenseDigits'

export type LicenseBandKey =
  | 'documentNumber'
  | 'fullName'
  | 'nationality'
  | 'dateOfBirth'
  | 'issueDate'
  | 'expiryDate'
  | 'issuePlace'

/**
 * English field rows on a UAE DL front (fractions of the full card).
 * Tuned so bands sit on data rows, not the header.
 */
export const UAE_DL_FIELD_BANDS: ReadonlyArray<{
  key: LicenseBandKey
  left: number
  top: number
  width: number
  height: number
}> = [
  { key: 'documentNumber', left: 0.28, top: 0.2, width: 0.42, height: 0.09 },
  { key: 'fullName', left: 0.28, top: 0.29, width: 0.45, height: 0.09 },
  { key: 'nationality', left: 0.28, top: 0.38, width: 0.4, height: 0.08 },
  { key: 'dateOfBirth', left: 0.28, top: 0.46, width: 0.4, height: 0.08 },
  { key: 'issueDate', left: 0.28, top: 0.54, width: 0.4, height: 0.08 },
  { key: 'expiryDate', left: 0.28, top: 0.62, width: 0.4, height: 0.08 },
  { key: 'issuePlace', left: 0.28, top: 0.7, width: 0.4, height: 0.08 },
]

type CropBox = { left: number; top: number; width: number; height: number }

function cropForMode(
  mode: OcrPreprocessMode,
  width: number,
  height: number,
): CropBox | null {
  if (width < 40 || height < 40) return null

  if (mode === 'licenseFields' || mode === 'licenseDigits') {
    // English label+value column — skip portrait and Arabic side + authority stamp.
    return {
      left: Math.floor(width * 0.24),
      top: Math.floor(height * 0.16),
      width: Math.max(1, Math.floor(width * 0.5)),
      height: Math.max(1, Math.floor(height * 0.62)),
    }
  }

  return null
}

export async function getImageSize(
  bytes: Buffer,
): Promise<{ width: number; height: number }> {
  const meta = await sharp(bytes, { failOn: 'none' }).metadata()
  return { width: meta.width ?? 0, height: meta.height ?? 0 }
}

/**
 * Crop one UAE DL field row and prepare it for single-line OCR (PSM 7).
 */
export async function preprocessLicenseBand(
  bytes: Buffer,
  band: (typeof UAE_DL_FIELD_BANDS)[number],
): Promise<Buffer> {
  const rotated = sharp(bytes, { failOn: 'none' }).rotate()
  const meta = await rotated.metadata()
  const width = meta.width ?? 0
  const height = meta.height ?? 0
  if (width < 40 || height < 40) {
    return rotated.jpeg({ quality: 92 }).toBuffer()
  }

  const left = Math.floor(width * band.left)
  const top = Math.floor(height * band.top)
  const cropWidth = Math.max(1, Math.floor(width * band.width))
  const cropHeight = Math.max(1, Math.floor(height * band.height))

  return rotated
    .extract({ left, top, width: cropWidth, height: cropHeight })
    .resize({
      width: BAND_WIDTH,
      withoutEnlargement: false,
      fit: 'inside',
      kernel: 'lanczos3',
    })
    .grayscale()
    .normalize()
    .linear(1.45, -40)
    .sharpen({ sigma: 1.4 })
    .jpeg({ quality: 95, mozjpeg: true })
    .toBuffer()
}

/**
 * Normalize document photos for Tesseract.
 */
export async function preprocessOcrImage(
  bytes: Buffer,
  mode: OcrPreprocessMode = 'full',
): Promise<Buffer> {
  let image = sharp(bytes, { failOn: 'none' }).rotate()
  const meta = await image.metadata()
  const width = meta.width ?? 0
  const height = meta.height ?? 0

  const crop = cropForMode(mode, width, height)
  if (crop) {
    image = image.extract(crop)
  }

  const afterMeta = crop ? await image.metadata() : meta
  const sourceWidth = afterMeta.width ?? width
  const tiny = width > 0 && width < TINY_MAX_SOURCE
  const targetWidth = tiny ? TINY_TARGET_WIDTH : TARGET_WIDTH

  image = image.resize({
    width: Math.max(targetWidth, sourceWidth < TINY_MAX_SOURCE ? TINY_TARGET_WIDTH : targetWidth),
    withoutEnlargement: false,
    fit: 'inside',
    kernel: 'lanczos3',
  })

  if (mode === 'licenseDigits') {
    return image
      .grayscale()
      .normalize()
      .linear(1.6, -50)
      .threshold(150)
      .png()
      .toBuffer()
  }

  if (mode === 'soft' || mode === 'licenseFields') {
    return image
      .grayscale()
      .normalize()
      .linear(tiny ? 1.5 : 1.3, tiny ? -40 : -25)
      .sharpen({ sigma: tiny ? 1.5 : 1 })
      .jpeg({ quality: 95, mozjpeg: true })
      .toBuffer()
  }

  return image
    .grayscale()
    .normalize()
    .linear(1.2, -16)
    .sharpen({ sigma: 1 })
    .jpeg({ quality: 92, mozjpeg: true })
    .toBuffer()
}
