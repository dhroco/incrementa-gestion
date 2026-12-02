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
import { ContractSigningPage } from './ContractSigningPage'
import { ShellProvider } from '../layout/ShellProvider'
import { authReducer } from '../store/authSlice'
import { AbilityContext, ability } from '../lib/ability'
import {
  fetchInSignature,
  fetchPendingSignature,
  resendSignatureLink
} from '../api/contractSigningApi'

vi.mock('../api/contractSigningApi', () => ({
  fetchPendingSignature: vi.fn(),
  fetchInSignature: vi.fn(),
  signContract: vi.fn(),
  sendToFirme: vi.fn(),
  refreshSignature: vi.fn(),
  resendSignatureLink: vi.fn(),
  fetchDraftPdfBlob: vi.fn()
}))

function attemptRow(overrides) {
  return {
    id: 'draft-x',
    supplier_name: 'Proveedor',
    signee_first_name: 'Ana',
    signee_last_name: 'Pérez',
    signee_maternal_last_name: 'Soto',
    signee_rut: '12.345.678-5',
    signee_email: 'ana@ejemplo.cl',
    status: 'pending_signature',
    approved_at: '2026-10-02T15:00:00.000Z',
    last_error_message: null,
    rejection_reason: null,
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

async function renderPage() {
  ability.update([{ action: 'sign', subject: 'Contract' }])
  const el = document.createElement('div')
  document.body.appendChild(el)
  const root = createRoot(el)
  await act(async () => {
    flushSync(() => {
      root.render(
        <Provider store={makeStore()}>
          <AbilityContext.Provider value={ability}>
            <MemoryRouter initialEntries={['/app/gestion-contratos/firma-documento']}>
              <ShellProvider>
                <ContractSigningPage />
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

function buttonByText(root, text) {
  return [...root.querySelectorAll('button')].find((button) => button.textContent.trim() === text)
}

function rowBySupplier(root, name) {
  return [...root.querySelectorAll('tbody tr')].find((row) => row.textContent.includes(name))
}

async function clickButton(root, text) {
  const button = buttonByText(root, text)
  expect(button).toBeTruthy()
  await act(async () => {
    button.click()
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  return button
}

describe('ContractSigningPage reenvío del enlace', () => {
  beforeEach(() => {
    fetchPendingSignature.mockReset()
    fetchInSignature.mockReset()
    resendSignatureLink.mockReset()
    fetchPendingSignature.mockResolvedValue({ ok: true, data: { items: [] } })
    fetchInSignature.mockResolvedValue({
      ok: true,
      data: {
        items: [
          attemptRow({ id: 'p1', supplier_name: 'Pendiente', status: 'pending_signature' }),
          attemptRow({ id: 'e1', supplier_name: 'Vencido', status: 'expired' })
        ]
      },
      meta: { credits: 50 }
    })
  })

  it('al reenviar informa que se reactivan los 10 días y hasta cuándo', async () => {
    resendSignatureLink.mockResolvedValue({
      ok: true,
      data: {
        status: 'pending_signature',
        signee_email: 'ana@ejemplo.cl',
        valid_days: 10,
        expires_at: '2026-12-12T16:07:00.000Z'
      }
    })
    const view = await renderPage()
    await clickButton(view.el, 'En firma')
    const row = rowBySupplier(view.el, 'Pendiente')
    await act(async () => {
      ;[...row.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Reenviar enlace').click()
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(resendSignatureLink).toHaveBeenCalledWith('p1', {})
    expect(view.el.textContent).toContain('Enlace reenviado a ana@ejemplo.cl')
    expect(view.el.textContent).toContain('se reactivan los 10 días de plazo')
    expect(view.el.textContent).toContain('el nuevo enlace vence el')
    view.unmount()
  })

  it('al renovar un vencido también lo informa, y sin fecha no inventa una', async () => {
    resendSignatureLink.mockResolvedValue({ ok: true, data: { status: 'pending_signature' } })
    const view = await renderPage()
    await clickButton(view.el, 'En firma')
    const row = rowBySupplier(view.el, 'Vencido')
    await act(async () => {
      ;[...row.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Renovar enlace').click()
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(view.el.textContent).toContain('se reactivan los 10 días de plazo')
    expect(view.el.textContent).not.toContain('vence el')
    view.unmount()
  })

  it('si el reenvío falla muestra el error y no dice que se reactivaron los días', async () => {
    resendSignatureLink.mockResolvedValue({ ok: false, message: 'No se puede renovar este enlace.' })
    const view = await renderPage()
    await clickButton(view.el, 'En firma')
    const row = rowBySupplier(view.el, 'Pendiente')
    await act(async () => {
      ;[...row.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Reenviar enlace').click()
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(view.el.textContent).toContain('No se puede renovar este enlace.')
    expect(view.el.textContent).not.toContain('se reactivan')
    view.unmount()
  })
})
