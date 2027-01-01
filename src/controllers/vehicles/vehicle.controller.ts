import { getRequestMeta } from '../../helpers/requestMeta.js'
import { sendSuccess } from '../../helpers/response.js'
import { requireAccess } from '../../middlewares/auth.middleware.js'
import { getValidated } from '../../middlewares/validation.middleware.js'
import {
  checkAvailability,
  createAssignment,
  listAssignments,
  releaseAssignment,
} from '../../services/vehicles/availability.service.js'
import {
  archiveDocument,
  createDocument,
  listDocuments,
} from '../../services/vehicles/document.service.js'
import { createRate, listRates } from '../../services/vehicles/rate.service.js'
import {
  downloadVehiclePhoto,
  uploadVehiclePhoto,
} from '../../services/vehicles/vehicle-photo.service.js'
import {
  addFuelLog,
  applyBulkPriceRule,
  bulkImportVehicles,
  clearPreparation,
  completeVehicleTransfer,
  createVehicleClaim,
  createVehicleInspection,
  disableBulkPriceRule,
  getFleetCalendar,
  getVehicle360,
  listFuelLogs,
  listPlateHistory,
  listPriceRules,
  listVehicleClaims,
  listVehicleInspections,
  listVehicleTransfers,
  requestVehicleTransfer,
  updateAcquisition,
  updateVehicleGps,
} from '../../services/vehicles/fleet-ops.service.js'
import {
  addVehicle,
  changeVehicle,
  changeVehicleStatus,
  deleteVehicle,
  getVehicle,
  getVehicleRegisterStats,
  listVehicleDirectory,
  correctVehicleMileage,
  getVehicleMileageHistory,
  listVehicleMakes,
  listVehicleStatusHistory,
  listVehicleTypes,
} from '../../services/vehicles/vehicle.service.js'
import type { ValidatedRequest } from '../../types/http.js'
import { asyncHandler } from '../../utils/asyncHandler.js'
import type {
  AcquisitionBody,
  BulkImportVehiclesBody,
  BulkPriceRuleBody,
  ChangeVehicleStatusBody,
  CheckAvailabilityBody,
  ClaimBody,
  CreateInspectionBody,
  CreateVehicleAssignmentBody,
  CreateVehicleBody,
  CreateVehicleDocumentBody,
  CreateVehicleRateBody,
  FleetCalendarQuery,
  FuelLogBody,
  GpsBody,
  ListVehicleAssignmentsQuery,
  ListVehicleDocumentsQuery,
  ListVehicleRatesQuery,
  ListVehiclesQuery,
  MileageCorrectionBody,
  TransferBody,
  UpdateVehicleBody,
  UploadVehiclePhotoBody,
  VehicleAssignmentParams,
  VehicleDocumentParams,
  VehicleIdParams,
  VehicleStatsQuery,
  VehicleStatusHistoryQuery,
} from '../../validations/vehicle.validation.js'

function asciiFilename(filename: string): string {
  return filename.replace(/[^A-Za-z0-9._-]/g, '_')
}

export const listVehiclesHandler = asyncHandler(async (req, res) => {
  const { query } = getValidated<ValidatedRequest<unknown, ListVehiclesQuery>>(req)
  const result = await listVehicleDirectory(requireAccess(req), query)
  sendSuccess(res, 'Vehicles retrieved successfully.', result)
})

export const getVehicleStatsHandler = asyncHandler(async (req, res) => {
  const { query } = getValidated<ValidatedRequest<unknown, VehicleStatsQuery>>(req)
  const result = await getVehicleRegisterStats(requireAccess(req), query)
  sendSuccess(res, 'Vehicle stats retrieved successfully.', result)
})

export const listVehicleMakesHandler = asyncHandler(async (req, res) => {
  const organizationId =
    typeof req.query.organizationId === 'string' ? req.query.organizationId : undefined
  const result = await listVehicleMakes(requireAccess(req), organizationId)
  sendSuccess(res, 'Vehicle makes retrieved successfully.', result)
})

export const listVehicleTypesHandler = asyncHandler(async (req, res) => {
  const organizationId =
    typeof req.query.organizationId === 'string' ? req.query.organizationId : undefined
  const result = await listVehicleTypes(requireAccess(req), organizationId)
  sendSuccess(res, 'Vehicle types retrieved successfully.', result)
})

