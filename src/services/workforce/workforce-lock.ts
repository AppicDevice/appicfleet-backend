import { assertAttendancePeriodUnlocked } from '../hr-finance/hr-finance.service.js'
import { assertPayrollDateOpen } from '../payroll/payroll-access.js'
import { addCalendarDays } from './attendance-timezone.js'

export async function assertWorkforceDateMutable(
  organizationId: string,
  legalEntityId: string,
  businessDate: string,
) {
  await assertAttendancePeriodUnlocked(organizationId, legalEntityId, businessDate)
  await assertPayrollDateOpen(
    organizationId,
    legalEntityId,
    new Date(`${businessDate}T12:00:00.000Z`),
  )
}

export async function assertWorkforceRangeMutable(
  organizationId: string,
  legalEntityId: string,
  startDate: string,
  endDate: string,
) {
  let current = startDate
  while (current <= endDate) {
    await assertWorkforceDateMutable(organizationId, legalEntityId, current)
    current = addCalendarDays(current, 1)
  }
}
