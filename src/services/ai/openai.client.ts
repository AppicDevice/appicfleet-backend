import { env } from '../../config/env.js'
import { AppError } from '../../exceptions/AppError.js'
import { ERROR_CODES } from '../../exceptions/errorCodes.js'

export type OpenAiChatMessage = {
  role: 'system' | 'user' | 'assistant'
  content: string
}

type OpenAiChatCompletionResponse = {
  choices?: Array<{
    message?: { role?: string; content?: string | null }
  }>
  error?: { message?: string }
}

export function isOpenAiConfigured(): boolean {
  // Prefer live process.env so a restarted/.env update is visible even if
  // something held an older module snapshot in memory during hot reload.
  return Boolean(env.openaiApiKey?.trim() || process.env.OPENAI_API_KEY?.trim())
}

/**
 * Minimal Chat Completions client (no SDK). Uses env OPENAI_API_KEY / OPENAI_MODEL.
 */
export async function createChatCompletion(input: {
  messages: OpenAiChatMessage[]
  temperature?: number
  responseFormat?: 'json_object' | 'text'
}): Promise<string> {
  const apiKey = (env.openaiApiKey || process.env.OPENAI_API_KEY || '').trim()
  if (!apiKey) {
    throw new AppError(
      'OpenAI is not configured. Set OPENAI_API_KEY on the API server.',
      503,
      ERROR_CODES.INTERNAL_ERROR,
    )
  }

  const response = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    signal: AbortSignal.timeout(45_000),
    body: JSON.stringify({
      model: env.openaiModel || 'gpt-4o',
      temperature: input.temperature ?? 0.2,
      response_format:
        input.responseFormat === 'json_object' ? { type: 'json_object' } : undefined,
      messages: input.messages,
    }),
  }).catch((error: unknown) => {
    const timedOut = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')
    throw new AppError(
      timedOut ? 'The assistant request timed out. Retry the last message.' : 'The assistant could not be reached. Retry the last message.',
      504,
      ERROR_CODES.CONFLICT,
    )
  })

  const payload = (await response.json().catch(() => ({}))) as OpenAiChatCompletionResponse
  if (!response.ok) {
    const providerStatus = response.status
    const unavailable = providerStatus === 503 || providerStatus === 429 || providerStatus >= 500
    throw new AppError(
      unavailable
        ? 'The AI provider is temporarily unavailable. Retry the last message.'
        : payload.error?.message || `OpenAI request failed (${providerStatus})`,
      unavailable ? 503 : 502,
      unavailable ? ERROR_CODES.INTERNAL_ERROR : ERROR_CODES.CONFLICT,
    )
  }

  const content = payload.choices?.[0]?.message?.content?.trim()
  if (!content) {
    throw new AppError('OpenAI returned an empty response.', 502, ERROR_CODES.CONFLICT)
  }
  return content
}
