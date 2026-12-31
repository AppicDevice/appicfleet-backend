import { Types } from 'mongoose'
import { hashToken, tokenHashesMatch } from '../../lib/jwt/hash.js'
import { RefreshToken } from '../../models/refresh-token.model.js'

export type RotateResult = 'rotated' | 'reused' | 'missing' | 'expired'

/** Same-device refresh races can present a just-rotated token. Do not treat that as theft. */
const REFRESH_REUSE_GRACE_MS = 30_000

function asObjectId(value: string): Types.ObjectId | null {
  if (!Types.ObjectId.isValid(value)) return null
  return new Types.ObjectId(value)
}

async function revokeRefreshChain(userId: string, startId: Types.ObjectId): Promise<void> {
  const seen = new Set<string>()
  let currentId: Types.ObjectId | null = startId

  while (currentId && !seen.has(currentId.toString())) {
    seen.add(currentId.toString())
    const current = await RefreshToken.findById(currentId).lean()
    if (!current || current.userId.toString() !== userId) return

    if (!current.revokedAt) {
      await RefreshToken.updateOne(
        { _id: current._id, revokedAt: null },
        { $set: { revokedAt: new Date() } },
      )
    }

    currentId = current.replacedById
  }
}

export async function saveRefreshToken(input: {
  id: string
  userId: string
  token: string
  expiresAt: Date
}): Promise<void> {
  const id = asObjectId(input.id)
  const userId = asObjectId(input.userId)
  if (!id || !userId) {
    throw new Error('Refresh token identifiers must be ObjectIds.')
  }

  await RefreshToken.create({
    _id: id,
    userId,
    tokenHash: hashToken(input.token),
    expiresAt: input.expiresAt,
  })
}

export async function revokeAllRefreshTokens(userId: string): Promise<void> {
  const id = asObjectId(userId)
  if (!id) return

  await RefreshToken.updateMany(
    { userId: id, revokedAt: null },
    { $set: { revokedAt: new Date() } },
  )
}

export async function rotateRefreshToken(input: {
  jti: string
  userId: string
  presentedToken: string
  nextId: string
  nextToken: string
  expiresAt: Date
}): Promise<RotateResult> {
  const currentId = asObjectId(input.jti)
  const userId = asObjectId(input.userId)
  const nextId = asObjectId(input.nextId)
  if (!currentId || !userId || !nextId) return 'missing'

  const current = await RefreshToken.findById(currentId).lean()
  if (!current || current.userId.toString() !== userId.toString()) return 'missing'

  const presentedHash = hashToken(input.presentedToken)
  const matches = tokenHashesMatch(current.tokenHash, presentedHash)
  if (current.revokedAt || !matches) {
    if (!matches) {
      await RefreshToken.updateOne({ _id: currentId, revokedAt: null }, { $set: { revokedAt: new Date() } })
      return 'reused'
    }

    const revokedAt = current.revokedAt?.getTime() ?? 0
    const withinGrace = Date.now() - revokedAt <= REFRESH_REUSE_GRACE_MS
    if (!withinGrace) {
      await revokeRefreshChain(input.userId, current.replacedById ?? currentId)
    }
    return 'reused'
  }

  const revoked = await RefreshToken.updateOne(
    { _id: currentId, revokedAt: null },
    { $set: { revokedAt: new Date(), replacedById: nextId } },
  )
  if (revoked.modifiedCount !== 1) {
    return 'reused'
  }

  await RefreshToken.create({
    _id: nextId,
    userId,
    tokenHash: hashToken(input.nextToken),
    expiresAt: input.expiresAt,
  })
  return 'rotated'
}

export async function revokePresentedRefreshToken(input: {
  jti: string
  userId: string
  presentedToken: string
}): Promise<void> {
  const currentId = asObjectId(input.jti)
  const userId = asObjectId(input.userId)
  if (!currentId || !userId) return

  const current = await RefreshToken.findById(currentId).lean()
  if (!current || current.userId.toString() !== userId.toString()) return

  const matches = tokenHashesMatch(current.tokenHash, hashToken(input.presentedToken))
  if (!matches && !current.revokedAt) {
    await RefreshToken.updateOne({ _id: currentId }, { $set: { revokedAt: new Date() } })
    return
  }

  await revokeRefreshChain(input.userId, current.replacedById ?? currentId)
  if (!current.revokedAt) {
    await RefreshToken.updateOne({ _id: currentId }, { $set: { revokedAt: new Date() } })
  }
}

/** D092 — list refresh sessions for revocation UI (token hashes never exposed). */
export async function listRefreshSessions(userId: string) {
  const id = asObjectId(userId)
  if (!id) return []
  const docs = await RefreshToken.find({ userId: id }).sort({ createdAt: -1 }).limit(50).lean()
  return docs.map((doc) => ({
    id: doc._id.toString(),
    createdAt: doc.createdAt ? doc.createdAt.toISOString() : new Date().toISOString(),
    expiresAt: doc.expiresAt.toISOString(),
    revokedAt: doc.revokedAt ? doc.revokedAt.toISOString() : null,
    active: !doc.revokedAt,
  }))
}

export async function revokeRefreshSession(userId: string, sessionId: string): Promise<boolean> {
  const userObjectId = asObjectId(userId)
  const sessionObjectId = asObjectId(sessionId)
  if (!userObjectId || !sessionObjectId) return false
  const result = await RefreshToken.updateOne(
    { _id: sessionObjectId, userId: userObjectId, revokedAt: null },
    { $set: { revokedAt: new Date() } },
  )
  return result.modifiedCount === 1
}
