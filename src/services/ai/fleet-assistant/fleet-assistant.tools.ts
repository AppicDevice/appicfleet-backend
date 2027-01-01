import { BOOKING_STATUSES } from '../../../constants/bookings.js'
import { FINE_STATUSES } from '../../../constants/charges.js'
import { PERMISSIONS } from '../../../constants/permissions.js'
import { AppError } from '../../../exceptions/AppError.js'
import type { AccessContext, RequestMeta } from '../../../types/access.js'
import { invalidField } from '../../../utils/httpErrors.js'
import { type ListCustomersQuery } from '../../../validations/customer.validation.js'
import { type ListVehiclesQuery } from '../../../validations/vehicle.validation.js'
import type { ListBookingsQuery } from '../../../validations/booking.validation.js'
import type { ListContractsQuery } from '../../../validations/contract.validation.js'
import { objectIdSchema } from '../../../validations/common.validation.js'
import { assertPermission } from '../../authorization/authorization.service.js'
import { getBooking, listBookingDirectory } from '../../bookings/booking.service.js'
import { getFine, listFineDirectory } from '../../charges/fine.service.js'
import { getContract, getContractRegisterStats, listContractDirectory } from '../../contracts/contract.service.js'
import {
  getCustomer,
  getCustomerRegisterStats,
  listCustomerDirectory,
} from '../../customers/customer.service.js'
import { getInvoice, getInvoiceStats, listInvoiceDirectory } from '../../finance/invoice.service.js'
import { getDashboardOverview } from '../../reporting/dashboard.service.js'
import { getLatestRta } from '../../rta/rta.service.js'
import { getLatestSalik } from '../../salik/salik.service.js'
import {
  getVehicle,
  getVehicleRegisterStats,
  listVehicleDirectory,
} from '../../vehicles/vehicle.service.js'
import {
  isReadTool,
  isWriteTool,
  type FleetAssistantReadTool,
  type FleetAssistantWriteTool,
} from './fleet-assistant.model.js'
import { isModuleReadTool, moduleDiagnose, moduleSnapshot, runModuleRead } from './fleet-assistant.modules.js'
import {
  executeFleetAssistantWriteOp,
  validateFleetAssistantWrite,
} from './fleet-assistant.writes.js'
import { FLEET_DEFAULT_TIMEZONE } from '../../../constants/vehicles.js'
import { formatAssistantInstant } from './fleet-assistant.time.js'

const LIST_LIMIT = 50

function pageSummary(page: { total: number }, items: unknown[]) {
  return {
    total: page.total,
    returned: items.length,
    truncated: page.total > items.length,
    items,
  }
}

async function countByStatus(
  statuses: readonly string[],
  loadTotal: (status: string) => Promise<number>,
): Promise<Record<string, number>> {
  const entries = await Promise.all(
    statuses.map(async (status) => [status.toLowerCase(), await loadTotal(status)] as const),
  )
  return Object.fromEntries(entries)
}

