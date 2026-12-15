import assert from 'node:assert/strict'
import { describe, it } from 'vitest'
import { CUSTOMER_DOCUMENT_TYPES } from '../../src/constants/customers.js'
import { parseDocumentFields } from '../../src/services/ocr/document-field-parser.js'

describe('parseDocumentFields (Emirates ID)', () => {
  it('extracts labeled fields without inventing missing expiry values', () => {
    const text = `
UNITED ARAB EMIRATES
FEDERAL AUTHORITY FOR IDENTITY & CITIZENSHIP
Identity Card
ID Number
784-1234-1134567-1
Name: Hamad Salem Naser
Date of Birth: 29/09/2004
Nationality United Arab Emirates
Issuing Date
08082021
Expiry Date / blurred
Sex: M
`
    const parsed = parseDocumentFields(text, CUSTOMER_DOCUMENT_TYPES.EMIRATES_ID)
    assert.equal(parsed.detectedType, CUSTOMER_DOCUMENT_TYPES.EMIRATES_ID)
    const map = Object.fromEntries(parsed.fields.map((field) => [field.key, field.value]))
    assert.equal(map.fullName, 'Hamad Salem Naser')
    assert.equal(map.documentNumber, '784-1234-1134567-1')
    assert.equal(map.dateOfBirth, '2004-09-29')
    assert.equal(map.nationality, 'United Arab Emirates')
    assert.equal(map.issueDate, '2021-08-08')
    assert.equal(map.expiryDate, undefined)
  })

  it('reads expiry when the date is present and never reuses DOB', () => {
    const text = `
ID Number 784-1234-1134567-1
Name: Hamad Salem Naser
Date of Birth: 29/09/2004
Nationality: United Arab Emirates
Issuing Date: 08/08/2021
Expiry Date: 08/08/2031
`
    const parsed = parseDocumentFields(text, CUSTOMER_DOCUMENT_TYPES.EMIRATES_ID)
    const map = Object.fromEntries(parsed.fields.map((field) => [field.key, field.value]))
    assert.equal(map.expiryDate, '2031-08-08')
    assert.notEqual(map.expiryDate, map.dateOfBirth)
  })

  it('reads issuing date when the value is on the next line (real Emirates ID layout)', () => {
    const text = `
ID Number / رقم الهوية
784-1234-1134567-1
Name: Hamad Salem Naser
Date of Birth: 29/09/2004
Nationality: United Arab Emirates
Issuing Date / تاريخ الإصدار
08/08/2021
Expiry Date / تاريخ الانتهاء
07/08/2031
Sex: M
`
    const parsed = parseDocumentFields(text, CUSTOMER_DOCUMENT_TYPES.EMIRATES_ID)
    const map = Object.fromEntries(parsed.fields.map((field) => [field.key, field.value]))
    assert.equal(map.issueDate, '2021-08-08')
    assert.equal(map.expiryDate, '2031-08-07')
  })

  it('recovers issuing date when OCR turns slashes into colons (08:0872021)', () => {
    const text = `
Name: Hamad Salem Naser
Date of Birth: 29/09/2004
Nationality United Arab Emirates
Issuing Cate/ Jae
08:0872021
Expiry Date / sg
Sex: M
`
    const parsed = parseDocumentFields(text, CUSTOMER_DOCUMENT_TYPES.EMIRATES_ID)
    const map = Object.fromEntries(parsed.fields.map((field) => [field.key, field.value]))
    assert.equal(map.issueDate, '2021-08-08')
  })

  it('corrects OCR glyph mistakes in Emirates ID numbers', () => {
    const text = `ID Number\n7B4-1234-1134567-1\nName: Hamad Salem Naser`
    const parsed = parseDocumentFields(text, CUSTOMER_DOCUMENT_TYPES.EMIRATES_ID)
    const map = Object.fromEntries(parsed.fields.map((field) => [field.key, field.value]))
    assert.equal(map.documentNumber, '784-1234-1134567-1')
  })

  it('reads issuing place and MRZ dates from the back side', () => {
    const text = `
Card Number 129903547
Occupation Human Resources Manager
Employer M G I Supermarket Co. L.L.C
Issuing Place Dubai
ILARE1299035472784198873363828
8801018M2506182BGD<<<<<<<<<<<3
RUHUL<AMIN<<MD<JAHIRUL<ALAM<<<
`
    const parsed = parseDocumentFields(text, CUSTOMER_DOCUMENT_TYPES.EMIRATES_ID)
    const map = Object.fromEntries(parsed.fields.map((field) => [field.key, field.value]))
    assert.equal(map.issuePlace, 'Dubai')
    assert.equal(map.expiryDate, '2025-06-18')
    assert.equal(map.dateOfBirth, '1988-01-01')
  })

  it('does not put expiry into issue when issuing value is missing', () => {
    const text = `
ID Number 784-1994-8490163-4
Name: Muhammad Ali Naqvi
Date of Birth: 21/08/1994
Nationality: Pakistan
Issuing Date / تاريخ الإصدار
Expiry Date / تاريخ الإنتهاء
31/08/2027
Sex: M
`
    const parsed = parseDocumentFields(text, CUSTOMER_DOCUMENT_TYPES.EMIRATES_ID)
    const map = Object.fromEntries(parsed.fields.map((field) => [field.key, field.value]))
    assert.equal(map.expiryDate, '2027-08-31')
    assert.notEqual(map.issueDate, '2027-08-31')
  })

  it('keeps issuing and expiry distinct when both are present after labels', () => {
    const text = `
Date of Birth: 21/08/1994
Issuing Date / تاريخ الإصدار
01/09/2025
Expiry Date / تاريخ الإنتهاء
31/08/2027
`
    const parsed = parseDocumentFields(text, CUSTOMER_DOCUMENT_TYPES.EMIRATES_ID)
    const map = Object.fromEntries(parsed.fields.map((field) => [field.key, field.value]))
    assert.equal(map.issueDate, '2025-09-01')
    assert.equal(map.expiryDate, '2027-08-31')
  })

  it('reads issue date when issuing and expiry labels share nearby OCR lines', () => {
    const text = `
Issuing Date / تاريخ الإصدار     Expiry Date / تاريخ الانتهاء
08/08/2021
07/08/2031
`
    const parsed = parseDocumentFields(text, CUSTOMER_DOCUMENT_TYPES.EMIRATES_ID)
    const map = Object.fromEntries(parsed.fields.map((field) => [field.key, field.value]))
    assert.equal(map.issueDate, '2021-08-08')
    assert.equal(map.expiryDate, '2031-08-07')
  })

  it('clears issue date when the labeled value is after expiry (no chronological invent)', () => {
    const text = `
Date of Birth: 21/08/1994
Issuing Date
31/08/2027
Expiry Date
01/09/2025
`
    const parsed = parseDocumentFields(text, CUSTOMER_DOCUMENT_TYPES.EMIRATES_ID)
    const map = Object.fromEntries(parsed.fields.map((field) => [field.key, field.value]))
    assert.equal(map.issueDate, undefined)
    assert.equal(map.expiryDate, '2025-09-01')
  })

  it('leaves issue empty rather than guessing from a lone leftover date', () => {
    const text = `
Date of Birth: 21/08/1994
Nationality: Pakistan
Expiry Date
31/08/2027
`
    const parsed = parseDocumentFields(text, CUSTOMER_DOCUMENT_TYPES.EMIRATES_ID)
    const map = Object.fromEntries(parsed.fields.map((field) => [field.key, field.value]))
    assert.equal(map.issueDate, undefined)
    assert.equal(map.expiryDate, '2027-08-31')
  })

  it('reads UAE driving licence front fields (hyphen dates)', () => {
    const text = `
United Arab Emirates
Driving License
License No. 1017697
Name ABDELDJALIL GUETTAR
Nationality ALGERIA
Date of Birth 13-07-2001
Issue Date 06-05-2025
Expiry Date 05-05-2027
Place of Issue Sharjah
Licensing Authority
SHTR26446
`
    const parsed = parseDocumentFields(text, CUSTOMER_DOCUMENT_TYPES.DRIVING_LICENSE)
    const map = Object.fromEntries(parsed.fields.map((field) => [field.key, field.value]))
    assert.equal(parsed.detectedType, CUSTOMER_DOCUMENT_TYPES.DRIVING_LICENSE)
    assert.equal(map.documentNumber, '1017697')
    assert.equal(map.fullName, 'ABDELDJALIL GUETTAR')
    assert.equal(map.nationality, 'ALGERIA')
    assert.equal(map.dateOfBirth, '2001-07-13')
    assert.equal(map.issueDate, '2025-05-06')
    assert.equal(map.expiryDate, '2027-05-05')
    assert.equal(map.issuePlace, 'Sharjah')
  })

  it('reads same-line UAE DL labels without colons', () => {
    const text =
      'License No. 1017697\nName ABDELDJALIL GUETTAR\nNationality ALGERIA\nDate of Birth 13-07-2001\nIssue Date 06-05-2025\nExpiry Date 05-05-2027\nPlace of Issue Sharjah'
    const parsed = parseDocumentFields(text, CUSTOMER_DOCUMENT_TYPES.DRIVING_LICENSE)
    const map = Object.fromEntries(parsed.fields.map((field) => [field.key, field.value]))
    assert.equal(map.documentNumber, '1017697')
    assert.equal(map.nationality, 'ALGERIA')
    assert.equal(map.dateOfBirth, '2001-07-13')
    assert.equal(map.issueDate, '2025-05-06')
    assert.equal(map.expiryDate, '2027-05-05')
    assert.equal(map.issuePlace, 'Sharjah')
  })

  it('does not treat UAE header as nationality on a foreign driving licence', () => {
    const text = `
United Arab Emirates
Driving License
License No. 1017697
ABDELDJALIL GUETTAR
Date of Birth 13-07-2001
Issue Date 06-05-2025
Expiry Date 05-05-2027
Licensing Authority
`
    const parsed = parseDocumentFields(text, CUSTOMER_DOCUMENT_TYPES.DRIVING_LICENSE)
    const map = Object.fromEntries(parsed.fields.map((field) => [field.key, field.value]))
    assert.equal(map.nationality, undefined)
    assert.equal(map.documentNumber, '1017697')
    assert.equal(map.fullName, 'ABDELDJALIL GUETTAR')
  })

  it('ignores Licensing Authority stamp as licence number', () => {
    const text = `
Driving License
License No.
1017697
Name ABDELDJALIL GUETTAR
Licensing Authority
SHTR26446
`
    const parsed = parseDocumentFields(text, CUSTOMER_DOCUMENT_TYPES.DRIVING_LICENSE)
    const map = Object.fromEntries(parsed.fields.map((field) => [field.key, field.value]))
    assert.equal(map.documentNumber, '1017697')
  })

  it('does not treat authority stamp digits (264456) as the licence number', () => {
    const text = `
United Arab Emirates
Driving License
Licensing Authority
SHTR26446
264456
`
    const parsed = parseDocumentFields(text, CUSTOMER_DOCUMENT_TYPES.DRIVING_LICENSE)
    const map = Object.fromEntries(parsed.fields.map((field) => [field.key, field.value]))
    assert.equal(map.documentNumber, undefined)
  })

  it('recovers UAE DL dates and number when labels are missing', () => {
    const text = `
United Arab Emirates
Driving License
1017697
ABDELDJALIL GUETTAR
13-07-2001
06-05-2025
05-05-2027
Sharjah
`
    const parsed = parseDocumentFields(text, CUSTOMER_DOCUMENT_TYPES.DRIVING_LICENSE)
    const map = Object.fromEntries(parsed.fields.map((field) => [field.key, field.value]))
    assert.equal(map.documentNumber, '1017697')
    assert.equal(map.fullName, 'ABDELDJALIL GUETTAR')
    assert.equal(map.dateOfBirth, '2001-07-13')
    assert.equal(map.issueDate, '2025-05-06')
    assert.equal(map.expiryDate, '2027-05-05')
  })

  it('extracts UK passport biodata page (visual labels + TD3 MRZ)', () => {
    const text = `
UNITED KINGDOM OF GREAT BRITAIN AND NORTHERN IRELAND
PASSPORT / PASSEPORT
Type/Type P
Country code/Code du pays GBR
Passport No. 152394542
Surname/Nom HUSSAIN
Given names/Prénoms IBRAR
Nationality/Nationalité BRITISH CITIZEN
Date of birth/Date de naissance 01 JAN / JAN 82
Sex/Sexe M
Place of birth/Lieu de naissance KURRAM
Date of issue/Date de délivrance 24 SEP / SEPT 24
Authority/Autorité HMPO
Date of expiry/Date d'expiration 24 SEP / SEPT 34
P<GBRHUSSAIN<<IBRAR<<<<<<<<<<<<<<<<<<<<<<<<<<<
1523945425GBR8201010M3409246<<<<<<<<<<<<<<<08
`
    const parsed = parseDocumentFields(text, CUSTOMER_DOCUMENT_TYPES.PASSPORT)
    const map = Object.fromEntries(parsed.fields.map((field) => [field.key, field.value]))
    assert.equal(parsed.detectedType, CUSTOMER_DOCUMENT_TYPES.PASSPORT)
    assert.equal(map.documentNumber, '152394542')
    assert.equal(map.fullName, 'IBRAR HUSSAIN')
    assert.equal(map.nationality, 'British Citizen')
    assert.equal(map.dateOfBirth, '1982-01-01')
    assert.equal(map.issueDate, '2024-09-24')
    assert.equal(map.expiryDate, '2034-09-24')
    assert.equal(map.issuePlace, 'HMPO')
  })

  it('extracts passport fields from TD3 MRZ alone when labels are garbled', () => {
    const text = `
PASSPORT
P<GBRHUSSAIN<<IBRAR<<<<<<<<<<<<<<<<<<<<<<<<<<<
1523945425GBR8201010M3409246<<<<<<<<<<<<<<<08
`
    const parsed = parseDocumentFields(text, CUSTOMER_DOCUMENT_TYPES.PASSPORT)
    const map = Object.fromEntries(parsed.fields.map((field) => [field.key, field.value]))
    assert.equal(map.documentNumber, '152394542')
    assert.equal(map.fullName, 'IBRAR HUSSAIN')
    assert.equal(map.nationality, 'British Citizen')
    assert.equal(map.dateOfBirth, '1982-01-01')
    assert.equal(map.expiryDate, '2034-09-24')
  })

  it('keeps passport biodata when merged with observations back page', () => {
    const front = `
Passport No. 152394542
Surname HUSSAIN
Given names IBRAR
Nationality BRITISH CITIZEN
Date of birth 01 JAN 82
Date of issue 24 SEP 24
Date of expiry 24 SEP 34
Authority HMPO
P<GBRHUSSAIN<<IBRAR<<<<<<<<<<<<<<<<<<<<<<<<<<<
1523945425GBR8201010M3409246<<<<<<<<<<<<<<<08
`
    const back = `
THIS PAGE IS RESERVED FOR OFFICIAL OBSERVATIONS
THERE ARE NO OFFICIAL OBSERVATIONS
Holder's signature
`
    const parsed = parseDocumentFields(`${front}\n${back}`, CUSTOMER_DOCUMENT_TYPES.PASSPORT)
    const map = Object.fromEntries(parsed.fields.map((field) => [field.key, field.value]))
    assert.equal(map.documentNumber, '152394542')
    assert.equal(map.fullName, 'IBRAR HUSSAIN')
    assert.equal(map.dateOfBirth, '1982-01-01')
    assert.equal(map.expiryDate, '2034-09-24')
  })

  it('recovers UK passport fields from noisy Tesseract output', () => {
    const text = `
UNITED KINGDOM OF GREAT BRITAIN AND NORTHERN IRELAND
PASSPORT            Type/Type             Code/Code            Passport No./Passeport No.
PASSEPORT      Pp          GBR        152394542
Surname/Nom (1)
HUSSAIN
Given names/Prenoms (2)
IBRAR
Nationality/Nationalite (3)
BRITISH CITIZEN
Date of birth/Date de naissance (4)
01 JAN /JAN 82
Sex/Sexe (5) Place of birth/Lieu de naissance (6)
M      KURRAM
Date of issue/Date de delivrance (7) Authority/Autorite (8)
24 SEP /SEPT 24 HMPO
Date of expiry/Date d'expiration (9)
24 SEP /SEPT 34
P<GBRHUSSAIN<K<KIBRARKLLLLLLLLLLLLLLLLLLLLKLKKLKLKL
1523945425GBR8201010M3409246<<<<<<K<<<K<K<LL<K<08
`
    const parsed = parseDocumentFields(text, CUSTOMER_DOCUMENT_TYPES.PASSPORT)
    const map = Object.fromEntries(parsed.fields.map((field) => [field.key, field.value]))
    assert.equal(map.documentNumber, '152394542')
    assert.equal(map.fullName, 'IBRAR HUSSAIN')
    assert.equal(map.nationality, 'British Citizen')
    assert.equal(map.dateOfBirth, '1982-01-01')
    assert.equal(map.issueDate, '2024-09-24')
    assert.equal(map.expiryDate, '2034-09-24')
    assert.equal(map.issuePlace, 'HMPO')
  })
})
