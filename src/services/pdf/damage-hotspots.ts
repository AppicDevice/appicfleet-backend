/** Hotspots aligned to car-map.png (828×513, front = left). */
export type PdfDamagePartKey =
  | 'front_bumper'
  | 'rear_bumper'
  | 'bonnet'
  | 'boot'
  | 'roof'
  | 'windscreen_front'
  | 'windscreen_rear'
  | 'door_fl'
  | 'door_fr'
  | 'door_rl'
  | 'door_rr'
  | 'wing_fl'
  | 'wing_fr'
  | 'wing_rl'
  | 'wing_rr'
  | 'headlight_l'
  | 'headlight_r'
  | 'taillight_l'
  | 'taillight_r'
  | 'cap_fl'
  | 'cap_fr'
  | 'cap_rl'
  | 'cap_rr'
  | 'spare_kit'

export type PdfDamageHotspot = {
  partType: PdfDamagePartKey
  x: number
  y: number
  width: number
  height: number
  shape?: 'rect' | 'circle'
}

export const PDF_DAMAGE_VIEWBOX = { width: 828, height: 513 } as const

export const PDF_DAMAGE_HOTSPOTS: PdfDamageHotspot[] = [
  { partType: 'front_bumper', x: 11, y: 200, width: 42, height: 112 },
  { partType: 'bonnet', x: 101, y: 170, width: 132, height: 167 },
  { partType: 'windscreen_front', x: 245, y: 172, width: 47, height: 170 },
  { partType: 'roof', x: 295, y: 180, width: 270, height: 155 },
  { partType: 'windscreen_rear', x: 571, y: 179, width: 49, height: 168 },
  { partType: 'boot', x: 630, y: 173, width: 111, height: 183 },
  { partType: 'rear_bumper', x: 748, y: 175, width: 60, height: 175 },
  { partType: 'door_fr', x: 254, y: 92, width: 150, height: 84 },
  { partType: 'door_rr', x: 426, y: 92, width: 167, height: 85 },
  { partType: 'door_fl', x: 254, y: 334, width: 150, height: 85 },
  { partType: 'door_rl', x: 421, y: 334, width: 167, height: 86 },
  { partType: 'wing_fr', x: 145, y: 115, width: 105, height: 52 },
  { partType: 'wing_fl', x: 145, y: 348, width: 105, height: 52 },
  { partType: 'wing_rr', x: 615, y: 115, width: 110, height: 52 },
  { partType: 'wing_rl', x: 605, y: 360, width: 110, height: 52 },
  { partType: 'headlight_r', x: 50, y: 118, width: 40, height: 104 },
  { partType: 'headlight_l', x: 50, y: 280, width: 40, height: 104 },
  { partType: 'taillight_r', x: 758, y: 125, width: 31, height: 67 },
  { partType: 'taillight_l', x: 755, y: 342, width: 31, height: 67 },
  { partType: 'spare_kit', x: 649, y: 190, width: 78, height: 77, shape: 'circle' },
  { partType: 'cap_fr', x: 139, y: 21, width: 93, height: 93, shape: 'circle' },
  { partType: 'cap_fl', x: 139, y: 387, width: 93, height: 93, shape: 'circle' },
  { partType: 'cap_rr', x: 601, y: 21, width: 93, height: 93, shape: 'circle' },
  { partType: 'cap_rl', x: 594, y: 407, width: 94, height: 93, shape: 'circle' },
]

export function normalizeDamagePartKey(value: string): PdfDamagePartKey | undefined {
  const key = value
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_')
    .replace(/_+/g, '_')
  if (PDF_DAMAGE_HOTSPOTS.some((spot) => spot.partType === key)) {
    return key as PdfDamagePartKey
  }
  // Title-case labels from mapContractPdfDamage ("Door Fl" → door_fl)
  const compact = key.replace(/_+/g, '_')
  return PDF_DAMAGE_HOTSPOTS.some((spot) => spot.partType === compact)
    ? (compact as PdfDamagePartKey)
    : undefined
}

export function normalizeDamageDirection(value: string): 'in' | 'out' | undefined {
  const key = value.trim().toLowerCase()
  if (key === 'in' || key === 'out') return key
  // Common aliases from UI / legacy data / title-case ("In" / "Out")
  if (key === 'handover' || key === 'delivery' || key === 'outward') return 'out'
  if (key === 'return' || key === 'inbound' || key === 'inward') return 'in'
  return undefined
}
