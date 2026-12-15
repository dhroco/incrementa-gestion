/**
 * @vitest-environment happy-dom
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { Provider } from 'react-redux'
import { MemoryRouter } from 'react-router-dom'
import { configureStore } from '@reduxjs/toolkit'
import { PurchaseOrderSettingsPage } from './PurchaseOrderSettingsPage'
import { ShellProvider } from '../layout/ShellProvider'
import { authReducer } from '../store/authSlice'
import { AbilityContext, ability } from '../lib/ability'
import {
  deleteTemplateRule,
  fetchOdooCompanies,
  fetchOdooMailTemplates,
  fetchOdooProducts,
  fetchOdooTaxes,
  fetchPurchaseSettings,
  saveCompanySetting,
  saveTemplateRule
} from '../api/purchaseOrderSettingsApi'

vi.mock('../api/purchaseOrderSettingsApi', () => ({
  fetchPurchaseSettings: vi.fn(),
  fetchOdooCompanies: vi.fn(),
  fetchOdooProducts: vi.fn(),
  fetchOdooTaxes: vi.fn(),
  fetchOdooMailTemplates: vi.fn(),
  saveCompanySetting: vi.fn(),
  saveTemplateRule: vi.fn(),
  deleteTemplateRule: vi.fn()
}))

const SETTING = {
  odoo_company_id: 4,
  odoo_company_name: 'Incrementa SpA (prueba)',
  default_product_id: 10,
  default_product_name: 'Servicio de influencer',
  tax_ids_natural: [{ id: 21, name: 'Retención 13,75%' }],
  tax_ids_empresa: [{ id: 22, name: 'IVA 19%' }],
  mail_template_id: 7,
  mail_template_name: 'Orden de compra',
  updated_at: '2026-12-15T12:00:00.000Z',
  updated_by: null
}

function settings(overrides) {
  return {
    companies: [
      { company_id: 'c1', company_name: 'Incrementa SpA', setting: SETTING },
      { company_id: 'c2', company_name: 'Otra Empresa Ltda', setting: null }
    ],
    templates: [
      {
        template_id: 't1',
        code: 'CONTRATO_0013',
        name: 'Canje más Pago',
        country_code: 'CL',
        currency_code: 'CLP',
        suggested_amount_source: 'pago_dinero_numero',
        rule: null
      },
      {
        template_id: 't2',
        code: 'CONTRATO_0020',
        name: 'Contrato México',
        country_code: 'MX',
        currency_code: 'USD',
        suggested_amount_source: null,
        rule: null
      },
      {
        template_id: 't3',
        code: 'CONTRATO_0001',
        name: 'Servicios',
        country_code: 'CL',
        currency_code: 'CLP',
        suggested_amount_source: null,
        rule: { amount_source: 'precio_numero', product_id: null, product_name: null }
      }
    ],
    ...overrides
  }
}

function makeStore() {
  return configureStore({
    reducer: { auth: authReducer },
    preloadedState: {
      auth: {
        initialized: true,
        globalMessage: null,
        user: { id: 'u1' },
        enrichmentStatus: 'succeeded',
        enrichedCompany: null
      }
    }
  })
}

function mockOptions() {
  fetchOdooCompanies.mockResolvedValue({
    ok: true,
    data: [
      { id: 4, name: 'Incrementa SpA (prueba)' },
      { id: 5, name: 'Otra compañía' }
    ]
  })
  fetchOdooMailTemplates.mockResolvedValue({ ok: true, data: [{ id: 7, name: 'Orden de compra' }] })
  fetchOdooProducts.mockResolvedValue({ ok: true, data: [{ id: 10, name: 'Servicio de influencer' }] })
  fetchOdooTaxes.mockResolvedValue({
    ok: true,
    data: [
      { id: 21, name: 'Retención 13,75%', amount: -13.75 },
      { id: 22, name: 'IVA 19%', amount: 19 }
    ]
  })
}

async function renderPage({ rules, data = settings() }) {
  ability.update(rules)
  fetchPurchaseSettings.mockResolvedValue({ ok: true, data })
  const el = document.createElement('div')
  document.body.appendChild(el)
  const root = createRoot(el)
  await act(async () => {
    flushSync(() => {
      root.render(
        <Provider store={makeStore()}>
          <AbilityContext.Provider value={ability}>
            <MemoryRouter initialEntries={['/app/admin-global/parametros-oc']}>
              <ShellProvider>
                <PurchaseOrderSettingsPage />
              </ShellProvider>
            </MemoryRouter>
          </AbilityContext.Provider>
        </Provider>
      )
    })
  })
  await act(async () => {
    for (let i = 0; i < 20 && el.textContent.includes('Cargando'); i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    await new Promise((resolve) => setTimeout(resolve, 20))
  })
  return {
    el,
    unmount() {
      root.unmount()
      el.remove()
      ability.update([])
    }
  }
}

const READ = [{ action: 'read', subject: 'OdooIntegration' }]
const UPDATE = [...READ, { action: 'update', subject: 'OdooIntegration' }]

function setSelect(select, value) {
  const proto = Object.getPrototypeOf(select)
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(select, String(value))
  select.dispatchEvent(new Event('change', { bubbles: true }))
}

async function click(el) {
  await act(async () => {
    el.click()
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

function card(root, id) {
  return root.querySelector(`[data-testid="company-${id}"]`)
}
function row(root, id) {
  return root.querySelector(`[data-testid="template-${id}"]`)
}
function saveButton(scope) {
  return [...scope.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Guardar')
}

beforeEach(() => {
  vi.clearAllMocks()
  document.body.innerHTML = ''
  mockOptions()
})

describe('PurchaseOrderSettingsPage', () => {
  it('muestra empresas y plantillas con lo ya guardado', async () => {
    const page = await renderPage({ rules: UPDATE })
    expect(page.el.textContent).toContain('Incrementa SpA')
    expect(page.el.textContent).toContain('Otra Empresa Ltda')
    expect(page.el.textContent).toContain('Sin configurar')
    const c1 = card(page.el, 'c1')
    expect(c1.querySelector('select').value).toBe('4')
    expect(page.el.textContent).toContain('CONTRATO_0013')
    page.unmount()
  })

  it('la sugerencia se muestra pero no se aplica sola', async () => {
    const page = await renderPage({ rules: UPDATE })
    const r = row(page.el, 't1')
    expect(r.textContent).toContain('Sugerido: Pago en dinero')
    expect(r.querySelector('select').value).toBe('')
    expect(row(page.el, 't3').textContent).not.toContain('Sugerido')
    page.unmount()
  })

  it('las plantillas fuera de Chile en CLP quedan deshabilitadas con la nota', async () => {
    const page = await renderPage({ rules: UPDATE })
    const r = row(page.el, 't2')
    expect(r.textContent).toContain('Fuera de la v1')
    expect(r.querySelector('select').disabled).toBe(true)
    expect(saveButton(r)).toBeUndefined()
    page.unmount()
  })

  it('con la integración desactivada avisa, enlaza y muestra lo guardado', async () => {
    fetchOdooCompanies.mockResolvedValue({
      ok: false,
      code: 'ODOO_NOT_ACTIVE',
      message: 'La integración con Odoo está desactivada'
    })
    const page = await renderPage({ rules: UPDATE })
    const notice = page.el.querySelector('[data-testid="odoo-inactive-notice"]')
    expect(notice.textContent).toContain('desactivada')
    expect(notice.querySelector('a').getAttribute('href')).toBe('/app/admin-global/odoo')
    expect(card(page.el, 'c1').textContent).toContain('Incrementa SpA (prueba)')
    expect(card(page.el, 'c1').querySelector('select').disabled).toBe(true)
    expect(fetchOdooProducts).not.toHaveBeenCalled()
    page.unmount()
  })

  it('guardar una empresa envía solo ids y la lista de impuestos elegida', async () => {
    saveCompanySetting.mockResolvedValue({ ok: true, data: SETTING })
    const page = await renderPage({ rules: UPDATE })
    const c1 = card(page.el, 'c1')
    const checks = [...c1.querySelectorAll('input[type="checkbox"]')]
    const ivaNatural = checks.find((i) => i.getAttribute('aria-label') === 'Impuestos proveedor persona natural: IVA 19%')
    await click(ivaNatural)
    await click(saveButton(c1))
    expect(saveCompanySetting).toHaveBeenCalledTimes(1)
    const [companyId, body] = saveCompanySetting.mock.calls[0]
    expect(companyId).toBe('c1')
    expect(body).toEqual({
      odoo_company_id: 4,
      default_product_id: 10,
      tax_ids_natural: [21, 22],
      tax_ids_empresa: [22],
      mail_template_id: 7
    })
    expect(c1.textContent).toContain('Guardado.')
    page.unmount()
  })

  it('cambiar la compañía de Odoo vacía producto e impuestos', async () => {
    saveCompanySetting.mockResolvedValue({ ok: true, data: SETTING })
    const page = await renderPage({ rules: UPDATE })
    const c1 = card(page.el, 'c1')
    await act(async () => setSelect(c1.querySelector('select'), 5))
    await click(saveButton(c1))
    const body = saveCompanySetting.mock.calls[0][1]
    expect(body.odoo_company_id).toBe(5)
    expect(body.default_product_id).toBeNull()
    expect(body.tax_ids_natural).toEqual([])
    expect(body.tax_ids_empresa).toEqual([])
    page.unmount()
  })

  it('guardar una plantilla envía el origen del monto; «Sin definir» borra la regla', async () => {
    saveTemplateRule.mockResolvedValue({ ok: true, data: { amount_source: 'pago_dinero_numero' } })
    deleteTemplateRule.mockResolvedValue({ ok: true, data: null })
    const page = await renderPage({ rules: UPDATE })
    const r1 = row(page.el, 't1')
    await act(async () => setSelect(r1.querySelector('select'), 'pago_dinero_numero'))
    await click(saveButton(r1))
    expect(saveTemplateRule).toHaveBeenCalledWith('t1', { amount_source: 'pago_dinero_numero', product_id: null })

    const r3 = row(page.el, 't3')
    await act(async () => setSelect(r3.querySelector('select'), ''))
    await click(saveButton(r3))
    expect(deleteTemplateRule).toHaveBeenCalledWith('t3')
    page.unmount()
  })

  it('«No genera OC» no envía el producto elegido antes', async () => {
    saveTemplateRule.mockResolvedValue({ ok: true, data: { amount_source: 'none' } })
    const page = await renderPage({ rules: UPDATE })
    const r1 = row(page.el, 't1')
    await act(async () => setSelect(r1.querySelector('select'), 'precio_numero'))
    const picker = r1.querySelector('select[aria-label="Producto propio"]')
    await act(async () => setSelect(picker, 10))
    await act(async () => setSelect(r1.querySelector('select'), 'none'))
    await click(saveButton(r1))
    expect(saveTemplateRule).toHaveBeenCalledWith('t1', { amount_source: 'none', product_id: null })
    page.unmount()
  })

  it('al cambiar la compañía de Odoo no quedan productos de la anterior', async () => {
    fetchOdooProducts.mockImplementation(async ({ odooCompanyId }) => ({
      ok: true,
      data: odooCompanyId === 4 ? [{ id: 10, name: 'Producto de la compañía 4' }] : []
    }))
    const page = await renderPage({ rules: UPDATE })
    const c1 = card(page.el, 'c1')
    expect(c1.textContent).toContain('Producto de la compañía 4')
    await act(async () => setSelect(c1.querySelector('select'), 5))
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    expect(c1.textContent).not.toContain('Producto de la compañía 4')
    page.unmount()
  })

  it('cada lista de impuestos ofrece solo los suyos aunque Odoo no responda', async () => {
    fetchOdooTaxes.mockResolvedValue({ ok: false, message: 'No se pudo conectar con Odoo' })
    const page = await renderPage({ rules: UPDATE })
    const c1 = card(page.el, 'c1')
    const labels = [...c1.querySelectorAll('input[type="checkbox"]')].map((i) => i.getAttribute('aria-label'))
    expect(labels).toEqual([
      'Impuestos proveedor persona natural: Retención 13,75%',
      'Impuestos proveedor empresa: IVA 19%'
    ])
    page.unmount()
  })

  it('muestra el error de la API sin guardar el aviso de éxito', async () => {
    saveTemplateRule.mockResolvedValue({
      ok: false,
      code: 'ODOO_REFERENCE_NOT_FOUND',
      message: 'No se encontró en Odoo el identificador indicado'
    })
    const page = await renderPage({ rules: UPDATE })
    const r1 = row(page.el, 't1')
    await act(async () => setSelect(r1.querySelector('select'), 'precio_numero'))
    await click(saveButton(r1))
    expect(r1.textContent).toContain('No se encontró en Odoo el identificador indicado')
    expect(r1.textContent).not.toContain('Guardado.')
    page.unmount()
  })

  it('con solo read se ve todo, sin botones, sin pedir listas a Odoo y con los controles bloqueados', async () => {
    const page = await renderPage({ rules: READ })
    expect(page.el.textContent).toContain('Incrementa SpA')
    expect(saveButton(page.el)).toBeUndefined()
    expect(fetchOdooCompanies).not.toHaveBeenCalled()
    expect([...page.el.querySelectorAll('select')].every((s) => s.disabled)).toBe(true)
    page.unmount()
  })
})
