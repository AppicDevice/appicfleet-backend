export const INTEGRATION_MAX_ATTEMPTS = 5

/** Next retry delay in milliseconds. Caps at one hour. */
export function integrationRetryDelayMs(attempts: number): number {
  return Math.min(60 * 60_000, 2 ** Math.max(attempts, 1) * 60_000)
}

export function integrationShouldDeadLetter(attempts: number): boolean {
  return attempts >= INTEGRATION_MAX_ATTEMPTS
}
