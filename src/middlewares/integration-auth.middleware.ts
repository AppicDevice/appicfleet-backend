import { createHash } from 'node:crypto'
import type { RequestHandler } from 'express'
import type { PermissionInput } from '../constants/permissions.js'
import { ENTITY_STATUSES } from '../constants/roles.js'
import { AppError } from '../exceptions/AppError.js'
import { ERROR_CODES } from '../exceptions/errorCodes.js'
import { findCredentialByKeyHash } from '../repositories/integrations/integration-credential.repository.js'
import { findOrganizationById } from '../repositories/organizations/organization.repository.js'
import { asyncHandler } from '../utils/asyncHandler.js'
import { authenticate, requirePermission } from './auth.middleware.js'

export function hashApiKey(apiKey: string): string {
  return createHash('sha256').update(apiKey).digest('hex')
}

function readApiKey(req: { header(name: string): string | undefined }): string | undefined {
  const headerKey = req.header('x-api-key')?.trim()
  if (headerKey) return headerKey
  const authorization = req.header('authorization')?.trim()
  if (!authorization) return undefined
  const match = /^Bearer\s+(\S+)$/i.exec(authorization)
  const token = match?.[1]
  if (token?.startsWith('fsr_')) return token
  return undefined
}

/**
 * Accepts a tenant API key (`X-API-Key` or `Authorization: Bearer fsr_...`) or the existing JWT.
 * The API key identifies the organization; the request body never does.
 */
export const authenticateSalikRta: RequestHandler = asyncHandler(async (req, res, next) => {
  const apiKey = readApiKey(req)
  if (!apiKey) {
    authenticate(req, res, next)
    return
  }

  const credential = await findCredentialByKeyHash(hashApiKey(apiKey))
  if (!credential) {
    throw new AppError('API key is invalid.', 401, ERROR_CODES.UNAUTHENTICATED)
  }

  const organization = await findOrganizationById(credential.organizationId)
  if (!organization) {
    throw new AppError('Client was not found.', 404, ERROR_CODES.NOT_FOUND)
  }
  if (organization.status !== ENTITY_STATUSES.ACTIVE) {
    throw new AppError('Client is not active.', 403, ERROR_CODES.FORBIDDEN)
  }

  req.integrationAuth = { organizationId: organization.id, via: 'api_key' }
  next()
})

/** JWT callers still need the matching view/create permission. API keys skip RBAC. */
export function requireJwtPermission(permission: PermissionInput): RequestHandler {
  return (req, res, next) => {
    if (req.integrationAuth?.via === 'api_key') {
      next()
      return
    }
    requirePermission(permission)(req, res, next)
  }
}
