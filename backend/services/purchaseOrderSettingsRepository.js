/**
 * Lectura y upsert de parámetros de OC. Los tiempos los trae el servicio.
 * En un segundo guardado se conserva `created_at`.
 */

function createPurchaseOrderSettingsRepository({ db } = {}) {
  const knex = db || require('../db/knex').db

  function settingFromRow(row) {
    if (!row.setting_id) return null
    return {
      id: row.setting_id,
      company_id: row.company_id,
      odoo_company_id: row.odoo_company_id,
      odoo_company_name: row.odoo_company_name,
      default_product_id: row.default_product_id,
      default_product_name: row.default_product_name,
      tax_invoice_id: row.tax_invoice_id ?? null,
      tax_invoice_name: row.tax_invoice_name ?? null,
      tax_fee_id: row.tax_fee_id ?? null,
      tax_fee_name: row.tax_fee_name ?? null,
      mail_template_id: row.mail_template_id,
      mail_template_name: row.mail_template_name,
      created_at: row.setting_created_at,
      updated_at: row.setting_updated_at,
      updated_by: row.setting_updated_by
    }
  }

  function ruleFromRow(row) {
    if (!row.rule_id) return null
    return {
      id: row.rule_id,
      template_id: row.template_id,
      amount_source: row.amount_source,
      document_type: row.document_type ?? null,
      product_id: row.product_id,
      product_name: row.product_name,
      created_at: row.rule_created_at,
      updated_at: row.rule_updated_at,
      updated_by: row.rule_updated_by
    }
  }

  async function listCompanies() {
    const rows = await knex('company as c')
      .leftJoin('purchase_order_company_setting as s', 's.company_id', 'c.id')
      .select(
        'c.id as company_id',
        'c.business_name',
        's.id as setting_id',
        's.odoo_company_id',
        's.odoo_company_name',
        's.default_product_id',
        's.default_product_name',
        's.tax_invoice_id',
        's.tax_invoice_name',
        's.tax_fee_id',
        's.tax_fee_name',
        's.mail_template_id',
        's.mail_template_name',
        's.created_at as setting_created_at',
        's.updated_at as setting_updated_at',
        's.updated_by as setting_updated_by'
      )
      .orderBy('c.business_name', 'asc')
    return rows.map((row) => ({
      id: row.company_id,
      business_name: row.business_name,
      setting: settingFromRow(row)
    }))
  }

  async function listActiveTemplates() {
    const rows = await knex('template as t')
      .join('template_standard as ts', 'ts.id', 't.id')
      .leftJoin('purchase_order_template_rule as r', 'r.template_id', 't.id')
      .where('t.status', 'active')
      .select(
        't.id as template_id',
        't.code',
        't.name',
        't.country_code',
        't.currency_code',
        't.supplier_type',
        't.content_json',
        'r.id as rule_id',
        'r.amount_source',
        'r.document_type',
        'r.product_id',
        'r.product_name',
        'r.created_at as rule_created_at',
        'r.updated_at as rule_updated_at',
        'r.updated_by as rule_updated_by'
      )
      .orderBy('t.code', 'asc')
    return rows.map((row) => ({
      id: row.template_id,
      code: row.code,
      name: row.name,
      country_code: row.country_code,
      currency_code: row.currency_code,
      supplier_type: row.supplier_type ?? null,
      content_json: row.content_json,
      rule: ruleFromRow(row)
    }))
  }

  async function findCompany(companyId) {
    const row = await knex('company').select('id').where({ id: companyId }).first()
    return row || null
  }

  async function findStandardTemplate(templateId) {
    const row = await knex('template as t')
      .join('template_standard as ts', 'ts.id', 't.id')
      .select('t.id', 't.country_code', 't.currency_code')
      .where('t.id', templateId)
      .first()
    return row || null
  }

  async function upsertCompanySetting(row) {
    const insertRow = {
      company_id: row.company_id,
      odoo_company_id: row.odoo_company_id,
      odoo_company_name: row.odoo_company_name,
      default_product_id: row.default_product_id ?? null,
      default_product_name: row.default_product_name ?? null,
      tax_invoice_id: row.tax_invoice_id ?? null,
      tax_invoice_name: row.tax_invoice_name ?? null,
      tax_fee_id: row.tax_fee_id ?? null,
      tax_fee_name: row.tax_fee_name ?? null,
      mail_template_id: row.mail_template_id ?? null,
      mail_template_name: row.mail_template_name ?? null,
      created_at: row.created_at,
      updated_at: row.updated_at,
      updated_by: row.updated_by ?? null
    }
    const updateRow = { ...insertRow }
    delete updateRow.created_at
    delete updateRow.company_id
    const saved = await knex('purchase_order_company_setting')
      .insert(insertRow)
      .onConflict('company_id')
      .merge(updateRow)
      .returning('*')
    return saved[0] || null
  }

  async function upsertTemplateRule(row) {
    const insertRow = {
      template_id: row.template_id,
      amount_source: row.amount_source,
      document_type: row.document_type ?? null,
      product_id: row.product_id ?? null,
      product_name: row.product_name ?? null,
      created_at: row.created_at,
      updated_at: row.updated_at,
      updated_by: row.updated_by ?? null
    }
    const updateRow = { ...insertRow }
    delete updateRow.created_at
    delete updateRow.template_id
    const saved = await knex('purchase_order_template_rule')
      .insert(insertRow)
      .onConflict('template_id')
      .merge(updateRow)
      .returning('*')
    return saved[0] || null
  }

  async function deleteTemplateRule(templateId) {
    await knex('purchase_order_template_rule').where({ template_id: templateId }).del()
  }

  return {
    listCompanies,
    listActiveTemplates,
    findCompany,
    findStandardTemplate,
    upsertCompanySetting,
    upsertTemplateRule,
    deleteTemplateRule
  }
}

module.exports = { createPurchaseOrderSettingsRepository }
