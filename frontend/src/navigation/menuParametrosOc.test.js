import { describe, expect, it } from 'vitest'
import { buildVisibleMenuFromConfig, getModuleTitleFromMenuConfig } from './menuConfig'

function labelsFor(can) {
  return buildVisibleMenuFromConfig(can).flatMap((group) => group.children.map((c) => c.label))
}

describe('ítem «Parámetros de OC» del menú', () => {
  it('aparece con read sobre OdooIntegration', () => {
    const can = (action, subject) => action === 'read' && subject === 'OdooIntegration'
    expect(labelsFor(can)).toContain('Parámetros de OC')
  })

  it('no aparece sin permiso ni con otro permiso', () => {
    expect(labelsFor(() => false)).not.toContain('Parámetros de OC')
    const otros = (action, subject) => subject !== 'OdooIntegration'
    expect(labelsFor(otros)).not.toContain('Parámetros de OC')
  })

  it('está en Administración Global con su ruta, y su ruta no cuelga de «Integración Odoo»', () => {
    const group = buildVisibleMenuFromConfig(() => true).find((g) => g.id === 'admin_global')
    const item = group.children.find((c) => c.navCode === 'NAV_ITEM_ADMIN_GLOBAL_PARAMETROS_OC')
    expect(item.path).toBe('/app/admin-global/parametros-oc')
    expect(getModuleTitleFromMenuConfig('/app/admin-global/parametros-oc')).toBe('Parámetros de OC')
    const odoo = group.children.find((c) => c.navCode === 'NAV_ITEM_ADMIN_GLOBAL_ODOO')
    expect(item.path.startsWith(`${odoo.path}/`)).toBe(false)
  })
})
