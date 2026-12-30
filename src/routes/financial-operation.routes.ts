import { Router } from 'express'
import {
  getFinancialOperationHandler,
  lookupFinancialOperationHandler,
} from '../controllers/finance/financial-operation.controller.js'
import { authenticate } from '../middlewares/auth.middleware.js'
import { validate } from '../middlewares/validation.middleware.js'
import { idParamsSchema, objectIdSchema } from '../validations/common.validation.js'
import { z } from 'zod'

const lookupQuerySchema = z.object({
  operationType: z.string().trim().min(3).max(64),
  sourceId: objectIdSchema,
  organizationId: objectIdSchema.optional(),
})

export const financialOperationRouter = Router()
financialOperationRouter.use(authenticate)
financialOperationRouter.get('/', validate({ query: lookupQuerySchema }), lookupFinancialOperationHandler)
financialOperationRouter.get('/:id', validate({ params: idParamsSchema }), getFinancialOperationHandler)
