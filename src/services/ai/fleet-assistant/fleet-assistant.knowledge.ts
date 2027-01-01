export type FleetAssistantModuleId =
  | 'vehicles'
  | 'customers'
  | 'bookings'
  | 'crm'
  | 'contracts'
  | 'addons'
  | 'finance'
  | 'charges'
  | 'procurement'
  | 'accounting'
  | 'banking'
  | 'tax'
  | 'reporting'
  | 'investors'
  | 'hr'
  | 'payroll'
  | 'workforce'
  | 'recruitment'
  | 'performance'
  | 'organization'
  | 'salik_rta'

export type FleetAssistantModuleGuide = {
  id: FleetAssistantModuleId
  name: string
  purpose: string
  screens: string[]
  statuses: string[]
  howTo: string[]
}

export const FLEET_ASSISTANT_MODULES: FleetAssistantModuleGuide[] = [
  {
    id: 'vehicles',
    name: 'Vehicles',
    purpose: 'Fleet register for identity, status, compliance, rates, documents, and availability.',
    screens: ['Vehicles', 'Vehicle Calendar', 'Vehicle Service'],
    statuses: ['available', 'reserved', 'rented', 'maintenance', 'inspection', 'out_of_service', 'inactive'],
    howTo: [
      'Expired registration, insurance, or inspection is renewed on the vehicle record.',
      'Maintenance or out-of-service units stay unavailable until the work order is completed and status is returned to available.',
    ],
  },
  {
    id: 'customers',
    name: 'Customers',
    purpose: 'Individual and corporate customer records, contacts, and document verification.',
    screens: ['Customers'],
    statuses: ['active', 'inactive', 'suspended'],
    howTo: [
      'Document status none, pending, verified, or needs_review is updated from the customer documents tab.',
      'The fleet assistant can create a customer after you confirm the review. Identity documents are added later on the customer record.',
    ],
  },
  {
    id: 'bookings',
    name: 'Bookings',
    purpose: 'Reservations and holds that later convert into rental contracts.',
    screens: ['Bookings', 'Booking calendar'],
    statuses: ['draft', 'hold', 'confirmed', 'cancelled', 'converted'],
    howTo: [
      'A confirmed booking holds the vehicle only for that pickup and return window. Other dates stay available for another booking. Convert it to a contract on or after pickup.',
      'Pickup and return times use the vehicle branch timezone, the same clock the Bookings screen shows.',
      'The assistant creates a draft booking. Confirming that booking is a separate action: place a hold, then confirm, from Bookings or with confirm_booking.',
      'Cancel a draft, hold, or confirmed booking from Bookings, or ask the assistant to cancel it. Cancellation releases the vehicle reservation window.',
    ],
  },
  {
    id: 'crm',
    name: 'CRM',
    purpose: 'Leads, quotes, follow-ups, and sales targets before a customer contract exists.',
    screens: ['Leads', 'Quotes'],
    statuses: ['new', 'contacted', 'qualified', 'quoted', 'won', 'lost'],
    howTo: ['Move the lead stage, send a quote, then convert a won lead into a customer and booking.'],
  },
  {
    id: 'contracts',
    name: 'Contracts',
    purpose: 'Active rentals, extensions, replacements, handover, and return.',
    screens: ['Contracts'],
    statuses: ['draft', 'active', 'completed', 'cancelled'],
    howTo: [
      'Overdue contracts are active rentals past the return time. Complete the return or extend the contract.',
      'Fines and tolls attach to the contract that covered the vehicle at the event time, not the current renter.',
      'Contract extras and protection plans come from Settings → Add-ons. Only items marked Show on contracts appear on the contract form.',
      'Create each contract type with its own fields: B2C individual rental, B2B corporate billing, LPO purchase order reference, borrow terms and supplier, old contract historical reference and dates, non-revenue reason with zero rental value.',
      'Contract pickup and return times use the vehicle branch timezone, the same clock the Contracts screen shows.',
    ],
  },
  {
    id: 'addons',
    name: 'Add-ons',
    purpose: 'Catalog of extras and protection plans that can be billed on rental contracts.',
    screens: ['Settings', 'Add-ons'],
    statuses: ['active', 'inactive'],
    howTo: [
      'Open Settings → Add-ons, then click Add add-on.',
      'Enter the name, category (extra or protection), charge type, daily/weekly/monthly fees, and at least one vehicle type, then save.',
      'The add-on code is generated automatically from the name. Do not ask the user to type a code.',
      'Turn on Show on contracts so the item appears in the contract Add-ons and protection section.',
      'Default catalog items such as Deliver, Baby seats, Insurance, and CDW are created on first visit.',
    ],
  },
  {
    id: 'finance',
    name: 'Finance',
    purpose: 'Invoices, payments, receipts, credit notes, debit notes, deposits, and financial adjustments.',
    screens: ['Invoices', 'Payments', 'Receipts', 'Credit notes', 'Debit notes', 'Deposits', 'Financial adjustments'],
    statuses: ['draft', 'posted', 'voided', 'pending', 'completed', 'held', 'applied', 'released'],
    howTo: [
      'Posted invoices, payments, and notes are immutable. Correct them with a credit note, debit note, or payment reversal.',
      'Collect outstanding invoices from Payments, or issue a credit note if the charge is wrong.',
      'Security deposits stay separate from rental revenue. Apply or release them from Deposits.',
    ],
  },
  {
    id: 'charges',
    name: 'Fines, tolls, refunds',
    purpose: 'Authority fines, Salik/tolls, recovery, disputes, imports, and refunds.',
    screens: ['Fines', 'Tolls', 'Recovery', 'Disputes', 'Refunds', 'Import'],
    statuses: ['pending_review', 'assigned', 'approved', 'recovered', 'waived', 'disputed'],
    howTo: [
      'Pending review means the event could not be matched to a contract at the event time. Open Fines or Tolls, assign the renter, then recover.',
      'RTA and Salik snapshots are ingest dumps. They become operational charges only after import or match.',
    ],
  },
  {
    id: 'procurement',
    name: 'Procurement and service',
    purpose: 'Vendors, LPOs, vendor bills, expenses, work orders, service reminders, and AP payments.',
    screens: ['Suppliers', 'Purchase Orders', 'Vendor Bills', 'Expenses', 'Service', 'Service Reminders'],
    statuses: ['draft', 'pending_approval', 'approved', 'posted', 'in_progress', 'completed'],
    howTo: [
      'Purchase orders are LPOs. Approve an LPO before receiving. Match vendor bills to the LPO before posting.',
      'A work order in progress keeps the vehicle in service until the order is completed.',
      'Scheduling a work order needs a scheduled date and time. The Service screen Schedule action, or the assistant after confirmation, sets status to scheduled and records downtime. An approved work order is not scheduled yet.',
    ],
  },
  {
    id: 'accounting',
    name: 'Accounting',
    purpose: 'Chart of accounts, double-entry journals, fiscal periods, ledger, and trial balance.',
    screens: ['Accounting overview', 'Chart of accounts', 'Journals', 'Fiscal periods', 'Ledger', 'Trial balance'],
    statuses: ['draft', 'posted', 'reversed', 'cancelled', 'open', 'closed', 'locked'],
    howTo: [
      'Journals must balance. Posting requires an open fiscal period.',
      'Posted journals are never edited. Reverse them to correct the ledger.',
      'Invoice, payment, deposit, payroll, and procurement posting uses mapped account roles, not hard-coded account IDs.',
      'Dashboard revenue is posted invoices. Official GL revenue comes from accounting journals.',
    ],
  },
  {
    id: 'banking',
    name: 'Banking',
    purpose: 'Bank accounts, statements, reconciliation, internal transfers, and cheques.',
    screens: ['Bank accounts', 'Statements', 'Transfers', 'Cheques'],
    statuses: ['active', 'imported', 'reconciled', 'cleared', 'voided'],
    howTo: ['Import a statement, match lines, then reconcile. Bank accounts map to asset GL accounts, never revenue.'],
  },
  {
    id: 'tax',
    name: 'Tax and e-invoicing',
    purpose: 'VAT codes, rates, tax periods, tax transactions, VAT reports, and e-invoice submission.',
    screens: ['Tax overview', 'Tax codes', 'Tax periods', 'VAT report', 'E-invoices'],
    statuses: ['open', 'locked', 'filed', 'ready', 'submitted', 'accepted', 'rejected'],
    howTo: [
      'Tax is calculated on posted invoices and notes. Historical tax transactions are immutable.',
      'Rejected e-invoices are retried from the e-invoice screen after the document is corrected.',
    ],
  },
  {
    id: 'reporting',
    name: 'Dashboard and reports',
    purpose: 'Operational KPIs, utilization, receivables aging, and financial or operational reports.',
    screens: ['Dashboard', 'Reports'],
    statuses: [],
    howTo: ['Use Reports for period revenue and utilization. Use Accounting for the official ledger.'],
  },
  {
    id: 'investors',
    name: 'Investors',
    purpose: 'Investor profiles and granted fleet or financial views. Investors never inherit staff access.',
    screens: ['Investors'],
    statuses: ['invited', 'active', 'suspended', 'expired', 'revoked'],
    howTo: ['Grant legal entity, branch, vehicle, and report scope on the investor record.'],
  },
  {
    id: 'hr',
    name: 'HR',
    purpose: 'Employees, departments, positions, documents, commission, recoveries, encashment, and settlements.',
    screens: ['HR', 'Employees', 'Departments', 'Positions', 'Document expiry', 'Commission', 'Recoveries', 'Leave encashment', 'Advances and loans', 'Final settlement', 'Payroll input locks'],
    statuses: ['active', 'on_leave', 'suspended', 'terminated', 'resigned', 'retired'],
    howTo: [
      'Users are login accounts. Employees are HR records and may exist without a login.',
      'Expired employee documents appear on Document expiry. Renew and update the expiry date.',
    ],
  },
  {
    id: 'payroll',
    name: 'Payroll',
    purpose: 'Compensation, periods, runs, payslips, advances, and payroll payments.',
    screens: ['Payroll', 'Compensation', 'Runs', 'Payslips'],
    statuses: ['open', 'processing', 'calculated', 'pending_approval', 'approved', 'paid', 'cancelled'],
    howTo: [
      'Calculate a run, submit it, then a different user approves it. Approved runs post salary expense and payroll payable.',
      'Salary totals are visible only with payroll sensitive view.',
    ],
  },
  {
    id: 'workforce',
    name: 'Workforce',
    purpose: 'Attendance, leave, schedules, shifts, holidays, and overtime.',
    screens: ['Attendance', 'Leave', 'Schedules', 'Shifts', 'Holidays', 'Overtime'],
    statuses: ['present', 'late', 'absent', 'on_leave', 'pending', 'approved', 'rejected'],
    howTo: ['Approve pending leave and attendance corrections from Workforce. Approved leave feeds payroll inputs.'],
  },
  {
    id: 'recruitment',
    name: 'Recruitment',
    purpose: 'Requisitions, candidates, applications, interviews, offers, and onboarding.',
    screens: ['Requisitions', 'Job postings', 'Candidates', 'Applications', 'Interviews', 'Offers', 'Onboarding'],
    statuses: ['draft', 'pending_approval', 'open', 'published', 'accepted', 'hired'],
    howTo: ['A candidate becomes an employee only after an accepted offer is hired. Then onboarding starts.'],
  },
  {
    id: 'performance',
    name: 'Performance',
    purpose: 'Review cycles, goals, reviews, PIPs, and development plans.',
    screens: ['Performance', 'Cycles', 'Reviews', 'Goals', 'PIPs', 'Development', 'Analytics'],
    statuses: ['draft', 'open', 'self_review', 'manager_review', 'completed', 'approved'],
    howTo: ['Open a cycle, collect self and manager reviews, then finalize ratings and development plans.'],
  },
  {
    id: 'organization',
    name: 'Organization setup',
    purpose: 'Legal entities, branches, users, roles, add-ons, and business configuration.',
    screens: [
      'Organizations',
      'Legal entities',
      'Branches',
      'Users',
      'Roles & permissions',
      'Add-ons',
      'Business configuration',
      'Dynamic forms',
      'Approval workflows',
      'Audit log',
      'Security',
    ],
    statuses: ['active', 'inactive'],
    howTo: [
      'Every operational record belongs to an organization and usually a legal entity and branch.',
      'Create extras and protection plans in Settings → Add-ons. The code is generated automatically.',
      'Users, roles, workflows, and audit history are managed under Settings.',
    ],
  },
  {
    id: 'salik_rta',
    name: 'Salik and RTA ingest',
    purpose: 'Inbound Salik account snapshots and RTA traffic-file snapshots.',
    screens: ['Salik', 'RTA'],
    statuses: [],
    howTo: [
      'POST /api/v1/salik and /api/v1/rta with organizationId. GET still needs login or an API key.',
      'Snapshots do not create operational fines or tolls until they are imported or matched.',
    ],
  },
]

