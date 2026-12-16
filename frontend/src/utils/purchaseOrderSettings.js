/** Constantes y utilidades compartidas por las pantallas de «Parámetros de OC». */

export const LIST_PATH = '/app/admin-global/parametros-oc'
export const NOT_ACTIVE = 'ODOO_NOT_ACTIVE'

export const AMOUNT_LABELS = {
  precio_numero: 'Precio',
  pago_dinero_numero: 'Pago en dinero',
  none: 'No genera OC'
}

export const DOCUMENT_LABELS = {
  factura: 'Factura',
  boleta_honorarios: 'Boleta de honorarios'
}

export const STATUS_LABELS = {
  configured: 'Configurada',
  pending: 'Pendiente',
  out_of_scope: 'Fuera de la v1'
}

export const SUPPLIER_LABELS = {
  empresa: 'Empresa',
  persona_natural: 'Persona natural'
}

const COUNTRY_LABELS = { CL: 'Chile', MX: 'México' }

const MISSING_COMPANY_LABELS = {
  odoo_company: 'compañía de Odoo',
  default_product: 'producto por omisión',
  tax_invoice: 'impuesto para factura',
  tax_fee: 'impuesto para boleta'
}

const clp = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 0 })
const percent = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 2 })

/** 900000 → $900.000 */
export function formatClp(value) {
  const n = Math.round(Number(value) || 0)
  return `${n < 0 ? '-' : ''}$${clp.format(Math.abs(n))}`
}

/** 15.25 → 15,25 % */
export function formatPercent(value) {
  return `${percent.format(Math.abs(Number(value) || 0))} %`
}

export function countryLabel(code) {
  return code ? (COUNTRY_LABELS[code] ?? code) : '—'
}

export function missingCompanyLabels(missing) {
  return (missing ?? []).map((key) => MISSING_COMPANY_LABELS[key] ?? key)
}

/** Deja en la lista la opción ya guardada aunque Odoo no la devuelva (o aún no cargue). */
export function withSaved(options, id, name) {
  if (id == null || options.some((o) => o.id === id)) return options
  return [{ id, name: name ?? `Id ${id}` }, ...options]
}

export function toNumber(value) {
  if (value === '' || value == null) return null
  const n = Number(value)
  return Number.isSafeInteger(n) && n > 0 ? n : null
}
