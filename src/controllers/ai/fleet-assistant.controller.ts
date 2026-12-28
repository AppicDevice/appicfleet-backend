import { getRequestMeta } from '../../helpers/requestMeta.js'
import { sendSuccess } from '../../helpers/response.js'
import { requireAccess } from '../../middlewares/auth.middleware.js'
import { getValidated } from '../../middlewares/validation.middleware.js'
import {
  fleetAssistantStatus,
  runFleetAssistantTurn,
} from '../../services/ai/fleet-assistant/fleet-assistant.service.js'
import type { ValidatedRequest } from '../../types/http.js'
import { asyncHandler } from '../../utils/asyncHandler.js'
import type { FleetAssistantTurnBody } from '../../validations/fleet-assistant.validation.js'

export const fleetAssistantStatusHandler = asyncHandler(async (_req, res) => {
  sendSuccess(res, 'Fleet assistant status loaded.', fleetAssistantStatus())
})

export const fleetAssistantTurnHandler = asyncHandler(async (req, res) => {
  const { body } = getValidated<ValidatedRequest<FleetAssistantTurnBody>>(req)
  const result = await runFleetAssistantTurn(requireAccess(req), getRequestMeta(req), body)
  sendSuccess(res, 'Fleet assistant replied.', result)
})
