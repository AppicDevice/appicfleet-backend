import assert from 'node:assert/strict'
import { describe, it } from 'vitest'
import { INVESTOR_PROFIT_SHARE_METHODS } from '../../src/constants/investors.js'
import {
  calculateInvestorSettlement,
  settlementBelongsToInvestor,
} from '../../src/services/investors/investor-settlement.calc.js'

describe('investor settlement calculation', () => {
  it('uses the agreement share instead of an equal split', () => {
    const result = calculateInvestorSettlement({
      rentalIncome: '1000.00',
      eligibleExpenses: '200.00',
      agreedDeductionAmount: '50.00',
      agreedDeductionPercent: '0.00',
      profitSharePercent: '60.00',
      profitShareMethod: INVESTOR_PROFIT_SHARE_METHODS.NET_PROFIT,
      previousSettlements: '0.00',
    })
    assert.equal(result.netProfit, '750.00')
    assert.equal(result.profitShare, '450.00')
    assert.notEqual(result.profitShare, '375.00')
  })

  it('hides another investor settlement', () => {
    assert.equal(
      settlementBelongsToInvestor(
        { investorId: 'inv-a', organizationId: 'org' },
        { id: 'inv-b', organizationId: 'org' },
      ),
      false,
    )
  })
})
