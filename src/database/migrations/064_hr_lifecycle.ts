import { ensureIndex } from './helpers.js'
import type { MigrationDefinition } from './types.js'

/** Salary revisions, document access, and disciplinary records. */
export const migration064HrLifecycle: MigrationDefinition = {
  id: '064_hr_lifecycle',
  name: 'HR salary history, document access, and disciplinary records',
  async up({ db }) {
    await ensureIndex(db.collection('hr_salary_revisions'), { organizationId: 1, employeeId: 1, effectiveAt: -1 })
    await ensureIndex(db.collection('hr_document_access'), { organizationId: 1, employeeId: 1, createdAt: -1 })
    await ensureIndex(db.collection('hr_document_access'), { documentId: 1, createdAt: -1 })
    await ensureIndex(db.collection('hr_disciplinary_records'), { organizationId: 1, employeeId: 1, incidentOn: -1 })
  },
}
