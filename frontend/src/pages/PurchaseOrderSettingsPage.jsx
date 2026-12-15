import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAbility } from '@casl/react'
import { PageShell } from '../components/PageShell'
import { LoadingBlock, ErrorBlock } from '../components/AsyncStateBlock'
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
import { AbilityContext } from '../lib/ability'
import '../styles/shared-form.css'

const AMOUNT_LABELS = {
  precio_numero: 'Precio',
  pago_dinero_numero: 'Pago en dinero',
  none: 'No genera OC'
}

const NOT_ACTIVE = 'ODOO_NOT_ACTIVE'

function withSaved(options, id, name) {
  if (id == null || options.some((o) => o.id === id)) return options
  return [{ id, name: name ?? `Id ${id}` }, ...options]
}

function toNumber(value) {
  if (value === '' || value == null) return null
  const n = Number(value)
  return Number.isSafeInteger(n) && n > 0 ? n : null
}

/** Producto de Odoo: lista corta con búsqueda por nombre. Se carga solo con la compañía de Odoo elegida. */
function ProductPicker({ label, odooCompanyId, value, savedName, onChange, disabled, canLoad, onNotActive }) {
  const [search, setSearch] = useState('')
  // Las opciones y el error se guardan junto con la compañía de Odoo con que se pidieron: si cambia, no se mezclan.
  const [loaded, setLoaded] = useState({ forCompany: null, items: [], error: null })

  useEffect(() => {
    if (!canLoad || !odooCompanyId) return undefined
    let cancelled = false
    const timer = setTimeout(async () => {
      const res = await fetchOdooProducts({ odooCompanyId, search })
      if (cancelled) return
      if (!res.ok) {
        if (res.code === NOT_ACTIVE) onNotActive?.()
        setLoaded({
          forCompany: odooCompanyId,
          items: [],
          error: res.message ?? 'No se pudieron cargar los productos de Odoo.'
        })
        return
      }
      setLoaded({ forCompany: odooCompanyId, items: res.data ?? [], error: null })
    }, search ? 300 : 0)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [canLoad, odooCompanyId, search, onNotActive])

  const current = loaded.forCompany === odooCompanyId ? loaded : { items: [], error: null }
  const shown = withSaved(current.items, value, savedName)
  return (
    <div className="clause-field">
      <span className="clause-field-label">{label}</span>
      {canLoad && odooCompanyId ? (
        <input
          type="text"
          className="clause-input"
          placeholder="Buscar producto por nombre"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          disabled={disabled}
          aria-label={`Buscar ${label.toLowerCase()}`}
        />
      ) : null}
      <select
        className="clause-input"
        value={value ?? ''}
        onChange={(e) => onChange(toNumber(e.target.value))}
        disabled={disabled || !canLoad}
        aria-label={label}
      >
        <option value="">Sin producto</option>
        {shown.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
      {current.error ? <div className="clause-error">{current.error}</div> : null}
    </div>
  )
}

function TaxChecklist({ legend, options, selected, onChange, disabled }) {
  function toggle(id) {
    onChange(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id])
  }
  return (
    <fieldset className="clause-field" disabled={disabled}>
      <legend className="clause-field-label">{legend}</legend>
      {options.length === 0 ? <span>Sin impuestos para elegir</span> : null}
      {options.map((tax) => (
        <label key={tax.id} style={{ display: 'block' }}>
          <input
            type="checkbox"
            checked={selected.includes(tax.id)}
            onChange={() => toggle(tax.id)}
            aria-label={`${legend}: ${tax.name}`}
          />{' '}
          {tax.name}
        </label>
      ))}
    </fieldset>
  )
}

function CompanyCard({ company, odooCompanies, mailTemplates, canEdit, canLoad, onNotActive, onSaved }) {
  const setting = company.setting
  const [form, setForm] = useState({
    odoo_company_id: setting?.odoo_company_id ?? null,
    default_product_id: setting?.default_product_id ?? null,
    tax_ids_natural: (setting?.tax_ids_natural ?? []).map((t) => t.id),
    tax_ids_empresa: (setting?.tax_ids_empresa ?? []).map((t) => t.id),
    mail_template_id: setting?.mail_template_id ?? null
  })
  const [taxState, setTaxState] = useState({ forCompany: null, items: [] })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState(null)

  useEffect(() => {
    if (!canLoad || !form.odoo_company_id) return undefined
    let cancelled = false
    ;(async () => {
      const res = await fetchOdooTaxes({ odooCompanyId: form.odoo_company_id })
      if (cancelled) return
      if (!res.ok) {
        if (res.code === NOT_ACTIVE) onNotActive?.()
        setError(res.message ?? 'No se pudieron cargar los impuestos de Odoo.')
        return
      }
      setError(null)
      setTaxState({ forCompany: form.odoo_company_id, items: res.data ?? [] })
    })()
    return () => {
      cancelled = true
    }
  }, [canLoad, form.odoo_company_id, onNotActive])

  function update(patch) {
    setForm((prev) => ({ ...prev, ...patch }))
    setNotice(null)
  }

  function changeOdooCompany(id) {
    // Productos e impuestos pertenecen a la compañía de Odoo: al cambiarla se vacían.
    update({ odoo_company_id: id, default_product_id: null, tax_ids_natural: [], tax_ids_empresa: [] })
  }

  async function onSave() {
    if (!form.odoo_company_id) {
      setError('Elige la compañía de Odoo.')
      return
    }
    setBusy(true)
    setError(null)
    setNotice(null)
    const res = await saveCompanySetting(company.company_id, {
      odoo_company_id: form.odoo_company_id,
      default_product_id: form.default_product_id,
      tax_ids_natural: form.tax_ids_natural,
      tax_ids_empresa: form.tax_ids_empresa,
      mail_template_id: form.mail_template_id
    })
    setBusy(false)
    if (!res.ok) {
      if (res.code === NOT_ACTIVE) onNotActive?.()
      setError(res.message ?? 'No se pudo guardar.')
      return
    }
    setNotice('Guardado.')
    onSaved?.(company.company_id, res.data)
  }

  const disabled = !canEdit || !canLoad || busy
  const companyOptions = withSaved(odooCompanies, setting?.odoo_company_id, setting?.odoo_company_name)
  const mailOptions = withSaved(mailTemplates, setting?.mail_template_id, setting?.mail_template_name)
  const loadedTaxes = taxState.forCompany === form.odoo_company_id ? taxState.items : []
  // Los guardados solo se muestran si siguen siendo de la compañía de Odoo guardada.
  const savedSameCompany = setting && setting.odoo_company_id === form.odoo_company_id
  const taxOptionsNatural = mergeTaxes(loadedTaxes, savedSameCompany ? setting.tax_ids_natural : [])
  const taxOptionsEmpresa = mergeTaxes(loadedTaxes, savedSameCompany ? setting.tax_ids_empresa : [])

  return (
    <div className="ph-card clause-card" data-testid={`company-${company.company_id}`}>
      <h3>{company.company_name}</h3>
      {!setting ? <p>Sin configurar.</p> : null}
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
          </label>
        </div>
        <div className="clause-form-col">
          <label className="clause-field">
            <span className="clause-field-label">Plantilla de correo de la OC</span>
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
          </label>
        </div>
      </div>
      <div className="clause-form-row">
        <div className="clause-form-col">
          <ProductPicker
            label="Producto por omisión"
            odooCompanyId={form.odoo_company_id}
            value={form.default_product_id}
            savedName={setting?.default_product_name}
            onChange={(id) => update({ default_product_id: id })}
            disabled={disabled}
            canLoad={canLoad}
            onNotActive={onNotActive}
          />
        </div>
      </div>
      <div className="clause-form-row clause-form-row--two-equal">
        <div className="clause-form-col">
          <TaxChecklist
            legend="Impuestos proveedor persona natural"
            options={taxOptionsNatural}
            selected={form.tax_ids_natural}
            onChange={(ids) => update({ tax_ids_natural: ids })}
            disabled={disabled}
          />
        </div>
        <div className="clause-form-col">
          <TaxChecklist
            legend="Impuestos proveedor empresa"
            options={taxOptionsEmpresa}
            selected={form.tax_ids_empresa}
            onChange={(ids) => update({ tax_ids_empresa: ids })}
            disabled={disabled}
          />
        </div>
      </div>
      {error ? (
        <div className="clause-error" role="alert">
          {error}
        </div>
      ) : null}
      {notice ? <div role="status">{notice}</div> : null}
      {canEdit ? (
        <button type="button" className="btn" onClick={onSave} disabled={disabled}>
          {busy ? 'Guardando…' : 'Guardar'}
        </button>
      ) : null}
    </div>
  )
}

/** Impuestos de Odoo; si la lista aún no carga, se muestran los ya guardados para no perderlos de vista. */
function mergeTaxes(loaded, ...saved) {
  const byId = new Map(loaded.map((t) => [t.id, t]))
  for (const list of saved) {
    for (const tax of list ?? []) if (!byId.has(tax.id)) byId.set(tax.id, { id: tax.id, name: tax.name })
  }
  return [...byId.values()]
}

function TemplateRow({ template, productCompanyId, canEdit, canLoad, onNotActive, onSaved }) {
  const rule = template.rule
  const supported = template.country_code === 'CL' && template.currency_code === 'CLP'
  const [amountSource, setAmountSource] = useState(rule?.amount_source ?? '')
  const [productId, setProductId] = useState(rule?.product_id ?? null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState(null)

  const usesProduct = amountSource === 'precio_numero' || amountSource === 'pago_dinero_numero'

  async function onSave() {
    setBusy(true)
    setError(null)
    setNotice(null)
    const res =
      amountSource === ''
        ? await deleteTemplateRule(template.template_id)
        : await saveTemplateRule(template.template_id, {
            amount_source: amountSource,
            product_id: usesProduct ? productId : null
          })
    setBusy(false)
    if (!res.ok) {
      if (res.code === NOT_ACTIVE) onNotActive?.()
      setError(res.message ?? 'No se pudo guardar.')
      return
    }
    if (amountSource === '') setProductId(null)
    setNotice('Guardado.')
    onSaved?.(template.template_id, amountSource === '' ? null : res.data)
  }

  const disabled = !canEdit || !supported || busy
  return (
    <tr data-testid={`template-${template.template_id}`}>
      <td>{template.code}</td>
      <td>{template.name}</td>
      <td>
        {template.country_code ?? '—'} / {template.currency_code ?? '—'}
        {!supported ? <div>Fuera de la v1</div> : null}
      </td>
      <td>
        <select
          className="clause-input"
          value={amountSource}
          onChange={(e) => {
            setAmountSource(e.target.value)
            if (e.target.value === 'none' || e.target.value === '') setProductId(null)
            setNotice(null)
          }}
          disabled={disabled}
          aria-label={`Monto de la OC de ${template.code}`}
        >
          <option value="">Sin definir</option>
          {Object.entries(AMOUNT_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        {template.suggested_amount_source ? (
          <div>Sugerido: {AMOUNT_LABELS[template.suggested_amount_source]}</div>
        ) : null}
      </td>
      <td>
        {usesProduct ? (
          <ProductPicker
            label="Producto propio"
            odooCompanyId={productCompanyId}
            value={productId}
            savedName={rule?.product_name}
            onChange={setProductId}
            disabled={disabled}
            canLoad={canLoad}
            onNotActive={onNotActive}
          />
        ) : (
          '—'
        )}
      </td>
      <td>
        {canEdit && supported ? (
          <button type="button" className="btn" onClick={onSave} disabled={busy}>
            {busy ? 'Guardando…' : 'Guardar'}
          </button>
        ) : null}
        {error ? (
          <div className="clause-error" role="alert">
            {error}
          </div>
        ) : null}
        {notice ? <div role="status">{notice}</div> : null}
      </td>
    </tr>
  )
}

export function PurchaseOrderSettingsPage() {
  const ability = useAbility(AbilityContext)
  const canEdit = ability.can('update', 'OdooIntegration')

  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(null)
  const [odooCompanies, setOdooCompanies] = useState([])
  const [mailTemplates, setMailTemplates] = useState([])
  const [odooInactive, setOdooInactive] = useState(false)
  const [optionsError, setOptionsError] = useState(null)
  const [templateProductCompany, setTemplateProductCompany] = useState(null)

  const markInactive = useCallback(() => setOdooInactive(true), [])

  const applySettings = useCallback((res) => {
    setLoading(false)
    if (!res.ok) {
      setLoadError(res.message ?? 'No se pudieron cargar los parámetros de OC.')
      return
    }
    setLoadError(null)
    setData(res.data)
  }, [])

  const retry = useCallback(async () => {
    setLoading(true)
    applySettings(await fetchPurchaseSettings())
  }, [applySettings])

  useEffect(() => {
    let cancelled = false
    fetchPurchaseSettings().then((res) => {
      if (!cancelled) applySettings(res)
    })
    return () => {
      cancelled = true
    }
  }, [applySettings])

  // Las listas de Odoo se piden aparte y solo si quien mira puede editar: getSettings funciona con Odoo apagado.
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

  const handleCompanySaved = useCallback((companyId, setting) => {
    setData((prev) =>
      prev
        ? {
            ...prev,
            companies: prev.companies.map((c) => (c.company_id === companyId ? { ...c, setting } : c))
          }
        : prev
    )
  }, [])

  const handleTemplateSaved = useCallback((templateId, rule) => {
    setData((prev) =>
      prev
        ? {
            ...prev,
            templates: prev.templates.map((t) => (t.template_id === templateId ? { ...t, rule } : t))
          }
        : prev
    )
  }, [])

  if (loading) {
    return (
      <PageShell title="Parámetros de OC">
        <LoadingBlock />
      </PageShell>
    )
  }
  if (loadError || !data) {
    return (
      <PageShell title="Parámetros de OC">
        <ErrorBlock message={loadError} onRetry={retry} />
      </PageShell>
    )
  }

  const canLoad = canEdit && !odooInactive
  // Las plantillas no pertenecen a una empresa: sus productos propios se listan con una compañía de Odoo a elegir
  // entre las ya configuradas (por omisión, la primera).
  const configuredOdooCompanies = []
  for (const c of data.companies) {
    const st = c.setting
    if (st && !configuredOdooCompanies.some((o) => o.id === st.odoo_company_id)) {
      configuredOdooCompanies.push({ id: st.odoo_company_id, name: st.odoo_company_name })
    }
  }
  const productCompanyId = configuredOdooCompanies.some((o) => o.id === templateProductCompany)
    ? templateProductCompany
    : (configuredOdooCompanies[0]?.id ?? null)

  return (
    <PageShell
      title="Parámetros de OC"
      subtitle="Qué compañía, producto, impuestos y plantilla de correo de Odoo usa cada empresa, y de dónde sale el monto de cada contrato."
    >
      {odooInactive ? (
        <div className="ph-panel" role="alert" data-testid="odoo-inactive-notice">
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

      <h2>Empresas</h2>
      {data.companies.map((company) => (
        <CompanyCard
          key={company.company_id}
          company={company}
          odooCompanies={odooCompanies}
          mailTemplates={mailTemplates}
          canEdit={canEdit}
          canLoad={canLoad}
          onNotActive={markInactive}
          onSaved={handleCompanySaved}
        />
      ))}

      <h2>Plantillas</h2>
      {configuredOdooCompanies.length === 0 ? (
        <p>Configura primero una empresa para poder elegir un producto propio por plantilla.</p>
      ) : null}
      {configuredOdooCompanies.length > 1 ? (
        <label className="clause-field">
          <span className="clause-field-label">Productos de la compañía de Odoo</span>
          <select
            className="clause-input"
            value={productCompanyId ?? ''}
            onChange={(e) => setTemplateProductCompany(toNumber(e.target.value))}
          >
            {configuredOdooCompanies.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <div className="ph-card clause-card">
        <table className="ph-table">
          <thead>
            <tr>
              <th>Código</th>
              <th>Plantilla</th>
              <th>País / moneda</th>
              <th>Monto de la OC</th>
              <th>Producto propio</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {data.templates.map((template) => (
              <TemplateRow
                key={template.template_id}
                template={template}
                productCompanyId={productCompanyId}
                canEdit={canEdit}
                canLoad={canLoad}
                onNotActive={markInactive}
                onSaved={handleTemplateSaved}
              />
            ))}
          </tbody>
        </table>
      </div>
    </PageShell>
  )
}
