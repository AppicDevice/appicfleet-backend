import { PERMISSIONS } from '../../constants/permissions.js'
import type { AccessContext } from '../../types/access.js'
import { forbiddenError, invalidField } from '../../utils/httpErrors.js'
import { hasPermission } from '../authorization/authorization.service.js'
import { decodeBase64Content, matchesMagicBytes } from '../customers/upload-rules.js'
import { recognizeReceiptText } from '../ocr/local-ocr.provider.js'
import { parseFuelExpenseOcr } from './expense-fuel-ocr.parser.js'
import { parseParkingExpenseOcr } from './expense-parking-ocr.parser.js'
import { parseVehicleServiceExpenseOcr } from './expense-vehicle-service-ocr.parser.js'
import type { ExpenseDocumentOcrBody } from '../../validations/procurement.validation.js'

export const EXPENSE_OCR_TYPES = {
  PARKING: 'parking',
  VEHICLE_SERVICE: 'vehicle_service',
  FUEL: 'fuel',
} as const

export type ExpenseOcrType = (typeof EXPENSE_OCR_TYPES)[keyof typeof EXPENSE_OCR_TYPES]

/**
 * Preview OCR for expense receipts (parking, vehicle service, fuel).
 */
export async function previewExpenseDocumentOcr(ctx: AccessContext, input: ExpenseDocumentOcrBody) {
  const canOcr =
    hasPermission(ctx, PERMISSIONS.EXPENSE_CREATE) || hasPermission(ctx, PERMISSIONS.EXPENSE_EDIT)
  if (!canOcr) throw forbiddenError('You do not have permission to scan expense receipts.')

  const expenseType = String(input.expenseType).toLowerCase() as ExpenseOcrType
  const supported = new Set<string>([
    EXPENSE_OCR_TYPES.PARKING,
    EXPENSE_OCR_TYPES.VEHICLE_SERVICE,
    EXPENSE_OCR_TYPES.FUEL,
  ])
  if (!supported.has(expenseType)) {
    return {
      expenseType,
      receiptKind: 'unsupported',
      typeConfidence: 0,
      fields: [] as Array<{ key: string; value: string; confidence: number }>,
      warning: `${expenseType} OCR is not available yet.`,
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
  if (input.image.mimeType === 'application/pdf') {
    return {
      expenseType,
      receiptKind: 'unknown',
      typeConfidence: 0.3,
      fields: [],
      warning: 'PDF receipts are not supported yet. Upload a photo or screenshot.',
    }
  }

  const text = await recognizeReceiptText(decoded.bytes)
  if (!text.trim()) {
    return {
      expenseType,
      receiptKind: 'unknown',
      typeConfidence: 0.2,
      fields: [],
      warning:
        'Could not read text from this image. Use a clearer photo or screenshot and try again.',
    }
  }

  const parsed =
    expenseType === EXPENSE_OCR_TYPES.FUEL
      ? parseFuelExpenseOcr(text)
      : expenseType === EXPENSE_OCR_TYPES.VEHICLE_SERVICE
        ? parseVehicleServiceExpenseOcr(text)
        : parseParkingExpenseOcr(text)

  const hasAmount = parsed.fields.some((item) => item.key === 'amount')
  const amountWarning =
    expenseType === EXPENSE_OCR_TYPES.FUEL
      ? 'Fuel receipt was scanned but the total amount was not found. Check the image and fill amount manually.'
      : expenseType === EXPENSE_OCR_TYPES.VEHICLE_SERVICE
        ? 'Vehicle service receipt was scanned but the total amount was not found. Check the image and fill amount manually.'
        : 'Parking receipt was scanned but the fee amount was not found. Check the image and fill amount manually.'

  return {
    expenseType,
    receiptKind: parsed.receiptKind,
    typeConfidence: parsed.typeConfidence,
    fields: parsed.fields.map((item) => ({
      key: item.key,
      value: item.value,
      confidence: item.confidence,
    })),
    rawTextPreview: text.slice(0, 500),
    ...(hasAmount ? {} : { warning: amountWarning }),
  }
}
