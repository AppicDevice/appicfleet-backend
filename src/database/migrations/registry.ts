import { migration001FoundationIndexes } from './001_foundation_indexes.js'
import { migration002TenancyRbac } from './002_tenancy_rbac.js'
import { migration003Vehicles } from './003_vehicles.js'
import { migration004Customers } from './004_customers.js'
import { migration005Bookings } from './005_bookings.js'
import { migration006Contracts } from './006_contracts.js'
import { migration007Finance } from './007_finance.js'
import { migration008Procurement } from './008_procurement.js'
import { migration009Charges } from './009_charges.js'
import { migration010Accounting } from './010_accounting.js'
import { migration011TaxEinvoicing } from './011_tax_einvoicing.js'
import { migration012Reporting } from './012_reporting.js'
import { migration013Investors } from './013_investors.js'
import { migration014Hr } from './014_hr.js'
import { migration015Payroll } from './015_payroll.js'
import { migration016Workforce } from './016_workforce.js'
import { migration017Recruitment } from './017_recruitment.js'
import { migration018Performance } from './018_performance.js'
import { migration019VehicleMakes } from './019_vehicle_makes.js'
import { migration020VehicleTypes } from './020_vehicle_types.js'
import { migration021VehicleSoftDelete } from './021_vehicle_soft_delete.js'
import { migration022ContractDocuments } from './022_contract_documents.js'
import { migration023CustomerProfileSoftDelete } from './023_customer_profile_soft_delete.js'
import { migration024EmployeeUserSoftDelete } from './024_employee_user_soft_delete.js'
import { migration025ExpenseSoftDelete } from './025_expense_soft_delete.js'
import { migration026VendorSupplierFields } from './026_vendor_supplier_fields.js'
import { migration027AccountingControl } from './027_accounting_control.js'
import { migration028ConfigurationEngines } from './028_configuration_engines.js'
import { migration029PlatformFoundation } from './029_platform_foundation.js'
import { migration030VehicleFleetOps } from './030_vehicle_fleet_ops.js'
import { migration031CustomerCreditExposure } from './031_customer_credit_exposure.js'
import { migration032ChargesProtectionDeposits } from './032_charges_protection_deposits.js'
import { migration033ContractClosureSettlements } from './033_contract_closure_settlements.js'
import { migration034RentalCrm } from './034_rental_crm.js'
import { migration035Banking } from './035_banking.js'
import { migration036PayrollOvertimeSource } from './036_payroll_overtime_source.js'
import { migration037ContractSoftDelete } from './037_contract_soft_delete.js'
import { migration038FinancialAdjustments } from './038_financial_adjustments.js'
import { migration039HrFinance } from './039_hr_finance.js'
import { migration040InvoiceLedgerLink } from './040_invoice_ledger_link.js'
import { migration041ContractDraftLifecycle } from './041_contract_draft_lifecycle.js'
import { migration042VehicleOwnershipFinanced } from './042_vehicle_ownership_financed.js'
import { migration043ReplacementAssignmentHistory } from './043_replacement_assignment_history.js'
import { migration044EmployeeOnboardingHrLinks } from './044_employee_onboarding_hr_links.js'
import { migration045ContractAmendmentIdempotency } from './045_contract_amendment_idempotency.js'
import { migration046AssignmentPricingSnapshots } from './046_assignment_pricing_snapshots.js'
import { migration047OriginalAssignmentHandover } from './047_original_assignment_handover.js'
import { migration048SalikRtaSnapshots } from './048_salik_rta_snapshots.js'
import { migration049DropSalikRtaClientId } from './049_drop_salik_rta_client_id.js'
import { migration050VehiclePlateVinNonunique } from './050_vehicle_plate_vin_nonunique.js'
import { migration051ContractExtensionFinanceSnapshot } from './051_contract_extension_finance_snapshot.js'
import { migration052ReplacementFinanceLinks } from './052_replacement_finance_links.js'
import { migration053FinancialOperations } from './053_financial_operations.js'
import { migration054InvoiceTaxSnapshots } from './054_invoice_tax_snapshots.js'
import { migration055ContractTimezone } from './055_contract_timezone.js'
import { migration056InvoicePaymentJournals } from './056_invoice_payment_journals.js'
import { migration057ExpenseWorkflow } from './057_expense_workflow.js'
import { migration058FixedAssetRegister } from './058_fixed_asset_register.js'
import { migration059VehicleFinancing } from './059_vehicle_financing.js'
import { migration060RevenueRecognitionDeposits } from './060_revenue_recognition_deposits.js'
import { migration061VehicleManagement } from './061_vehicle_management.js'
import { migration062CustomerInvoicing } from './062_customer_invoicing.js'
import { migration063ProcurementAp } from './063_procurement_ap.js'
import { migration064HrLifecycle } from './064_hr_lifecycle.js'
import { migration065PayrollWorkflow } from './065_payroll_workflow.js'
import { migration066AttendanceLeave } from './066_attendance_leave.js'
import { migration067FinesTollsRecovery } from './067_fines_tolls_recovery.js'
import { migration068VatTaxManagement } from './068_vat_tax_management.js'
import { migration069InvestorSettlements } from './069_investor_settlements.js'
import { migration070ErpIntegration } from './070_erp_integration.js'
import type { MigrationDefinition } from './types.js'

