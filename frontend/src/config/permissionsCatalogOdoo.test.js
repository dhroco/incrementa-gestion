import { describe, it, expect } from 'vitest'
import { SUBJECTS, ACTIONS_BY_SUBJECT } from './permissionsCatalog'

describe('permissions catalog', () => {
  it('Frontend catalog mirrors the subject', () => {
    expect(SUBJECTS).toContainEqual({ id: 'OdooIntegration', label: 'Integración con Odoo' })
    expect(ACTIONS_BY_SUBJECT.OdooIntegration).toEqual(['read', 'update'])
  })
})
