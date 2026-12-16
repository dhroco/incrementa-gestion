import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useAbility } from '@casl/react'
import { PageShell } from '../components/PageShell'
import { LoadingBlock } from '../components/AsyncStateBlock'
import { OdooProductPicker } from '../components/OdooProductPicker'
import {
  fetchOdooCompanies,
  fetchOdooMailTemplates,
  fetchOdooTaxes,
  fetchPurchaseSettings,
  saveCompanySetting
} from '../api/purchaseOrderSettingsApi'
import { AbilityContext } from '../lib/ability'
import {
  LIST_PATH,
  NOT_ACTIVE,
  formatPercent,
  missingCompanyLabels,
  toNumber,
  withSaved
} from '../utils/purchaseOrderSettings'
import '../styles/shared-form.css'
import '../styles/purchase-order-settings.css'

function emptyForm(setting) {
  return {
    odoo_company_id: setting?.odoo_company_id ?? null,
    default_product_id: setting?.default_product_id ?? null,
    tax_invoice_id: setting?.tax_invoice_id ?? null,
    tax_fee_id: setting?.tax_fee_id ?? null,
    mail_template_id: setting?.mail_template_id ?? null
  }
}

function taxPercentHint(options, id) {
  const tax = options.find((t) => t.id === id)
  if (!tax || typeof tax.amount !== 'number') return null
  return `Porcentaje en Odoo: ${formatPercent(tax.amount)}`
}

