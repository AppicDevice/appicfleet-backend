import mongoose, { type ClientSession } from 'mongoose'

function isTransactionUnsupported(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return (
    /Transaction numbers are only allowed on a replica set member or mongos/i.test(message) ||
    /Transactions are not supported/i.test(message) ||
    /This MongoDB deployment does not support retryable writes/i.test(message)
  )
}

/**
 * Run finance writes in a MongoDB transaction when the deployment supports it.
 * Standalone MongoDB falls back to the same work without a session.
 */
export async function withMongoTransaction<T>(
  work: (session: ClientSession | null) => Promise<T>,
): Promise<T> {
  const session = await mongoose.startSession()
  try {
    let result: T | undefined
    let settled = false
    try {
      await session.withTransaction(async () => {
        result = await work(session)
        settled = true
      })
      return result as T
    } catch (error) {
      if (!settled && isTransactionUnsupported(error)) {
        return work(null)
      }
      throw error
    }
  } finally {
    await session.endSession()
  }
}
