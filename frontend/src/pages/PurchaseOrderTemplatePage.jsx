import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useAbility } from '@casl/react'
import { PageShell } from '../components/PageShell'
import { LoadingBlock } from '../components/AsyncStateBlock'
import { OdooProductPicker } from '../components/OdooProductPicker'
import {
  deleteTemplateRule,
  fetchOdooTaxes,
  fetchPurchaseSettings,
  saveTemplateRule
} from '../api/purchaseOrderSettingsApi'
import { AbilityContext } from '../lib/ability'
import { calculatePurchaseOrder } from '../utils/purchaseOrderCalc'
import {
  AMOUNT_LABELS,
  DOCUMENT_LABELS,
  LIST_PATH,
  NOT_ACTIVE,
  SUPPLIER_LABELS,
  countryLabel,
  formatClp,
  formatPercent,
  toNumber
} from '../utils/purchaseOrderSettings'
import '../styles/shared-form.css'
import '../styles/purchase-order-settings.css'

const AMOUNT_SUGGESTION_REASON = {
  pago_dinero_numero: 'el texto usa la variable de pago en dinero',
  precio_numero: 'el texto usa la variable de precio',
  none: 'el texto no usa precio ni pago en dinero'
}

function ReadonlyField({ label, value }) {
  return (
    <label className="clause-field">
      <span className="clause-field-label">{label}</span>
      <input className="clause-input clause-input--readonly" readOnly value={value} aria-label={label} />
    </label>
  )
}

/**
 * Referencia para la simulación: la primera empresa ya configurada (o, si no hay, la primera con algo guardado).
 * Es solo ilustrativa: la OC real usa la empresa del contrato.
 */
function pickReferenceCompany(companies) {
  return companies.find((c) => c.status === 'configured') ?? companies.find((c) => c.setting) ?? null
}

/** Tarjeta «Así se calcularía la OC». La cifra oficial la calcula el backend/Odoo al generar la OC. */
function CalculationCard({ documentType, refCompany, taxState, odooInactive }) {
  const [contractText, setContractText] = useState('900000')
  const contractAmount = Number(contractText)
  const setting = refCompany?.setting ?? null
  const taxId = documentType === 'factura' ? setting?.tax_invoice_id : setting?.tax_fee_id
  const taxName = documentType === 'factura' ? setting?.tax_invoice_name : setting?.tax_fee_name
  const typeWord = documentType === 'factura' ? 'factura' : 'boleta'

  let body
  if (!refCompany || !setting) {
    body = <p>Configura primero una empresa para ver el cálculo.</p>
  } else if (!taxId) {
    body = (
      <p>
        A la empresa «{refCompany.company_name}» le falta el impuesto para {typeWord}: no se podría generar la
        OC.
      </p>
    )
  } else if (odooInactive) {
    body = <p>La integración con Odoo está desactivada: no se puede leer el porcentaje del impuesto.</p>
  } else if (taxState.error) {
    body = <p>{taxState.error}</p>
  } else if (taxState.forCompany !== setting.odoo_company_id) {
    body = <p>Cargando el porcentaje del impuesto…</p>
  } else {
    const tax = taxState.items.find((t) => t.id === taxId)
    if (!tax) {
      body = <p>El impuesto guardado en la empresa ya no existe en Odoo.</p>
    } else {
      const calc = calculatePurchaseOrder({ documentType, contractAmount, taxPercent: Number(tax.amount) })
      if (!calc.ok) {
        body = <p>{calc.message}</p>
      } else if (documentType === 'factura') {
        body = (
          <>
            <table className="po-calc" data-testid="calc-table">
              <tbody>
                <tr>
                  <td>Monto del contrato</td>
                  <td>{formatClp(calc.contractAmount)}</td>
                </tr>
                <tr>
                  <td>Monto de la línea (neto)</td>
                  <td>{formatClp(calc.lineAmount)}</td>
                </tr>
                <tr>
                  <td>Impuesto: {taxName ?? tax.name}</td>
                  <td>+ {formatClp(calc.taxAmount)}</td>
                </tr>
                <tr className="po-calc-total">
                  <td>Total de la OC</td>
                  <td>{formatClp(calc.total)}</td>
                </tr>
              </tbody>
            </table>
            <p className="po-hint">Factura: el monto del contrato es el neto y la línea lleva el IVA de compras.</p>
          </>
        )
      } else {
        const diff = calc.total - calc.contractAmount
        body = (
          <>
            <table className="po-calc" data-testid="calc-table">
              <tbody>
                <tr>
                  <td>Monto del contrato</td>
                  <td>{formatClp(calc.contractAmount)}</td>
                </tr>
                <tr>
                  <td>Retención leída de Odoo</td>
                  <td>{formatPercent(calc.taxPercent)}</td>
                </tr>
                <tr>
                  <td>Monto de la línea = contrato ÷ (1 − retención)</td>
                  <td>{formatClp(calc.lineAmount)}</td>
                </tr>
                <tr>
                  <td>Impuesto: {taxName ?? tax.name}</td>
                  <td>− {formatClp(Math.abs(calc.taxAmount))}</td>
                </tr>
                <tr className="po-calc-total">
                  <td>Total a pagar al proveedor</td>
                  <td>{formatClp(calc.total)}</td>
                </tr>
              </tbody>
            </table>
            <p className="po-hint">
              {diff === 0
                ? 'Boleta de honorarios: descontada la retención, el proveedor recibe exactamente el monto del contrato.'
                : `Boleta de honorarios: por el redondeo, el proveedor recibe ${formatClp(Math.abs(diff))} ${
                    diff < 0 ? 'menos' : 'más'
                  } que el monto del contrato.`}
            </p>
          </>
        )
      }
    }
  }

  return (
    <div className="ph-card clause-card" data-testid="calc-card">
      <h3 className="clause-form-section-title">Así se calcularía la OC</h3>
      <p className="po-hint">
        Simulación con los impuestos de «{refCompany?.company_name ?? '—'}». Es ilustrativa: la cifra oficial la
        calcula Odoo al generar la OC.
      </p>
      <label className="clause-field po-sim-amount">
        <span className="clause-field-label">Monto del contrato ($)</span>
        <input
          type="number"
          className="clause-input"
          min="0"
          step="1000"
          value={contractText}
          onChange={(e) => setContractText(e.target.value)}
          aria-label="Monto del contrato de la simulación"
        />
      </label>
      {body}
    </div>
  )
}