/** Detalle de una empresa de Incrementa: con qué compañía, producto e impuestos de Odoo genera sus OC. */
export function PurchaseOrderCompanyPage() {
  const { companyId } = useParams()
  const navigate = useNavigate()
  const ability = useAbility(AbilityContext)
  const canEdit = ability.can('update', 'OdooIntegration')

  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(null)
  const [company, setCompany] = useState(null)
  const [form, setForm] = useState(emptyForm(null))
  const [odooCompanies, setOdooCompanies] = useState([])
  const [mailTemplates, setMailTemplates] = useState([])
  const [taxState, setTaxState] = useState({ forCompany: null, items: [] })
  const [odooInactive, setOdooInactive] = useState(false)
  const [optionsError, setOptionsError] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  const markInactive = useCallback(() => setOdooInactive(true), [])
  const canLoad = canEdit && !odooInactive
  const odooCompanyId = form.odoo_company_id

  useEffect(() => {
    let cancelled = false
    fetchPurchaseSettings().then((res) => {
      if (cancelled) return
      setLoading(false)
      if (!res.ok) {
        setLoadError(res.message ?? 'No se pudieron cargar los parámetros de OC.')
        return
      }
      const found = (res.data?.companies ?? []).find((c) => c.company_id === companyId) ?? null
      setCompany(found)
      setForm(emptyForm(found?.setting))
    })
    return () => {
      cancelled = true
    }
  }, [companyId])

  // Las listas de Odoo se piden aparte y solo si quien mira puede editar.
  useEffect(() => {
    if (!canEdit) return undefined
    let cancelled = false
    ;(async () => {
      const [companies, templates] = await Promise.all([fetchOdooCompanies(), fetchOdooMailTemplates()])
      if (cancelled) return
      const failed = [companies, templates].find((r) => !r.ok)
      if (failed) {
        if (failed.code === NOT_ACTIVE) setOdooInactive(true)
        else setOptionsError(failed.message ?? 'No se pudieron cargar las listas de Odoo.')
        return
      }
      setOdooCompanies(companies.data ?? [])
      setMailTemplates(templates.data ?? [])
    })()
    return () => {
      cancelled = true
    }
  }, [canEdit])

  useEffect(() => {
    if (!canLoad || !odooCompanyId) return undefined
    let cancelled = false
    ;(async () => {
      const res = await fetchOdooTaxes({ odooCompanyId })
      if (cancelled) return
      if (!res.ok) {
        if (res.code === NOT_ACTIVE) setOdooInactive(true)
        else setOptionsError(res.message ?? 'No se pudieron cargar los impuestos de Odoo.')
        return
      }
      setTaxState({ forCompany: odooCompanyId, items: res.data ?? [] })
    })()
    return () => {
      cancelled = true
    }
  }, [canLoad, odooCompanyId])

  function update(patch) {
    setForm((prev) => ({ ...prev, ...patch }))
    setError(null)
  }

  function changeOdooCompany(id) {
    // Producto e impuestos pertenecen a la compañía de Odoo: al cambiarla se vacían.
    update({ odoo_company_id: id, default_product_id: null, tax_invoice_id: null, tax_fee_id: null })
  }

  const goBack = useCallback(() => navigate(LIST_PATH), [navigate])

  const onSave = useCallback(async () => {
    if (!form.odoo_company_id) {
      setError('Elige la compañía de Odoo.')
      return
    }
    setBusy(true)
    setError(null)
    const res = await saveCompanySetting(companyId, {
      odoo_company_id: form.odoo_company_id,
      default_product_id: form.default_product_id,
      tax_invoice_id: form.tax_invoice_id,
      tax_fee_id: form.tax_fee_id,
      mail_template_id: form.mail_template_id
    })
    setBusy(false)
    if (!res.ok) {
      if (res.code === NOT_ACTIVE) setOdooInactive(true)
      setError(res.message ?? 'No se pudo guardar.')
      return
    }
    navigate(LIST_PATH)
  }, [companyId, form, navigate])

  const companyName = company?.company_name ?? 'Empresa'
  const breadcrumb = useMemo(
    () => [{ label: 'Parámetros de OC', to: LIST_PATH }, { label: companyName }],
    [companyName]
  )

  // Botones en el encabezado, a la derecha (el nodo va memoizado: si cambiara en cada render, el shell entra en bucle).
  const subActions = useMemo(
    () => (
      <>
        <button type="button" className="btn" onClick={goBack}>
          Volver
        </button>
        {canEdit ? (
          <button type="button" className="btn" onClick={onSave} disabled={busy || loading || !company}>
            {busy ? 'Guardando…' : 'Guardar'}
          </button>
        ) : null}
      </>
    ),
    [canEdit, busy, loading, company, goBack, onSave]
  )

  const setting = company?.setting ?? null
  const savedSameCompany = setting && setting.odoo_company_id === odooCompanyId
  const disabled = !canEdit || !canLoad || busy

  const companyOptions = withSaved(odooCompanies, setting?.odoo_company_id, setting?.odoo_company_name)
  const mailOptions = withSaved(mailTemplates, setting?.mail_template_id, setting?.mail_template_name)
  const loadedTaxes = taxState.forCompany === odooCompanyId ? taxState.items : []
  // Los impuestos guardados solo se muestran si siguen siendo de la compañía de Odoo guardada.
  let taxOptions = loadedTaxes
  if (savedSameCompany) {
    taxOptions = withSaved(taxOptions, setting.tax_invoice_id, setting.tax_invoice_name)
    taxOptions = withSaved(taxOptions, setting.tax_fee_id, setting.tax_fee_name)
  }

  const missing = missingCompanyLabels(
    [
      !form.odoo_company_id && 'odoo_company',
      !form.default_product_id && 'default_product',
      !form.tax_invoice_id && 'tax_invoice',
      !form.tax_fee_id && 'tax_fee'
    ].filter(Boolean)
  )

  return (
    <PageShell
      title={companyName}
      subtitle="Datos de Odoo que usará esta empresa al generar órdenes de compra."
      breadcrumb={breadcrumb}
      actions={subActions}
    >
      {loading ? <LoadingBlock /> : null}
      {!loading && (loadError || !company) ? (
        <div className="ph-card clause-card">
          <div className="clause-error" role="alert">
            {loadError ?? 'No se encontró la empresa.'}
          </div>
        </div>
      ) : null}
      {!loading && company ? (
        <>
          {odooInactive ? (
            <div className="po-notice" role="alert" data-testid="odoo-inactive-notice">
              <strong>La integración con Odoo está desactivada.</strong> Actívala en{' '}
              <Link to="/app/admin-global/odoo">Integración Odoo</Link> para elegir opciones de Odoo. Mientras
              tanto se muestran los valores ya guardados.
            </div>
          ) : null}
          {optionsError ? (
            <div className="clause-error" role="alert">
              {optionsError}
            </div>
          ) : null}
          <div className="ph-card clause-card" data-testid="company-form">
            <div className="clause-form-row clause-form-row--two-equal">
              <div className="clause-form-col">
                <label className="clause-field">
                  <span className="clause-field-label">Compañía de Odoo</span>
                  <select
                    className="clause-input"
                    value={form.odoo_company_id ?? ''}
                    onChange={(e) => changeOdooCompany(toNumber(e.target.value))}
                    disabled={disabled}
                  >
                    <option value="">Elige una compañía</option>
                    {companyOptions.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name}
                      </option>
                    ))}
                  </select>
                  <span className="po-hint">
                    Con ella salen el emisor, la dirección y el logo del PDF. Al cambiarla se vacían producto e
                    impuestos: pertenecen a esa compañía.
                  </span>
                </label>
              </div>
              <div className="clause-form-col">
                <label className="clause-field">
                  <span className="clause-field-label">Plantilla de correo de la OC (opcional)</span>
                  <select
                    className="clause-input"
                    value={form.mail_template_id ?? ''}
                    onChange={(e) => update({ mail_template_id: toNumber(e.target.value) })}
                    disabled={disabled}
                  >
                    <option value="">Sin plantilla</option>
                    {mailOptions.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name}
                      </option>
                    ))}
                  </select>
                  <span className="po-hint">
                    El formato del correo con que Odoo envía la OC al proveedor. Solo se usa al enviar.
                  </span>
                </label>
              </div>
            </div>
            <div className="clause-form-row">
              <div className="clause-form-col">
                <OdooProductPicker
                  label="Producto por omisión"
                  odooCompanyId={form.odoo_company_id}
                  value={form.default_product_id}
                  savedName={setting?.default_product_name}
                  onChange={(id) => update({ default_product_id: id })}
                  disabled={disabled}
                  canLoad={canLoad}
                  onNotActive={markInactive}
                />
                <span className="po-hint">Se usa cuando la plantilla no tiene producto propio.</span>
              </div>
            </div>
            <div className="clause-form-row clause-form-row--two-equal">
              <div className="clause-form-col">
                <label className="clause-field">
                  <span className="clause-field-label">Impuesto para factura (IVA)</span>
                  <select
                    className="clause-input"
                    value={form.tax_invoice_id ?? ''}
                    onChange={(e) => update({ tax_invoice_id: toNumber(e.target.value) })}
                    disabled={disabled}
                  >
                    <option value="">Elige un impuesto</option>
                    {taxOptions.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name}
                      </option>
                    ))}
                  </select>
                  <span className="po-hint">
                    Lista de impuestos de compra de esa compañía, leída desde Odoo.{' '}
                    {taxPercentHint(taxOptions, form.tax_invoice_id)}
                  </span>
                </label>
              </div>
              <div className="clause-form-col">
                <label className="clause-field">
                  <span className="clause-field-label">Impuesto para boleta (retención de honorarios)</span>
                  <select
                    className="clause-input"
                    value={form.tax_fee_id ?? ''}
                    onChange={(e) => update({ tax_fee_id: toNumber(e.target.value) })}
                    disabled={disabled}
                  >
                    <option value="">Elige un impuesto</option>
                    {taxOptions.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name}
                      </option>
                    ))}
                  </select>
                  <span className="po-hint">
                    El % de retención se toma de este impuesto en Odoo; no está fijo en Gestión.{' '}
                    {taxPercentHint(taxOptions, form.tax_fee_id)}
                  </span>
                </label>
              </div>
            </div>
            {missing.length > 0 ? (
              <div className="po-notice" data-testid="company-missing">
                La empresa queda «Pendiente». Falta: {missing.join(', ')}. No se podrá generar OC hasta
                completarlo.
              </div>
            ) : null}
            {error ? (
              <div className="clause-error" role="alert">
                {error}
              </div>
            ) : null}
          </div>
        </>
      ) : null}
    </PageShell>
  )
}
