/**
 * Parámetros de OC v2: el tipo de documento (factura o boleta de honorarios) se define por plantilla y los
 * impuestos por empresa pasan de «por tipo de proveedor» (dos listas) a «por tipo de documento» (uno para
 * factura y uno para boleta).
 *
 * - `purchase_order_company_setting`: agrega `tax_invoice_*` y `tax_fee_*`, copia el primer impuesto de
 *   `tax_ids_empresa` (factura) y de `tax_ids_natural` (boleta) y elimina las dos listas. Todo en SQL: no se
 *   pasan arreglos de JavaScript a columnas jsonb.
 * - `purchase_order_template_rule`: agrega `document_type`, solo con los dos valores válidos y nunca con
 *   «no genera OC».
 *
 * Reversible: `down` vuelve a crear las listas (de 0 o 1 elemento) y quita lo nuevo. Las tablas están vacías
 * en pre-prod y todavía no existen en producción. El código anterior no lee las columnas nuevas, pero el
 * nuevo sí necesita esta migración: se aplica justo después de fusionar.
 */

const COMPANY_TABLE = 'purchase_order_company_setting'
const RULE_TABLE = 'purchase_order_template_rule'
const DOCUMENT_TYPE_CHECK = 'purchase_order_template_rule_document_type_check'
const NO_OC_WITHOUT_DOCUMENT_CHECK = 'purchase_order_template_rule_none_without_document_check'

exports.up = async function up(knex) {
  await knex.schema.alterTable(COMPANY_TABLE, (table) => {
    table.integer('tax_invoice_id').nullable()
    table.text('tax_invoice_name').nullable()
    table.integer('tax_fee_id').nullable()
    table.text('tax_fee_name').nullable()
  })

  await knex.raw(
    `UPDATE ${COMPANY_TABLE} SET
       tax_invoice_id = (tax_ids_empresa -> 0 ->> 'id')::integer,
       tax_invoice_name = tax_ids_empresa -> 0 ->> 'name',
       tax_fee_id = (tax_ids_natural -> 0 ->> 'id')::integer,
       tax_fee_name = tax_ids_natural -> 0 ->> 'name'`
  )

  await knex.schema.alterTable(COMPANY_TABLE, (table) => {
    table.dropColumn('tax_ids_natural')
    table.dropColumn('tax_ids_empresa')
  })

  await knex.schema.alterTable(RULE_TABLE, (table) => {
    table.string('document_type', 24).nullable()
  })
  await knex.raw(
    `ALTER TABLE ${RULE_TABLE} ADD CONSTRAINT ${DOCUMENT_TYPE_CHECK}
       CHECK (document_type IS NULL OR document_type IN ('factura', 'boleta_honorarios'))`
  )
  await knex.raw(
    `ALTER TABLE ${RULE_TABLE} ADD CONSTRAINT ${NO_OC_WITHOUT_DOCUMENT_CHECK}
       CHECK (NOT (amount_source = 'none' AND document_type IS NOT NULL))`
  )
}

exports.down = async function down(knex) {
  await knex.raw(`ALTER TABLE ${RULE_TABLE} DROP CONSTRAINT IF EXISTS ${NO_OC_WITHOUT_DOCUMENT_CHECK}`)
  await knex.raw(`ALTER TABLE ${RULE_TABLE} DROP CONSTRAINT IF EXISTS ${DOCUMENT_TYPE_CHECK}`)
  await knex.schema.alterTable(RULE_TABLE, (table) => {
    table.dropColumn('document_type')
  })

  await knex.schema.alterTable(COMPANY_TABLE, (table) => {
    table.jsonb('tax_ids_natural').notNullable().defaultTo(knex.raw("'[]'::jsonb"))
    table.jsonb('tax_ids_empresa').notNullable().defaultTo(knex.raw("'[]'::jsonb"))
  })
  await knex.raw(
    `UPDATE ${COMPANY_TABLE} SET
       tax_ids_empresa = CASE WHEN tax_invoice_id IS NULL THEN '[]'::jsonb
         ELSE jsonb_build_array(jsonb_build_object('id', tax_invoice_id, 'name', tax_invoice_name)) END,
       tax_ids_natural = CASE WHEN tax_fee_id IS NULL THEN '[]'::jsonb
         ELSE jsonb_build_array(jsonb_build_object('id', tax_fee_id, 'name', tax_fee_name)) END`
  )
  await knex.schema.alterTable(COMPANY_TABLE, (table) => {
    table.dropColumn('tax_invoice_id')
    table.dropColumn('tax_invoice_name')
    table.dropColumn('tax_fee_id')
    table.dropColumn('tax_fee_name')
  })
}
