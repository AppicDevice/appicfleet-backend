import { z } from 'zod'
import { moneySchema } from './vehicle.validation.js'
import { objectIdSchema, paginationQuerySchema } from './common.validation.js'

const clientIdSchema = z
  .union([z.string(), z.number()])
  .transform((value) => String(value).trim())
  .pipe(z.string().min(1).max(64))

const moneyInputSchema = z.union([z.string(), z.number()]).transform((value) => String(value).trim()).pipe(moneySchema)

const lastUpdatedSchema = z
  .string()
  .trim()
  .min(1)
  .max(40)
  .refine((value) => {
    if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)) return true
    return !Number.isNaN(Date.parse(value))
  }, 'Use a timestamp such as 2026-03-09 13:03:02')

const salikTripSchema = z
  .object({
    'Trip Date': z.union([z.string(), z.number()]).optional(),
    'Trip Time': z.union([z.string(), z.number()]).optional(),
    Plate: z.union([z.string(), z.number()]).optional(),
    'Toll Gate': z.union([z.string(), z.number()]).optional(),
    Direction: z.union([z.string(), z.number()]).optional(),
    'Amount (AED)': z.union([z.string(), z.number()]).optional(),
  })
  .catchall(z.unknown())

const salikParkingSchema = z
  .object({
    Date: z.union([z.string(), z.number()]).optional(),
    Duration: z.union([z.string(), z.number()]).optional(),
    Plate: z.union([z.string(), z.number()]).optional(),
    Location: z.union([z.string(), z.number()]).optional(),
    'Parking Zone': z.union([z.string(), z.number()]).optional(),
    'Amount (AED)': z.union([z.string(), z.number()]).optional(),
    'Tag Number': z.union([z.string(), z.number()]).optional(),
    'Pending Amount (AED)': z.union([z.string(), z.number()]).optional(),
  })
  .catchall(z.unknown())

export const createSalikBodySchema = z.object({
  organizationId: objectIdSchema,
  account_name: z.string().trim().min(1).max(200),
  client_id: clientIdSchema,
  available_balance: moneyInputSchema,
  last_updated: lastUpdatedSchema,
  toll_trips: z.array(salikTripSchema),
  parking: z.array(salikParkingSchema),
  parking_pending_amount: moneyInputSchema,
})

export const listSalikQuerySchema = paginationQuerySchema.extend({
  organizationId: objectIdSchema.optional(),
  from: z.string().trim().min(1).optional(),
  to: z.string().trim().min(1).optional(),
})

export type CreateSalikBody = z.infer<typeof createSalikBodySchema>
export type ListSalikQuery = z.infer<typeof listSalikQuerySchema>
