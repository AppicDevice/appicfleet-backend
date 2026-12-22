import { getRequestMeta } from '../../helpers/requestMeta.js'
import { sendSuccess } from '../../helpers/response.js'
import { requireAccess } from '../../middlewares/auth.middleware.js'
import { getValidated } from '../../middlewares/validation.middleware.js'
import {
  contractAssistantStatus,
  createContractFromAssistantDraft,
  runContractAssistantTurn,
} from '../../services/ai/contract-assistant/contract-assistant.service.js'
import { abortContractCreate, generateDeferredContractCreatePdfs } from '../../services/contracts/contract.service.js'
import type { ValidatedRequest } from '../../types/http.js'
import { asyncHandler } from '../../utils/asyncHandler.js'
import type {
  ContractAssistantCreateBody,
  ContractAssistantTurnBody,
} from '../../validations/contract.validation.js'

export const contractAssistantStatusHandler = asyncHandler(async (_req, res) => {
  sendSuccess(res, 'Contract AI assistant status loaded.', contractAssistantStatus())
})

export const contractAssistantTurnHandler = asyncHandler(async (req, res) => {
  const { body } = getValidated<ValidatedRequest<ContractAssistantTurnBody>>(req)
  const result = await runContractAssistantTurn(requireAccess(req), body)
  sendSuccess(res, 'Contract AI assistant replied.', result)
})

export const contractAssistantCreateHandler = asyncHandler(async (req, res) => {
  const { body } = getValidated<ValidatedRequest<ContractAssistantCreateBody>>(req)
  const access = requireAccess(req)
  const meta = getRequestMeta(req)
  let cancelled = false
  const mark = () => {
    if (!res.writableEnded) cancelled = true
  }
  req.on('aborted', mark)
  res.on('close', mark)
  const contract = await createContractFromAssistantDraft(access, meta, body, {
    isCancelled: () => cancelled || Boolean(req.aborted),
  })
  if (cancelled || req.aborted) {
    await abortContractCreate(
      access,
      { organizationId: body.organizationId, createKey: body.createKey, contractId: contract.id },
      meta,
    )
    return
  }
  sendSuccess(res, 'Contract created from AI assistant.', contract, 201)
  void generateDeferredContractCreatePdfs(access, contract, meta)
})
