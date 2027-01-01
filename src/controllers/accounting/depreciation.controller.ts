import { getRequestMeta } from '../../helpers/requestMeta.js'
import { sendSuccess } from '../../helpers/response.js'
import { requireAccess } from '../../middlewares/auth.middleware.js'
import { getValidated } from '../../middlewares/validation.middleware.js'
import {
  capitalizeFixedAsset,
  createFixedAsset,
  disposeFixedAsset,
  getDepreciationAsset,
  getDepreciationSchedule,
  impairFixedAsset,
  listDepreciationAssets,
  previewDepreciation,
  revalueFixedAsset,
  runDepreciation,
  transferFixedAsset,
  updateFixedAssetProspective,
} from '../../services/accounting/depreciation.service.js'
import type { ValidatedRequest } from '../../types/http.js'
import { asyncHandler } from '../../utils/asyncHandler.js'
import type { CustomerIdParams } from '../../validations/customer.validation.js'
import type {
  CapitalizeAssetBody,
  CreateAssetBody,
  DisposeAssetBody,
  ImpairAssetBody,
  ListAssetsQuery,
  PreviewDepreciationQuery,
  RevalueAssetBody,
  RunDepreciationBody,
  TransferAssetBody,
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

export const getAssetScheduleHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, CustomerIdParams>>(req)
  sendSuccess(res, 'Depreciation schedule loaded.', await getDepreciationSchedule(requireAccess(req), params.id))
})

export const createAssetHandler = asyncHandler(async (req, res) => {
  const { body } = getValidated<ValidatedRequest<CreateAssetBody>>(req)
  sendSuccess(
    res,
    'Fixed asset acquired.',
    await createFixedAsset(requireAccess(req), body, getRequestMeta(req)),
    201,
  )
})

export const capitalizeAssetHandler = asyncHandler(async (req, res) => {
  const { params, body } = getValidated<
    ValidatedRequest<CapitalizeAssetBody, unknown, CustomerIdParams>
  >(req)
  sendSuccess(
    res,
    'Fixed asset capitalized.',
    await capitalizeFixedAsset(requireAccess(req), params.id, body, getRequestMeta(req)),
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
  const { params, query } = getValidated<
    ValidatedRequest<unknown, PreviewDepreciationQuery, CustomerIdParams>
  >(req)
  const asOf = query.asOf ?? new Date()
  sendSuccess(
    res,
    'Depreciation preview calculated.',
    await previewDepreciation(requireAccess(req), params.id, asOf),
  )
})

export const disposeAssetHandler = asyncHandler(async (req, res) => {
  const { params, body } = getValidated<
    ValidatedRequest<DisposeAssetBody, unknown, CustomerIdParams>
  >(req)
  sendSuccess(
    res,
    'Fixed asset disposed.',
    await disposeFixedAsset(requireAccess(req), params.id, body, getRequestMeta(req)),
  )
})

export const transferAssetHandler = asyncHandler(async (req, res) => {
  const { params, body } = getValidated<
    ValidatedRequest<TransferAssetBody, unknown, CustomerIdParams>
  >(req)
  sendSuccess(
    res,
    'Fixed asset transferred.',
    await transferFixedAsset(requireAccess(req), params.id, body, getRequestMeta(req)),
  )
})

export const revalueAssetHandler = asyncHandler(async (req, res) => {
  const { params, body } = getValidated<
    ValidatedRequest<RevalueAssetBody, unknown, CustomerIdParams>
  >(req)
  sendSuccess(
    res,
    'Fixed asset revalued.',
    await revalueFixedAsset(requireAccess(req), params.id, body, getRequestMeta(req)),
  )
})

export const impairAssetHandler = asyncHandler(async (req, res) => {
  const { params, body } = getValidated<
    ValidatedRequest<ImpairAssetBody, unknown, CustomerIdParams>
  >(req)
  sendSuccess(
    res,
    'Fixed asset impaired.',
    await impairFixedAsset(requireAccess(req), params.id, body, getRequestMeta(req)),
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
