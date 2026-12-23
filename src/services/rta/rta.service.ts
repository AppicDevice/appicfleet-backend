import { PERMISSIONS } from '../../constants/permissions.js'
import { logger } from '../../lib/logger/index.js'
import {
  findLatestRtaSnapshot,
  findRtaSnapshotById,
  insertRtaSnapshot,
  listRtaSnapshots,
  type RtaSnapshotRecord,
} from '../../repositories/rta/rta-snapshot.repository.js'
import type { AccessContext } from '../../types/access.js'
import { forbiddenError, notFound } from '../../utils/httpErrors.js'
import { resolvePagination, toPaginated } from '../../utils/pagination.js'
import { assertPermission } from '../authorization/authorization.service.js'
import {
  assertBoundClientId,
  parseOptionalDate,
  resolveIngestOrganization,
} from '../integrations/integration.service.js'
import type { CreateRtaBody, ListRtaQuery } from '../../validations/rta.validation.js'

function toPublic(record: RtaSnapshotRecord) {
  return {
    id: record.id,
    client_id: record.client_id,
    traffic_file_no: record.traffic_file_no,
    total_tickets: record.total_tickets,
    total_amount: record.total_amount,
    fines: record.fines,
    created_at: record.createdAt.toISOString(),
    updated_at: record.updatedAt.toISOString(),
  }
}

export async function saveRtaSnapshot(input: {
  access?: AccessContext
  integrationOrganizationId?: string
  via: 'api_key' | 'jwt' | 'public'
  body: CreateRtaBody
  requestedOrganizationId?: string
}) {
  if (input.via === 'jwt') {
    if (!input.access) throw notFound('Client was not found.')
    assertPermission(input.access, PERMISSIONS.FINE_CREATE)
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
  await assertBoundClientId(organizationId, 'rta', input.body.client_id)
  const saved = await insertRtaSnapshot({
    organizationId,
    client_id: input.body.client_id,
    traffic_file_no: input.body.traffic_file_no,
    total_tickets: input.body.total_tickets,
    total_amount: input.body.total_amount,
    fines: input.body.fines as Record<string, unknown>[],
  })
  logger.info('RTA snapshot saved', {
    module: 'rta',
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
    assertPermission(input.access, PERMISSIONS.FINE_VIEW)
  }
  return resolveIngestOrganization({
    integrationOrganizationId: input.integrationOrganizationId,
    access: input.access,
    requestedOrganizationId: input.requestedOrganizationId,
  })
}

export async function listRtaDirectory(input: {
  access?: AccessContext
  integrationOrganizationId?: string
  via: 'api_key' | 'jwt'
  query: ListRtaQuery
}) {
  const organizationId = await organizationForRead({
    ...input,
    requestedOrganizationId: input.query.organizationId,
  })
  const pagination = resolvePagination(input.query)
  const page = await listRtaSnapshots({
    organizationId,
    skip: pagination.skip,
    take: pagination.take,
    from: parseOptionalDate(input.query.from, 'from'),
    to: parseOptionalDate(input.query.to, 'to'),
  })
  return toPaginated(page.items.map(toPublic), pagination.page, pagination.limit, page.total)
}

export async function getLatestRta(input: {
  access?: AccessContext
  integrationOrganizationId?: string
  via: 'api_key' | 'jwt'
  requestedOrganizationId?: string
}) {
  const organizationId = await organizationForRead(input)
  const latest = await findLatestRtaSnapshot(organizationId)
  if (!latest) throw notFound('RTA record was not found.')
  return toPublic(latest)
}

export async function getRtaById(input: {
  access?: AccessContext
  integrationOrganizationId?: string
  via: 'api_key' | 'jwt'
  id: string
  requestedOrganizationId?: string
}) {
  const organizationId = await organizationForRead(input)
  const record = await findRtaSnapshotById(organizationId, input.id)
  if (!record) throw notFound('RTA record was not found.')
  return toPublic(record)
}
