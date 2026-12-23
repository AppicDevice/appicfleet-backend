import { PERMISSIONS } from '../../constants/permissions.js'
import { logger } from '../../lib/logger/index.js'
import {
  findLatestSalikSnapshot,
  findSalikSnapshotById,
  insertSalikSnapshot,
  listSalikSnapshots,
  type SalikSnapshotRecord,
} from '../../repositories/salik/salik-snapshot.repository.js'
import type { AccessContext } from '../../types/access.js'
import { forbiddenError, notFound } from '../../utils/httpErrors.js'
import { resolvePagination, toPaginated } from '../../utils/pagination.js'
import { assertPermission } from '../authorization/authorization.service.js'
import {
  assertBoundClientId,
  parseOptionalDate,
  resolveIngestOrganization,
} from '../integrations/integration.service.js'
import type { CreateSalikBody, ListSalikQuery } from '../../validations/salik.validation.js'

function toPublic(record: SalikSnapshotRecord) {
  return {
    id: record.id,
    client_id: record.client_id,
    account_name: record.account_name,
    available_balance: record.available_balance,
    last_updated: record.last_updated,
    toll_trips: record.toll_trips,
    parking: record.parking,
    parking_pending_amount: record.parking_pending_amount,
    created_at: record.createdAt.toISOString(),
    updated_at: record.updatedAt.toISOString(),
  }
}

export async function saveSalikSnapshot(input: {
  access?: AccessContext
  integrationOrganizationId?: string
  via: 'api_key' | 'jwt' | 'public'
  body: CreateSalikBody
  requestedOrganizationId?: string
}) {
  if (input.via === 'jwt') {
    if (!input.access) throw notFound('Client was not found.')
    assertPermission(input.access, PERMISSIONS.TOLL_CREATE)
  }
  const organizationId =
    input.via === 'public'
      ? await resolveIngestOrganization({ integrationOrganizationId: input.body.organizationId })
      : await resolveIngestOrganization({
          integrationOrganizationId: input.integrationOrganizationId,
          access: input.access,
          requestedOrganizationId: input.requestedOrganizationId,
        })
  if (organizationId !== input.body.organizationId) {
    throw forbiddenError('organizationId does not match the authenticated client.')
  }
  await assertBoundClientId(organizationId, 'salik', input.body.client_id)
  const saved = await insertSalikSnapshot({
    organizationId,
    client_id: input.body.client_id,
    account_name: input.body.account_name,
    available_balance: input.body.available_balance,
    last_updated: input.body.last_updated,
    toll_trips: input.body.toll_trips as Record<string, unknown>[],
    parking: input.body.parking as Record<string, unknown>[],
    parking_pending_amount: input.body.parking_pending_amount,
  })
  logger.info('Salik snapshot saved', {
    module: 'salik',
    operation: 'create',
    organizationId,
    snapshotId: saved.id,
  })
  return { id: saved.id, client_id: saved.client_id }
}

async function organizationForRead(input: {
  access?: AccessContext
  integrationOrganizationId?: string
  via: 'api_key' | 'jwt'
  requestedOrganizationId?: string
}) {
  if (input.via === 'jwt') {
    if (!input.access) throw notFound('Client was not found.')
    assertPermission(input.access, PERMISSIONS.TOLL_VIEW)
  }
  return resolveIngestOrganization({
    integrationOrganizationId: input.integrationOrganizationId,
    access: input.access,
    requestedOrganizationId: input.requestedOrganizationId,
  })
}

export async function listSalikDirectory(input: {
  access?: AccessContext
  integrationOrganizationId?: string
  via: 'api_key' | 'jwt'
  query: ListSalikQuery
}) {
  const organizationId = await organizationForRead({
    ...input,
    requestedOrganizationId: input.query.organizationId,
  })
  const pagination = resolvePagination(input.query)
  const page = await listSalikSnapshots({
    organizationId,
    skip: pagination.skip,
    take: pagination.take,
    from: parseOptionalDate(input.query.from, 'from'),
    to: parseOptionalDate(input.query.to, 'to'),
  })
  return toPaginated(page.items.map(toPublic), pagination.page, pagination.limit, page.total)
}

export async function getLatestSalik(input: {
  access?: AccessContext
  integrationOrganizationId?: string
  via: 'api_key' | 'jwt'
  requestedOrganizationId?: string
}) {
  const organizationId = await organizationForRead(input)
  const latest = await findLatestSalikSnapshot(organizationId)
  if (!latest) throw notFound('Salik record was not found.')
  return toPublic(latest)
}

export async function getSalikById(input: {
  access?: AccessContext
  integrationOrganizationId?: string
  via: 'api_key' | 'jwt'
  id: string
  requestedOrganizationId?: string
}) {
  const organizationId = await organizationForRead(input)
  const record = await findSalikSnapshotById(organizationId, input.id)
  if (!record) throw notFound('Salik record was not found.')
  return toPublic(record)
}
