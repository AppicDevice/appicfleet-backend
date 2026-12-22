import { describe, expect, it } from 'vitest'
import { ADJUSTMENT_STATUSES, ADJUSTMENT_TYPES } from '../../src/constants/financial-adjustments.js'
import {
  allocationStatus,
  approvalLevelsForAmount,
  assertCreditWithinCapacity,
  canTransitionAdjustment,
  creatorSkipsAdjustmentApproval,
  customerDebitNoteAllowedAsTaxDocument,
  documentTypeForAdjustment,
  isIssuedImmutable,
  nextAllocation,
  outstandingAfterCredit,
  remainingCreditable,
  requiresAdditionalTaxInvoice,
  creditLineExceedsRemaining,
  splitInclusiveCredit,
} from '../../src/services/finance/financial-adjustment-rules.js'

describe('financial adjustment rules', () => {
  it('prevents over-crediting an invoice line', () => {
    expect(remainingCreditable('3150.00', '525.00')).toBe('2625.00')
    expect(() => assertCreditWithinCapacity('2625.01', '2625.00')).toThrow(/remaining/)
  })

  it('creates customer credit when a paid invoice is credited', () => {
    expect(outstandingAfterCredit('0.00', '525.00')).toEqual({
      outstandingAmount: '0.00',
      customerCreditAmount: '525.00',
    })
    expect(outstandingAfterCredit('1150.00', '525.00')).toEqual({
      outstandingAmount: '625.00',
      customerCreditAmount: '0.00',
    })
  })

  it('supports partial allocation without exceeding remaining credit', () => {
    expect(nextAllocation('525.00', '0.00', '200.00')).toEqual({
      allocatedAmount: '200.00',
      remainingAmount: '325.00',
    })
    expect(allocationStatus('525.00', '525.00')).toBe('FULLY_ALLOCATED')
    expect(() => nextAllocation('525.00', '400.00', '200.00')).toThrow(/remaining/)
  })

  it('does not treat a customer debit note as a tax invoice substitute', () => {
    expect(customerDebitNoteAllowedAsTaxDocument()).toBe(false)
    expect(requiresAdditionalTaxInvoice({ additionalTaxableConsideration: true })).toBe(true)
    expect(documentTypeForAdjustment(ADJUSTMENT_TYPES.ADDITIONAL_TAX_INVOICE).issuedDocumentType).toBe('invoice')
  })

  it('keeps issued documents immutable and enforces lifecycle transitions', () => {
    expect(isIssuedImmutable(ADJUSTMENT_STATUSES.POSTED)).toBe(true)
    expect(canTransitionAdjustment(ADJUSTMENT_STATUSES.DRAFT, ADJUSTMENT_STATUSES.PENDING_APPROVAL)).toBe(true)
    expect(canTransitionAdjustment(ADJUSTMENT_STATUSES.DRAFT, ADJUSTMENT_STATUSES.APPROVED)).toBe(true)
    expect(canTransitionAdjustment(ADJUSTMENT_STATUSES.POSTED, ADJUSTMENT_STATUSES.DRAFT)).toBe(false)
  })

  it('raises approval levels for larger amounts and full reversals', () => {
    expect(approvalLevelsForAmount('80.00', false)).toBe(1)
    expect(approvalLevelsForAmount('2500.00', false)).toBe(2)
    expect(approvalLevelsForAmount('10.00', true)).toBe(1)
  })

  it('allows a full AED 30 credit and rejects AED 31 against remaining AED 30', () => {
    expect(remainingCreditable('30.00', '0.00')).toBe('30.00')
    expect(() => assertCreditWithinCapacity('30.00', '30.00')).not.toThrow()
    expect(creditLineExceedsRemaining('31.00', '30.00')).toBe(true)
    expect(() => assertCreditWithinCapacity('31.00', '30.00')).toThrow(/remaining/)
  })

  it('supports multiple partial credits until the original line is exhausted', () => {
    expect(remainingCreditable('30.00', '10.00')).toBe('20.00')
    expect(() => assertCreditWithinCapacity('20.00', '20.00')).not.toThrow()
    expect(remainingCreditable('30.00', '30.00')).toBe('0.00')
    expect(() => assertCreditWithinCapacity('0.01', '0.00')).toThrow(/greater than zero|remaining/)
  })

  it('keeps inclusive credit totals equal to the requested gross amount', () => {
    expect(splitInclusiveCredit('30.00', '5.00')).toEqual({
      taxableAmount: '28.57',
      vatAmount: '1.43',
      totalAmount: '30.00',
    })
    expect(splitInclusiveCredit('30.00', '0.00').totalAmount).toBe('30.00')
  })

  it('lets admin and branch manager creators skip approval', () => {
    expect(creatorSkipsAdjustmentApproval('ADMIN')).toBe(true)
    expect(creatorSkipsAdjustmentApproval('MANAGER')).toBe(true)
    expect(creatorSkipsAdjustmentApproval('SUPER_ADMIN')).toBe(true)
    expect(creatorSkipsAdjustmentApproval('USER')).toBe(false)
    expect(creatorSkipsAdjustmentApproval('DISPATCHER')).toBe(false)
    expect(creatorSkipsAdjustmentApproval('VIEWER')).toBe(false)
  })
})
