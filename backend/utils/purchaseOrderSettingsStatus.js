/**
 * Estado de la parametrización de OC (funciones puras, reutilizables por la generación de OC).
 *
 * Empresa: «configured» cuando tiene compañía de Odoo, producto por omisión y los dos impuestos
 * (factura y boleta). La plantilla de correo es opcional y no cuenta.
 * Plantilla: «out_of_scope» si no es de Chile en CLP; «configured» si tiene regla y (no genera OC o tiene
 * tipo de documento); si no, «pending».
 */

const DOCUMENT_TYPES = ['factura', 'boleta_honorarios']

function companyStatus(setting) {
  const missing = []
  if (!setting || setting.odoo_company_id == null) missing.push('odoo_company')
  if (!setting || setting.default_product_id == null) missing.push('default_product')
  if (!setting || setting.tax_invoice_id == null) missing.push('tax_invoice')
  if (!setting || setting.tax_fee_id == null) missing.push('tax_fee')
  return { status: missing.length === 0 ? 'configured' : 'pending', missing }
}

function templateStatus(template, rule) {
  const inScope = template && template.country_code === 'CL' && template.currency_code === 'CLP'
  if (!inScope) return { status: 'out_of_scope', missing: [] }
  if (!rule || !rule.amount_source) return { status: 'pending', missing: ['amount_source', 'document_type'] }
  if (rule.amount_source === 'none') return { status: 'configured', missing: [] }
  if (!DOCUMENT_TYPES.includes(rule.document_type)) return { status: 'pending', missing: ['document_type'] }
  return { status: 'configured', missing: [] }
}

function suggestDocumentType(supplierType) {
  if (supplierType === 'empresa') return 'factura'
  if (supplierType === 'persona_natural') return 'boleta_honorarios'
  return null
}

module.exports = { companyStatus, templateStatus, suggestDocumentType, DOCUMENT_TYPES }
