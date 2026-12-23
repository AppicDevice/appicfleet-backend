import { randomBytes } from 'node:crypto'
import { PERMISSIONS } from '../../constants/permissions.js'
import { ENTITY_STATUSES } from '../../constants/roles.js'
import { logger } from '../../lib/logger/index.js'
import { hashApiKey } from '../../middlewares/integration-auth.middleware.js'
import {
  bindClientId,
  findCredentialByClientId,
  findCredentialByOrganization,
  upsertCredentialKey,
} from '../../repositories/integrations/integration-credential.repository.js'
import {
  findOldestActiveOrganizationId,
  findOrganizationById,
} from '../../repositories/organizations/organization.repository.js'
import { findLatestRtaSnapshotByClientId } from '../../repositories/rta/rta-snapshot.repository.js'
import { findLatestSalikSnapshotByClientId } from '../../repositories/salik/salik-snapshot.repository.js'
import type { AccessContext } from '../../types/access.js'
import { forbiddenError, invalidField, notFound } from '../../utils/httpErrors.js'
import { assertPermission } from '../authorization/authorization.service.js'
import { resolveVehicleOrganization } from '../vehicles/vehicle-access.js'

export type IngestActor = {
  organizationId: string
  via: 'api_key' | 'jwt'
}

export async function resolveIngestOrganization(input: {
  integrationOrganizationId?: string
  access?: AccessContext
  requestedOrganizationId?: string
}): Promise<string> {
  if (input.integrationOrganizationId) {
    const organization = await findOrganizationById(input.integrationOrganizationId)
    if (!organization) throw notFound('Client was not found.')
    if (organization.status !== ENTITY_STATUSES.ACTIVE) throw forbiddenError('Client is not active.')
    return organization.id
  }
  if (!input.access) throw forbiddenError('You do not have access to an organization.')
  const organizationId = resolveVehicleOrganization(input.access, input.requestedOrganizationId)
  const organization = await findOrganizationById(organizationId)
  if (!organization) throw notFound('Client was not found.')
  if (organization.status !== ENTITY_STATUSES.ACTIVE) throw forbiddenError('Client is not active.')
  return organizationId
}

/** Public POST has no token: resolve the tenant from a prior client_id bind or snapshot. */
export async function resolvePublicIngestOrganization(
  kind: 'salik' | 'rta',
  clientId: string,
): Promise<string> {
  const credential = await findCredentialByClientId(kind, clientId)
  if (credential) {
    return resolveIngestOrganization({ integrationOrganizationId: credential.organizationId })
  }

  const snapshot =
    kind === 'salik'
      ? await findLatestSalikSnapshotByClientId(clientId)
      : await findLatestRtaSnapshotByClientId(clientId)
  if (snapshot) {
    await bindClientId(snapshot.organizationId, kind, clientId)
    return resolveIngestOrganization({ integrationOrganizationId: snapshot.organizationId })
  }

  // shortcut: public POST has no tenant token; first unbound client_id lands on the oldest active organization
  const fallbackId = await findOldestActiveOrganizationId()
  if (!fallbackId) throw notFound('Client was not found.')
  await bindClientId(fallbackId, kind, clientId)
  return resolveIngestOrganization({ integrationOrganizationId: fallbackId })
}

export async function assertBoundClientId(
  organizationId: string,
  kind: 'salik' | 'rta',
  clientId: string,
): Promise<void> {
  const credential = await findCredentialByOrganization(organizationId)
  const bound = kind === 'salik' ? credential?.salikClientId : credential?.rtaClientId
  if (bound && bound !== clientId) {
    throw forbiddenError('client_id does not match the authenticated client.')
  }
  if (!bound) {
    await bindClientId(organizationId, kind, clientId)
  }
}

export async function issueIntegrationApiKey(ctx: AccessContext, requestedOrganizationId?: string) {
  assertPermission(ctx, PERMISSIONS.ORGANIZATIONS_MANAGE)
  const organizationId = await resolveIngestOrganization({
    access: ctx,
    requestedOrganizationId,
  })
  const apiKey = `fsr_${randomBytes(32).toString('base64url')}`
  const record = await upsertCredentialKey({
    organizationId,
    keyHash: hashApiKey(apiKey),
    keyPrefix: apiKey.slice(0, 12),
  })
  logger.info('Integration API key issued', {
    module: 'integrations',
    operation: 'issue_api_key',
    organizationId,
    keyPrefix: record.keyPrefix,
  })
  return {
    organizationId,
    apiKey,
    keyPrefix: record.keyPrefix,
    salikClientId: record.salikClientId ?? null,
    rtaClientId: record.rtaClientId ?? null,
  }
}

export async function getIntegrationCredentialStatus(ctx: AccessContext, requestedOrganizationId?: string) {
  assertPermission(ctx, PERMISSIONS.ORGANIZATIONS_MANAGE)
  const organizationId = await resolveIngestOrganization({
    access: ctx,
    requestedOrganizationId,
  })
  const record = await findCredentialByOrganization(organizationId)
  return {
    organizationId,
    hasApiKey: Boolean(record?.keyHash),
    keyPrefix: record?.keyPrefix ?? null,
    salikClientId: record?.salikClientId ?? null,
    rtaClientId: record?.rtaClientId ?? null,
  }
}

export function parseOptionalDate(value: string | undefined, field: string): Date | undefined {
  if (!value) return undefined
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) {
    throw invalidField(field, `${field} must be a valid date.`)
  }
  return parsed
}
