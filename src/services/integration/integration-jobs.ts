import { registerJob } from '../jobs/scheduler.js'
import { processDueOutboxEvents } from './integration.service.js'

/** Retries failed accounting integrations. Idempotent source keys prevent duplicate journals. */
export function registerIntegrationJobs(): void {
  registerJob({
    name: 'integration-outbox',
    intervalMs: 30_000,
    run: async () => {
      await processDueOutboxEvents()
    },
  })
}
