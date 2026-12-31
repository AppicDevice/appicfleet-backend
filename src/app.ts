import cookieParser from 'cookie-parser'
import cors from 'cors'
import express, { type Express } from 'express'
import helmet from 'helmet'
import { appConfig } from './config/app.config.js'
import { CUSTOMER_UPLOAD_BODY_LIMIT } from './constants/customers.js'
import { corsOptions } from './config/cors.js'
import { env } from './config/env.js'
import { errorMiddleware } from './middlewares/error.middleware.js'
import { notFoundMiddleware } from './middlewares/notFound.middleware.js'
import { apiRateLimiter } from './middlewares/rateLimit.middleware.js'
import { requestContext } from './middlewares/requestContext.middleware.js'
import { requestLogger } from './middlewares/requestLogger.middleware.js'
import { apiRouter } from './routes/index.js'

/** Routes that carry a base64 file and need the raised JSON body limit. */
export function isLargeJsonUpload(method: string, path: string): boolean {
  const upper = method.toUpperCase()
  if (upper === 'POST') {
    if (path.includes('/customers/') && path.endsWith('/documents')) return true
    if (path.includes('/contracts/') && path.endsWith('/documents')) return true
    if (path.endsWith('/contracts/document-ocr') || path.endsWith('/document-ocr')) return true
    if (path.endsWith('/contracts/mulkiya-ocr') || path.endsWith('/mulkiya-ocr')) return true
    if (path.endsWith('/contracts/vat-certificate-ocr') || path.endsWith('/vat-certificate-ocr')) {
      return true
    }
    if (path.endsWith('/contracts/trade-license-ocr') || path.endsWith('/trade-license-ocr')) {
      return true
    }
    if (path.includes('/employees/') && path.endsWith('/documents')) return true
    if (path.includes('/vehicles/') && path.endsWith('/photo')) return true
    // Supplier create may include a VAT certificate data URL.
    if (/\/vendors\/?$/.test(path)) return true
    // Expense create may include attachment data URLs.
    if (/\/expenses\/?$/.test(path)) return true
    // Expense receipt OCR (camera / file base64).
    if (path.endsWith('/expenses/document-ocr') || path.endsWith('/document-ocr')) return true
    // Work order create may include workshop attachment data URLs.
    if (/\/work-orders\/?$/.test(path)) return true
    // Organization create may include PDF header/footer images (base64) + long T&Cs.
    if (/\/organizations\/?$/.test(path)) return true
    // Salik / RTA ingest payloads can include long trip and fine arrays.
    if (/\/salik\/?$/.test(path) || /\/rta\/?$/.test(path)) return true
    // Long assistant chats send the full conversation history.
    if (path.endsWith('/assistant/chat')) return true
  }
  if (upper === 'PATCH') {
    if (/\/vendors\/[^/]+\/?$/.test(path)) return true
    if (/\/expenses\/[^/]+\/?$/.test(path)) return true
    if (/\/work-orders\/[^/]+\/?$/.test(path)) return true
    // Organization update may include PDF header/footer images (base64) + long T&Cs.
    if (/\/organizations\/[^/]+\/?$/.test(path)) return true
  }
  return false
}

/** @deprecated Prefer `isLargeJsonUpload`. */
export function isCustomerDocumentUpload(method: string, path: string): boolean {
  return isLargeJsonUpload(method, path)
}

export function createApp(): Express {
  const app = express()

  app.disable('x-powered-by')
  if (env.isProduction || env.isStaging) app.set('trust proxy', 1)

  app.use(helmet())
  app.use(cors(corsOptions))
  // The default JSON limit applies everywhere except document/photo uploads with base64 payloads.
  const defaultJson = express.json({ limit: appConfig.bodyLimit })
  const customerUploadJson = express.json({ limit: CUSTOMER_UPLOAD_BODY_LIMIT })
  app.use((req, res, next) =>
    (isLargeJsonUpload(req.method, req.path) ? customerUploadJson : defaultJson)(req, res, next),
  )
  app.use(express.urlencoded({ extended: false, limit: appConfig.bodyLimit }))
  app.use(cookieParser())
  app.use(requestContext)
  app.use(requestLogger)
  app.use(apiRateLimiter)
  app.use(apiRouter)
  app.use(notFoundMiddleware)
  app.use(errorMiddleware)

  return app
}

export const app = createApp()