const MODULE_HINTS: Array<{ id: FleetAssistantModuleId; pattern: RegExp }> = [
  { id: 'accounting', pattern: /\b(accounting|journal|journals|ledger|trial balance|chart of accounts|gl|fiscal period|debit|credit)\b/i },
  { id: 'tax', pattern: /\b(vat|tax|e-?invoice|einvoice)\b/i },
  { id: 'banking', pattern: /\b(bank|banking|cheque|check|statement|reconcil)/i },
  { id: 'payroll', pattern: /\b(payroll|payslip|salary|compensation|wps)\b/i },
  { id: 'hr', pattern: /\b(hr|employee|employees|department|position|staff|commission|settlement)\b/i },
  { id: 'workforce', pattern: /\b(attendance|leave|workforce|shift|holiday|overtime|clock)\b/i },
  { id: 'recruitment', pattern: /\b(recruit|candidate|requisition|interview|offer|onboarding)\b/i },
  { id: 'performance', pattern: /\b(performance|review cycle|pip|goal|appraisal)\b/i },
  { id: 'procurement', pattern: /\b(vendor|vendors|supplier|suppliers|lpo|lpos|purchase orders?|expense|work orders?|procurement|service reminders?|vendor bills?)\b/i },
  { id: 'finance', pattern: /\b(payment|payments|receipt|deposit|credit note|debit note|adjustment|receivable)\b/i },
  { id: 'charges', pattern: /\b(fine|fines|toll|tolls|refund|dispute|recovery)\b/i },
  { id: 'salik_rta', pattern: /\b(salik|rta)\b/i },
  { id: 'crm', pattern: /\b(crm|lead|leads|quote|quotes)\b/i },
  { id: 'reporting', pattern: /\b(report|reports|dashboard|utilization|kpi)\b/i },
  { id: 'investors', pattern: /\b(investor|investors)\b/i },
  { id: 'addons', pattern: /\b(add-?ons?|extras?|protection(?: plans?)?|cdw|waiver|baby seats?)\b|إضافة|إضافات|اضافات/i },
  { id: 'contracts', pattern: /\b(contract|contracts|overdue|rental)\b/i },
  { id: 'vehicles', pattern: /\b(vehicle|vehicles|plate|fleet|compliance)\b/i },
  { id: 'customers', pattern: /\b(customer|customers)\b/i },
  { id: 'bookings', pattern: /\b(booking|bookings)\b/i },
  { id: 'organization', pattern: /\b(branch|branches|legal entit(?:y|ies)|organizations?|users?|roles?|permissions?|settings|audit|workflow|forms?|security)\b/i },
]

