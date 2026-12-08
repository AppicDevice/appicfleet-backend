import {
  CRM_QUOTE_STATUSES,
  FOLLOWUP_STATUSES,
  LEAD_STAGES,
  type CrmQuoteStatus,
  type FollowupStatus,
  type LeadStage,
} from '../../constants/crm.js'
import { addMoney, multiplyMoney, normalizeMoney, percentOfMoney } from '../../utils/money.js'

const L = LEAD_STAGES
const Q = CRM_QUOTE_STATUSES
const F = FOLLOWUP_STATUSES

export const LEAD_STAGE_TRANSITIONS: Readonly<Record<LeadStage, readonly LeadStage[]>> = {
  [L.NEW]: [L.CONTACTED, L.QUALIFIED, L.DISQUALIFIED, L.LOST],
  [L.CONTACTED]: [L.QUALIFIED, L.PROPOSAL, L.DISQUALIFIED, L.LOST],
  [L.QUALIFIED]: [L.PROPOSAL, L.CONTACTED, L.DISQUALIFIED, L.LOST],
  [L.PROPOSAL]: [L.WON, L.LOST, L.QUALIFIED],
  [L.WON]: [],
  [L.LOST]: [L.NEW, L.CONTACTED],
  [L.DISQUALIFIED]: [],
}

export const CRM_QUOTE_TRANSITIONS: Readonly<Record<CrmQuoteStatus, readonly CrmQuoteStatus[]>> = {
  [Q.DRAFT]: [Q.SENT, Q.CANCELLED],
  [Q.SENT]: [Q.ACCEPTED, Q.REJECTED, Q.EXPIRED, Q.CANCELLED],
  [Q.ACCEPTED]: [],
  [Q.REJECTED]: [],
  [Q.EXPIRED]: [],
  [Q.CANCELLED]: [],
}

export const FOLLOWUP_TRANSITIONS: Readonly<Record<FollowupStatus, readonly FollowupStatus[]>> = {
  [F.OPEN]: [F.DONE, F.CANCELLED],
  [F.DONE]: [],
  [F.CANCELLED]: [],
}

export function canTransitionLead(from: LeadStage, to: LeadStage): boolean {
  return LEAD_STAGE_TRANSITIONS[from].includes(to)
}

export function canTransitionQuote(from: CrmQuoteStatus, to: CrmQuoteStatus): boolean {
  return CRM_QUOTE_TRANSITIONS[from].includes(to)
}

export function canTransitionFollowup(from: FollowupStatus, to: FollowupStatus): boolean {
  return FOLLOWUP_TRANSITIONS[from].includes(to)
}

export function computeQuoteLineTotal(quantity: number, unitAmount: string): string {
  return multiplyMoney(normalizeMoney(unitAmount), quantity)
}

export function sumQuoteLines(
  lines: ReadonlyArray<{ totalAmount: string }>,
): string {
  return lines.reduce((sum, line) => addMoney(sum, normalizeMoney(line.totalAmount)), '0.00')
}

/** Default soft commission percent for CRM accrual rows (not GL). */
export const DEFAULT_COMMISSION_RATE_PERCENT = '5.00'

export function computeCommissionAmount(
  quoteTotal: string,
  ratePercent = DEFAULT_COMMISSION_RATE_PERCENT,
): string {
  return percentOfMoney(normalizeMoney(quoteTotal), ratePercent)
}
