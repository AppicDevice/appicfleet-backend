import {
  claimAmendmentKey,
  completeAmendmentKey,
  findAmendmentKey,
  hashContractRequest,
  releaseAmendmentKey,
} from '../../repositories/contracts/contract.repository.js'
import { conflict } from '../../utils/httpErrors.js'

const WAIT_ATTEMPTS = 25
const WAIT_MS = 400

export type AmendmentOperation = 'extend' | 'replace' | 'amend'

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export function amendmentIdempotencyKey(
  operation: AmendmentOperation,
  contractId: string,
  clientKey: string,
): string {
  return `amend:${operation}:${contractId}:${clientKey.trim()}`
}

export function amendmentRequestHash(payload: Record<string, unknown>): string {
  const copy = { ...payload }
  delete copy.idempotencyKey
  return hashContractRequest(copy)
}

export async function beginAmendmentIdempotency(input: {
  organizationId: string
  contractId: string
  operation: AmendmentOperation
  clientKey?: string
  payload: Record<string, unknown>
}): Promise<{ key?: string; replay: boolean }> {
  const clientKey = input.clientKey?.trim()
  if (!clientKey) return { replay: false }
  const key = amendmentIdempotencyKey(input.operation, input.contractId, clientKey)
  const requestHash = amendmentRequestHash(input.payload)

  for (let attempt = 0; attempt < WAIT_ATTEMPTS; attempt += 1) {
    const claim = await claimAmendmentKey({
      organizationId: input.organizationId,
      key,
      requestHash,
      operation: input.operation,
      contractId: input.contractId,
    })
    if (claim === 'claimed') return { key, replay: false }
    if (claim === 'completed') return { key, replay: true }
    if (claim === 'mismatch') {
      const existing = await findAmendmentKey(input.organizationId, key)
      if (existing?.status === 'completed') return { key, replay: true }
      throw conflict('This retry does not match the original request. Reload the contract and try again.')
    }
    await sleep(WAIT_MS)
    const current = await findAmendmentKey(input.organizationId, key)
    if (current?.status === 'completed') return { key, replay: true }
  }

  throw conflict('This change is already being processed. Wait for it to finish.')
}

export async function finishAmendmentIdempotency(
  organizationId: string,
  key: string | undefined,
  contractId: string,
) {
  if (!key) return
  await completeAmendmentKey(organizationId, key, contractId)
}

export async function abortAmendmentIdempotency(organizationId: string, key: string | undefined) {
  if (!key) return
  await releaseAmendmentKey(organizationId, key)
}
