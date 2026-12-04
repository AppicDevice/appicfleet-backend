import { PERMISSIONS } from '../../constants/permissions.js'
import type { AccessContext } from '../../types/access.js'
import { forbiddenError, invalidField } from '../../utils/httpErrors.js'
import { hasPermission } from '../authorization/authorization.service.js'
import { decodeBase64Content, matchesMagicBytes } from '../customers/upload-rules.js'
import { recognizeCertificateText } from '../ocr/local-ocr.provider.js'
import type { VatCertificateOcrBody } from '../../validations/contract.validation.js'
import { parseVatCertificateOcr } from './vat-certificate-ocr.parser.js'

/**
 * OCR preview for a UAE VAT registration certificate (single image).
 * Used to fill the LPO Issuing company section.
 */
export async function previewVatCertificateOcr(
  ctx: AccessContext,
  input: VatCertificateOcrBody,
) {
  const canOcr =
    hasPermission(ctx, PERMISSIONS.CONTRACT_CREATE) ||
    hasPermission(ctx, PERMISSIONS.CONTRACT_UPDATE)
  if (!canOcr) {
    throw forbiddenError('You do not have permission to scan VAT certificates.')
  }

  if (input.image.mimeType === 'application/pdf') {
    return {
      documentType: 'vat_certificate',
      typeConfidence: 0.2,
      fields: [] as Array<{ key: string; value: string; confidence: number }>,
      warning: 'Use a clear photo or screenshot of the VAT certificate (PDF is not supported).',
    }
  }

  const decoded = decodeBase64Content(input.image.contentBase64)
  if (!decoded.ok) throw invalidField('image.contentBase64', 'Invalid file content.')
  if (!matchesMagicBytes(input.image.mimeType, decoded.bytes)) {
    throw invalidField(
      'image.contentBase64',
      'The file content does not match its declared type.',
    )
  }

  const text = await recognizeCertificateText(decoded.bytes)
  if (!text.trim()) {
    return {
      documentType: 'vat_certificate',
      typeConfidence: 0.15,
      fields: [],
      warning: 'Could not read text from this image. Use a clearer photo and try again.',
    }
  }

  const parsed = parseVatCertificateOcr(text)
  const hasCore = parsed.fields.some((item) =>
    ['trn', 'companyName', 'address'].includes(item.key),
  )

  return {
    documentType: 'vat_certificate',
    typeConfidence: parsed.confidence,
    fields: parsed.fields.map((item) => ({
      key: item.key,
      value: item.value,
      confidence: item.confidence,
    })),
    rawTextPreview: text.slice(0, 800),
    ...(hasCore
      ? {}
      : {
          warning:
            'Could not read TRN, company name, or address. Capture the full VAT certificate clearly and try again.',
        }),
  }
}
