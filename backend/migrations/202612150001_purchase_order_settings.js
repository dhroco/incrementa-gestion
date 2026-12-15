/**
 * Parámetros de orden de compra: compañía de Odoo por empresa de Gestión
 * y regla de monto por plantilla. Tablas nuevas; el código anterior no las lee.
 * Reversible: down borra primero la regla y después el setting de empresa.
 */

function auditColumns(table, knex) {
  table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now())
  table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now())
  table
    .uuid('updated_by')
    .nullable()
    .references('id')
    .inTable('user_profile')
    .onDelete('SET NULL')
}

exports.up = async function up(knex) {
  await knex.schema.createTable('purchase_order_company_setting', (table) => {
    table.uuid('id').primary().notNullable().defaultTo(knex.raw('gen_random_uuid()'))
    table
      .uuid('company_id')
      .notNullable()
      .unique()
      .references('id')
      .inTable('company')
      .onDelete('RESTRICT')
    table.integer('odoo_company_id').notNullable()
    table.text('odoo_company_name').notNullable()
    table.integer('default_product_id').nullable()
    table.text('default_product_name').nullable()
    table.jsonb('tax_ids_natural').notNullable().defaultTo(knex.raw("'[]'::jsonb"))
    table.jsonb('tax_ids_empresa').notNullable().defaultTo(knex.raw("'[]'::jsonb"))
    table.integer('mail_template_id').nullable()
    table.text('mail_template_name').nullable()
    auditColumns(table, knex)
  })

  await knex.schema.createTable('purchase_order_template_rule', (table) => {
    table.uuid('id').primary().notNullable().defaultTo(knex.raw('gen_random_uuid()'))
    table
      .uuid('template_id')
      .notNullable()
      .unique()
      .references('id')
      .inTable('template')
      .onDelete('CASCADE')
    table.string('amount_source', 24).notNullable()
    table.check(
      "amount_source IN ('precio_numero', 'pago_dinero_numero', 'none')",
      [],
      'purchase_order_template_rule_amount_source_check'
    )
    table.integer('product_id').nullable()
    table.text('product_name').nullable()
    auditColumns(table, knex)
  })
}

exports.down = async function down(knex) {
  await knex.schema.dropTableIfExists('purchase_order_template_rule')
  await knex.schema.dropTableIfExists('purchase_order_company_setting')
}
