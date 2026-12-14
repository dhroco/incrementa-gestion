const { suggestAmountSource } = require('../utils/suggestAmountSource')

const AMOUNT_SOURCES = new Set(['precio_numero', 'pago_dinero_numero', 'none'])

const IDS_INVALID = {
  ok: false,
  status: 400,
  code: 'VALIDATION_ERROR',
  message: 'Los identificadores de Odoo deben ser enteros positivos'
}

function isPositiveInt(value) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

function uniqueIds(ids) {
  const seen = new Set()
  const result = []
  for (const id of ids) {
    if (seen.has(id)) continue
    seen.add(id)
    result.push(id)
  }
  return result
}

function toSetting(row) {
  if (!row) return null
  return {
    odoo_company_id: row.odoo_company_id,
    odoo_company_name: row.odoo_company_name,
    default_product_id: row.default_product_id ?? null,
    default_product_name: row.default_product_name ?? null,
    tax_ids_natural: row.tax_ids_natural ?? [],
    tax_ids_empresa: row.tax_ids_empresa ?? [],
    mail_template_id: row.mail_template_id ?? null,
    mail_template_name: row.mail_template_name ?? null,
    updated_at: row.updated_at,
    updated_by: row.updated_by ?? null
  }
}

function toRule(row) {
  if (!row) return null
  return {
    amount_source: row.amount_source,
    product_id: row.product_id ?? null,
    product_name: row.product_name ?? null,
    updated_at: row.updated_at,
    updated_by: row.updated_by ?? null
  }
}

function parseOptionalId(value) {
  if (value == null) return { ok: true, value: null }
  if (!isPositiveInt(value)) return { ok: false }
  return { ok: true, value }
}

function parseTaxList(value) {
  if (value === undefined) return { ok: true, value: [] }
  if (!Array.isArray(value) || value.some((item) => !isPositiveInt(item))) return { ok: false }
  return { ok: true, value }
}

function namedTaxes(ids, byId) {
  return ids.map((id) => ({ id, name: byId.get(id) }))
}

function createPurchaseOrderSettingsService({ repo, lookup, now = () => new Date() } = {}) {
  async function getSettings() {
    const [companies, templates] = await Promise.all([
      repo.listCompanies(),
      repo.listActiveTemplates()
    ])
    return {
      ok: true,
      data: {
        companies: companies.map((company) => ({
          company_id: company.id,
          company_name: company.business_name,
          setting: toSetting(company.setting)
        })),
        templates: templates.map((template) => ({
          template_id: template.id,
          code: template.code,
          name: template.name,
          country_code: template.country_code,
          currency_code: template.currency_code,
          suggested_amount_source: suggestAmountSource(template.content_json),
          rule: toRule(template.rule)
        }))
      }
    }
  }

  async function saveCompanySetting(companyId, input, actor) {
    const company = await repo.findCompany(companyId)
    if (!company) {
      return {
        ok: false,
        status: 404,
        code: 'COMPANY_NOT_FOUND',
        message: 'La empresa no existe'
      }
    }

    const body = input && typeof input === 'object' ? input : {}
    if (!isPositiveInt(body.odoo_company_id)) return IDS_INVALID
    const product = parseOptionalId(body.default_product_id)
    const mail = parseOptionalId(body.mail_template_id)
    const natural = parseTaxList(body.tax_ids_natural)
    const empresa = parseTaxList(body.tax_ids_empresa)
    if (!product.ok || !mail.ok || !natural.ok || !empresa.ok) return IDS_INVALID

    const taxIds = uniqueIds([...natural.value, ...empresa.value])
    const args = { odooCompanyId: body.odoo_company_id }
    if (product.value != null) args.productId = product.value
    if (taxIds.length > 0) args.taxIds = taxIds
    if (mail.value != null) args.mailTemplateId = mail.value

    const verified = await lookup.verifyReferences(args)
    if (!verified.ok) return verified

    const names = verified.data || {}
    const taxNames = new Map((names.taxes || []).map((tax) => [tax.id, tax.name]))
    const timestamp = now()
    const saved = await repo.upsertCompanySetting({
      company_id: companyId,
      odoo_company_id: body.odoo_company_id,
      odoo_company_name: names.company.name,
      default_product_id: product.value,
      default_product_name: product.value == null ? null : names.product.name,
      tax_ids_natural: namedTaxes(natural.value, taxNames),
      tax_ids_empresa: namedTaxes(empresa.value, taxNames),
      mail_template_id: mail.value,
      mail_template_name: mail.value == null ? null : names.mailTemplate.name,
      created_at: timestamp,
      updated_at: timestamp,
      updated_by: actor ?? null
    })
    return { ok: true, data: toSetting(saved) }
  }

  async function saveTemplateRule(templateId, input, actor) {
    const template = await repo.findStandardTemplate(templateId)
    if (!template) {
      return {
        ok: false,
        status: 404,
        code: 'TEMPLATE_NOT_FOUND',
        message: 'La plantilla no existe'
      }
    }

    const body = input && typeof input === 'object' ? input : {}
    if (!AMOUNT_SOURCES.has(body.amount_source)) {
      return {
        ok: false,
        status: 400,
        code: 'VALIDATION_ERROR',
        message: 'El origen del monto no es válido'
      }
    }

    const chileClp = template.country_code === 'CL' && template.currency_code === 'CLP'
    if (!chileClp && body.amount_source !== 'none') {
      return {
        ok: false,
        status: 400,
        code: 'OC_PLANTILLA_NO_SOPORTADA',
        message: 'La v1 solo genera OC para plantillas de Chile en CLP'
      }
    }

    const product = parseOptionalId(body.product_id)
    if (!product.ok) return IDS_INVALID

    let productName = null
    if (product.value != null) {
      const verified = await lookup.verifyReferences({ productId: product.value })
      if (!verified.ok) return verified
      productName = verified.data.product.name
    }

    const timestamp = now()
    const saved = await repo.upsertTemplateRule({
      template_id: templateId,
      amount_source: body.amount_source,
      product_id: product.value,
      product_name: productName,
      created_at: timestamp,
      updated_at: timestamp,
      updated_by: actor ?? null
    })
    return { ok: true, data: toRule(saved) }
  }

  async function deleteTemplateRule(templateId) {
    const template = await repo.findStandardTemplate(templateId)
    if (!template) {
      return {
        ok: false,
        status: 404,
        code: 'TEMPLATE_NOT_FOUND',
        message: 'La plantilla no existe'
      }
    }
    await repo.deleteTemplateRule(templateId)
    return { ok: true, data: null }
  }

  return { getSettings, saveCompanySetting, saveTemplateRule, deleteTemplateRule }
}

module.exports = { createPurchaseOrderSettingsService }