type ToolResult = { ok: true; data: unknown } | { ok: false; error: string }

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function textArg(args: Record<string, unknown>, key: string): string | undefined {
  const value = args[key]
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function idArg(args: Record<string, unknown>): string {
  const id = textArg(args, 'id')
  const parsed = objectIdSchema.safeParse(id)
  if (!parsed.success) throw invalidField('id', 'A valid record id is required.')
  return parsed.data
}

function upper(value: string | undefined): string | undefined {
  return value ? value.toUpperCase().replace(/[\s-]+/g, '_') : undefined
}

function catchError(error: unknown): ToolResult {
  if (error instanceof AppError) return { ok: false, error: error.message }
  return { ok: false, error: 'The lookup failed.' }
}

function pickVehicle(row: Record<string, unknown>) {
  return {
    id: row.id,
    plateNumber: row.plateNumber,
    make: row.make,
    model: row.model,
    year: row.year,
    status: row.status,
    mileageKm: row.mileageKm,
    complianceState: row.complianceState,
    notes: row.notes,
    vin: row.vin,
    salikTagNumber: row.salikTagNumber,
    compliance: row.compliance,
  }
}

function pickCustomer(row: Record<string, unknown>) {
  return {
    id: row.id,
    customerNumber: row.customerNumber,
    displayName: row.displayName,
    status: row.status,
    email: row.email,
    phone: row.phone,
    documentStatus: row.documentStatus,
    notes: row.notes,
    credit: row.credit,
  }
}

function recordZone(row: Record<string, unknown>) {
  return typeof row.timezone === 'string' && row.timezone.trim() ? row.timezone : FLEET_DEFAULT_TIMEZONE
}

function localInstant(value: unknown, timeZone: string) {
  if (value instanceof Date) return formatAssistantInstant(value, timeZone)
  return typeof value === 'string' ? formatAssistantInstant(value, timeZone) : value
}

function pickContract(row: Record<string, unknown>) {
  const timeZone = recordZone(row)
  return {
    id: row.id,
    contractNumber: row.contractNumber,
    status: row.status,
    type: row.type,
    customerName: row.customerName,
    currentPlate: row.currentPlate,
    startsAt: localInstant(row.startsAt, timeZone),
    endsAt: localInstant(row.endsAt, timeZone),
    timezone: timeZone,
    notes: row.notes,
  }
}

function pickBooking(row: Record<string, unknown>) {
  const timeZone = recordZone(row)
  return {
    id: row.id,
    bookingNumber: row.bookingNumber,
    status: row.status,
    customerDisplayName: row.customerDisplayName,
    vehiclePlate: row.vehiclePlate,
    startsAt: localInstant(row.startsAt, timeZone),
    endsAt: localInstant(row.endsAt, timeZone),
    timezone: timeZone,
  }
}

function pickInvoice(row: Record<string, unknown>) {
  return {
    id: row.id,
    documentNumber: row.documentNumber,
    customerName: row.customerName,
    status: row.status,
    paymentStatus: row.paymentStatus,
    totalAmount: row.totalAmount,
    outstandingAmount: row.outstandingAmount,
    dueDate: row.dueDate,
    currency: row.currency,
  }
}

function pickFine(row: Record<string, unknown>) {
  return {
    id: row.id,
    documentNumber: row.documentNumber,
    vehiclePlate: row.vehiclePlate,
    customerName: row.customerName,
    amount: row.amount,
    status: row.status,
    eventAt: row.eventAt,
    description: row.description,
  }
}

function itemsOf(page: unknown): Record<string, unknown>[] {
  const record = asRecord(page)
  return Array.isArray(record.items) ? record.items.map(asRecord) : []
}

async function runRead(
  ctx: AccessContext,
  organizationId: string,
  name: FleetAssistantReadTool,
  rawArgs: unknown,
): Promise<unknown> {
  const args = asRecord(rawArgs)
  const search = textArg(args, 'search')

  switch (name) {
    case 'search_vehicles': {
      assertPermission(ctx, PERMISSIONS.VEHICLE_VIEW)
      const page = await listVehicleDirectory(ctx, {
        organizationId,
        page: 1,
        limit: LIST_LIMIT,
        search,
        status: upper(textArg(args, 'status')) as ListVehiclesQuery['status'],
        compliance: textArg(args, 'compliance') as ListVehiclesQuery['compliance'],
      })
      return pageSummary(page, itemsOf(page).map(pickVehicle))
    }
    case 'get_vehicle': {
      assertPermission(ctx, PERMISSIONS.VEHICLE_VIEW)
      return pickVehicle(asRecord(await getVehicle(ctx, idArg(args))))
    }
    case 'search_customers': {
      assertPermission(ctx, PERMISSIONS.CUSTOMER_VIEW)
      const page = await listCustomerDirectory(ctx, {
        organizationId,
        page: 1,
        limit: LIST_LIMIT,
        search,
      } as ListCustomersQuery)
      return pageSummary(page, itemsOf(page).map(pickCustomer))
    }
    case 'get_customer': {
      assertPermission(ctx, PERMISSIONS.CUSTOMER_VIEW)
      return pickCustomer(asRecord(await getCustomer(ctx, idArg(args))))
    }
    case 'search_contracts': {
      const page = await listContractDirectory(ctx, {
        organizationId,
        page: 1,
        limit: LIST_LIMIT,
        search,
        plate: textArg(args, 'plate'),
        customerId: textArg(args, 'customerId'),
        vehicleId: textArg(args, 'vehicleId'),
        status: upper(textArg(args, 'status')) as ListContractsQuery['status'],
        activeOnly: args.activeOnly === true,
      } as ListContractsQuery)
      const stats = await getContractRegisterStats(ctx, { organizationId })
      return {
        ...pageSummary(page, itemsOf(page).map(pickContract)),
        statusBreakdown: stats.byStatus,
      }
    }
    case 'get_contract':
      return pickContract(asRecord(await getContract(ctx, idArg(args))))
    case 'search_bookings': {
      const page = await listBookingDirectory(ctx, {
        organizationId,
        page: 1,
        limit: LIST_LIMIT,
        search,
        status: upper(textArg(args, 'status')) as ListBookingsQuery['status'],
        customerId: textArg(args, 'customerId'),
        vehicleId: textArg(args, 'vehicleId'),
        pickupFrom: textArg(args, 'from') ? new Date(textArg(args, 'from')!) : undefined,
        pickupTo: textArg(args, 'to') ? new Date(textArg(args, 'to')!) : undefined,
      } as ListBookingsQuery)
      return pageSummary(page, itemsOf(page).map(pickBooking))
    }
    case 'get_booking':
      return pickBooking(asRecord(await getBooking(ctx, idArg(args))))
    case 'search_invoices': {
      const page = await listInvoiceDirectory(ctx, {
        organizationId,
        page: 1,
        limit: LIST_LIMIT,
        search,
        paymentStatus: textArg(args, 'paymentStatus'),
        customerId: textArg(args, 'customerId'),
      })
      return pageSummary(page, itemsOf(page).map(pickInvoice))
    }
    case 'get_invoice':
      return pickInvoice(asRecord(await getInvoice(ctx, idArg(args))))
    case 'search_fines': {
      const page = await listFineDirectory(ctx, {
        organizationId,
        page: 1,
        limit: LIST_LIMIT,
        search,
        status: upper(textArg(args, 'status')),
      })
      return pageSummary(page, itemsOf(page).map(pickFine))
    }
    case 'get_fine':
      return pickFine(asRecord(await getFine(ctx, idArg(args))))
    case 'latest_salik': {
      const latest = await getLatestSalik({
        access: ctx,
        via: 'jwt',
        requestedOrganizationId: organizationId,
      })
      return {
        account_name: latest.account_name,
        available_balance: latest.available_balance,
        last_updated: latest.last_updated,
        parking_pending_amount: latest.parking_pending_amount,
        tollTripCount: Array.isArray(latest.toll_trips) ? latest.toll_trips.length : 0,
        parkingCount: Array.isArray(latest.parking) ? latest.parking.length : 0,
        toll_trips: Array.isArray(latest.toll_trips) ? latest.toll_trips.slice(0, 20) : [],
        parking: Array.isArray(latest.parking) ? latest.parking.slice(0, 20) : [],
      }
    }
    case 'latest_rta': {
      const latest = await getLatestRta({
        access: ctx,
        via: 'jwt',
        requestedOrganizationId: organizationId,
      })
      const tickets = Array.isArray(latest.fines) ? latest.fines.map(asRecord) : []
      return {
        traffic_file_no: latest.traffic_file_no,
        total_tickets: latest.total_tickets,
        total_amount: latest.total_amount,
        saved_at: latest.created_at,
        fineCount: tickets.length,
        ticketRowsMissing: tickets.length === 0 && Number(latest.total_tickets) > 0,
        tickets: tickets.slice(0, 50).map((row) => ({
          plate_number: row.plate_number,
          plate_category: row.plate_category,
          plate_code: row.plate_code,
          license_number: row.license_number,
          ticket_number: row.ticket_number,
          ticket_date: row.ticket_date,
          ticket_time: row.ticket_time,
          fines_source: row.fines_source,
          ticket_fee: row.ticket_fee,
          ticket_status: row.ticket_status,
        })),
        note:
          tickets.length === 0 && Number(latest.total_tickets) > 0
            ? 'The latest RTA snapshot stored ticket totals, but no ticket rows were saved in fines. These tickets still need review and are not operational fines until imported or matched.'
            : 'RTA snapshots are ingest records. They are not operational fines until imported or matched on the Fines screen.',
      }
    }
    case 'validate_write': {
      const writeName = textArg(args, 'name')
      if (!writeName || !isWriteTool(writeName)) return { error: 'A supported write name is required.' }
      return validateFleetAssistantWrite(ctx, organizationId, writeName, args.args ?? args)
    }
    case 'dashboard_overview': {
      const overview = await getDashboardOverview(ctx, {
        organizationId,
        preset: textArg(args, 'preset') ?? 'this_month',
        from: textArg(args, 'from') ? new Date(textArg(args, 'from')!) : undefined,
        to: textArg(args, 'to') ? new Date(textArg(args, 'to')!) : undefined,
      })
      return {
        kpis: overview.kpis,
        fleetStatus: overview.charts.fleetStatus,
        overdueContracts: overview.operational.overdueContracts,
        upcomingReturns: overview.operational.upcomingReturns,
      }
    }
    case 'diagnose_fleet':
      return diagnoseFleet(ctx, organizationId)
    case 'fleet_snapshot':
      return fleetSnapshot(ctx, organizationId)
    default:
      if (isModuleReadTool(name)) return runModuleRead(ctx, organizationId, name, args)
      throw new Error(`Unknown tool ${name}.`)
  }
}

async function safeSnapshot(load: () => Promise<unknown>): Promise<ToolResult> {
  try {
    return { ok: true, data: await load() }
  } catch (error) {
    return catchError(error)
  }
}

async function fleetSnapshot(ctx: AccessContext, organizationId: string) {
  const [contracts, vehicles, customers, invoices, bookings, fines, rta, modules] = await Promise.all([
    safeSnapshot(() => getContractRegisterStats(ctx, { organizationId })),
    safeSnapshot(() => getVehicleRegisterStats(ctx, { organizationId })),
    safeSnapshot(() => getCustomerRegisterStats(ctx, { organizationId })),
    safeSnapshot(() => getInvoiceStats(ctx, { organizationId })),
    safeSnapshot(async () => {
      assertPermission(ctx, PERMISSIONS.BOOKING_VIEW)
      const totalPage = await listBookingDirectory(ctx, {
        organizationId,
        page: 1,
        limit: 1,
      } as ListBookingsQuery)
      const byStatus = await countByStatus(Object.values(BOOKING_STATUSES), async (status) => {
        const page = await listBookingDirectory(ctx, {
          organizationId,
          page: 1,
          limit: 1,
          status: status as ListBookingsQuery['status'],
        } as ListBookingsQuery)
        return page.total
      })
      return { total: totalPage.total, byStatus }
    }),
    safeSnapshot(async () => {
      const totalPage = await listFineDirectory(ctx, { organizationId, page: 1, limit: 1 })
      const byStatus = await countByStatus(Object.values(FINE_STATUSES), async (status) => {
        const page = await listFineDirectory(ctx, {
          organizationId,
          page: 1,
          limit: 1,
          status,
        })
        return page.total
      })
      return { total: totalPage.total, byStatus }
    }),
    runReadSafe(ctx, organizationId, 'latest_rta', {}),
    safeSnapshot(() => moduleSnapshot(ctx, organizationId)),
  ])

  return {
    contracts: contracts.ok ? contracts.data : { error: contracts.error },
    vehicles: vehicles.ok ? vehicles.data : { error: vehicles.error },
    customers: customers.ok ? customers.data : { error: customers.error },
    invoices: invoices.ok ? invoices.data : { error: invoices.error },
    bookings: bookings.ok ? bookings.data : { error: bookings.error },
    fines: fines.ok ? fines.data : { error: fines.error },
    rta: rta.ok ? rta.data : { error: rta.error },
    modules: modules.ok ? modules.data : { error: modules.error },
  }
}

async function diagnoseFleet(ctx: AccessContext, organizationId: string) {
  const issues: Array<{ issue: string; detail: string; resolve: string }> = []

  const dashboard = await runReadSafe(ctx, organizationId, 'dashboard_overview', {})
  if (dashboard.ok) {
    const data = asRecord(dashboard.data)
    const kpis = asRecord(data.kpis)
    const active = asRecord(kpis.activeContracts)
    const overdueCount = typeof active.overdueCount === 'number' ? active.overdueCount : 0
    if (overdueCount > 0) {
      issues.push({
        issue: 'Overdue contracts',
        detail: `${overdueCount} active contract(s) are past their return time.`,
        resolve: 'Open Contracts, filter overdue, then complete return or extend the rental.',
      })
    }
    const fleet = asRecord(data.fleetStatus)
    const maintenance = Number(fleet.maintenance ?? 0)
    const outOfService = Number(fleet.out_of_service ?? 0)
    if (maintenance > 0 || outOfService > 0) {
      issues.push({
        issue: 'Vehicles unavailable',
        detail: `${maintenance} in maintenance, ${outOfService} out of service.`,
        resolve: 'Open Vehicles, inspect the unit, then return it to available after work is done.',
      })
    }
    const receivables = asRecord(kpis.outstandingReceivables)
    const receivableCount = typeof receivables.count === 'number' ? receivables.count : 0
    if (receivableCount > 0) {
      issues.push({
        issue: 'Outstanding invoices',
        detail: `${receivableCount} invoice(s) still have a balance (${String(receivables.amount ?? '')} ${String(receivables.currency ?? '')}).`,
        resolve: 'Open Invoices, collect payment, or issue a credit note if the charge is wrong.',
      })
    }
  }

  const expired = await runReadSafe(ctx, organizationId, 'search_vehicles', { compliance: 'expired' })
  if (expired.ok && asRecord(expired.data).total) {
    issues.push({
      issue: 'Expired vehicle compliance',
      detail: `${String(asRecord(expired.data).total)} vehicle(s) have expired registration, insurance, or inspection.`,
      resolve: 'Open the vehicle, renew the document, and update the expiry date on the vehicle record.',
    })
  }

  const expiring = await runReadSafe(ctx, organizationId, 'search_vehicles', { compliance: 'expiring' })
  if (expiring.ok && asRecord(expiring.data).total) {
    issues.push({
      issue: 'Compliance expiring soon',
      detail: `${String(asRecord(expiring.data).total)} vehicle(s) have documents expiring soon.`,
      resolve: 'Schedule renewal before the expiry date so the vehicle stays rentable.',
    })
  }

  const pendingFines = await runReadSafe(ctx, organizationId, 'search_fines', {
    status: 'pending_review',
  })
  if (pendingFines.ok && asRecord(pendingFines.data).total) {
    issues.push({
      issue: 'Fines pending review',
      detail: `${String(asRecord(pendingFines.data).total)} fine(s) still need assignment or review.`,
      resolve: 'Open Fines, match each fine to the contract or customer, then recover or waive it.',
    })
  }

  const salik = await runReadSafe(ctx, organizationId, 'latest_salik', {})
  if (salik.ok) {
    const balance = Number(asRecord(salik.data).available_balance)
    if (Number.isFinite(balance) && balance < 100) {
      issues.push({
        issue: 'Low Salik balance',
        detail: `Latest Salik available balance is ${balance}.`,
        resolve: 'Top up the Salik account, then POST a fresh snapshot to /api/v1/salik.',
      })
    }
  }

  const rta = await runReadSafe(ctx, organizationId, 'latest_rta', {})
  if (rta.ok) {
    const tickets = Number(asRecord(rta.data).total_tickets)
    if (Number.isFinite(tickets) && tickets > 0) {
      issues.push({
        issue: 'RTA tickets on file',
        detail: `Latest RTA snapshot shows ${tickets} ticket(s), total ${String(asRecord(rta.data).total_amount ?? '')}.`,
        resolve: 'Review RTA, import or match the tickets as fines, then recover them from the renter.',
      })
    }
  }

  issues.push(...(await moduleDiagnose(ctx, organizationId)))

  return {
    issueCount: issues.length,
    issues,
    note:
      issues.length === 0
        ? 'No operational issues were detected from the data this account can see.'
        : undefined,
  }
}

async function runReadSafe(
  ctx: AccessContext,
  organizationId: string,
  name: FleetAssistantReadTool,
  args: unknown,
): Promise<ToolResult> {
  try {
    return { ok: true, data: await runRead(ctx, organizationId, name, args) }
  } catch (error) {
    return catchError(error)
  }
}

export async function executeFleetAssistantRead(
  ctx: AccessContext,
  organizationId: string,
  name: string,
  args: unknown,
): Promise<ToolResult> {
  if (!isReadTool(name)) return { ok: false, error: `Unknown tool ${name}.` }
  return runReadSafe(ctx, organizationId, name, args)
}

export async function executeFleetAssistantWrite(
  ctx: AccessContext,
  meta: RequestMeta,
  name: string,
  rawArgs: unknown,
  organizationId?: string,
): Promise<ToolResult> {
  if (!isWriteTool(name)) return { ok: false, error: `Unknown write ${name}.` }
  const resolvedOrganizationId =
    organizationId ?? ctx.organizationId ?? textArg(asRecord(rawArgs), 'organizationId')
  if (!resolvedOrganizationId) return { ok: false, error: 'An organization is required for this write.' }
  return executeFleetAssistantWriteOp(ctx, meta, resolvedOrganizationId, name, rawArgs)
}

export type { FleetAssistantWriteTool }
