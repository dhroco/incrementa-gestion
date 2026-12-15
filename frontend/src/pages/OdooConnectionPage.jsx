import { useCallback, useEffect, useMemo, useState } from 'react'
import { useAbility } from '@casl/react'
import { PageShell } from '../components/PageShell'
import { DateInputCL } from '../components/DateInputCL'
import { LoadingBlock, ErrorBlock } from '../components/AsyncStateBlock'
import {
  fetchOdooConnection,
  saveOdooConnection,
  setOdooConnectionActive,
  testOdooConnection
} from '../api/odooConnectionApi'
import { AbilityContext } from '../lib/ability'
import { isoToDdMmYyyy } from '../utils/dateUtils'
import '../styles/shared-form.css'

const EMPTY_FORM = {
  base_url: '',
  database_name: '',
  login: '',
  api_key: '',
  api_key_expires_at: ''
}

/** El formulario nunca recibe la clave: `api_key` siempre arranca vacío. */
function formFromView(view) {
  return {
    base_url: view?.base_url ?? '',
    database_name: view?.database_name ?? '',
    login: view?.login ?? '',
    api_key: '',
    api_key_expires_at: view?.api_key_expires_at ?? ''
  }
}

function formatDateTime(iso) {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleString('es-CL', { timeZone: 'America/Santiago' })
}