/**
 * Ordered list of MongoDB migrations.
 * Append new files and register them here. Never reorder applied ids.
 */
export const migrations: readonly MigrationDefinition[] = [
  migration001FoundationIndexes,
  migration002TenancyRbac,
  migration003Vehicles,
  migration004Customers,
  migration005Bookings,
  migration006Contracts,
  migration007Finance,
  migration008Procurement,
  migration009Charges,
  migration010Accounting,
  migration011TaxEinvoicing,
  migration012Reporting,
  migration013Investors,
  migration014Hr,
  migration015Payroll,
  migration016Workforce,
  migration017Recruitment,
  migration018Performance,
  migration019VehicleMakes,
  migration020VehicleTypes,
  migration021VehicleSoftDelete,
  migration022ContractDocuments,
  migration023CustomerProfileSoftDelete,
  migration024EmployeeUserSoftDelete,
  migration025ExpenseSoftDelete,
  migration026VendorSupplierFields,
  migration027AccountingControl,
  migration028ConfigurationEngines,
  migration029PlatformFoundation,
  migration030VehicleFleetOps,
  migration031CustomerCreditExposure,
  migration032ChargesProtectionDeposits,
  migration033ContractClosureSettlements,
  migration034RentalCrm,
  migration035Banking,
  migration036PayrollOvertimeSource,
  migration037ContractSoftDelete,
  migration038FinancialAdjustments,
  migration039HrFinance,
  migration040InvoiceLedgerLink,
  migration041ContractDraftLifecycle,
  migration042VehicleOwnershipFinanced,
  migration043ReplacementAssignmentHistory,
  migration044EmployeeOnboardingHrLinks,
  migration045ContractAmendmentIdempotency,
  migration046AssignmentPricingSnapshots,
  migration047OriginalAssignmentHandover,
  migration048SalikRtaSnapshots,
  migration049DropSalikRtaClientId,
  migration050VehiclePlateVinNonunique,
  migration051ContractExtensionFinanceSnapshot,
  migration052ReplacementFinanceLinks,
  migration053FinancialOperations,
  migration054InvoiceTaxSnapshots,
  migration055ContractTimezone,
  migration056InvoicePaymentJournals,
  migration057ExpenseWorkflow,
  migration058FixedAssetRegister,
  migration059VehicleFinancing,
  migration060RevenueRecognitionDeposits,
  migration061VehicleManagement,
  migration062CustomerInvoicing,
  migration063ProcurementAp,
  migration064HrLifecycle,
  migration065PayrollWorkflow,
  migration066AttendanceLeave,
  migration067FinesTollsRecovery,
  migration068VatTaxManagement,
  migration069InvestorSettlements,
  migration070ErpIntegration,
]
