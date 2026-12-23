import type { Request } from 'express'
import { sendSuccess } from '../../helpers/response.js'
import { getValidated } from '../../middlewares/validation.middleware.js'
import { getLatestRta, getRtaById, listRtaDirectory, saveRtaSnapshot } from '../../services/rta/rta.service.js'
import type { ValidatedRequest } from '../../types/http.js'
import { asyncHandler } from '../../utils/asyncHandler.js'
import type { CreateRtaBody, ListRtaQuery } from '../../validations/rta.validation.js'

function actor(req: Request) {
  return {
    access: req.access,
    integrationOrganizationId: req.integrationAuth?.organizationId,
    via: (req.integrationAuth?.via ?? (req.access ? 'jwt' : 'public')) as 'api_key' | 'jwt' | 'public',
  }
}

export const createRtaHandler = asyncHandler(async (req, res) => {
  const { body, query } = getValidated<ValidatedRequest<CreateRtaBody, { organizationId?: string }>>(req)
  const raw = req.body as CreateRtaBody
  sendSuccess(
    res,
    'RTA data saved successfully',
    await saveRtaSnapshot({
      ...actor(req),
      body: {
        ...body,
        fines: Array.isArray(raw.fines) ? raw.fines : body.fines,
      },
      requestedOrganizationId: body.organizationId ?? query?.organizationId,
    }),
    201,
  )
})

export const listRtaHandler = asyncHandler(async (req, res) => {
  const { query } = getValidated<ValidatedRequest<unknown, ListRtaQuery>>(req)
  sendSuccess(res, 'RTA records loaded successfully.', await listRtaDirectory({ ...actor(req), query }))
})

export const getLatestRtaHandler = asyncHandler(async (req, res) => {
  const { query } = getValidated<ValidatedRequest<unknown, { organizationId?: string }>>(req)
  sendSuccess(
    res,
    'Latest RTA record loaded successfully.',
    await getLatestRta({ ...actor(req), requestedOrganizationId: query.organizationId }),
  )
})

export const getRtaHandler = asyncHandler(async (req, res) => {
  const { params, query } = getValidated<ValidatedRequest<unknown, { organizationId?: string }, { id: string }>>(req)
  sendSuccess(
    res,
    'RTA record loaded successfully.',
    await getRtaById({ ...actor(req), id: params.id, requestedOrganizationId: query.organizationId }),
  )
})
