import type { CookieOptions, Response } from 'express'
import { env } from '../config/env.js'

export const REFRESH_COOKIE_NAME = 'fleet_refresh'

/** Chrome caps cookie lifetime at 400 days. Each refresh renews the cookie. */
const REFRESH_COOKIE_MAX_AGE_MS = 400 * 24 * 60 * 60 * 1000

function cookieOptions(): CookieOptions {
  return {
    httpOnly: true,
    secure: env.isProduction,
    sameSite: 'lax',
    path: '/api/v1/auth',
  }
}

export function setRefreshCookie(res: Response, token: string, _expiresAt: Date): void {
  res.cookie(REFRESH_COOKIE_NAME, token, {
    ...cookieOptions(),
    maxAge: REFRESH_COOKIE_MAX_AGE_MS,
  })
}

export function clearRefreshCookie(res: Response): void {
  res.clearCookie(REFRESH_COOKIE_NAME, {
    ...cookieOptions(),
    expires: new Date(0),
    maxAge: 0,
  })
}

export function readRefreshCookie(cookies: unknown): string | undefined {
  if (typeof cookies !== 'object' || cookies === null || !(REFRESH_COOKIE_NAME in cookies)) {
    return undefined
  }
  const value = (cookies as Record<string, unknown>)[REFRESH_COOKIE_NAME]
  return typeof value === 'string' && value.length > 0 ? value : undefined
}