/** Detalle de una plantilla: de dónde sale el monto de la OC, qué documento emite el proveedor y producto propio. */
export function PurchaseOrderTemplatePage() {
  const { templateId } = useParams()
  const navigate = useNavigate()
  const ability = useAbility(AbilityContext)
  const canEdit = ability.can('update', 'OdooIntegration')

  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(null)
  const [data, setData] = useState(null)
  const [form, setForm] = useState({ amount_source: '', document_type: '', product_id: null })
  const [productCompany, setProductCompany] = useState(null)
  const [taxState, setTaxState] = useState({ forCompany: null, items: [], error: null })
  const [odooInactive, setOdooInactive] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  const markInactive = useCallback(() => setOdooInactive(true), [])
  const canLoad = !odooInactive

  useEffect(() => {
    let cancelled = false
    fetchPurchaseSettings().then((res) => {
      if (cancelled) return
      setLoading(false)
      if (!res.ok) {
        setLoadError(res.message ?? 'No se pudieron cargar los parámetros de OC.')
        return
      }
      setData(res.data)
      const found = (res.data?.templates ?? []).find((t) => t.template_id === templateId)
      setForm({
        amount_source: found?.rule?.amount_source ?? '',
        document_type: found?.rule?.document_type ?? '',
        product_id: found?.rule?.product_id ?? null
      })
    })
    return () => {
      cancelled = true
    }
  }, [templateId])

  const template = useMemo(
    () => (data?.templates ?? []).find((t) => t.template_id === templateId) ?? null,
    [data, templateId]
  )
  const companies = useMemo(() => data?.companies ?? [], [data])
  const refCompany = useMemo(() => pickReferenceCompany(companies), [companies])
  const refOdooCompanyId = refCompany?.setting?.odoo_company_id ?? null

  // Porcentaje de los impuestos de la empresa de referencia, para la simulación.
  useEffect(() => {
    if (!canLoad || !refOdooCompanyId) return undefined
    let cancelled = false
    fetchOdooTaxes({ odooCompanyId: refOdooCompanyId }).then((res) => {
      if (cancelled) return
      if (!res.ok) {
        if (res.code === NOT_ACTIVE) setOdooInactive(true)
        setTaxState({
          forCompany: refOdooCompanyId,
          items: [],
          error: res.message ?? 'No se pudo leer el porcentaje del impuesto desde Odoo.'
        })
        return
      }
      setTaxState({ forCompany: refOdooCompanyId, items: res.data ?? [], error: null })
    })
    return () => {
      cancelled = true
    }
  }, [canLoad, refOdooCompanyId])

  const odooCompaniesConfigured = useMemo(() => {
    const list = []
    for (const c of companies) {
      const st = c.setting
      if (st && !list.some((o) => o.id === st.odoo_company_id)) {
        list.push({ id: st.odoo_company_id, name: st.odoo_company_name })
      }
    }
    return list
  }, [companies])
  const productCompanyId = odooCompaniesConfigured.some((o) => o.id === productCompany)
    ? productCompany
    : (odooCompaniesConfigured[0]?.id ?? null)

  const goBack = useCallback(() => navigate(LIST_PATH), [navigate])

  const supported = template != null && template.status !== 'out_of_scope'
  const noOc = form.amount_source === 'none'
  const defined = form.amount_source !== ''

  const onSave = useCallback(async () => {
    if (!template) return
    setBusy(true)
    setError(null)
    let res
    if (form.amount_source === '') {
      res = await deleteTemplateRule(template.template_id)
    } else {
      const none = form.amount_source === 'none'
      res = await saveTemplateRule(template.template_id, {
        amount_source: form.amount_source,
        document_type: none ? null : form.document_type || null,
        product_id: none ? null : form.product_id
      })
    }
    setBusy(false)
    if (!res.ok) {
      if (res.code === NOT_ACTIVE) setOdooInactive(true)
      setError(res.message ?? 'No se pudo guardar.')
      return
    }
    navigate(LIST_PATH)
  }, [template, form, navigate])

  const templateTitle = template ? `${template.code} · ${template.name}` : 'Plantilla'
  const breadcrumb = useMemo(
    () => [{ label: 'Parámetros de OC', to: LIST_PATH }, { label: templateTitle }],
    [templateTitle]
  )

  const subActions = useMemo(
    () => (
      <>
        <button type="button" className="btn" onClick={goBack}>
          Volver
        </button>
        {canEdit && supported ? (
          <button type="button" className="btn" onClick={onSave} disabled={busy || loading}>
            {busy ? 'Guardando…' : 'Guardar'}
          </button>
        ) : null}
      </>
    ),
    [canEdit, supported, busy, loading, goBack, onSave]
  )

  function update(patch) {
    setForm((prev) => ({ ...prev, ...patch }))
    setError(null)
  }

  function changeAmount(value) {
    // «No genera OC» no lleva tipo de documento ni producto propio: se borran.
    if (value === 'none') update({ amount_source: value, document_type: '', product_id: null })
    else if (value === '') update({ amount_source: value, product_id: null })
    else update({ amount_source: value })
  }

  const disabled = !canEdit || busy
  const suggestedAmount = template?.suggested_amount_source ?? null
  const suggestedDocument = template?.suggested_document_type ?? null

  let pendingNotice = null
  if (!defined) pendingNotice = 'Sin monto la plantilla queda «Pendiente» y no se podrá generar la OC.'
  else if (!noOc && !form.document_type) {
    pendingNotice = 'Falta el tipo de documento: la plantilla queda «Pendiente» y no se podrá generar la OC.'
  }

  return (
    <PageShell
      title={template ? `Configurar OC · ${template.code}` : 'Configurar OC'}
      subtitle="Cómo se calcula la orden de compra de los contratos que se generen con esta plantilla."
      breadcrumb={breadcrumb}
      actions={subActions}
    >
      {loading ? <LoadingBlock /> : null}
      {!loading && (loadError || !template) ? (
        <div className="ph-card clause-card">
          <div className="clause-error" role="alert">
            {loadError ?? 'No se encontró la plantilla.'}
          </div>
        </div>
      ) : null}
      {!loading && template ? (
        <>
          <div className="ph-card clause-card" data-testid="template-info">
            <h3 className="clause-form-section-title">Plantilla</h3>
            <div className="clause-form-row clause-form-row--two-equal">
              <div className="clause-form-col">
                <ReadonlyField label="Código" value={template.code} />
              </div>
              <div className="clause-form-col">
                <ReadonlyField label="Nombre" value={template.name} />
              </div>
            </div>
            <div className="clause-form-row clause-form-row--two-equal">
              <div className="clause-form-col">
                <ReadonlyField
                  label="País / moneda"
                  value={`${countryLabel(template.country_code)} / ${template.currency_code ?? '—'}`}
                />
              </div>
              <div className="clause-form-col">
                <ReadonlyField
                  label="Tipo de proveedor de la plantilla"
                  value={SUPPLIER_LABELS[template.supplier_type] ?? '—'}
                />
              </div>
            </div>
          </div>

          {!supported ? (
            <div className="po-notice" data-testid="template-out-of-scope">
              Esta plantilla está fuera de la v1 (solo se generan OC para plantillas de Chile en pesos): no tiene
              parámetros de OC.
            </div>
          ) : (
            <>
              {odooInactive ? (
                <div className="po-notice" role="alert" data-testid="odoo-inactive-notice">
                  <strong>La integración con Odoo está desactivada.</strong> Actívala en{' '}
                  <Link to="/app/admin-global/odoo">Integración Odoo</Link> para elegir el producto y ver los
                  porcentajes de los impuestos.
                </div>
              ) : null}
              <div className="ph-card clause-card" data-testid="template-form">
                <h3 className="clause-form-section-title">Orden de compra</h3>
                <div className="clause-form-row clause-form-row--two-equal">
                  <div className="clause-form-col">
                    <label className="clause-field">
                      <span className="clause-field-label">Monto de la OC</span>
                      <select
                        className="clause-input"
                        value={form.amount_source}
                        onChange={(e) => changeAmount(e.target.value)}
                        disabled={disabled}
                        aria-label="Monto de la OC"
                      >
                        <option value="">Sin definir</option>
                        {Object.entries(AMOUNT_LABELS).map(([value, label]) => (
                          <option key={value} value={value}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <div className="po-hint" data-testid="amount-suggestion">
                      {suggestedAmount ? (
                        <>
                          <span className="po-suggestion">Sugerencia: {AMOUNT_LABELS[suggestedAmount]}</span> (
                          {AMOUNT_SUGGESTION_REASON[suggestedAmount]}){' '}
                          {canEdit ? (
                            <button
                              type="button"
                              className="clause-link-button"
                              data-testid="use-amount-suggestion"
                              onClick={() => changeAmount(suggestedAmount)}
                            >
                              Usar sugerencia
                            </button>
                          ) : null}
                        </>
                      ) : (
                        <>
                          <span className="po-suggestion">Sugerencia: ninguna</span> (la plantilla solo usa el
                          precio; puede ser dinero o canje, decide una persona).
                        </>
                      )}
                    </div>
                  </div>
                  {!noOc ? (
                    <div className="clause-form-col">
                      <label className="clause-field">
                        <span className="clause-field-label">Tipo de documento</span>
                        <select
                          className="clause-input"
                          value={form.document_type}
                          onChange={(e) => update({ document_type: e.target.value })}
                          disabled={disabled}
                          aria-label="Tipo de documento"
                        >
                          <option value="">Sin definir</option>
                          {Object.entries(DOCUMENT_LABELS).map(([value, label]) => (
                            <option key={value} value={value}>
                              {label}
                            </option>
                          ))}
                        </select>
                      </label>
                      <div className="po-hint" data-testid="document-suggestion">
                        {suggestedDocument ? (
                          <>
                            <span className="po-suggestion">Sugerencia: {DOCUMENT_LABELS[suggestedDocument]}</span>{' '}
                            (la plantilla es de {(SUPPLIER_LABELS[template.supplier_type] ?? '').toLowerCase()}). No se
                            aplica sola.{' '}
                            {canEdit ? (
                              <button
                                type="button"
                                className="clause-link-button"
                                data-testid="use-document-suggestion"
                                onClick={() => update({ document_type: suggestedDocument })}
                              >
                                Usar sugerencia
                              </button>
                            ) : null}
                          </>
                        ) : null}
                      </div>
                    </div>
                  ) : null}
                </div>

                {!noOc && defined ? (
                  <div className="clause-form-row">
                    <div className="clause-form-col">
                      {odooCompaniesConfigured.length > 1 ? (
                        <label className="clause-field">
                          <span className="clause-field-label">Productos de la compañía de Odoo</span>
                          <select
                            className="clause-input"
                            value={productCompanyId ?? ''}
                            onChange={(e) => setProductCompany(toNumber(e.target.value))}
                          >
                            {odooCompaniesConfigured.map((o) => (
                              <option key={o.id} value={o.id}>
                                {o.name}
                              </option>
                            ))}
                          </select>
                        </label>
                      ) : null}
                      {odooCompaniesConfigured.length === 0 ? (
                        <p className="po-hint">Configura primero una empresa para poder elegir un producto propio.</p>
                      ) : null}
                      <OdooProductPicker
                        label="Producto propio (opcional)"
                        emptyLabel="Sin producto propio: se usa el de la empresa"
                        odooCompanyId={productCompanyId}
                        value={form.product_id}
                        savedName={template.rule?.product_name}
                        onChange={(id) => update({ product_id: id })}
                        disabled={disabled}
                        canLoad={canLoad}
                        onNotActive={markInactive}
                      />
                      <span className="po-hint">
                        Si eliges uno, reemplaza al producto por omisión de la empresa solo para esta plantilla.
                      </span>
                    </div>
                  </div>
                ) : null}

                {pendingNotice ? (
                  <div className="po-notice" data-testid="pending-notice">
                    {pendingNotice}
                  </div>
                ) : null}
                {error ? (
                  <div className="clause-error" role="alert">
                    {error}
                  </div>
                ) : null}
              </div>

              {defined && !noOc ? (
                form.document_type ? (
                  <CalculationCard
                    documentType={form.document_type}
                    refCompany={refCompany}
                    taxState={taxState}
                    odooInactive={odooInactive}
                  />
                ) : (
                  <div className="ph-card clause-card" data-testid="calc-card">
                    <h3 className="clause-form-section-title">Así se calcularía la OC</h3>
                    <p>Elige el tipo de documento para ver el cálculo.</p>
                  </div>
                )
              ) : null}
            </>
          )}
        </>
      ) : null}
    </PageShell>
  )
}
