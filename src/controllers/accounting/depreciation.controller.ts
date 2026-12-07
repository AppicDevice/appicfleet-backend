import { getRequestMeta } from '../../helpers/requestMeta.js'
import { sendSuccess } from '../../helpers/response.js'
import { requireAccess } from '../../middlewares/auth.middleware.js'
import { getValidated } from '../../middlewares/validation.middleware.js'
import {
  createFixedAsset,
  getDepreciationAsset,
  listDepreciationAssets,
  previewDepreciation,
  runDepreciation,
  updateFixedAssetProspective,
} from '../../services/accounting/depreciation.service.js'
import type { ValidatedRequest } from '../../types/http.js'
import { asyncHandler } from '../../utils/asyncHandler.js'
import type { CustomerIdParams } from '../../validations/customer.validation.js'
import type {
  CreateAssetBody,
  ListAssetsQuery,
  RunDepreciationBody,
  UpdateAssetBody,
} from '../../validations/accounting-depreciation.validation.js'

export const listAssetsHandler = asyncHandler(async (req, res) => {
  const { query } = getValidated<ValidatedRequest<unknown, ListAssetsQuery>>(req)
  sendSuccess(
    res,
    'Fixed assets loaded.',
    await listDepreciationAssets(requireAccess(req), query as Record<string, unknown>),
  )
})

export const getAssetHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, CustomerIdParams>>(req)
  sendSuccess(res, 'Fixed asset loaded.', await getDepreciationAsset(requireAccess(req), params.id))
})

export const createAssetHandler = asyncHandler(async (req, res) => {
  const { body } = getValidated<ValidatedRequest<CreateAssetBody>>(req)
  sendSuccess(
    res,
    'Fixed asset created.',
    await createFixedAsset(requireAccess(req), body, getRequestMeta(req)),
    201,
  )
})

export const updateAssetHandler = asyncHandler(async (req, res) => {
  const { params, body } = getValidated<ValidatedRequest<UpdateAssetBody, unknown, CustomerIdParams>>(req)
  sendSuccess(
    res,
    'Fixed asset updated.',
    await updateFixedAssetProspective(requireAccess(req), params.id, body, getRequestMeta(req)),
  )
})

export const previewDepreciationHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, CustomerIdParams>>(req)
  const asOf = typeof req.query.asOf === 'string' ? new Date(req.query.asOf) : new Date()
  sendSuccess(
    res,
    'Depreciation preview calculated.',
    await previewDepreciation(requireAccess(req), params.id, asOf),
  )
})

export const runDepreciationHandler = asyncHandler(async (req, res) => {
  const { params, body } = getValidated<
    ValidatedRequest<RunDepreciationBody, unknown, CustomerIdParams>
  >(req)
  sendSuccess(
    res,
    'Depreciation posted.',
    await runDepreciation(requireAccess(req), params.id, body, getRequestMeta(req)),
  )
})
