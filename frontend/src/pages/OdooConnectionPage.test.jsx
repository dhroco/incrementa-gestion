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
import { OdooConnectionPage } from './OdooConnectionPage'
import { SubheaderActionsDump } from './__testonly__/SubheaderActionsDump'
import { ShellProvider } from '../layout/ShellProvider'
import { authReducer } from '../store/authSlice'
import { AbilityContext, ability } from '../lib/ability'
import {
  fetchOdooConnection,
  saveOdooConnection,
  setOdooConnectionActive,
  testOdooConnection
} from '../api/odooConnectionApi'

vi.mock('../api/odooConnectionApi', () => ({
  fetchOdooConnection: vi.fn(),
  saveOdooConnection: vi.fn(),
  testOdooConnection: vi.fn(),
  setOdooConnectionActive: vi.fn()
}))

function view(overrides) {
  return {
    configured: true,
    base_url: 'http://ca-odoo-preprod',
    database_name: 'odoo_preprod',
    login: 'integracion@incrementa.la',
    has_api_key: true,
    api_key_expires_at: '2027-06-30',
    key_expires_soon: false,
    is_active: false,
    last_test_at: '2026-12-14T15:00:00.000Z',
    last_test_ok: true,
    last_test_message: 'Conexión correcta: usuario Integración; compañías: Incrementa SpA (prueba)',
    encryption_ready: true,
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

async function renderPage({ rules, data }) {
  ability.update(rules)
  fetchOdooConnection.mockResolvedValue({ ok: true, data })
  const el = document.createElement('div')
  document.body.appendChild(el)
  const root = createRoot(el)
  await act(async () => {
    flushSync(() => {
      root.render(
        <Provider store={makeStore()}>
          <AbilityContext.Provider value={ability}>
            <MemoryRouter initialEntries={['/app/admin-global/odoo']}>
              <ShellProvider>
                <SubheaderActionsDump />
                <OdooConnectionPage />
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
const UPDATE = [
  { action: 'read', subject: 'OdooIntegration' },
  { action: 'update', subject: 'OdooIntegration' }
]

function button(root, text) {
  return [...root.querySelectorAll('button')].find((b) => b.textContent.trim() === text)
}

function setInput(input, value) {
  const proto = Object.getPrototypeOf(input)
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

async function click(root, text) {
  await act(async () => {
    button(root, text).click()
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  document.body.innerHTML = ''
})

describe('OdooConnectionPage', () => {
  it('muestra el estado y la última prueba', async () => {
    const page = await renderPage({ rules: UPDATE, data: view() })
    const status = page.el.querySelector('[data-testid="odoo-status"]').textContent
    expect(status).toContain('Desactivada')
    expect(status).toContain('Correcta')
    expect(status).toContain('Conexión correcta: usuario Integración')
    page.unmount()
  })

  it('Guardar, Probar conexión y Activar están en el encabezado, no en el cuerpo', async () => {
    const page = await renderPage({ rules: UPDATE, data: view() })
    const header = page.el.querySelector('[data-testid="subheader-actions-dump"]')
    const headerButtons = [...header.querySelectorAll('button')].map((b) => b.textContent.trim())
    expect(headerButtons).toEqual(['Guardar', 'Probar conexión', 'Activar'])
    const body = page.el.querySelector('.ph-page')
    expect([...body.querySelectorAll('button')]).toHaveLength(0)
    page.unmount()
  })

  it('el campo de clave nunca trae un valor y avisa que ya hay una configurada', async () => {
    const page = await renderPage({ rules: UPDATE, data: view() })
    const key = page.el.querySelector('input[type="password"]')
    expect(key.value).toBe('')
    expect(page.el.textContent).toContain('Clave configurada; deja el campo vacío para no cambiarla')
    page.unmount()
  })

  it('«Activar» queda deshabilitado sin una prueba correcta', async () => {
    const page = await renderPage({
      rules: UPDATE,
      data: view({ last_test_ok: null, last_test_at: null, last_test_message: null })
    })
    expect(button(page.el, 'Activar').disabled).toBe(true)
    page.unmount()
    const failed = await renderPage({ rules: UPDATE, data: view({ last_test_ok: false }) })
    expect(button(failed.el, 'Activar').disabled).toBe(true)
    failed.unmount()
  })

  it('«Activar» se habilita con una prueba correcta y llama a la API', async () => {
    setOdooConnectionActive.mockResolvedValue({ ok: true, data: view({ is_active: true }) })
    const page = await renderPage({ rules: UPDATE, data: view() })
    expect(button(page.el, 'Activar').disabled).toBe(false)
    await click(page.el, 'Activar')
    expect(setOdooConnectionActive).toHaveBeenCalledWith(true, {})
    expect(page.el.querySelector('[data-testid="odoo-status"]').textContent).toContain('Activa')
    expect(button(page.el, 'Desactivar')).toBeTruthy()
    page.unmount()
  })

  it('muestra el aviso de vencimiento con la fecha', async () => {
    const page = await renderPage({
      rules: UPDATE,
      data: view({ key_expires_soon: true, api_key_expires_at: '2027-01-10' })
    })
    const warning = page.el.querySelector('[data-testid="odoo-key-expiry-warning"]')
    expect(warning.textContent).toContain('La clave de API vence el 10/01/2027')
    expect(warning.textContent).toContain('Genera una nueva en Odoo y actualízala aquí.')
    page.unmount()
  })

  it('sin encryption_ready avisa y deshabilita el formulario', async () => {
    const page = await renderPage({ rules: UPDATE, data: view({ encryption_ready: false }) })
    expect(page.el.querySelector('[data-testid="odoo-encryption-warning"]').textContent).toContain(
      'Falta configurar la clave de cifrado en el servidor'
    )
    const inputs = [...page.el.querySelectorAll('input')]
    expect(inputs.length).toBeGreaterThan(0)
    expect(inputs.every((i) => i.disabled)).toBe(true)
    expect(button(page.el, 'Guardar').disabled).toBe(true)
    page.unmount()
  })

  it('con solo read se ve todo y no hay botones de edición', async () => {
    const page = await renderPage({ rules: READ, data: view() })
    expect(page.el.textContent).toContain('Integración Odoo')
    expect(button(page.el, 'Guardar')).toBeUndefined()
    expect(button(page.el, 'Probar conexión')).toBeUndefined()
    expect(button(page.el, 'Activar')).toBeUndefined()
    expect([...page.el.querySelectorAll('input')].every((i) => i.disabled)).toBe(true)
    page.unmount()
  })

  it('guardar con la clave vacía no envía api_key', async () => {
    saveOdooConnection.mockResolvedValue({
      ok: true,
      data: view({ last_test_ok: null, last_test_at: null, last_test_message: null })
    })
    const page = await renderPage({ rules: UPDATE, data: view() })
    const login = [...page.el.querySelectorAll('input[type="text"]')].find(
      (i) => i.value === 'integracion@incrementa.la'
    )
    await act(async () => setInput(login, 'otro@incrementa.la'))
    await click(page.el, 'Guardar')
    expect(saveOdooConnection).toHaveBeenCalledTimes(1)
    const payload = saveOdooConnection.mock.calls[0][0]
    expect(payload.login).toBe('otro@incrementa.la')
    expect('api_key' in payload).toBe(false)
    page.unmount()
  })

  it('guardar con una clave nueva la envía y luego el campo vuelve a quedar vacío', async () => {
    saveOdooConnection.mockResolvedValue({
      ok: true,
      data: view({ last_test_ok: null, last_test_at: null, last_test_message: null })
    })
    const page = await renderPage({ rules: UPDATE, data: view() })
    const key = page.el.querySelector('input[type="password"]')
    await act(async () => setInput(key, 'clave-nueva-123'))
    await click(page.el, 'Guardar')
    expect(saveOdooConnection.mock.calls[0][0].api_key).toBe('clave-nueva-123')
    expect(page.el.querySelector('input[type="password"]').value).toBe('')
    expect(page.el.textContent).not.toContain('clave-nueva-123')
    page.unmount()
  })

  it('una clave de solo espacios no cuenta como cambio y la clave se envía recortada', async () => {
    saveOdooConnection.mockResolvedValue({ ok: true, data: view() })
    const page = await renderPage({ rules: UPDATE, data: view() })
    const key = page.el.querySelector('input[type="password"]')
    await act(async () => setInput(key, '   '))
    expect(button(page.el, 'Guardar').disabled).toBe(true)
    await act(async () => setInput(key, '  clave-con-espacios\n'))
    expect(button(page.el, 'Guardar').disabled).toBe(false)
    await click(page.el, 'Guardar')
    expect(saveOdooConnection.mock.calls[0][0].api_key).toBe('clave-con-espacios')
    page.unmount()
  })

  it('con cambios sin guardar no se puede probar ni activar', async () => {
    const page = await renderPage({ rules: UPDATE, data: view() })
    const url = [...page.el.querySelectorAll('input[type="text"]')].find(
      (i) => i.value === 'http://ca-odoo-preprod'
    )
    await act(async () => setInput(url, 'http://otra-url'))
    expect(button(page.el, 'Probar conexión').disabled).toBe(true)
    expect(button(page.el, 'Activar').disabled).toBe(true)
    expect(page.el.textContent).toContain('Guarda los cambios antes de probar o activar la conexión.')
    page.unmount()
  })

  it('muestra el mensaje de error de la API sin tecnicismos', async () => {
    testOdooConnection.mockResolvedValue({
      ok: false,
      message: 'La clave de API o el usuario no son válidos'
    })
    const page = await renderPage({ rules: UPDATE, data: view() })
    await click(page.el, 'Probar conexión')
    expect(page.el.textContent).toContain('La clave de API o el usuario no son válidos')
    page.unmount()
  })
})
