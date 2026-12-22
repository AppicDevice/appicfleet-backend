import assert from 'node:assert/strict'
import { describe, it } from 'vitest'
import { addonAppliesToVehicleType } from '../../src/services/addons/addon-vehicle-types.js'

describe('addonAppliesToVehicleType', () => {
  it('hides add-ons until a vehicle category is known', () => {
    assert.equal(addonAppliesToVehicleType({ vehicleTypes: ['suv'] }, ''), false)
    assert.equal(addonAppliesToVehicleType({ vehicleTypes: ['suv'] }, null), false)
  })

  it('treats empty vehicleTypes as applying to no vehicle', () => {
    assert.equal(addonAppliesToVehicleType({ vehicleTypes: [] }, 'suv'), false)
  })

  it('matches the selected vehicle category case-insensitively', () => {
    assert.equal(addonAppliesToVehicleType({ vehicleTypes: ['SUV', 'Sedan'] }, 'suv'), true)
    assert.equal(addonAppliesToVehicleType({ vehicleTypes: ['SUV'] }, 'sedan'), false)
  })
})
