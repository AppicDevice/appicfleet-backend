import { Router } from 'express'
import {
  fleetAssistantStatusHandler,
  fleetAssistantTurnHandler,
} from '../controllers/ai/fleet-assistant.controller.js'
import { authenticate } from '../middlewares/auth.middleware.js'
import { validate } from '../middlewares/validation.middleware.js'
import { fleetAssistantTurnBodySchema } from '../validations/fleet-assistant.validation.js'

export const fleetAssistantRouter = Router()

fleetAssistantRouter.use(authenticate)
fleetAssistantRouter.get('/status', fleetAssistantStatusHandler)
fleetAssistantRouter.post('/chat', validate({ body: fleetAssistantTurnBodySchema }), fleetAssistantTurnHandler)
