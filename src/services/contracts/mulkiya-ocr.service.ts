import { PERMISSIONS } from '../../constants/permissions.js'
import type { AccessContext } from '../../types/access.js'
import { forbiddenError, invalidField } from '../../utils/httpErrors.js'
import { hasPermission } from '../authorization/authorization.service.js'
import { decodeBase64Content, matchesMagicBytes } from '../customers/upload-rules.js'
import { recognizeCardText } from '../ocr/local-ocr.provider.js'
import type { MulkiyaOcrBody } from '../../validations/contract.validation.js'
import { mergeMulkiyaFields, parseMulkiyaOcr } from './mulkiya-ocr.parser.js'

function decodeSide(
  side: NonNullable<MulkiyaOcrBody['front']>,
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
 * OCR preview for UAE vehicle licence (Mulkiya) — front (owner/plate) + back (vehicle).
 */
export async function previewMulkiyaOcr(ctx: AccessContext, input: MulkiyaOcrBody) {
  const canOcr =
    hasPermission(ctx, PERMISSIONS.CONTRACT_CREATE) ||
    hasPermission(ctx, PERMISSIONS.CONTRACT_UPDATE)
  if (!canOcr) throw forbiddenError('You do not have permission to scan Mulkiya documents.')

  if (input.front.mimeType === 'application/pdf' || input.back?.mimeType === 'application/pdf') {
    return {
      documentType: 'mulkiya',
      typeConfidence: 0.2,
      fields: [] as Array<{ key: string; value: string; confidence: number }>,
      warning: 'PDF Mulkiya scans are not supported yet. Upload clear photos of both sides.',
    }
  }

  const frontBytes = decodeSide(input.front, 'front')
  const frontText = await recognizeCardText(frontBytes)
  const frontParsed = parseMulkiyaOcr(frontText)

  let backParsed = null as ReturnType<typeof parseMulkiyaOcr> | null
  let backText = ''
  if (input.back) {
    const backBytes = decodeSide(input.back, 'back')
    backText = await recognizeCardText(backBytes)
    backParsed = parseMulkiyaOcr(backText)
  }

  const fields = mergeMulkiyaFields([
    frontParsed.fields,
    ...(backParsed ? [backParsed.fields] : []),
  ])

  const typeConfidence = Math.max(
    frontParsed.confidence,
    backParsed?.confidence ?? 0,
  )

  const hasCore = fields.some((item) =>
    ['plateNumber', 'chassisNumber', 'vin', 'make', 'model', 'year'].includes(item.key),
  )

  const combinedPreview = [frontText, backText].filter(Boolean).join('\n---\n').slice(0, 800)

  return {
    documentType: 'mulkiya',
    typeConfidence,
    fields: fields.map((item) => ({
      key: item.key,
      value: item.value,
      confidence: item.confidence,
    })),
    rawTextPreview: combinedPreview,
    ...(hasCore
      ? {}
      : {
          warning:
            'Could not read plate, chassis, or vehicle type. Capture both sides clearly and try again.',
        }),
  }
}
