/**
 * Manual contract add-on picker rule: empty vehicleTypes means the add-on applies to no vehicle.
 * A vehicle category is required before any add-on is offered.
 */
export function addonAppliesToVehicleType(
  addon: { vehicleTypes?: string[] | null },
  vehicleCategory?: string | null,
): boolean {
  const types = addon.vehicleTypes ?? []
  if (types.length === 0) return false
  const category = vehicleCategory?.trim().toLowerCase()
  if (!category) return false
  return types.some((type) => type.trim().toLowerCase() === category)
}
