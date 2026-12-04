import { PERMISSIONS } from '../../constants/permissions.js'
import type { AccessContext } from '../../types/access.js'
import { forbiddenError, invalidField } from '../../utils/httpErrors.js'
import { hasPermission } from '../authorization/authorization.service.js'
import { decodeBase64Content, matchesMagicBytes } from '../customers/upload-rules.js'
import { recognizeCertificateText } from '../ocr/local-ocr.provider.js'
import type { TradeLicenseOcrBody } from '../../validations/contract.validation.js'
import { parseTradeLicenseOcr } from './trade-license-ocr.parser.js'

/**
 * OCR preview for a UAE / Dubai commercial (trade) license — single image.
 * Fills Issuing company trade license number + expiry.
 */
export async function previewTradeLicenseOcr(ctx: AccessContext, input: TradeLicenseOcrBody) {
  const canOcr =
    hasPermission(ctx, PERMISSIONS.CONTRACT_CREATE) ||
    hasPermission(ctx, PERMISSIONS.CONTRACT_UPDATE)
  if (!canOcr) {
    throw forbiddenError('You do not have permission to scan trade licenses.')
  }

  if (input.image.mimeType === 'application/pdf') {
    return {
      documentType: 'trade_license',
      typeConfidence: 0.2,
      fields: [] as Array<{ key: string; value: string; confidence: number }>,
      warning: 'Use a clear photo or screenshot of the trade license (PDF is not supported).',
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
      documentType: 'trade_license',
      typeConfidence: 0.15,
      fields: [],
      warning: 'Could not read text from this image. Use a clearer photo and try again.',
    }
  }

  const parsed = parseTradeLicenseOcr(text)
  const hasCore = parsed.fields.some(
    (item) => item.key === 'licenseNumber' || item.key === 'expiryDate',
  )

  return {
    documentType: 'trade_license',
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
            'Could not read license number or expiry date. Capture the license details clearly and try again.',
        }),
  }
}
