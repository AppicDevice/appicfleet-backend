import mongoose from 'mongoose'
import { AppError } from './AppError.js'
import { ERROR_CODES } from './errorCodes.js'

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : ''
}

function fieldErrorsFromMongooseValidation(
  error: mongoose.Error.ValidationError,
): Record<string, string[]> {
  const fieldErrors: Record<string, string[]> = {}
  for (const [path, entry] of Object.entries(error.errors)) {
    const message = entry?.message?.trim() || 'Invalid value'
    const existing = fieldErrors[path] ?? []
    existing.push(message)
    fieldErrors[path] = existing
  }
  return fieldErrors
}

function summarizeFieldErrors(fieldErrors: Record<string, string[]>): string {
  return Object.entries(fieldErrors)
    .map(([path, messages]) => `${path}: ${messages.join('; ')}`)
    .join(' ')
}

export function toDatabaseAppError(error: unknown, conflictMessage: string): AppError | null {
  if (error instanceof mongoose.Error.CastError) {
    const path = error.path?.trim()
    const message = path
      ? `${path}: The value is invalid.`
      : 'The identifier is invalid.'
    return new AppError(message, 400, ERROR_CODES.VALIDATION_ERROR, {
      cause: error,
      fieldErrors: path ? { [path]: ['The value is invalid.'] } : undefined,
    })
  }

  if (error instanceof mongoose.Error.ValidationError) {
    const fieldErrors = fieldErrorsFromMongooseValidation(error)
    const summary = summarizeFieldErrors(fieldErrors)
    return new AppError(
      summary || 'The record could not be saved.',
      422,
      ERROR_CODES.VALIDATION_ERROR,
      {
        cause: error,
        fieldErrors: Object.keys(fieldErrors).length > 0 ? fieldErrors : undefined,
      },
    )
  }

  if (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 11000
  ) {
    const duplicate = error as {
      keyValue?: Record<string, unknown>
      keyPattern?: Record<string, unknown>
    }
    const keys = Object.keys(duplicate.keyValue ?? duplicate.keyPattern ?? {})
    const detail =
      keys.length > 0
        ? `${conflictMessage} (duplicate: ${keys.join(', ')})`
        : conflictMessage
    return new AppError(detail, 409, ERROR_CODES.CONFLICT, {
      cause: error,
      fieldErrors:
        keys.length > 0
          ? Object.fromEntries(keys.map((key) => [key, ['This value is already in use.']]))
          : undefined,
    })
  }

  const name = errorName(error)
  if (
    name === 'MongoServerSelectionError' ||
    name === 'MongooseServerSelectionError' ||
    name === 'MongoNetworkError' ||
    name === 'MongoServerError'
  ) {
    if (name === 'MongoServerError') return null
    return new AppError('The database is unavailable.', 503, ERROR_CODES.DATABASE_UNAVAILABLE, {
      cause: error,
    })
  }

  return null
}

export function rethrowDatabaseError(error: unknown, conflictMessage: string): never {
  const mapped = toDatabaseAppError(error, conflictMessage)
  if (mapped) throw mapped
  throw error
}
