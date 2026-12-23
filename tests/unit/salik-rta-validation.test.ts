import { describe, expect, it } from 'vitest'
import { createRtaBodySchema } from '../../src/validations/rta.validation.js'
import { createSalikBodySchema } from '../../src/validations/salik.validation.js'

describe('Salik and RTA ingest validation', () => {
  it('accepts the Salik payload and keeps trip field names', () => {
    const parsed = createSalikBodySchema.parse({
      organizationId: '6afd75bf9fd9a1644030b8c6',
      account_name: 'Mayfair',
      client_id: '22.0',
      available_balance: '83.00',
      last_updated: '2026-03-09 13:03:02',
      toll_trips: [
        {
          'Trip Date': '24 Feb 2026',
          'Trip Time': '02:53:15 AM',
          Plate: 'X 59178',
          'Toll Gate': 'Business Bay Crossing',
          Direction: 'Abu Dhabi',
          'Amount (AED)': '0.00',
        },
      ],
      parking: [
        {
          Date: '02 Mar 2026',
          Duration: '3 Hrs',
          Plate: 'V 36962',
          Location: 'Parkonic',
          'Parking Zone': 'The Beach - JBR- DXB',
          'Amount (AED)': '60.00',
          'Tag Number': '12298247',
          'Pending Amount (AED)': 'N/A',
        },
      ],
      parking_pending_amount: '0',
    })
    expect(parsed.organizationId).toBe('6afd75bf9fd9a1644030b8c6')
    expect(parsed.client_id).toBe('22.0')
    expect(parsed.toll_trips[0]?.['Toll Gate']).toBe('Business Bay Crossing')
  })

  it('accepts the RTA payload including empty licence fields', () => {
    const parsed = createRtaBodySchema.parse({
      organizationId: '6afd75bf9fd9a1644030b8c6',
      client_id: '112',
      traffic_file_no: '16158828',
      total_tickets: 85,
      total_amount: 9011804687,
      fines: [
        {
          plate_number: '54386',
          plate_category: 'Private',
          plate_code: 'BB',
          license_number: '',
          license_from: '',
          ticket_number: '9011959092',
          ticket_date: '02/02/2026',
          ticket_time: '11:16 AM',
          fines_source: 'Dubai Police',
          ticket_fee: '500',
          ticket_status: 'YES',
        },
      ],
    })
    expect(parsed.client_id).toBe('112')
    expect(parsed.fines[0]?.license_number).toBe('')
  })

  it('rejects a missing Salik account name', () => {
    const result = createSalikBodySchema.safeParse({
      organizationId: '6afd75bf9fd9a1644030b8c6',
      client_id: '22.0',
      available_balance: '83.00',
      last_updated: '2026-03-09 13:03:02',
      toll_trips: [],
      parking: [],
      parking_pending_amount: '0',
    })
    expect(result.success).toBe(false)
  })

  it('rejects a Salik payload without organizationId', () => {
    const result = createSalikBodySchema.safeParse({
      account_name: 'Mayfair',
      client_id: '22.0',
      available_balance: '83.00',
      last_updated: '2026-03-09 13:03:02',
      toll_trips: [],
      parking: [],
      parking_pending_amount: '0',
    })
    expect(result.success).toBe(false)
  })
})