export const createVehicleHandler = asyncHandler(async (req, res) => {
  const { body } = getValidated<ValidatedRequest<CreateVehicleBody>>(req)
  const vehicle = await addVehicle(requireAccess(req), body, getRequestMeta(req))
  sendSuccess(res, 'Vehicle created successfully.', vehicle, 201)
})

export const uploadVehiclePhotoHandler = asyncHandler(async (req, res) => {
  const { body, params } =
    getValidated<ValidatedRequest<UploadVehiclePhotoBody, unknown, VehicleIdParams>>(req)
  const vehicle = await uploadVehiclePhoto(
    requireAccess(req),
    params.id,
    body,
    getRequestMeta(req),
  )
  sendSuccess(res, 'Vehicle photo uploaded successfully.', vehicle)
})

export const downloadVehiclePhotoHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, VehicleIdParams>>(req)
  const file = await downloadVehiclePhoto(requireAccess(req), params.id)
  res.setHeader('Content-Type', file.mimeType)
  res.setHeader('Content-Length', String(file.bytes.length))
  res.setHeader(
    'Content-Disposition',
    `inline; filename="${asciiFilename(file.filename)}"; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
  )
  res.setHeader('Cache-Control', 'private, max-age=300')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.status(200).end(file.bytes)
})

export const getVehicleHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, VehicleIdParams>>(req)
  const vehicle = await getVehicle(requireAccess(req), params.id)
  sendSuccess(res, 'Vehicle retrieved successfully.', vehicle)
})

export const updateVehicleHandler = asyncHandler(async (req, res) => {
  const { body, params } =
    getValidated<ValidatedRequest<UpdateVehicleBody, unknown, VehicleIdParams>>(req)
  const vehicle = await changeVehicle(requireAccess(req), params.id, body, getRequestMeta(req))
  sendSuccess(res, 'Vehicle updated successfully.', vehicle)
})

export const deleteVehicleHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, VehicleIdParams>>(req)
  await deleteVehicle(requireAccess(req), params.id, getRequestMeta(req))
  sendSuccess(res, 'Vehicle deleted successfully.', null)
})

export const changeVehicleStatusHandler = asyncHandler(async (req, res) => {
  const { body, params } =
    getValidated<ValidatedRequest<ChangeVehicleStatusBody, unknown, VehicleIdParams>>(req)
  const vehicle = await changeVehicleStatus(requireAccess(req), params.id, body, getRequestMeta(req))
  sendSuccess(res, 'Vehicle status updated successfully.', vehicle)
})

export const correctVehicleMileageHandler = asyncHandler(async (req, res) => {
  const { body, params } =
    getValidated<ValidatedRequest<MileageCorrectionBody, unknown, VehicleIdParams>>(req)
  const vehicle = await correctVehicleMileage(requireAccess(req), params.id, body, getRequestMeta(req))
  sendSuccess(res, 'Vehicle mileage corrected successfully.', vehicle)
})

export const listVehicleMileageHistoryHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, VehicleIdParams>>(req)
  sendSuccess(res, 'Vehicle mileage history retrieved successfully.', await getVehicleMileageHistory(requireAccess(req), params.id))
})

export const listVehicleStatusHistoryHandler = asyncHandler(async (req, res) => {
  const { query, params } =
    getValidated<ValidatedRequest<unknown, VehicleStatusHistoryQuery, VehicleIdParams>>(req)
  const result = await listVehicleStatusHistory(requireAccess(req), params.id, query)
  sendSuccess(res, 'Vehicle status history retrieved successfully.', result)
})

export const listVehicleRatesHandler = asyncHandler(async (req, res) => {
  const { query, params } =
    getValidated<ValidatedRequest<unknown, ListVehicleRatesQuery, VehicleIdParams>>(req)
  const result = await listRates(requireAccess(req), params.id, query)
  sendSuccess(res, 'Vehicle rates retrieved successfully.', result)
})

export const createVehicleRateHandler = asyncHandler(async (req, res) => {
  const { body, params } =
    getValidated<ValidatedRequest<CreateVehicleRateBody, unknown, VehicleIdParams>>(req)
  const rate = await createRate(requireAccess(req), params.id, body, getRequestMeta(req))
  sendSuccess(res, 'Vehicle rate created successfully.', rate, 201)
})

export const listVehicleDocumentsHandler = asyncHandler(async (req, res) => {
  const { query, params } =
    getValidated<ValidatedRequest<unknown, ListVehicleDocumentsQuery, VehicleIdParams>>(req)
  const result = await listDocuments(requireAccess(req), params.id, query)
  sendSuccess(res, 'Vehicle documents retrieved successfully.', result)
})

export const createVehicleDocumentHandler = asyncHandler(async (req, res) => {
  const { body, params } =
    getValidated<ValidatedRequest<CreateVehicleDocumentBody, unknown, VehicleIdParams>>(req)
  const document = await createDocument(requireAccess(req), params.id, body, getRequestMeta(req))
  sendSuccess(res, 'Vehicle document created successfully.', document, 201)
})

export const archiveVehicleDocumentHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, VehicleDocumentParams>>(req)
  const document = await archiveDocument(
    requireAccess(req),
    params.id,
    params.documentId,
    getRequestMeta(req),
  )
  sendSuccess(res, 'Vehicle document archived successfully.', document)
})

export const checkVehicleAvailabilityHandler = asyncHandler(async (req, res) => {
  const { body, params } =
    getValidated<ValidatedRequest<CheckAvailabilityBody, unknown, VehicleIdParams>>(req)
  const result = await checkAvailability(requireAccess(req), params.id, body)
  sendSuccess(res, 'Vehicle availability checked successfully.', result)
})

export const listVehicleAssignmentsHandler = asyncHandler(async (req, res) => {
  const { query, params } =
    getValidated<ValidatedRequest<unknown, ListVehicleAssignmentsQuery, VehicleIdParams>>(req)
  const result = await listAssignments(requireAccess(req), params.id, query)
  sendSuccess(res, 'Vehicle assignments retrieved successfully.', result)
})

export const createVehicleAssignmentHandler = asyncHandler(async (req, res) => {
  const { body, params } =
    getValidated<ValidatedRequest<CreateVehicleAssignmentBody, unknown, VehicleIdParams>>(req)
  const assignment = await createAssignment(requireAccess(req), params.id, body, getRequestMeta(req))
  sendSuccess(res, 'Vehicle assignment created successfully.', assignment, 201)
})

export const releaseVehicleAssignmentHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, VehicleAssignmentParams>>(req)
  const assignment = await releaseAssignment(
    requireAccess(req),
    params.id,
    params.assignmentId,
    getRequestMeta(req),
  )
  sendSuccess(res, 'Vehicle assignment released successfully.', assignment)
})

export const bulkImportVehiclesHandler = asyncHandler(async (req, res) => {
  const { body } = getValidated<ValidatedRequest<BulkImportVehiclesBody>>(req)
  sendSuccess(
    res,
    'Vehicle bulk import completed.',
    await bulkImportVehicles(requireAccess(req), body.rows, getRequestMeta(req)),
    201,
  )
})

export const fleetCalendarHandler = asyncHandler(async (req, res) => {
  const { query } = getValidated<ValidatedRequest<unknown, FleetCalendarQuery>>(req)
  sendSuccess(
    res,
    'Fleet calendar loaded.',
    await getFleetCalendar(requireAccess(req), {
      from: query.from.toISOString(),
      to: query.to.toISOString(),
      organizationId: query.organizationId,
      branchId: query.branchId,
      category: query.category,
      status: query.status,
      search: query.search,
    }),
  )
})

export const listPriceRulesHandler = asyncHandler(async (req, res) => {
  const organizationId =
    typeof req.query.organizationId === 'string' ? req.query.organizationId : undefined
  sendSuccess(res, 'Price rules loaded.', await listPriceRules(requireAccess(req), organizationId))
})

export const applyPriceRuleHandler = asyncHandler(async (req, res) => {
  const { body } = getValidated<ValidatedRequest<BulkPriceRuleBody>>(req)
  sendSuccess(
    res,
    'Bulk price rule applied.',
    await applyBulkPriceRule(requireAccess(req), body, getRequestMeta(req)),
    201,
  )
})

export const disablePriceRuleHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, { id: string }>>(req)
  sendSuccess(
    res,
    'Bulk price rule disabled and rates restored.',
    await disableBulkPriceRule(requireAccess(req), params.id, getRequestMeta(req)),
  )
})

export const listPlateHistoryHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, VehicleIdParams>>(req)
  sendSuccess(res, 'Plate history loaded.', await listPlateHistory(requireAccess(req), params.id))
})

export const getVehicle360Handler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, VehicleIdParams>>(req)
  sendSuccess(res, 'Vehicle 360 loaded.', await getVehicle360(requireAccess(req), params.id))
})

export const clearPreparationHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, VehicleIdParams>>(req)
  sendSuccess(
    res,
    'Preparation cleared.',
    await clearPreparation(requireAccess(req), params.id, getRequestMeta(req)),
  )
})

export const listInspectionsHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, VehicleIdParams>>(req)
  sendSuccess(res, 'Inspections loaded.', await listVehicleInspections(requireAccess(req), params.id))
})

export const createInspectionHandler = asyncHandler(async (req, res) => {
  const { params, body } = getValidated<ValidatedRequest<CreateInspectionBody, unknown, VehicleIdParams>>(req)
  sendSuccess(
    res,
    'Inspection recorded.',
    await createVehicleInspection(requireAccess(req), params.id, {
      ...body,
      occurredAt: body.occurredAt.toISOString(),
    }, getRequestMeta(req)),
    201,
  )
})

export const listTransfersHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, VehicleIdParams>>(req)
  sendSuccess(res, 'Transfers loaded.', await listVehicleTransfers(requireAccess(req), params.id))
})

export const requestTransferHandler = asyncHandler(async (req, res) => {
  const { params, body } = getValidated<ValidatedRequest<TransferBody, unknown, VehicleIdParams>>(req)
  sendSuccess(
    res,
    'Transfer requested.',
    await requestVehicleTransfer(requireAccess(req), params.id, body, getRequestMeta(req)),
    201,
  )
})

export const completeTransferHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<
    ValidatedRequest<unknown, unknown, { id: string; transferId: string }>
  >(req)
  sendSuccess(
    res,
    'Transfer completed.',
    await completeVehicleTransfer(requireAccess(req), params.id, params.transferId, getRequestMeta(req)),
  )
})

export const updateGpsHandler = asyncHandler(async (req, res) => {
  const { params, body } = getValidated<ValidatedRequest<GpsBody, unknown, VehicleIdParams>>(req)
  sendSuccess(
    res,
    'GPS updated.',
    await updateVehicleGps(requireAccess(req), params.id, body, getRequestMeta(req)),
  )
})

export const listFuelLogsHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, VehicleIdParams>>(req)
  sendSuccess(res, 'Fuel logs loaded.', await listFuelLogs(requireAccess(req), params.id))
})

export const addFuelLogHandler = asyncHandler(async (req, res) => {
  const { params, body } = getValidated<ValidatedRequest<FuelLogBody, unknown, VehicleIdParams>>(req)
  sendSuccess(
    res,
    'Fuel log added.',
    await addFuelLog(
      requireAccess(req),
      params.id,
      { ...body, occurredAt: body.occurredAt.toISOString() },
      getRequestMeta(req),
    ),
    201,
  )
})

export const listClaimsHandler = asyncHandler(async (req, res) => {
  const { params } = getValidated<ValidatedRequest<unknown, unknown, VehicleIdParams>>(req)
  sendSuccess(res, 'Claims loaded.', await listVehicleClaims(requireAccess(req), params.id))
})

export const createClaimHandler = asyncHandler(async (req, res) => {
  const { params, body } = getValidated<ValidatedRequest<ClaimBody, unknown, VehicleIdParams>>(req)
  sendSuccess(
    res,
    'Claim created.',
    await createVehicleClaim(
      requireAccess(req),
      params.id,
      { ...body, occurredAt: body.occurredAt.toISOString() },
      getRequestMeta(req),
    ),
    201,
  )
})

export const updateAcquisitionHandler = asyncHandler(async (req, res) => {
  const { params, body } = getValidated<ValidatedRequest<AcquisitionBody, unknown, VehicleIdParams>>(req)
  sendSuccess(
    res,
    'Acquisition updated.',
    await updateAcquisition(requireAccess(req), params.id, body, getRequestMeta(req)),
  )
})
