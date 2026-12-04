import { sendSuccess } from '../../helpers/response.js'
import { requireAccess } from '../../middlewares/auth.middleware.js'
import { getValidated } from '../../middlewares/validation.middleware.js'
import {
  addAddon,
  changeAddon,
  getAddon,
  listAddonDirectory,
} from '../../services/addons/addon.service.js'
import type { ValidatedRequest } from '../../types/http.js'
import { asyncHandler } from '../../utils/asyncHandler.js'
import type {
  AddonIdParams,
  CreateAddonBody,
  ListAddonsQuery,
  UpdateAddonBody,
} from '../../validations/addon.validation.js'

export const listAddonsHandler = asyncHandler(async (req, res) => {
  const { query } = getValidated<ValidatedRequest<unknown, ListAddonsQuery>>(req)
  const result = await listAddonDirectory(requireAccess(req), query)
  sendSuccess(res, 'Add-ons retrieved successfully.', result)
})

export const getAddonHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, AddonIdParams>>(req)
  const addon = await getAddon(requireAccess(req), params.id)
  sendSuccess(res, 'Add-on retrieved successfully.', addon)
})

export const createAddonHandler = asyncHandler(async (req, res) => {
  const { body } = getValidated<ValidatedRequest<CreateAddonBody>>(req)
  const addon = await addAddon(requireAccess(req), body)
  sendSuccess(res, 'Add-on created successfully.', addon, 201)
})

export const updateAddonHandler = asyncHandler(async (req, res) => {
  const { body, params } =
    getValidated<ValidatedRequest<UpdateAddonBody, unknown, AddonIdParams>>(req)
  const addon = await changeAddon(requireAccess(req), params.id, body)
  sendSuccess(res, 'Add-on updated successfully.', addon)
})
