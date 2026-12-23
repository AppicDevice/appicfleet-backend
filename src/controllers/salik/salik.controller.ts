import type { Request } from 'express'
import { sendSuccess } from '../../helpers/response.js'
import { getValidated } from '../../middlewares/validation.middleware.js'
import { getLatestSalik, getSalikById, listSalikDirectory, saveSalikSnapshot } from '../../services/salik/salik.service.js'
import type { ValidatedRequest } from '../../types/http.js'
import { asyncHandler } from '../../utils/asyncHandler.js'
import type { CreateSalikBody, ListSalikQuery } from '../../validations/salik.validation.js'

function actor(req: Request) {
  return {
    access: req.access,
    integrationOrganizationId: req.integrationAuth?.organizationId,
    via: (req.integrationAuth?.via ?? (req.access ? 'jwt' : 'public')) as 'api_key' | 'jwt' | 'public',
  }
}

export const createSalikHandler = asyncHandler(async (req, res) => {
  const { body, query } = getValidated<ValidatedRequest<CreateSalikBody, { organizationId?: string }>>(req)
  const raw = req.body as CreateSalikBody
  sendSuccess(
    res,
    'Salik data saved successfully',
    await saveSalikSnapshot({
      ...actor(req),
      body: {
        ...body,
        toll_trips: Array.isArray(raw.toll_trips) ? raw.toll_trips : body.toll_trips,
        parking: Array.isArray(raw.parking) ? raw.parking : body.parking,
      },
      requestedOrganizationId: body.organizationId ?? query?.organizationId,
    }),
    201,
  )
})

export const listSalikHandler = asyncHandler(async (req, res) => {
  const { query } = getValidated<ValidatedRequest<unknown, ListSalikQuery>>(req)
  sendSuccess(res, 'Salik records loaded successfully.', await listSalikDirectory({ ...actor(req), query }))
})

export const getLatestSalikHandler = asyncHandler(async (req, res) => {
  const { query } = getValidated<ValidatedRequest<unknown, { organizationId?: string }>>(req)
  sendSuccess(
    res,
    'Latest Salik record loaded successfully.',
    await getLatestSalik({ ...actor(req), requestedOrganizationId: query.organizationId }),
  )
})

export const getSalikHandler = asyncHandler(async (req, res) => {
  const { params, query } = getValidated<ValidatedRequest<unknown, { organizationId?: string }, { id: string }>>(req)
  sendSuccess(
    res,
    'Salik record loaded successfully.',
    await getSalikById({ ...actor(req), id: params.id, requestedOrganizationId: query.organizationId }),
  )
})
