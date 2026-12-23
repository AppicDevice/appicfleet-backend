import { z } from 'zod'
import { moneySchema } from './vehicle.validation.js'
import { objectIdSchema, paginationQuerySchema } from './common.validation.js'

const clientIdSchema = z
  .union([z.string(), z.number()])
  .transform((value) => String(value).trim())
  .pipe(z.string().min(1).max(64))

const moneyInputSchema = z.union([z.string(), z.number()]).transform((value) => String(value).trim()).pipe(moneySchema)

const optionalFineText = z.union([z.string(), z.number()]).optional()

const rtaFineSchema = z
  .object({
    plate_number: optionalFineText,
    plate_category: optionalFineText,
    plate_code: optionalFineText,
    license_number: z.string().optional(),
    license_from: z.string().optional(),
    ticket_number: optionalFineText,
    ticket_date: optionalFineText,
    ticket_time: optionalFineText,
    fines_source: optionalFineText,
    ticket_fee: z.union([z.string(), z.number()]).optional(),
    ticket_status: optionalFineText,
  })
  .catchall(z.unknown())
  .superRefine((fine, ctx) => {
    if (fine.ticket_number !== undefined && String(fine.ticket_number).trim() === '') {
      ctx.addIssue({ code: 'custom', path: ['ticket_number'], message: 'ticket_number cannot be empty when provided' })
    }
    if (fine.plate_number !== undefined && String(fine.plate_number).trim() === '') {
      ctx.addIssue({ code: 'custom', path: ['plate_number'], message: 'plate_number cannot be empty when provided' })
    }
    if (fine.ticket_date !== undefined && String(fine.ticket_date).trim() === '') {
      ctx.addIssue({ code: 'custom', path: ['ticket_date'], message: 'ticket_date cannot be empty when provided' })
    }
    if (fine.ticket_fee !== undefined) {
      const fee = String(fine.ticket_fee).trim()
      if (!/^\d{1,12}(\.\d{1,2})?$/.test(fee)) {
        ctx.addIssue({ code: 'custom', path: ['ticket_fee'], message: 'Use an amount such as 150.00 (up to 2 decimals)' })
      }
    }
  })

export const createRtaBodySchema = z.object({
  organizationId: objectIdSchema,
  client_id: clientIdSchema,
  traffic_file_no: z.union([z.string(), z.number()]).transform((value) => String(value).trim()).pipe(z.string().min(1).max(64)),
  total_tickets: z.coerce.number().int().nonnegative(),
  total_amount: moneyInputSchema,
  fines: z.array(rtaFineSchema),
})

export const listRtaQuerySchema = paginationQuerySchema.extend({
  organizationId: objectIdSchema.optional(),
  from: z.string().trim().min(1).optional(),
  to: z.string().trim().min(1).optional(),
})

export type CreateRtaBody = z.infer<typeof createRtaBodySchema>
export type ListRtaQuery = z.infer<typeof listRtaQuerySchema>
