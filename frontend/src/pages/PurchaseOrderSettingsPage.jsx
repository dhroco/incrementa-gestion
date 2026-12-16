import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import MoreVertOutlinedIcon from '@mui/icons-material/MoreVertOutlined'
import { PageShell } from '../components/PageShell'
import { LoadingBlock, ErrorBlock } from '../components/AsyncStateBlock'
import { fetchPurchaseSettings } from '../api/purchaseOrderSettingsApi'
import {
  AMOUNT_LABELS,
  DOCUMENT_LABELS,
  LIST_PATH,
  STATUS_LABELS,
  countryLabel,
  missingCompanyLabels
} from '../utils/purchaseOrderSettings'
import '../styles/shared-form.css'
import '../styles/purchase-order-settings.css'

const COMPANIES_VISIBLE = 3
const TEMPLATES_VISIBLE = 5

function StatusChip({ status, title }) {
  return (
    <span className={`po-status po-status--${status}`} title={title || undefined}>
      {STATUS_LABELS[status] ?? status}
    </span>
  )
}

function RowAction({ label, onClick }) {
  return (
    <button type="button" className="po-row-action" aria-label={label} title="Configurar" onClick={onClick}>
      <MoreVertOutlinedIcon fontSize="small" />
    </button>
  )
}

/**
 * Pantalla única: «Empresas de Incrementa» arriba y «Plantillas» abajo, cada una en una lista con scroll
 * interno. El botón ⋮ de cada fila lleva directo a su detalle (sin menú intermedio).
 * Los estados (Configurada / Pendiente / Fuera de la v1) los calcula el servidor.
 */
export function PurchaseOrderSettingsPage() {
  const navigate = useNavigate()
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(null)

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

  const companies = data.companies ?? []
  const templates = data.templates ?? []
  const pendingTemplates = templates.filter((t) => t.status === 'pending').length

  return (
    <PageShell
      title="Parámetros de OC"
      subtitle="Con qué datos de Odoo trabaja cada empresa de Incrementa y cómo se calcula la OC de cada tipo de contrato."
    >
      <h2 className="po-section-title">Empresas de Incrementa</h2>
      <p className="po-section-help">
        Las empresas del grupo que firman los contratos. Cada una se enlaza con su compañía de Odoo, que es la que
        aparece como emisora de la orden de compra.
      </p>
      <div className="po-scroll po-scroll--companies" data-testid="companies-scroll">
        <table className="clause-list-table">
          <thead>
            <tr>
              <th>Empresa</th>
              <th>Compañía de Odoo</th>
              <th>Impuesto factura</th>
              <th>Impuesto boleta</th>
              <th>Estado</th>
              <th className="clause-list-col-actions" aria-label="Acciones" />
            </tr>
          </thead>
          <tbody>
            {companies.length === 0 ? (
              <tr>
                <td colSpan={6} className="clause-list-empty">
                  No hay empresas.
                </td>
              </tr>
            ) : (
              companies.map((company) => {
                const setting = company.setting
                const missing = missingCompanyLabels(company.missing)
                return (
                  <tr key={company.company_id} data-testid={`company-row-${company.company_id}`}>
                    <td>{company.company_name}</td>
                    <td>{setting?.odoo_company_name ?? '—'}</td>
                    <td>{setting?.tax_invoice_name ?? '—'}</td>
                    <td>{setting?.tax_fee_name ?? '—'}</td>
                    <td>
                      <StatusChip
                        status={company.status}
                        title={missing.length ? `Falta: ${missing.join(', ')}` : null}
                      />
                    </td>
                    <td className="clause-list-col-actions">
                      <RowAction
                        label={`Configurar ${company.company_name}`}
                        onClick={() => navigate(`${LIST_PATH}/empresas/${company.company_id}`)}
                      />
                    </td>
                  </tr>
                )
              })
            )}
          </tbody>
        </table>
      </div>
      <p className="po-counter">
        {companies.length === 1 ? '1 empresa' : `${companies.length} empresas`}
        {companies.length > COMPANIES_VISIBLE ? ' · desplázate dentro del recuadro para ver el resto' : ''}
      </p>

      <h2 className="po-section-title">Plantillas</h2>
      <p className="po-section-help">
        Cómo se calcula la OC de cada tipo de contrato: de dónde sale el monto y si se emite factura o boleta de
        honorarios.
      </p>
      <div className="po-scroll po-scroll--templates" data-testid="templates-scroll">
        <table className="clause-list-table">
          <thead>
            <tr>
              <th>Código</th>
              <th>Plantilla</th>
              <th>País / moneda</th>
              <th>Monto de la OC</th>
              <th>Tipo de documento</th>
              <th>Estado</th>
              <th className="clause-list-col-actions" aria-label="Acciones" />
            </tr>
          </thead>
          <tbody>
            {templates.length === 0 ? (
              <tr>
                <td colSpan={7} className="clause-list-empty">
                  No hay plantillas.
                </td>
              </tr>
            ) : (
              templates.map((template) => {
                const rule = template.rule
                const noOc = rule?.amount_source === 'none'
                return (
                  <tr key={template.template_id} data-testid={`template-row-${template.template_id}`}>
                    <td>{template.code}</td>
                    <td>{template.name}</td>
                    <td>
                      {template.country_code ?? '—'} / {template.currency_code ?? '—'}
                    </td>
                    <td>{rule ? (AMOUNT_LABELS[rule.amount_source] ?? '—') : '—'}</td>
                    <td>{rule && !noOc ? (DOCUMENT_LABELS[rule.document_type] ?? '—') : '—'}</td>
                    <td>
                      <StatusChip status={template.status} />
                    </td>
                    <td className="clause-list-col-actions">
                      {template.status === 'out_of_scope' ? (
                        <span className="po-row-action-placeholder" />
                      ) : (
                        <RowAction
                          label={`Configurar OC de ${template.code}`}
                          onClick={() => navigate(`${LIST_PATH}/plantillas/${template.template_id}`)}
                        />
                      )}
                    </td>
                  </tr>
                )
              })
            )}
          </tbody>
        </table>
      </div>
      <p className="po-counter">
        {templates.length} plantillas activas · {pendingTemplates} pendientes
        {templates.length > TEMPLATES_VISIBLE ? ' · desplázate dentro del recuadro para ver el resto' : ''}
      </p>
      <p className="po-legend">
        Plantilla «Configurada»: tiene monto y, si genera OC, también tipo de documento («No genera OC» queda
        configurada sin tipo). «Pendiente»: no se puede generar una OC con ella. «Fuera de la v1»: no es de Chile en
        pesos y no tiene acción. Empresa «Configurada»: tiene compañía de Odoo, producto y los dos impuestos.
      </p>
    </PageShell>
  )
}
