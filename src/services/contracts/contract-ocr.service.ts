import { CUSTOMER_DOCUMENT_TYPES } from '../../constants/customers.js'
import { toPublicEnum } from '../../constants/vehicles.js'
import { PERMISSIONS } from '../../constants/permissions.js'
import type { AccessContext } from '../../types/access.js'
import { forbiddenError, invalidField } from '../../utils/httpErrors.js'
import { hasPermission } from '../authorization/authorization.service.js'
import { decodeBase64Content, matchesMagicBytes } from '../customers/upload-rules.js'
import { getImageSize } from '../ocr/ocr-image-preprocess.js'
import { getOcrProvider, mergeOcrFields } from '../ocr/local-ocr.provider.js'
import type { OcrExtractedField } from '../ocr/ocr-provider.js'
import type { ContractDocumentOcrBody } from '../../validations/contract.validation.js'

/** Drop OCR crumbs that must never fill the contract form. */
function isPlausibleDocumentNumber(value: string): boolean {
  const trimmed = value.trim()
  // Emirates ID: 784-xxxx-xxxxxxx-x (or compacted 15 digits).
  const eidDigits = trimmed.replace(/[-\s]/g, '')
  if (/^784\d{12}$/.test(eidDigits)) return true
  // Passport / ICAO: alphanumeric, often 6–9 chars (UK may be all digits).
  if (/^[A-Z0-9]{6,12}$/i.test(trimmed)) return true
  // UAE driving licence: commonly 6–12 digits.
  if (/^\d{6,12}$/.test(trimmed)) return true
  return false
}

function sanitizeOcrFields(fields: OcrExtractedField[]): OcrExtractedField[] {
  return fields.filter((field) => {
    const value = field.value.trim()
    if (!value) return false
    if (field.key === 'documentNumber') return isPlausibleDocumentNumber(value)
    if (field.key === 'issueDate' || field.key === 'expiryDate' || field.key === 'dateOfBirth') {
      return /^\d{4}-\d{2}-\d{2}$/.test(value)
    }
    if (field.key === 'nationality') {
      return value.length >= 4 && !/\d/.test(value) && !/date|issue|birth|license/i.test(value)
    }
    if (field.key === 'fullName') {
      if (/(.)\1{4,}/i.test(value.replace(/\s/g, ''))) return false
      if (/this\s+page|reserved|official|observation|holder/i.test(value)) return false
      return (
        value.split(/\s+/).length >= 2 &&
        value.length >= 8 &&
        !/alge|date|license|national/i.test(value)
      )
    }
    if (field.key === 'issuePlace') {
      return (
        value.length >= 3 &&
        !/date|issue|expir|birth|license|name|national|holder|signature|observation/i.test(value)
      )
    }
    return true
  })
}

function decodeSide(
  side: NonNullable<ContractDocumentOcrBody['front']>,
  fieldPrefix: 'front' | 'back',
) {
  const decoded = decodeBase64Content(side.contentBase64)
  if (!decoded.ok) throw invalidField(`${fieldPrefix}.contentBase64`, 'Invalid file content.')
  if (!matchesMagicBytes(side.mimeType, decoded.bytes)) {
    throw invalidField(
      `${fieldPrefix}.contentBase64`,
      'The file content does not match its declared type.',
    )
  }
  return decoded.bytes
}

/**
 * Runs document OCR for the contract form.
 * Emirates ID / passport: front + back. Driving licence: front required, back optional.
 */
export async function previewContractDocumentOcr(
  ctx: AccessContext,
  input: ContractDocumentOcrBody,
) {
  const canOcr =
    hasPermission(ctx, PERMISSIONS.CONTRACT_CREATE) ||
    hasPermission(ctx, PERMISSIONS.CONTRACT_UPDATE)
  if (!canOcr) throw forbiddenError('You do not have permission to scan contract documents.')

  const frontBytes = decodeSide(input.front, 'front')
  const provider = getOcrProvider()
  const isLicense = input.documentTypeHint === CUSTOMER_DOCUMENT_TYPES.DRIVING_LICENSE
  const frontSize = isLicense
    ? await getImageSize(frontBytes).catch(() => ({ width: 0, height: 0 }))
    : { width: 0, height: 0 }

  const frontResult = await provider.classifyAndExtract({
    filename: input.front.filename,
    mimeType: input.front.mimeType,
    documentTypeHint: input.documentTypeHint,
    bytes: frontBytes,
  })

  let fields = sanitizeOcrFields(frontResult.fields)
  let detectedType = frontResult.detectedType
  let typeConfidence = frontResult.typeConfidence

  if (input.back) {
    const backBytes = decodeSide(input.back, 'back')
    const backResult = await provider.classifyAndExtract({
      filename: input.back.filename,
      mimeType: input.back.mimeType,
      documentTypeHint: input.documentTypeHint,
      bytes: backBytes,
    })
    fields = sanitizeOcrFields(mergeOcrFields([frontResult.fields, backResult.fields]))
    detectedType =
      frontResult.detectedType !== CUSTOMER_DOCUMENT_TYPES.OTHER
        ? frontResult.detectedType
        : backResult.detectedType !== CUSTOMER_DOCUMENT_TYPES.OTHER
          ? backResult.detectedType
          : input.documentTypeHint
    typeConfidence = Math.max(frontResult.typeConfidence, backResult.typeConfidence)
  } else if (detectedType === CUSTOMER_DOCUMENT_TYPES.OTHER) {
    detectedType = input.documentTypeHint
  }

  const hasLicenseCore = fields.some(
    (field) =>
      field.key === 'documentNumber' ||
      field.key === 'issueDate' ||
      field.key === 'expiryDate',
  )
  const imageTooSmall = isLicense && frontSize.width > 0 && frontSize.width < 800

  return {
    detectedType: toPublicEnum(detectedType),
    typeConfidence,
    fields: fields.map((field) => ({
      key: field.key,
      value: field.value,
      confidence: field.confidence,
    })),
    ...(imageTooSmall || (isLicense && !hasLicenseCore)
      ? {
          warning: imageTooSmall ? 'image_too_small' : 'license_unreadable',
          imageWidth: frontSize.width || undefined,
        }
      : {}),
  }
}
