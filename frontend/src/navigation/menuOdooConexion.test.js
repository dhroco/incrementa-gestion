import { describe, expect, it } from 'vitest'
import { buildVisibleMenuFromConfig, getModuleTitleFromMenuConfig } from './menuConfig'

function labelsFor(can) {
  return buildVisibleMenuFromConfig(can).flatMap((group) => group.children.map((c) => c.label))
}

describe('ítem «Integración Odoo» del menú', () => {
  it('aparece con read sobre OdooIntegration', () => {
    const can = (action, subject) => action === 'read' && subject === 'OdooIntegration'
    expect(labelsFor(can)).toContain('Integración Odoo')
  })

  it('no aparece sin permiso', () => {
    expect(labelsFor(() => false)).not.toContain('Integración Odoo')
  })

  it('no aparece con otros permisos (ni con update solo)', () => {
    const otros = (action, subject) => subject !== 'OdooIntegration'
    expect(labelsFor(otros)).not.toContain('Integración Odoo')
    const soloUpdate = (action, subject) => action === 'update' && subject === 'OdooIntegration'
    expect(labelsFor(soloUpdate)).not.toContain('Integración Odoo')
  })

  it('está en Administración Global con su ruta y título', () => {
    const can = () => true
    const group = buildVisibleMenuFromConfig(can).find((g) => g.id === 'admin_global')
    const item = group.children.find((c) => c.navCode === 'NAV_ITEM_ADMIN_GLOBAL_ODOO')
    expect(item.path).toBe('/app/admin-global/odoo')
    expect(getModuleTitleFromMenuConfig('/app/admin-global/odoo')).toBe('Integración Odoo')
  })
})
