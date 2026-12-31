const GREETING_OR_HELP =
  /^(hi|hello|hey|thanks|thank you|help|what can you do|who are you|مرحبا|السلام عليكم|شكرا|مساعدة|ماذا تستطيع)[\s!.?؟]*$/i

const FLEET_SCOPE =
  /\b(fleet|vehicle|vehicles|car|cars|plate|vin|customer|customers|driver|drivers|booking|bookings|calendar|availability|contract|contracts|invoice|invoices|fine|fines|toll|tolls|salik|rta|dashboard|overdue|receivable|receivables|payment|payments|deposit|deposits|receipt|receipts|credit notes?|debit notes?|adjustments?|branch|branches|mileage|compliance|insurance|registration|maintenance|rental|rentals|operations|issue|issues|status|statuses|organization|organizations|tenant|accounting|journal|journals|ledger|trial balance|chart of accounts|fiscal|depreciation|accrual|vat|tax|einvoice|e-invoice|e-invoicing|bank|banking|cheque|reconciliation|statement|payroll|payslip|payslips|salary|hr|employee|employees|department|departments|position|positions|attendance|leave|workforce|recruitment|candidate|candidates|requisition|requisitions|interview|interviews|offer|offers|onboarding|performance|pip|pips|goal|goals|vendor|vendors|supplier|suppliers|lpo|lpos|purchase orders?|expense|expenses|work orders?|service reminders?|procurement|crm|lead|leads|quote|quotes|investor|investors|report|reports|refund|refunds|recovery|recoveries|dispute|disputes|import|imports|legal entit(?:y|ies)|add-?ons?|extras?|protection(?: plans?)?|cdw|waiver|baby seats?|settings|configuration|users?|roles?|permissions?|catalog|audit|workflow|workflows|forms?|security|appearance|shift|shifts|schedule|schedules|holiday|holidays|overtime|commission|encashment|settlement|settlements|advance|advances|loan|loans|handover|utilization)\b|عقد|عقود|مركبة|مركبات|سيارة|سيارات|عميل|عملاء|حجز|حجوزات|فاتورة|فواتير|مخالفة|مخالفات|سالك|لوحة|أسطول|الاسطول|فرع|فروع|دفعة|تأمين|محاسبة|راتب|موظف|ضريبة|إضافة|إضافات|اضافات|مستخدم|إعدادات|مورد|حضور|إجازة/i

const CONSOLE_QUESTION =
  /\b(how (do i|can i|to|many)|how i can|where (is|are|do i|can i)|what is|explain|show me|list|open|create|add|update|change|total|count)\b|كيف|أين|وين|كم|أضف|انشئ|حدّث/i

const OFF_TOPIC =
  /\b(prime minister|president|politics|election|weather|recipe|football|cricket|movie|bitcoin|crypto|joke|poem|horoscope|capital of|who won)\b|رئيس الوزراء|رئيس الدولة|الطقس|وصفة/i

export function fleetAssistantOffTopicReply(locale: 'en' | 'ar'): string {
  return locale === 'ar'
    ? 'يمكنني المساعدة فقط في نظام إدارة الأسطول. اسأل عن العمليات أو المحاسبة أو الرواتب أو الموارد البشرية أو الضريبة أو أي وحدة في هذه اللوحة.'
    : 'I can only help with this fleet management system. Ask about fleet operations, accounting, payroll, HR, tax, or another module in this console.'
}

function lastUserText(messages: Array<{ role: string; content: string }>): string {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index]?.role === 'user') return messages[index].content.trim()
  }
  return ''
}

/** True when the latest user turn is outside Appic Fleet operations. */
export function isFleetAssistantOffTopic(
  messages: Array<{ role: string; content: string }>,
): boolean {
  const text = lastUserText(messages)
  if (!text) return false
  if (GREETING_OR_HELP.test(text)) return false
  if (OFF_TOPIC.test(text)) return true
  if (FLEET_SCOPE.test(text)) return false
  if (CONSOLE_QUESTION.test(text)) return false

  const hasFleetTurn = messages.some(
    (row) => row.role === 'user' && FLEET_SCOPE.test(row.content),
  )
  const followUp =
    /^(and|also|what about|how about|why|explain|more|those|them|that|this|ok|okay)\b/i.test(text)
  return !(hasFleetTurn && (followUp || text.length <= 40))
}