export function OdooConnectionPage() {
  const ability = useAbility(AbilityContext)
  const canUpdate = ability.can('update', 'OdooIntegration')

  const [view, setView] = useState(null)
  const [form, setForm] = useState(EMPTY_FORM)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(null)
  const [busy, setBusy] = useState(null)
  const [actionError, setActionError] = useState(null)
  const [notice, setNotice] = useState(null)

  const applyView = useCallback((next) => {
    setView(next)
    setForm(formFromView(next))
  }, [])

  const load = useCallback(async () => {
    setLoading(true)
    setLoadError(null)
    const res = await fetchOdooConnection({})
    setLoading(false)
    if (!res.ok) {
      setLoadError(res.message ?? 'No se pudo cargar la integración con Odoo.')
      return
    }
    applyView(res.data)
  }, [applyView])

  useEffect(() => {
    load()
  }, [load])

  function setField(field, value) {
    setForm((prev) => ({ ...prev, [field]: value }))
    setNotice(null)
  }

  const run = useCallback(
    async (kind, call, okMessage) => {
      setBusy(kind)
      setActionError(null)
      setNotice(null)
      try {
        const res = await call()
        if (!res.ok) {
          setActionError(res.message ?? 'No se pudo completar la acción.')
          return
        }
        applyView(res.data)
        const message = typeof okMessage === 'function' ? okMessage(res.data) : okMessage
        if (message) setNotice(message)
      } finally {
        setBusy(null)
      }
    },
    [applyView]
  )

  const onTest = useCallback(() => {
    run('test', () => testOdooConnection({}), (data) =>
      data?.test?.ok === true ? 'La prueba salió bien.' : 'La prueba falló. Revisa el detalle más abajo.'
    )
  }, [run])

  const isActive = view?.is_active === true
  const onToggleActive = useCallback(() => {
    const next = !isActive
    run(
      'active',
      () => setOdooConnectionActive(next, {}),
      next ? 'Integración activada.' : 'Integración desactivada.'
    )
  }, [run, isActive])

  const saved = formFromView(view)
  const dirty =
    form.base_url !== saved.base_url ||
    form.database_name !== saved.database_name ||
    form.login !== saved.login ||
    form.api_key_expires_at !== saved.api_key_expires_at ||
    form.api_key.trim() !== ''
  const formDisabled = !canUpdate || view?.encryption_ready === false
  const canTest = canUpdate && Boolean(view?.configured) && !dirty && !busy
  const canActivate = canUpdate && view?.last_test_ok === true && !dirty && !busy

  // Botones en el encabezado (a la derecha), como en el resto de las pantallas.
  const subActions = useMemo(() => {
    if (!view || !canUpdate) return null
    return (
      <>
        <button
          type="submit"
          form="odoo-connection-form"
          className="btn"
          disabled={formDisabled || !dirty || Boolean(busy)}
        >
          {busy === 'save' ? 'Guardando…' : 'Guardar'}
        </button>
        <button type="button" className="btn" onClick={onTest} disabled={!canTest}>
          {busy === 'test' ? 'Probando…' : 'Probar conexión'}
        </button>
        <button
          type="button"
          className="btn"
          onClick={onToggleActive}
          disabled={isActive ? Boolean(busy) : !canActivate}
        >
          {isActive ? 'Desactivar' : 'Activar'}
        </button>
      </>
    )
  }, [view, canUpdate, formDisabled, dirty, busy, canTest, canActivate, isActive, onTest, onToggleActive])

  if (loading) {
    return (
      <PageShell title="Integración Odoo">
        <LoadingBlock />
      </PageShell>
    )
  }

  if (loadError || !view) {
    return (
      <PageShell title="Integración Odoo">
        <ErrorBlock message={loadError} onRetry={load} />
      </PageShell>
    )
  }

  function onSave(e) {
    e.preventDefault()
    if (formDisabled || busy) return
    const payload = {
      base_url: form.base_url,
      database_name: form.database_name,
      login: form.login,
      api_key_expires_at: form.api_key_expires_at || null
    }
    if (form.api_key.trim() !== '') payload.api_key = form.api_key.trim()
    run('save', () => saveOdooConnection(payload, {}), 'Conexión guardada. Pruébala antes de activarla.')
  }

  const lastTestAt = formatDateTime(view.last_test_at)

  const keyHint = view.has_api_key
    ? 'Clave configurada; deja el campo vacío para no cambiarla'
    : 'Pega aquí la clave de API de Odoo'

  return (
    <PageShell
      title="Integración Odoo"
      subtitle="Conexión con Odoo para generar órdenes de compra desde los contratos firmados."
      actions={subActions}
    >
      {view.encryption_ready === false ? (
        <div className="ph-panel" role="alert" data-testid="odoo-encryption-warning">
          <strong>Falta configurar la clave de cifrado en el servidor.</strong> Hasta entonces no se puede
          guardar la clave de API.
        </div>
      ) : null}

      {view.key_expires_soon ? (
        <div className="ph-panel" role="alert" data-testid="odoo-key-expiry-warning">
          <strong>
            La clave de API vence el {isoToDdMmYyyy(view.api_key_expires_at) || 'pronto'}.
          </strong>{' '}
          Genera una nueva en Odoo y actualízala aquí.
        </div>
      ) : null}

      {actionError ? (
        <div className="clause-error" role="alert">
          {actionError}
        </div>
      ) : null}
      {notice ? (
        <div className="ph-panel" role="status">
          {notice}
        </div>
      ) : null}

      <div className="ph-card clause-card">
        <form id="odoo-connection-form" className="clause-form" onSubmit={onSave}>
          <div className="clause-form-row clause-form-row--two-equal">
            <div className="clause-form-col">
              <label className="clause-field">
                <span className="clause-field-label">URL de Odoo</span>
                <input
                  type="text"
                  className="clause-input"
                  value={form.base_url}
                  onChange={(e) => setField('base_url', e.target.value)}
                  disabled={formDisabled}
                  autoComplete="off"
                  placeholder="https://incrementa.odoo.com"
                />
              </label>
            </div>
            <div className="clause-form-col">
              <label className="clause-field">
                <span className="clause-field-label">Base de datos</span>
                <input
                  type="text"
                  className="clause-input"
                  value={form.database_name}
                  onChange={(e) => setField('database_name', e.target.value)}
                  disabled={formDisabled}
                  autoComplete="off"
                />
              </label>
            </div>
          </div>
          <div className="clause-form-row clause-form-row--two-equal">
            <div className="clause-form-col">
              <label className="clause-field">
                <span className="clause-field-label">Usuario técnico</span>
                <input
                  type="text"
                  className="clause-input"
                  value={form.login}
                  onChange={(e) => setField('login', e.target.value)}
                  disabled={formDisabled}
                  autoComplete="off"
                />
              </label>
            </div>
            <div className="clause-form-col">
              <label className="clause-field">
                <span className="clause-field-label">Vencimiento de la clave de API</span>
                <DateInputCL
                  className="clause-input"
                  value={form.api_key_expires_at}
                  onChange={(iso) => setField('api_key_expires_at', iso)}
                  disabled={formDisabled}
                />
              </label>
            </div>
          </div>
          <div className="clause-form-row">
            <div className="clause-form-col">
              <label className="clause-field">
                <span className="clause-field-label">Clave de API</span>
                <input
                  type="password"
                  className="clause-input"
                  value={form.api_key}
                  onChange={(e) => setField('api_key', e.target.value)}
                  disabled={formDisabled}
                  autoComplete="new-password"
                  placeholder={keyHint}
                  aria-describedby="odoo-api-key-hint"
                />
                <span id="odoo-api-key-hint" style={{ opacity: 0.75 }}>
                  {keyHint}
                </span>
              </label>
            </div>
          </div>
        </form>

        {canUpdate && dirty ? (
          <p style={{ opacity: 0.75 }}>Guarda los cambios antes de probar o activar la conexión.</p>
        ) : null}
      </div>

      <div className="ph-card clause-card" data-testid="odoo-status">
        <div>
          <strong>Estado:</strong> {view.is_active ? 'Activa' : 'Desactivada'}
        </div>
        <div>
          <strong>Última prueba:</strong>{' '}
          {view.last_test_ok == null
            ? 'Sin probar'
            : `${view.last_test_ok ? 'Correcta' : 'Fallida'}${lastTestAt ? ` · ${lastTestAt}` : ''}`}
        </div>
        {view.last_test_message ? <div>{view.last_test_message}</div> : null}
      </div>
    </PageShell>
  )
}
