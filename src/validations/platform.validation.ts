import { z } from 'zod'
import { objectIdSchema } from './common.validation.js'

const pageQuery = z.object({
  page: z.coerce.number().int().positive().optional(),
  pageSize: z.coerce.number().int().positive().max(100).optional(),
  organizationId: objectIdSchema.optional(),
})

export const listOutboxQuerySchema = pageQuery.extend({
  status: z.enum(['pending', 'processing', 'processed', 'failed', 'dead']).optional(),
})

export const enqueueOutboxBodySchema = z.object({
  eventType: z.string().trim().min(2).max(120),
  aggregateType: z.string().trim().min(2).max(80),
  aggregateId: z.string().trim().min(1).max(64),
  payload: z.record(z.string(), z.unknown()).optional(),
  idempotencyKey: z.string().trim().min(2).max(160),
  organizationId: objectIdSchema.optional(),
})

export const completeOutboxBodySchema = z.object({
  ok: z.boolean(),
  error: z.string().trim().max(1000).optional(),
})

export const listAuditQuerySchema = pageQuery.extend({
  action: z.string().trim().max(80).optional(),
  entityType: z.string().trim().max(60).optional(),
})

export const auditIntegrityQuerySchema = z.object({
  organizationId: objectIdSchema.optional(),
  limit: z.coerce.number().int().positive().max(500).optional(),
})

export const createIncidentBodySchema = z.object({
  title: z.string().trim().min(3).max(200),
  severity: z.enum(['low', 'medium', 'high', 'critical']),
  summary: z.string().trim().min(3).max(2000),
  organizationId: objectIdSchema.optional(),
})

export const resolveIncidentBodySchema = z.object({
  resolution: z.string().trim().min(3).max(2000),
})

export const enrollTotpBodySchema = z.object({
  label: z.string().trim().max(80).optional(),
})

export const activateTotpBodySchema = z.object({
  factorId: objectIdSchema,
})

export const themeBodySchema = z.object({
  theme: z.enum(['system', 'light', 'dark']),
  density: z.enum(['comfortable', 'compact']).optional(),
})

export const listTenantsQuerySchema = pageQuery
export const listIncidentsQuerySchema = pageQuery