export function fleetAssistantModuleGuide(moduleId?: string) {
  const wanted = moduleId?.trim().toLowerCase().replace(/[\s-]+/g, '_')
  if (!wanted) {
    return {
      modules: FLEET_ASSISTANT_MODULES.map((row) => ({
        id: row.id,
        name: row.name,
        purpose: row.purpose,
        screens: row.screens,
      })),
    }
  }
  const found = FLEET_ASSISTANT_MODULES.find((row) => row.id === wanted || row.name.toLowerCase() === wanted)
  return found ?? { error: `Unknown module ${moduleId}.`, modules: FLEET_ASSISTANT_MODULES.map((row) => row.id) }
}

export function fleetAssistantKnowledgeText(): string {
  return FLEET_ASSISTANT_MODULES.map(
    (row) =>
      `${row.name} (${row.id}): ${row.purpose} Screens: ${row.screens.join(', ')}. ${
        row.statuses.length ? `Statuses: ${row.statuses.join(', ')}. ` : ''
      }${row.howTo.join(' ')}`,
  ).join('\n')
}

export function relatedToolsForQuestion(text: string): string[] {
  const tools = new Set<string>()
  for (const hint of MODULE_HINTS) {
    if (!hint.pattern.test(text)) continue
    switch (hint.id) {
      case 'accounting':
        tools.add('accounting_overview')
        tools.add('search_journals')
        break
      case 'tax':
        tools.add('tax_overview')
        break
      case 'banking':
        tools.add('banking_overview')
        break
      case 'payroll':
        tools.add('payroll_overview')
        break
      case 'hr':
        tools.add('hr_overview')
        tools.add('search_employees')
        break
      case 'workforce':
        tools.add('workforce_overview')
        break
      case 'recruitment':
        tools.add('recruitment_overview')
        break
      case 'performance':
        tools.add('performance_overview')
        break
      case 'procurement':
        tools.add('procurement_overview')
        break
      case 'finance':
        tools.add('finance_overview')
        break
      case 'charges':
        tools.add('search_fines')
        tools.add('search_tolls')
        break
      case 'salik_rta':
        if (/\brta\b/i.test(text)) tools.add('latest_rta')
        if (/\bsalik\b/i.test(text)) tools.add('latest_salik')
        break
      case 'crm':
        tools.add('search_leads')
        break
      case 'reporting':
        tools.add('reports_overview')
        break
      case 'investors':
        tools.add('search_investors')
        break
      case 'addons':
        tools.add('search_addons')
        break
      default:
        break
    }
  }
  if (/\b(how many|total|count|كم)\b/i.test(text)) tools.add('count_records')
  if (/\b(this month|last month|this year|today|revenue|outstanding)\b/i.test(text)) tools.add('period_metrics')
  if (/\b(create|add|register|new customer|new booking|new vehicle|new employee)\b/i.test(text)) {
    tools.add('get_module_schema')
    tools.add('search_branches')
  }
  if (/\b(cancel|void|confirm)\b.{0,40}\bbookings?\b/i.test(text)) {
    tools.add('search_bookings')
  }
  if (/\b(how|what is|explain|where|resolve|fix)\b/i.test(text)) tools.add('module_guide')
  return [...tools].slice(0, 4)
}
